// Everything about borrowers: search/list, register (Add Borrower), profile, edit, guarantors,
// collaterals, payment method and delete. Every route needs a signed-in staff member.
//
//   GET    /api/borrowers?search=amos     list / search (name, phone, check number or client ID)
//   POST   /api/borrowers                 register a new borrower (Personal Info tab)
//   GET    /api/borrowers/16              profile: details, guarantors, collaterals, loans
//   PUT    /api/borrowers/16              update Personal Info
//   PUT    /api/borrowers/16/guarantors   replace the guarantors
//   PUT    /api/borrowers/16/collaterals  replace the collaterals
//   PUT    /api/borrowers/16/payment-method
//   PUT    /api/borrowers/16/group        Assign Group: { "groupId": 3 }, or null to leave the group
//   DELETE /api/borrowers/16              refused if the borrower has loans

import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { guardBranch, requireAuth, requirePermission, signedInUser } from '../auth.js';
import { db, likePattern, mysqlErrorCode, withTransaction } from '../db.js';
import {
  HttpError,
  idParam,
  oneOf,
  optionalAmount,
  optionalDate,
  optionalPhone,
  optionalText,
  requiredDate,
  requiredId,
  requiredText,
} from '../validate.js';
import { RUNNING_STATUSES } from './loans.js';

const GENDERS = ['Male', 'Female'] as const;
const PAYMENT_METHODS = ['Cash', 'Bank', 'Mobile Money'] as const;
const MAX_COLLATERALS = 20;

export const borrowersRouter = Router();
borrowersRouter.use(requireAuth);
borrowersRouter.param('id', guardBranch('borrowers'));

interface BorrowerRow extends RowDataPacket {
  id: number;
  branch_id: number;
  branch_name: string;
  group_id: number | null;
  group_name: string | null;
  full_name: string;
  gender: string;
  occupation: string;
  position: string | null;
  address1: string | null;
  address2: string | null;
  place_of_birth: string | null;
  date_of_birth: string | null;
  phone: string | null;
  check_number: string | null;
  id_type: string | null;
  id_number: string | null;
  registration_date: string;
  payment_method: string | null;
  bank_name: string | null;
  account_number: string | null;
  registered_by_name: string;
  active_loans: number;
}

// Client ID as shown on screen: 16 → "00000016".
export function clientId(id: number): string {
  return String(id).padStart(8, '0');
}

// Database row → what the app receives (camelCase names, as JavaScript likes them).
function toBorrower(row: BorrowerRow) {
  return {
    id: row.id,
    clientId: clientId(row.id),
    branchId: row.branch_id,
    branchName: row.branch_name,
    groupId: row.group_id,
    groupName: row.group_name,
    fullName: row.full_name,
    gender: row.gender,
    occupation: row.occupation,
    position: row.position,
    address1: row.address1,
    address2: row.address2,
    placeOfBirth: row.place_of_birth,
    dateOfBirth: row.date_of_birth,
    phone: row.phone,
    checkNumber: row.check_number,
    idType: row.id_type,
    idNumber: row.id_number,
    registrationDate: row.registration_date,
    paymentMethod: row.payment_method,
    bankName: row.bank_name,
    accountNumber: row.account_number,
    registeredBy: row.registered_by_name,
    activeLoans: Number(row.active_loans),
  };
}

// "Active Loan(s)": the borrower's loans that are neither finished nor turned down — waiting
// for approval, rejection or disbursal, or being repaid. The same loans as the profile's
// Active Loans tab.
const ACTIVE_LOANS = `(SELECT COUNT(*) FROM loans l
                        WHERE l.borrower_id = b.id AND l.status IN ('pending', 'reject_requested', 'approved', 'active'))`;

const BORROWER_SELECT = `
  SELECT b.*, br.name AS branch_name, g.name AS group_name,
         COALESCE(u.full_name, u.username) AS registered_by_name,
         ${ACTIVE_LOANS} AS active_loans
    FROM borrowers b
    JOIN branches br ON br.id = b.branch_id
    LEFT JOIN borrower_groups g ON g.id = b.group_id
    JOIN users u ON u.id = b.registered_by`;

