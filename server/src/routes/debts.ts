// Debtors (people who owe the business, apart from loans) and creditors (people the business
// owes). Both work the same way, so they share this file; `kind` says which.
// Every route needs a signed-in staff member.
//
//   GET  /api/debts?kind=debtor&view=open&branchId&from&to&search   view: open | closed | cancelled
//   GET  /api/debts/12                          one, with its payments
//   POST /api/debts                             a new debt
//   POST /api/debts/12/cancel                   it was a mistake (no payments left on it)
//   POST /api/debts/12/payments                 a payment: from the debtor, or to the creditor
//   POST /api/debts/12/payments/34/cancel       that payment was a mistake
//
// In the books:
//   debtor    the debt    debit Debtors            credit cash, or the income not received yet
//             a payment   debit cash               credit Debtors
//   creditor  the debt    debit cash, or an expense   credit Creditors
//             a payment   debit Creditors          credit cash

import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import { guardBranch, requireAuth, requirePermission, signedInUser } from '../auth.js';
import { db, withTransaction } from '../db.js';
import { cancelEntry, moneyAccount, postEntry } from '../ledger.js';
import { listFilter, MAX_ROWS, staffName, tzs } from '../lists.js';
import { cents, round } from '../loanAccount.js';
import {
  HttpError,
  idParam,
  oneOf,
  optionalPhone,
  optionalText,
  pastDate,
  requiredAmount,
  requiredId,
  requiredText,
} from '../validate.js';

export const debtsRouter = Router();
debtsRouter.use(requireAuth);
debtsRouter.param('id', guardBranch('debts'));

const KINDS = ['debtor', 'creditor'] as const;
type Kind = (typeof KINDS)[number];

// What was paid on a debt so far, as a column of the queries below.
const PAID = '(SELECT COALESCE(SUM(p.amount), 0) FROM debt_payments p WHERE p.debt_id = d.id AND p.cancelled_at IS NULL)';

const VIEWS = {
  open: `d.cancelled_at IS NULL AND d.amount > ${PAID}`,
  closed: `d.cancelled_at IS NULL AND d.amount = ${PAID}`,
  cancelled: 'd.cancelled_at IS NOT NULL',
};

const SELECT = `
  SELECT d.id, d.kind, d.branch_id, d.name, d.phone, d.started_on, d.amount, d.notes, d.created_at, d.cancelled_at,
         d.cancel_reason, ${PAID} AS paid, a.name AS account, a.is_money, br.name AS branch_name,
         ${staffName('u')} AS created_by, ${staffName('x')} AS cancelled_by
    FROM debts d
    JOIN accounts a ON a.id = d.account_id
    JOIN branches br ON br.id = d.branch_id
    JOIN users u ON u.id = d.created_by
    LEFT JOIN users x ON x.id = d.cancelled_by`;

const toDebt = (row: RowDataPacket) => ({
  id: row.id,
  kind: row.kind,
  name: row.name,
  phone: row.phone,
  date: row.started_on,
  amount: row.amount,
  paid: row.paid,
  balance: round(row.amount - row.paid),
  account: row.account,
  inCash: row.is_money === 1, // money changed hands; otherwise it was income or an expense on credit
  notes: row.notes,
  branchName: row.branch_name,
  createdBy: row.created_by,
  createdAt: row.created_at,
  cancelledOn: row.cancelled_at,
  cancelledBy: row.cancelled_by,
  cancelReason: row.cancel_reason,
});

