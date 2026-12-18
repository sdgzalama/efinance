// Groups ("Group Loans" in eFinance): people who borrow together. A group has a leader, a loan
// officer and a loan amount. Every member gets a loan of their own, and all those loans together
// may not be more than the group's loan amount. Every route needs a signed-in staff member.
//
//   GET    /api/groups?branchId=1&search=…   list / search (name, leader, phone or group ID)
//   POST   /api/groups                       create a group
//   GET    /api/groups/3                     the group and its members
//   PUT    /api/groups/3                     update the group's details
//   DELETE /api/groups/3                     refused if the group has loans
//   POST   /api/groups/3/loans               "Add members": a member's loan application. The member
//                                            is an existing borrower, or someone new who is
//                                            registered as a borrower at the same time
//
// Putting a borrower in a group without a loan is "Assign Group": PUT /api/borrowers/16/group.
// The loans themselves are ordinary loans: they are approved and paid out in loans.ts.

import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { guardBranch, requireAuth, requirePermission, signedInUser } from '../auth.js';
import { db, likePattern, mysqlErrorCode, withTransaction } from '../db.js';
import { today } from '../loanMath.js';
import {
  HttpError,
  idParam,
  oneOf,
  optionalPhone,
  optionalText,
  percent,
  requiredAmount,
  requiredDate,
  requiredId,
  requiredText,
} from '../validate.js';
import { clientId, explainDuplicate } from './borrowers.js';
import { checkGroupLimit, insertLoan, loanNumber, readTerms, RUNNING_STATUSES } from './loans.js';

export const groupsRouter = Router();
groupsRouter.use(requireAuth);
groupsRouter.param('id', guardBranch('borrower_groups'));

// Group ID as shown on screen: 3 → "000003".
const groupNumber = (id: number) => String(id).padStart(6, '0');

interface GroupRow extends RowDataPacket {
  id: number;
  branch_id: number;
  branch_name: string;
  name: string;
  leader_name: string;
  phone: string | null;
  address: string | null;
  loan_amount: number;
  interest_rate: number | null;
  disbursement_date: string;
  loan_officer_id: number;
  officer: string;
  registered_by_name: string;
  created_at: string;
  members: number;
  used_amount: number;
}

// members = how many borrowers are in the group; used_amount = its running loans added up.
// The first "?" in this query is always RUNNING_STATUSES.
const GROUP_SELECT = `
  SELECT g.*, br.name AS branch_name,
         COALESCE(NULLIF(o.full_name, ''), o.username) AS officer,
         COALESCE(NULLIF(u.full_name, ''), u.username) AS registered_by_name,
         (SELECT COUNT(*) FROM borrowers b WHERE b.group_id = g.id) AS members,
         (SELECT COALESCE(SUM(l.principal), 0) FROM loans l
           WHERE l.group_id = g.id AND l.status IN (?)) AS used_amount
    FROM borrower_groups g
    JOIN branches br ON br.id = g.branch_id
    JOIN users o ON o.id = g.loan_officer_id
    JOIN users u ON u.id = g.registered_by`;

function toGroup(row: GroupRow) {
  return {
    id: row.id,
    groupNumber: groupNumber(row.id),
    branchId: row.branch_id,
    branchName: row.branch_name,
    name: row.name,
    leaderName: row.leader_name,
    phone: row.phone,
    address: row.address,
    loanAmount: row.loan_amount,
    usedAmount: row.used_amount,
    leftAmount: Math.round((row.loan_amount - row.used_amount) * 100) / 100,
    interestRate: row.interest_rate,
    disbursementDate: row.disbursement_date,
    officerId: row.loan_officer_id,
    officer: row.officer,
    registeredBy: row.registered_by_name,
    registeredOn: String(row.created_at).slice(0, 10),
    activeMembers: Number(row.members),
  };
}

async function loadGroup(id: number) {
  const [rows] = await db.query<GroupRow[]>(`${GROUP_SELECT} WHERE g.id = ?`, [RUNNING_STATUSES, id]);
  if (!rows[0]) throw new HttpError(404, 'Group not found');
  return toGroup(rows[0]);
}