async function loadBorrower(id: number) {
  const [rows] = await db.query<BorrowerRow[]>(`${BORROWER_SELECT} WHERE b.id = ?`, [id]);
  if (!rows[0]) throw new HttpError(404, 'Borrower not found');
  return toBorrower(rows[0]);
}

// The Personal Info tab, checked field by field. Used for both "Save details" and "Update details".
function readPersonalInfo(body: Record<string, unknown>) {
  const occupation = requiredText(body.occupation, 'occupation', 50);
  const today = new Date();
  const dateOfBirth = optionalDate(body.dateOfBirth, 'Date of birth');
  if (dateOfBirth && new Date(dateOfBirth) > today) throw new HttpError(400, 'Date of birth cannot be in the future');
  return {
    full_name: requiredText(body.fullName, 'full name', 150),
    gender: oneOf(body.gender, 'gender', GENDERS),
    occupation,
    position: optionalText(body.position, 'Position', 100),
    address1: optionalText(body.address1, 'Address 1', 255),
    address2: optionalText(body.address2, 'Address 2', 255),
    place_of_birth: optionalText(body.placeOfBirth, 'Place of birth', 100),
    date_of_birth: dateOfBirth,
    phone: optionalPhone(body.phone, 'Phone'),
    // Only government employees have a check number.
    check_number: occupation === 'Government' ? optionalText(body.checkNumber, 'Check number', 50) : null,
    id_type: optionalText(body.idType, 'ID type', 30),
    id_number: optionalText(body.idNumber, 'ID number', 50),
    registration_date: requiredDate(body.registrationDate, 'registration date'),
  };
}

// Turns "phone number already used" into a clear message instead of "server error".
export function explainDuplicate(error: unknown): never {
  if (mysqlErrorCode(error) === 'ER_DUP_ENTRY') {
    throw new HttpError(409, 'Another borrower already uses this phone number');
  }
  throw error;
}

// List / search, A→Z.
//   search: name, phone, check number or client ID ("00000016" or "16" finds client 16)
//   status: "active" = has active loans, "inactive" = has none, empty = everyone
borrowersRouter.get('/', requirePermission('borrowers.view'), async (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
  const status = req.query.status === 'active' || req.query.status === 'inactive' ? req.query.status : '';
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 500);

  const where: string[] = [];
  const params: unknown[] = [];
  if (search) {
    const like = likePattern(search);
    const idNumber = /^\d+$/.test(search) ? Number(search) : 0;
    where.push('(b.full_name LIKE ? OR b.phone LIKE ? OR b.check_number LIKE ? OR b.id = ?)');
    params.push(like, like, like, idNumber);
  }
  const { branchIds } = signedInUser(res);
  if (branchIds) {
    where.push('b.branch_id IN (?)'); // staff of some branches only find their own borrowers
    params.push([0, ...branchIds]);
  }
  if (status === 'active') where.push(`${ACTIVE_LOANS} > 0`);
  if (status === 'inactive') where.push(`${ACTIVE_LOANS} = 0`);
  params.push(limit);

  const [rows] = await db.query<BorrowerRow[]>(
    `${BORROWER_SELECT}
      ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY b.full_name
      LIMIT ?`,
    params,
  );
  res.json({ borrowers: rows.map(toBorrower) });
});

// Register a new borrower (Personal Info → "Save details").
borrowersRouter.post('/', requirePermission('borrowers.save'), async (req, res) => {
  const body = req.body ?? {};
  const info = readPersonalInfo(body);
  const branchId = Number.isInteger(body.branchId) ? Number(body.branchId) : 0;
  const [branches] = await db.query<RowDataPacket[]>('SELECT id FROM branches WHERE id = ?', [branchId]);
  if (!branches[0]) throw new HttpError(400, 'Choose a branch');

  try {
    const [result] = await db.query<ResultSetHeader>('INSERT INTO borrowers SET ?', [
      { ...info, branch_id: branchId, registered_by: signedInUser(res).id },
    ]);
    res.status(201).json({ borrower: await loadBorrower(result.insertId) });
  } catch (error) {
    explainDuplicate(error);
  }
});

