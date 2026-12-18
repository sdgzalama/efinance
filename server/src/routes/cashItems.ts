// Expenses and other income. Both work the same way, so they share this file; `kind` says which.
// Every route needs a signed-in staff member.
//
//   GET  /api/cash-items?kind=expense&view=done&branchId&from&to&search   the list
//        view: done | requested | rejected | cancelled
//   POST /api/cash-items                  record one
//   POST /api/cash-items/12/approve       an expense that staff asked for
//   POST /api/cash-items/12/reject        … (needs a reason)
//   POST /api/cash-items/12/cancel        it was a mistake (needs a reason)
//
// Who enters an expense decides what happens: someone who may approve
// expenses has it counted at once, anyone else's waits for approval first. Income always counts at once.

import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import { can, guardBranch, requireAuth, requirePermission, signedInUser } from '../auth.js';
import { db, withTransaction } from '../db.js';
import { accountOfType, cancelEntry, moneyAccount, postEntry } from '../ledger.js';
import { listFilter, MAX_ROWS, staffName } from '../lists.js';
import { round } from '../loanAccount.js';
import { HttpError, idParam, oneOf, optionalText, pastDate, requiredAmount, requiredId, requiredText } from '../validate.js';

export const cashItemsRouter = Router();
cashItemsRouter.use(requireAuth);
cashItemsRouter.param('id', guardBranch('cash_items'));

const KINDS = ['expense', 'income'] as const;
const VIEWS = {
  done: "c.status = 'done' AND c.cancelled_at IS NULL",
  requested: "c.status = 'requested'",
  rejected: "c.status = 'rejected'",
  cancelled: 'c.cancelled_at IS NOT NULL',
};

const FROM = `
    FROM cash_items c
    JOIN accounts a ON a.id = c.account_id
    JOIN accounts m ON m.id = c.money_account_id`;

cashItemsRouter.get('/', requirePermission('finance.view'), async (req, res) => {
  const kind = oneOf(req.query.kind, 'expenses or incomes', KINDS);
  const view = oneOf(req.query.view ?? 'done', 'the list', Object.keys(VIEWS) as (keyof typeof VIEWS)[]);
  const { where, params } = listFilter(req.query, {
    branch: 'c.branch_id',
    date: 'c.happened_on',
    search: ['a.name', 'c.person', 'c.reference', 'c.notes'],
  });
  where.push('c.kind = ?', VIEWS[view]);
  params.push(kind);

  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT c.id, c.happened_on, c.amount, c.person, c.reference, c.notes, c.status, c.reject_reason, c.created_at,
            c.cancelled_at, c.cancel_reason, a.name AS account, m.name AS money_account,
            ${staffName('u')} AS created_by, ${staffName('d')} AS decided_by, ${staffName('x')} AS cancelled_by
       ${FROM}
       JOIN users u ON u.id = c.created_by
       LEFT JOIN users d ON d.id = c.decided_by
       LEFT JOIN users x ON x.id = c.cancelled_by
      WHERE ${where.join(' AND ')}
      ORDER BY c.happened_on DESC, c.id DESC LIMIT ${MAX_ROWS}`,
    params,
  );
  const [[total]] = await db.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count, COALESCE(SUM(c.amount), 0) AS amount ${FROM} WHERE ${where.join(' AND ')}`,
    params,
  );
  res.json({
    items: rows.map((row) => ({
      id: row.id,
      date: row.happened_on,
      account: row.account,
      moneyAccount: row.money_account,
      amount: row.amount,
      person: row.person,
      reference: row.reference,
      notes: row.notes,
      status: row.status,
      createdBy: row.created_by,
      createdAt: row.created_at,
      decidedBy: row.decided_by,
      rejectReason: row.reject_reason,
      cancelledOn: row.cancelled_at,
      cancelledBy: row.cancelled_by,
      cancelReason: row.cancel_reason,
    })),
    total: { count: total!.count, amount: round(total!.amount) },
  });
});

type Item = {
  id: number;
  branch_id: number;
  kind: 'expense' | 'income';
  account_id: number;
  money_account_id: number;
  happened_on: string;
  amount: number;
  person: string | null;
  notes: string | null;
  status: string;
  cancelled_at: string | null;
};