// The "Group Details" boxes, checked one by one. Used for creating and for updating.
async function readGroup(body: Record<string, unknown>) {
  const rate = body.interestRate;
  const details = {
    name: requiredText(body.name, 'the group name', 150),
    leader_name: requiredText(body.leaderName, 'the group leader', 150),
    phone: optionalPhone(body.phone, 'Phone'),
    address: optionalText(body.address, 'Address', 255),
    loan_amount: requiredAmount(body.loanAmount, 'Group Loan Amount'),
    interest_rate: rate === null || rate === undefined || rate === '' ? null : percent(rate, 'Interest Rate'),
    disbursement_date: requiredDate(body.disbursementDate, 'Disbursement Date'),
    loan_officer_id: requiredId(body.officerId, 'the loan officer'),
  };
  const [officers] = await db.query<RowDataPacket[]>('SELECT id FROM users WHERE id = ? AND is_active = 1', [
    details.loan_officer_id,
  ]);
  if (!officers[0]) throw new HttpError(400, 'Choose the loan officer');
  return details;
}

// "Name already used" as a clear message instead of "server error".
function explainDuplicateGroup(error: unknown): never {
  if (mysqlErrorCode(error) === 'ER_DUP_ENTRY') {
    throw new HttpError(409, 'This branch already has a group with this name');
  }
  throw error;
}

// --- List / search, newest first ---

groupsRouter.get('/', requirePermission('borrowers.view'), async (req, res) => {
  const branchId = Number(req.query.branchId) || 0;
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 500);

  const where = ['g.branch_id = ?'];
  const params: unknown[] = [RUNNING_STATUSES, branchId];
  if (search) {
    const like = likePattern(search);
    where.push('(g.name LIKE ? OR g.leader_name LIKE ? OR g.phone LIKE ? OR g.id = ?)');
    params.push(like, like, like, /^\d+$/.test(search) ? Number(search) : 0);
  }
  params.push(limit);

  const [rows] = await db.query<GroupRow[]>(
    `${GROUP_SELECT} WHERE ${where.join(' AND ')} ORDER BY g.id DESC LIMIT ?`,
    params,
  );
  res.json({ groups: rows.map(toGroup) });
});

// --- Create, read, update, delete ---

groupsRouter.post('/', requirePermission('borrowers.save'), async (req, res) => {
  const body = req.body ?? {};
  const details = await readGroup(body);
  const branchId = requiredId(body.branchId, 'a branch');
  const [branches] = await db.query<RowDataPacket[]>('SELECT id FROM branches WHERE id = ?', [branchId]);
  if (!branches[0]) throw new HttpError(400, 'Choose a branch');

  try {
    const [result] = await db.query<ResultSetHeader>('INSERT INTO borrower_groups SET ?', [
      { ...details, branch_id: branchId, registered_by: signedInUser(res).id },
    ]);
    res.status(201).json({ group: await loadGroup(result.insertId) });
  } catch (error) {
    explainDuplicateGroup(error);
  }
});

groupsRouter.get('/:id', requirePermission('borrowers.view'), async (req, res) => {
  const id = idParam(req.params.id);
  const group = await loadGroup(id);
  // Each member with their running loan(s) in this group; 0 = a member without a loan.
  const [members] = await db.query<RowDataPacket[]>(
    `SELECT b.id, b.full_name, b.phone,
            (SELECT COALESCE(SUM(l.principal), 0) FROM loans l
              WHERE l.borrower_id = b.id AND l.group_id = b.group_id AND l.status IN (?)) AS loan_amount
       FROM borrowers b WHERE b.group_id = ? ORDER BY b.full_name`,
    [RUNNING_STATUSES, id],
  );
  res.json({
    group,
    members: members.map((m) => ({
      id: m.id,
      clientId: clientId(m.id),
      fullName: m.full_name,
      phone: m.phone,
      loanAmount: m.loan_amount,
    })),
  });
});

groupsRouter.put('/:id', requirePermission('borrowers.save'), async (req, res) => {
  const id = idParam(req.params.id);
  const details = await readGroup(req.body ?? {});
  await withTransaction(async (connection) => {
    const [result] = await connection.query<ResultSetHeader>('UPDATE borrower_groups SET ? WHERE id = ?', [
      details,
      id,
    ]);
    if (result.affectedRows === 0) throw new HttpError(404, 'Group not found');
    // The loan amount can't be made smaller than the loans the members already have.
    const [[used]] = await connection.query<RowDataPacket[]>(
      'SELECT COALESCE(SUM(principal), 0) AS total FROM loans WHERE group_id = ? AND status IN (?)',
      [id, RUNNING_STATUSES],
    );
    if (used!.total > details.loan_amount) {
      const text = Number(used!.total).toLocaleString('en-US', { minimumFractionDigits: 2 });
      throw new HttpError(409, `The members' loans already add up to TZS ${text}, so the amount can't be less`);
    }
  }).catch(explainDuplicateGroup);
  res.json({ group: await loadGroup(id) });
});