// The profile: details plus everything linked to the borrower.
borrowersRouter.get('/:id', requirePermission('borrowers.view'), async (req, res) => {
  const id = idParam(req.params.id);
  const borrower = await loadBorrower(id);

  const [guarantors] = await db.query<RowDataPacket[]>(
    'SELECT slot, full_name, address, phone, relationship FROM guarantors WHERE borrower_id = ? ORDER BY slot',
    [id],
  );
  const [collaterals] = await db.query<RowDataPacket[]>(
    'SELECT item_name, value FROM collaterals WHERE borrower_id = ? ORDER BY id',
    [id],
  );
  // Each loan with how much has been paid; outstanding = everything owed − paid.
  // Cancelled repayments don't count.
  const [loans] = await db.query<RowDataPacket[]>(
    `SELECT l.id, p.name AS loan_type, l.interest_rate, l.principal, l.interest, l.fees, l.penalty,
            l.installments, l.status,
            l.released_on, l.end_date, COALESCE(SUM(r.amount), 0) AS paid
       FROM loans l
       JOIN loan_products p ON p.id = l.product_id
       LEFT JOIN repayments r ON r.loan_id = l.id AND r.cancelled_at IS NULL
      WHERE l.borrower_id = ?
      GROUP BY l.id
      ORDER BY l.id DESC`,
    [id],
  );

  res.json({
    borrower,
    guarantors: guarantors.map((g) => ({
      slot: g.slot,
      fullName: g.full_name,
      address: g.address,
      phone: g.phone,
      relationship: g.relationship,
    })),
    collaterals: collaterals.map((c) => ({ itemName: c.item_name, value: c.value })),
    loans: loans.map((l) => {
      const owed = l.principal + l.interest + l.fees + l.penalty;
      return {
        id: l.id,
        loanType: l.loan_type,
        interestRate: l.interest_rate,
        principal: l.principal,
        interest: l.interest,
        fees: l.fees,
        penalty: l.penalty,
        paid: l.paid,
        outstanding: Math.round((owed - l.paid) * 100) / 100,
        installments: l.installments,
        status: l.status,
        releasedOn: l.released_on,
        endDate: l.end_date,
      };
    }),
  });
});

// Update Personal Info ("Update details").
borrowersRouter.put('/:id', requirePermission('borrowers.save'), async (req, res) => {
  const id = idParam(req.params.id);
  const info = readPersonalInfo(req.body ?? {});
  try {
    const [result] = await db.query<ResultSetHeader>('UPDATE borrowers SET ? WHERE id = ?', [info, id]);
    if (result.affectedRows === 0) throw new HttpError(404, 'Borrower not found');
  } catch (error) {
    explainDuplicate(error);
  }
  res.json({ borrower: await loadBorrower(id) });
});

// Guarantors tab: Guarantor 1 is required, Guarantor 2 is optional.
// Old guarantors are removed and the new ones saved in one transaction (all or nothing).
borrowersRouter.put('/:id/guarantors', requirePermission('borrowers.save'), async (req, res) => {
  const id = idParam(req.params.id);
  await loadBorrower(id); // 404 if the borrower doesn't exist
  const list: unknown[] = Array.isArray(req.body?.guarantors) ? req.body.guarantors : [];

  const guarantors = [0, 1].flatMap((index) => {
    const item = (list[index] ?? {}) as Record<string, unknown>;
    const label = `Guarantor ${index + 1}`;
    if (index === 1 && !optionalText(item.fullName, `${label} name`, 150)) return []; // Guarantor 2 left empty
    return [
      {
        borrower_id: id,
        slot: index + 1,
        full_name: requiredText(item.fullName, `${label}'s full name`, 150),
        address: optionalText(item.address, `${label} address`, 255),
        phone: optionalPhone(item.phone, `${label} phone`),
        relationship: optionalText(item.relationship, `${label} relationship`, 50),
      },
    ];
  });

  await withTransaction(async (connection) => {
    await connection.query('DELETE FROM guarantors WHERE borrower_id = ?', [id]);
    for (const guarantor of guarantors) await connection.query('INSERT INTO guarantors SET ?', [guarantor]);
  });
  res.json({ ok: true });
});