// Writes it in the books. An expense takes money out of the cash account; income puts it in.
async function book(connection: PoolConnection, item: Item, accountName: string, userId: number) {
  const spent = item.kind === 'expense';
  await postEntry(connection, {
    kind: item.kind,
    sourceId: item.id,
    branchId: item.branch_id,
    date: item.happened_on,
    title: accountName,
    description: [item.person, item.notes].filter(Boolean).join(' · '),
    userId,
    lines: [
      { account: spent ? item.account_id : item.money_account_id, debit: item.amount },
      { account: spent ? item.money_account_id : item.account_id, credit: item.amount },
    ],
  });
}

cashItemsRouter.post('/', requirePermission('finance.record'), async (req, res) => {
  const user = signedInUser(res);
  const kind = oneOf(req.body?.kind, 'expense or income', KINDS);
  const word = kind === 'expense' ? 'Expense' : 'Income';
  const branchId = requiredId(req.body?.branchId, 'the branch');
  const accountId = requiredId(req.body?.accountId, `the ${word.toLowerCase()} name`);
  const moneyAccountId = requiredId(req.body?.moneyAccountId, 'the payment mode');
  const item = {
    branch_id: branchId,
    kind,
    account_id: accountId,
    money_account_id: moneyAccountId,
    happened_on: pastDate(req.body?.date, `${word} Date`),
    amount: requiredAmount(req.body?.amount, 'the amount'),
    person: optionalText(req.body?.person, kind === 'expense' ? 'Paid to' : 'Received from', 150),
    reference: optionalText(req.body?.reference, 'Reference', 100),
    notes: optionalText(req.body?.notes, 'Notes', 500),
    status: kind === 'income' || can(user, 'expenses.approve') ? 'done' : 'requested',
    created_by: user.id,
  };

  const id = await withTransaction(async (connection) => {
    const account = await accountOfType(connection, accountId, kind, `the ${word.toLowerCase()} name`);
    await moneyAccount(connection, moneyAccountId);
    const [[branch]] = await connection.query<RowDataPacket[]>('SELECT id FROM branches WHERE id = ?', [branchId]);
    if (!branch) throw new HttpError(400, 'Choose the branch');
    const [result] = await connection.query<ResultSetHeader>('INSERT INTO cash_items SET ?', [item]);
    if (item.status === 'done') {
      await book(connection, { ...item, id: result.insertId, cancelled_at: null }, account.name, user.id);
    }
    return result.insertId;
  });
  res.status(201).json({ id, status: item.status });
});

// Reads one and locks it until the change is saved, so two people can't decide on it together.
async function lockItem(connection: PoolConnection, id: number): Promise<Item> {
  const [[item]] = await connection.query<(Item & RowDataPacket)[]>('SELECT * FROM cash_items WHERE id = ? FOR UPDATE', [id]);
  if (!item) throw new HttpError(404, 'Not found');
  return item;
}

cashItemsRouter.post('/:id/approve', requirePermission('expenses.approve'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  await withTransaction(async (connection) => {
    const item = await lockItem(connection, id);
    if (item.status !== 'requested') throw new HttpError(409, 'This expense was already decided on');
    await connection.query("UPDATE cash_items SET status = 'done', decided_by = ?, decided_at = NOW() WHERE id = ?", [
      user.id,
      id,
    ]);
    const [[account]] = await connection.query<RowDataPacket[]>('SELECT name FROM accounts WHERE id = ?', [item.account_id]);
    await book(connection, item, account!.name, user.id);
  });
  res.json({ ok: true });
});

cashItemsRouter.post('/:id/reject', requirePermission('expenses.approve'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const reason = requiredText(req.body?.reason, 'the reason', 500);
  await withTransaction(async (connection) => {
    const item = await lockItem(connection, id);
    if (item.status !== 'requested') throw new HttpError(409, 'This expense was already decided on');
    await connection.query(
      "UPDATE cash_items SET status = 'rejected', decided_by = ?, decided_at = NOW(), reject_reason = ? WHERE id = ?",
      [user.id, reason, id],
    );
  });
  res.json({ ok: true });
});

cashItemsRouter.post('/:id/cancel', requirePermission('finance.cancel'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const reason = requiredText(req.body?.reason, 'the reason', 500);
  await withTransaction(async (connection) => {
    const item = await lockItem(connection, id);
    if (item.status !== 'done') throw new HttpError(409, 'Only a recorded one can be cancelled');
    if (item.cancelled_at !== null) throw new HttpError(409, 'This is already cancelled');
    await connection.query('UPDATE cash_items SET cancelled_at = NOW(), cancelled_by = ?, cancel_reason = ? WHERE id = ?', [
      user.id,
      reason,
      id,
    ]);
    await cancelEntry(connection, item.kind, id, user.id, reason);
  });
  res.json({ ok: true });
});
