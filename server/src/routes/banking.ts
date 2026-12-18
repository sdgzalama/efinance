// "Banking": the business's own money moving about. Every route needs a signed-in staff member.
//
//   GET  /api/banking?branchId&from&to&search&cancelled=1    the list
//   POST /api/banking                                        move money
//   POST /api/banking/12/cancel                              it was a mistake (needs a reason)
//
// kind 'transfer':    between two of our accounts, e.g. cash taken to the bank. Any staff.
// kind 'branch':      money sent to another branch. Admins.
// kind 'capital_in':  the owners put money in, or the money there was on the first day. Admins.
// kind 'capital_out': the owners took money out. Admins.

import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import { can, guardBranch, requireAuth, requirePermission, signedInUser } from '../auth.js';
import { db, withTransaction } from '../db.js';
import { cancelEntry, moneyAccount, postEntry } from '../ledger.js';
import { listFilter, MAX_ROWS, staffName } from '../lists.js';
import { HttpError, idParam, oneOf, optionalText, pastDate, requiredAmount, requiredId, requiredText } from '../validate.js';

export const bankingRouter = Router();
bankingRouter.use(requireAuth);
bankingRouter.param('id', guardBranch('money_transfers'));

const KINDS = ['transfer', 'branch', 'capital_in', 'capital_out'] as const;