// Delete. The members stay borrowers, in no group; a group with loans is refused by
// the database itself (foreign key), so the money history is never lost.
groupsRouter.delete('/:id', requirePermission('borrowers.delete'), async (req, res) => {
  const id = idParam(req.params.id);
  try {
    const [result] = await db.query<ResultSetHeader>('DELETE FROM borrower_groups WHERE id = ?', [id]);
    if (result.affectedRows === 0) throw new HttpError(404, 'Group not found');
  } catch (error) {
    if (mysqlErrorCode(error) === 'ER_ROW_IS_REFERENCED_2') {
      throw new HttpError(409, "This group has loans, so it can't be deleted");
    }
    throw error;
  }
  res.json({ ok: true });
});

// --- Add members: a member and their loan, saved together or not at all ---

groupsRouter.post('/:id/loans', requirePermission('loans.apply'), async (req, res) => {
  const groupId = idParam(req.params.id);
  const user = signedInUser(res);
  const body = req.body ?? {};
  // As in eFinance, a group loan uses flat interest and has no application fee.
  const terms = readTerms({ ...body, interestMethod: 'flat', applicationFee: '' });

  // Who: { borrowerId } for an existing borrower, otherwise the details of someone new.
  const existingId = body.borrowerId ? requiredId(body.borrowerId, 'the member') : null;
  const newMember = existingId
    ? null
    : {
        full_name: requiredText(body.fullName, 'full name', 150),
        gender: oneOf(body.gender, 'gender', ['Male', 'Female'] as const),
        phone: optionalPhone(requiredText(body.phone, 'phone', 30), 'Phone'),
        address1: requiredText(body.address, 'address', 255),
      };

  const loanId = await withTransaction(async (connection) => {
    await checkGroupLimit(connection, groupId, terms.principal); // also locks the group
    const [[group]] = await connection.query<RowDataPacket[]>(
      'SELECT branch_id, loan_officer_id FROM borrower_groups WHERE id = ?',
      [groupId],
    );

    let borrowerId: number;
    if (newMember) {
      const [result] = await connection
        .query<ResultSetHeader>('INSERT INTO borrowers SET ?', [
          {
            ...newMember,
            branch_id: group!.branch_id,
            group_id: groupId,
            occupation: 'Other', // the form doesn't ask; Edit on the profile can change it
            registration_date: today(),
            registered_by: user.id,
          },
        ])
        .catch(explainDuplicate);
      borrowerId = result.insertId;
    } else {
      // An existing borrower joins the group, if they may have a loan here.
      borrowerId = existingId!;
      const [[borrower]] = await connection.query<RowDataPacket[]>(
        'SELECT full_name, branch_id, group_id FROM borrowers WHERE id = ? FOR UPDATE',
        [borrowerId],
      );
      if (!borrower) throw new HttpError(404, 'Borrower not found');
      const name = borrower.full_name;
      if (borrower.branch_id !== group!.branch_id) throw new HttpError(409, `${name} belongs to another branch`);
      if (borrower.group_id !== null && borrower.group_id !== groupId) {
        throw new HttpError(409, `${name} is in another group. Change their group on their profile first`);
      }
      const [[loan]] = await connection.query<RowDataPacket[]>(
        'SELECT id FROM loans WHERE borrower_id = ? AND status IN (?) LIMIT 1',
        [borrowerId, RUNNING_STATUSES],
      );
      if (loan) {
        throw new HttpError(409, `${name} can't apply for a new loan: loan ${loanNumber(loan.id)} isn't finished yet`);
      }
      await connection.query('UPDATE borrowers SET group_id = ? WHERE id = ?', [groupId, borrowerId]);
    }

    const [[product]] = await connection.query<RowDataPacket[]>(
      'SELECT id FROM loan_products WHERE is_group = 1 AND is_active = 1 ORDER BY id LIMIT 1',
    );
    if (!product) throw new HttpError(409, 'There is no group loan product. Run "npm run db:setup" on the server');

    return insertLoan(connection, {
      borrowerId,
      branchId: group!.branch_id,
      groupId,
      productId: product.id,
      officerId: group!.loan_officer_id,
      createdBy: user.id,
      terms,
    });
  });

  res.status(201).json({ loan: { id: loanId, loanNumber: loanNumber(loanId) } });
});