// Collaterals tab: a list of items with optional values. Rows left completely empty are ignored.
borrowersRouter.put('/:id/collaterals', requirePermission('borrowers.save'), async (req, res) => {
  const id = idParam(req.params.id);
  await loadBorrower(id);
  const list: unknown[] = Array.isArray(req.body?.collaterals) ? req.body.collaterals : [];
  if (list.length > MAX_COLLATERALS) throw new HttpError(400, `At most ${MAX_COLLATERALS} collaterals`);

  const collaterals = list.flatMap((raw, index) => {
    const item = (raw ?? {}) as Record<string, unknown>;
    const label = `Collateral ${index + 1}`;
    const value = optionalAmount(item.value, `${label} value`);
    const name = optionalText(item.itemName, `${label} item name`, 150);
    if (!name && value === null) return []; // empty row
    if (!name) throw new HttpError(400, `Enter the item name for ${label}`);
    return [{ borrower_id: id, item_name: name, value }];
  });

  await withTransaction(async (connection) => {
    await connection.query('DELETE FROM collaterals WHERE borrower_id = ?', [id]);
    for (const collateral of collaterals) await connection.query('INSERT INTO collaterals SET ?', [collateral]);
  });
  res.json({ ok: true });
});

// Payment Method tab.
borrowersRouter.put('/:id/payment-method', requirePermission('borrowers.save'), async (req, res) => {
  const id = idParam(req.params.id);
  const body = req.body ?? {};
  const [result] = await db.query<ResultSetHeader>(
    'UPDATE borrowers SET payment_method = ?, bank_name = ?, account_number = ? WHERE id = ?',
    [
      oneOf(body.paymentMethod, 'a payment method', PAYMENT_METHODS),
      optionalText(body.bankName, 'Bank name', 100),
      optionalText(body.accountNumber, 'Account number', 50),
      id,
    ],
  );
  if (result.affectedRows === 0) throw new HttpError(404, 'Borrower not found');
  res.json({ borrower: await loadBorrower(id) });
});

// Assign Group: puts the borrower in a group, moves them to another one, or (null) takes them out.
// Not while they still have a running loan in their current group: the group answers for it.
borrowersRouter.put('/:id/group', requirePermission('borrowers.save'), async (req, res) => {
  const id = idParam(req.params.id);
  const groupId = req.body?.groupId === null ? null : requiredId(req.body?.groupId, 'the group');

  await withTransaction(async (connection) => {
    // Always the group first, then the borrower (groups.ts does the same), so two people saving
    // at the same moment wait for each other instead of getting stuck.
    let group: RowDataPacket | undefined;
    if (groupId !== null) {
      [[group]] = await connection.query<RowDataPacket[]>(
        'SELECT branch_id FROM borrower_groups WHERE id = ? FOR UPDATE',
        [groupId],
      );
      if (!group) throw new HttpError(404, 'Group not found');
    }
    const [[borrower]] = await connection.query<RowDataPacket[]>(
      'SELECT branch_id, group_id FROM borrowers WHERE id = ? FOR UPDATE',
      [id],
    );
    if (!borrower) throw new HttpError(404, 'Borrower not found');
    if (borrower.group_id === groupId) return; // nothing changes
    if (group && group.branch_id !== borrower.branch_id) {
      throw new HttpError(409, 'This group belongs to another branch');
    }
    if (borrower.group_id !== null) {
      const [[loan]] = await connection.query<RowDataPacket[]>(
        'SELECT id FROM loans WHERE borrower_id = ? AND group_id = ? AND status IN (?) LIMIT 1',
        [id, borrower.group_id, RUNNING_STATUSES],
      );
      if (loan) throw new HttpError(409, "This borrower still has a loan in their group, so they can't leave it yet");
    }
    await connection.query('UPDATE borrowers SET group_id = ? WHERE id = ?', [groupId, id]);
  });
  res.json({ borrower: await loadBorrower(id) });
});

// Delete. Guarantors and collaterals go with the borrower; a borrower with loans
// is refused by the database itself (foreign key), so the money history is never lost.
borrowersRouter.delete('/:id', requirePermission('borrowers.delete'), async (req, res) => {
  const id = idParam(req.params.id);
  try {
    const [result] = await db.query<ResultSetHeader>('DELETE FROM borrowers WHERE id = ?', [id]);
    if (result.affectedRows === 0) throw new HttpError(404, 'Borrower not found');
  } catch (error) {
    if (mysqlErrorCode(error) === 'ER_ROW_IS_REFERENCED_2') {
      throw new HttpError(409, "This borrower has loans, so they can't be deleted");
    }
    throw error;
  }
  res.json({ ok: true });
});