bankingRouter.get('/', requirePermission('books.view'), async (req, res) => {
  const { where, params } = listFilter(req.query, {
    branch: 't.branch_id',
    date: 't.moved_on',
    search: ['t.reference', 't.notes', 'f.name', 'a.name'],
  });
  // Money sent to this branch by another one is in its list too.
  where[0] = '(t.branch_id = ? OR t.to_branch_id = ?)';
  params.unshift(params[0]);
  where.push(req.query.cancelled === '1' ? 't.cancelled_at IS NOT NULL' : 't.cancelled_at IS NULL');

  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT t.id, t.kind, t.moved_on, t.amount, t.reference, t.notes, t.created_at, t.cancelled_at, t.cancel_reason,
            f.name AS from_account, a.name AS to_account, b.name AS branch_name, tb.name AS to_branch_name,
            ${staffName('u')} AS created_by, ${staffName('x')} AS cancelled_by
       FROM money_transfers t
       JOIN branches b ON b.id = t.branch_id
       LEFT JOIN branches tb ON tb.id = t.to_branch_id
       LEFT JOIN accounts f ON f.id = t.from_account_id
       LEFT JOIN accounts a ON a.id = t.to_account_id
       JOIN users u ON u.id = t.created_by
       LEFT JOIN users x ON x.id = t.cancelled_by
      WHERE ${where.join(' AND ')}
      ORDER BY t.moved_on DESC, t.id DESC LIMIT ${MAX_ROWS}`,
    params,
  );
  res.json({
    transfers: rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      date: row.moved_on,
      amount: row.amount,
      // "Cash in Hand" → "Bank Account"; with the branch when two branches are involved.
      from: row.from_account ?? 'Capital',
      to: row.to_account ?? 'Capital',
      fromBranch: row.kind === 'branch' ? row.branch_name : null,
      toBranch: row.to_branch_name,
      reference: row.reference,
      notes: row.notes,
      createdBy: row.created_by,
      createdAt: row.created_at,
      cancelledOn: row.cancelled_at,
      cancelledBy: row.cancelled_by,
      cancelReason: row.cancel_reason,
    })),
  });
});

export type Movement = {
  kind: (typeof KINDS)[number];
  branchId: number;
  toBranchId: number | null; // only for 'branch'
  fromId: number | null; // the account it leaves; null = capital put in
  toId: number | null; // the account it goes to; null = capital taken out
  amount: number;
  date: string;
  reference: string | null;
  notes: string | null;
  userId: number;
};

// Records a movement of money and writes it in the books. Deposit requests use it too (funds.ts).
export async function moveMoney(connection: PoolConnection, movement: Movement): Promise<number> {
  const { kind, branchId, toBranchId, fromId, toId, amount, date, reference, notes, userId } = movement;
  const from = fromId === null ? null : await moneyAccount(connection, fromId);
  const to = toId === null ? null : await moneyAccount(connection, toId);
  const [branches] = await connection.query<RowDataPacket[]>('SELECT id, name FROM branches WHERE id IN (?)', [
    [branchId, toBranchId ?? branchId],
  ]);
  const branchName = (wanted: number) => {
    const branch = branches.find((item) => item.id === wanted);
    if (!branch) throw new HttpError(400, 'Choose the branch');
    return branch.name as string;
  };
  const [result] = await connection.query<ResultSetHeader>('INSERT INTO money_transfers SET ?', [
    {
      branch_id: branchId,
      kind,
      moved_on: date,
      amount,
      from_account_id: fromId,
      to_account_id: toId,
      to_branch_id: toBranchId,
      reference,
      notes,
      created_by: userId,
    },
  ]);
  const entry = {
    kind: 'banking' as const,
    sourceId: result.insertId,
    branchId,
    date,
    description: [reference, notes].filter(Boolean).join(' · '),
    userId,
  };
  if (kind === 'branch') {
    // Two entries, one in each branch's books. "Between Branches" holds the two ends together:
    // over all branches it always adds up to zero.
    await postEntry(connection, {
      ...entry,
      title: `Money sent to ${branchName(toBranchId!)}`,
      lines: [
        { account: 'interbranch', debit: amount },
        { account: fromId!, credit: amount },
      ],
    });
    await postEntry(connection, {
      ...entry,
      branchId: toBranchId!,
      title: `Money from ${branchName(branchId)}`,
      lines: [
        { account: toId!, debit: amount },
        { account: 'interbranch', credit: amount },
      ],
    });
  } else {
    branchName(branchId); // checks that the branch exists
    const title =
      kind === 'transfer'
        ? `${from!.name} to ${to!.name}`
        : kind === 'capital_in'
          ? `Capital put in ${to!.name}`
          : `Capital taken from ${from!.name}`;
    await postEntry(connection, {
      ...entry,
      title,
      lines: [
        { account: toId ?? 'capital', debit: amount },
        { account: fromId ?? 'capital', credit: amount },
      ],
    });
  }
  return result.insertId;
}

bankingRouter.post('/', requirePermission('banking.transfer', 'banking.capital'), async (req, res) => {
  const user = signedInUser(res);
  const kind = oneOf(req.body?.kind, 'what happened', KINDS);
  if (!can(user, kind === 'transfer' ? 'banking.transfer' : 'banking.capital')) {
    throw new HttpError(403, "You don't have permission to do this");
  }
  const branchId = requiredId(req.body?.branchId, 'the branch');
  const movedOn = pastDate(req.body?.date, 'The date');
  const amount = requiredAmount(req.body?.amount, 'the amount');
  const reference = optionalText(req.body?.reference, 'Reference', 100);
  const notes = optionalText(req.body?.notes, 'Notes', 500);
  const fromId = kind === 'capital_in' ? null : requiredId(req.body?.fromAccountId, 'where the money came from');
  const toId = kind === 'capital_out' ? null : requiredId(req.body?.toAccountId, 'where the money went');
  const toBranchId = kind === 'branch' ? requiredId(req.body?.toBranchId, 'the branch that gets the money') : null;
  if (kind === 'transfer' && fromId === toId) throw new HttpError(400, 'Choose two different accounts');
  if (toBranchId === branchId) throw new HttpError(400, 'Choose another branch');

  const id = await withTransaction((connection) =>
    moveMoney(connection, {
      kind,
      branchId,
      toBranchId,
      fromId,
      toId,
      amount,
      date: movedOn,
      reference,
      notes,
      userId: user.id,
    }),
  );
  res.status(201).json({ id });
});

bankingRouter.post('/:id/cancel', requirePermission('books.change'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const reason = requiredText(req.body?.reason, 'the reason', 500);
  await withTransaction(async (connection) => {
    const [changed] = await connection.query<ResultSetHeader>(
      `UPDATE money_transfers SET cancelled_at = NOW(), cancelled_by = ?, cancel_reason = ?
        WHERE id = ? AND cancelled_at IS NULL`,
      [user.id, reason, id],
    );
    if (changed.affectedRows === 0) throw new HttpError(409, 'This is already cancelled');
    await cancelEntry(connection, 'banking', id, user.id, reason); // both entries of a 'branch' one
  });
  res.json({ ok: true });
});