debtsRouter.get('/', requirePermission('finance.view'), async (req, res) => {
  const kind = oneOf(req.query.kind, 'debtors or creditors', KINDS);
  const view = oneOf(req.query.view ?? 'open', 'the list', Object.keys(VIEWS) as (keyof typeof VIEWS)[]);
  const { where, params } = listFilter(req.query, {
    branch: 'd.branch_id',
    date: 'd.started_on',
    search: ['d.name', 'd.phone', 'd.notes'],
  });
  where.push('d.kind = ?', VIEWS[view]);
  params.push(kind);

  const [rows] = await db.query<RowDataPacket[]>(
    `${SELECT} WHERE ${where.join(' AND ')} ORDER BY d.started_on DESC, d.id DESC LIMIT ${MAX_ROWS}`,
    params,
  );
  const [[total]] = await db.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count, COALESCE(SUM(d.amount), 0) AS amount, COALESCE(SUM(${PAID}), 0) AS paid
       FROM debts d WHERE ${where.join(' AND ')}`,
    params,
  );
  res.json({
    debts: rows.map(toDebt),
    total: {
      count: total!.count,
      amount: round(total!.amount),
      paid: round(total!.paid),
      balance: round(total!.amount - total!.paid),
    },
  });
});

debtsRouter.get('/:id', requirePermission('finance.view'), async (req, res) => {
  const id = idParam(req.params.id);
  const [[row]] = await db.query<RowDataPacket[]>(`${SELECT} WHERE d.id = ?`, [id]);
  if (!row) throw new HttpError(404, 'Not found');
  const [payments] = await db.query<RowDataPacket[]>(
    `SELECT p.id, p.paid_on, p.amount, p.reference, p.created_at, p.cancelled_at, p.cancel_reason, a.name AS account,
            ${staffName('u')} AS received_by
       FROM debt_payments p JOIN accounts a ON a.id = p.account_id JOIN users u ON u.id = p.created_by
      WHERE p.debt_id = ? ORDER BY p.paid_on DESC, p.id DESC`,
    [id],
  );
  res.json({
    debt: toDebt(row),
    payments: payments.map((payment) => ({
      id: payment.id,
      date: payment.paid_on,
      amount: payment.amount,
      paymentMode: payment.account,
      reference: payment.reference,
      receivedBy: payment.received_by,
      recordedAt: payment.created_at,
      cancelled: payment.cancelled_at !== null,
      cancelReason: payment.cancel_reason,
    })),
  });
});

debtsRouter.post('/', requirePermission('finance.record'), async (req, res) => {
  const user = signedInUser(res);
  const kind = oneOf(req.body?.kind, 'debtor or creditor', KINDS);
  const word = kind === 'debtor' ? 'Debtor' : 'Creditor';
  const accountId = requiredId(req.body?.accountId, 'where it came from');
  const debt = {
    branch_id: requiredId(req.body?.branchId, 'the branch'),
    kind,
    name: requiredText(req.body?.name, `${word} Name`, 150),
    phone: optionalPhone(req.body?.phone, `${word} Phone`),
    started_on: pastDate(req.body?.date, 'The date'),
    amount: requiredAmount(req.body?.amount, 'the amount'),
    account_id: accountId,
    notes: optionalText(req.body?.notes, 'Notes', 500),
    created_by: user.id,
  };

  const id = await withTransaction(async (connection) => {
    const [[account]] = await connection.query<RowDataPacket[]>(
      'SELECT id FROM accounts WHERE id = ? AND is_active = 1 AND (is_money = 1 OR type = ?)',
      [accountId, kind === 'debtor' ? 'income' : 'expense'],
    );
    if (!account) throw new HttpError(400, 'Choose where it came from');
    const [[branch]] = await connection.query<RowDataPacket[]>('SELECT id FROM branches WHERE id = ?', [debt.branch_id]);
    if (!branch) throw new HttpError(400, 'Choose the branch');
    const [result] = await connection.query<ResultSetHeader>('INSERT INTO debts SET ?', [debt]);
    await postEntry(connection, {
      kind,
      sourceId: result.insertId,
      branchId: debt.branch_id,
      date: debt.started_on,
      title: `${word}: ${debt.name}`,
      description: debt.notes,
      userId: user.id,
      lines:
        kind === 'debtor'
          ? [
              { account: 'debtors', debit: debt.amount },
              { account: accountId, credit: debt.amount },
            ]
          : [
              { account: accountId, debit: debt.amount },
              { account: 'creditors', credit: debt.amount },
            ],
    });
    return result.insertId;
  });
  res.status(201).json({ id });
});

type DebtRow = RowDataPacket & {
  id: number;
  branch_id: number;
  kind: Kind;
  name: string;
  started_on: string;
  amount: number;
  cancelled_at: string | null;
};

// Reads a debt and locks it until the change is saved, so two payments at the same moment can't
// together be more than what is owed. Also gives what is still owed on it.
async function lockDebt(connection: PoolConnection, id: number) {
  const [[debt]] = await connection.query<DebtRow[]>('SELECT * FROM debts WHERE id = ? FOR UPDATE', [id]);
  if (!debt) throw new HttpError(404, 'Not found');
  if (debt.cancelled_at !== null) throw new HttpError(409, 'This is already cancelled');
  const [[sum]] = await connection.query<RowDataPacket[]>(
    'SELECT COALESCE(SUM(amount), 0) AS paid FROM debt_payments WHERE debt_id = ? AND cancelled_at IS NULL',
    [id],
  );
  return { debt, paid: sum!.paid as number, balance: round(debt.amount - sum!.paid) };
}

debtsRouter.post('/:id/cancel', requirePermission('finance.cancel'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const reason = requiredText(req.body?.reason, 'the reason', 500);
  await withTransaction(async (connection) => {
    const { debt, paid } = await lockDebt(connection, id);
    if (cents(paid) > 0) throw new HttpError(409, 'This already has payments. Cancel those first');
    await connection.query('UPDATE debts SET cancelled_at = NOW(), cancelled_by = ?, cancel_reason = ? WHERE id = ?', [
      user.id,
      reason,
      id,
    ]);
    await cancelEntry(connection, debt.kind, id, user.id, reason);
  });
  res.json({ ok: true });
});

debtsRouter.post('/:id/payments', requirePermission('finance.record'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const paidOn = pastDate(req.body?.date, 'The payment date');
  const amount = requiredAmount(req.body?.amount, 'the amount');
  const accountId = requiredId(req.body?.accountId, 'the payment mode');
  const reference = optionalText(req.body?.reference, 'Payment Reference', 100);

  const result = await withTransaction(async (connection) => {
    const { debt, balance } = await lockDebt(connection, id);
    if (cents(balance) === 0) throw new HttpError(409, 'Nothing is owed any more');
    if (cents(amount) > cents(balance)) throw new HttpError(400, `Payment must be at most ${tzs(balance)}`);
    if (paidOn < debt.started_on) throw new HttpError(400, 'The payment date is before the debt began');
    await moneyAccount(connection, accountId);

    const [payment] = await connection.query<ResultSetHeader>('INSERT INTO debt_payments SET ?', [
      { debt_id: id, paid_on: paidOn, amount, account_id: accountId, reference, created_by: user.id },
    ]);
    const received = debt.kind === 'debtor';
    await postEntry(connection, {
      kind: received ? 'debtor_payment' : 'creditor_payment',
      sourceId: payment.insertId,
      branchId: debt.branch_id,
      date: paidOn,
      title: received ? `Payment from debtor ${debt.name}` : `Payment to creditor ${debt.name}`,
      description: reference,
      userId: user.id,
      lines: received
        ? [
            { account: accountId, debit: amount },
            { account: 'debtors', credit: amount },
          ]
        : [
            { account: 'creditors', debit: amount },
            { account: accountId, credit: amount },
          ],
    });
    return { id: payment.insertId, balance: round(balance - amount) };
  });
  res.status(201).json(result);
});

debtsRouter.post('/:id/payments/:paymentId/cancel', requirePermission('finance.cancel'), async (req, res) => {
  const id = idParam(req.params.id);
  const paymentId = idParam(req.params.paymentId);
  const user = signedInUser(res);
  const reason = requiredText(req.body?.reason, 'the reason', 500);
  await withTransaction(async (connection) => {
    const { debt } = await lockDebt(connection, id);
    const [changed] = await connection.query<ResultSetHeader>(
      `UPDATE debt_payments SET cancelled_at = NOW(), cancelled_by = ?, cancel_reason = ?
        WHERE id = ? AND debt_id = ? AND cancelled_at IS NULL`,
      [user.id, reason, paymentId, id],
    );
    if (changed.affectedRows === 0) throw new HttpError(409, 'This payment is already cancelled');
    const kind = debt.kind === 'debtor' ? 'debtor_payment' : 'creditor_payment';
    await cancelEntry(connection, kind, paymentId, user.id, reason);
  });
  res.json({ ok: true });
});
