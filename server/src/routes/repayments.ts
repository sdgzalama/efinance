// Repayments: money received on loans. Every route needs a signed-in staff member.
//
//   GET  /api/repayments?branchId&from&to&search&cancelled=1   the Repayments screen
//   GET  /api/repayments/12                                    one repayment, for its receipt
//   POST /api/repayments                                       receive money on a loan
//   POST /api/repayments/12/cancel                             it was a mistake (needs a reason)
//
// The app only says how much came in. What it pays off (penalty, fees, interest, principal) is
// worked out here (splitPayment in loanMath.ts). When nothing is owed any more the loan is closed,
// and cancelling a repayment opens it again.

import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { checkBranchOf, guardBranch, requireAuth, requirePermission, signedInUser } from '../auth.js';
import { db, likePattern } from '../db.js';
import { cancelEntry, moneyAccount, postEntry } from '../ledger.js';
import { tzs } from '../lists.js';
import { cents, loadSchedule, loanBalance, round, settleLoan } from '../loanAccount.js';
import { splitPayment, type Parts } from '../loanMath.js';
import {
  HttpError,
  idParam,
  oneOf,
  optionalDate,
  optionalText,
  pastDate,
  requiredAmount,
  requiredId,
  requiredText,
} from '../validate.js';
import { changeLoan, loanNumber } from './loans.js';

export const repaymentsRouter = Router();
repaymentsRouter.use(requireAuth);
repaymentsRouter.param('id', guardBranch('repayments'));

const TYPES = ['repayment', 'fees', 'penalty'] as const;

// --- The list and one receipt ---

const SELECT = `
  SELECT r.id, r.type, r.paid_on, r.amount, r.principal_part, r.interest_part, r.fees_part, r.penalty_part,
         r.payment_mode, r.reference, r.notes, r.created_at, r.cancelled_at, r.cancel_reason,
         r.loan_id, b.id AS borrower_id, b.full_name AS borrower_name, br.name AS branch_name,
         COALESCE(NULLIF(u.full_name, ''), u.username) AS received_by,
         COALESCE(NULLIF(c.full_name, ''), c.username) AS cancelled_by
    FROM repayments r
    JOIN loans l ON l.id = r.loan_id
    JOIN borrowers b ON b.id = l.borrower_id
    JOIN branches br ON br.id = r.branch_id
    JOIN users u ON u.id = r.received_by
    LEFT JOIN users c ON c.id = r.cancelled_by`;

function toRepayment(row: RowDataPacket) {
  return {
    id: row.id,
    receiptNumber: String(row.id).padStart(6, '0'),
    type: row.type,
    paidOn: row.paid_on,
    recordedAt: row.created_at,
    amount: row.amount,
    principal: row.principal_part,
    interest: row.interest_part,
    fees: row.fees_part,
    penalty: row.penalty_part,
    paymentMode: row.payment_mode,
    reference: row.reference,
    notes: row.notes,
    loanId: row.loan_id,
    loanNumber: loanNumber(row.loan_id),
    borrowerId: row.borrower_id,
    borrowerName: row.borrower_name,
    branchName: row.branch_name,
    receivedBy: row.received_by,
    cancelled: row.cancelled_at !== null,
    cancelledOn: row.cancelled_at,
    cancelledBy: row.cancelled_by,
    cancelReason: row.cancel_reason,
  };
}

repaymentsRouter.get('/', requirePermission('loans.view'), async (req, res) => {
  const branchId = Number(req.query.branchId) || 0;
  const from = optionalDate(req.query.from, 'Start Date');
  const to = optionalDate(req.query.to, 'End Date');
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';

  const where = ['r.branch_id = ?', req.query.cancelled === '1' ? 'r.cancelled_at IS NOT NULL' : 'r.cancelled_at IS NULL'];
  const params: unknown[] = [branchId];
  if (from) {
    where.push('r.paid_on >= ?');
    params.push(from);
  }
  if (to) {
    where.push('r.paid_on <= ?');
    params.push(to);
  }
  if (search) {
    const like = likePattern(search);
    const matches = ['b.full_name LIKE ?', 'r.reference LIKE ?'];
    params.push(like, like);
    if (/^\d+$/.test(search)) {
      matches.push('r.loan_id = ?', 'r.id = ?');
      params.push(Number(search), Number(search));
    }
    where.push(`(${matches.join(' OR ')})`);
  }

  const [rows] = await db.query<RowDataPacket[]>(
    `${SELECT} WHERE ${where.join(' AND ')} ORDER BY r.paid_on DESC, r.id DESC LIMIT 1000`,
    params,
  );
  // Added up by MySQL over everything that matches, so the total is right even past 1000 rows.
  const [[total]] = await db.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count, COALESCE(SUM(r.amount), 0) AS amount
       FROM repayments r JOIN loans l ON l.id = r.loan_id JOIN borrowers b ON b.id = l.borrower_id
      WHERE ${where.join(' AND ')}`,
    params,
  );
  res.json({ repayments: rows.map(toRepayment), total: { count: total!.count, amount: round(total!.amount) } });
});

repaymentsRouter.get('/:id', requirePermission('loans.view'), async (req, res) => {
  const [[row]] = await db.query<RowDataPacket[]>(`${SELECT} WHERE r.id = ?`, [idParam(req.params.id)]);
  if (!row) throw new HttpError(404, 'Repayment not found');
  res.json({ repayment: toRepayment(row) });
});

// --- Receive ---

repaymentsRouter.post('/', requirePermission('repayments.receive'), async (req, res) => {
  const user = signedInUser(res);
  const loanId = requiredId(req.body?.loanId, 'the loan');
  await checkBranchOf(user, 'loans', loanId);
  const type = oneOf(req.body?.type ?? 'repayment', 'the payment type', TYPES);
  const paidOn = pastDate(req.body?.paidOn, 'The payment date');
  const amount = requiredAmount(req.body?.amount, 'the amount');
  const accountId = requiredId(req.body?.accountId, 'the payment mode');
  const reference = optionalText(req.body?.reference, 'Payment Reference', 100);
  const notes = optionalText(req.body?.notes, 'Notes', 500);

  const repaymentId = await changeLoan(
    loanId,
    ['active'],
    'Money can only be received on an active loan',
    async (connection, loan) => {
      if (paidOn < loan.released_on!) throw new HttpError(400, 'The payment date is before the loan was paid out');

      // The same receipt number twice is almost always the same payment entered twice.
      if (reference) {
        const [[same]] = await connection.query<RowDataPacket[]>(
          'SELECT loan_id FROM repayments WHERE reference = ? AND cancelled_at IS NULL LIMIT 1',
          [reference],
        );
        if (same) {
          throw new HttpError(409, `Payment reference number (${reference}) already exists on loan ${loanNumber(same.loan_id)}`);
        }
      }

      const { paid, owed, original, totalOwed } = await loanBalance(connection, loanId);
      const most = type === 'repayment' ? totalOwed : owed[type];
      if (cents(most) === 0) throw new HttpError(409, type === 'fees' ? 'No fees are owed' : 'No penalty is owed');
      if (cents(amount) > cents(most)) throw new HttpError(400, `Payment must be at most ${tzs(most)}`);

      const parts: Parts =
        type === 'repayment'
          ? splitPayment(await loadSchedule(connection, loanId), original.penalty, paid, amount)
          : { principal: 0, interest: 0, fees: 0, penalty: 0, [type]: amount };
      const account = await moneyAccount(connection, accountId);

      const [result] = await connection.query<ResultSetHeader>('INSERT INTO repayments SET ?', [
        {
          loan_id: loanId,
          branch_id: loan.branch_id,
          type,
          paid_on: paidOn,
          amount,
          principal_part: parts.principal,
          interest_part: parts.interest,
          fees_part: parts.fees,
          penalty_part: parts.penalty,
          payment_mode: account.name,
          account_id: account.id,
          reference,
          notes,
          received_by: user.id,
        },
      ]);
      await postEntry(connection, {
        kind: 'repayment',
        sourceId: result.insertId,
        branchId: loan.branch_id,
        date: paidOn,
        title: `Repayment on loan ${loanNumber(loanId)}`,
        description: loan.borrower_name,
        userId: user.id,
        lines: [
          { account: account.id, debit: amount },
          { account: 'loans', credit: parts.principal },
          { account: 'interest', credit: parts.interest },
          { account: 'fees', credit: parts.fees },
          { account: 'penalties', credit: parts.penalty },
        ],
      });
      await settleLoan(connection, loanId, paidOn);
      return result.insertId;
    },
  );

  const [[row]] = await db.query<RowDataPacket[]>(`${SELECT} WHERE r.id = ?`, [repaymentId]);
  const [[loan]] = await db.query<RowDataPacket[]>('SELECT status FROM loans WHERE id = ?', [loanId]);
  res.status(201).json({ repayment: toRepayment(row!), loanClosed: loan!.status === 'closed' });
});

// --- Cancel ---

repaymentsRouter.post('/:id/cancel', requirePermission('repayments.cancel'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const reason = requiredText(req.body?.reason, 'the reason', 500);
  const [[found]] = await db.query<RowDataPacket[]>('SELECT loan_id FROM repayments WHERE id = ?', [id]);
  if (!found) throw new HttpError(404, 'Repayment not found');

  await changeLoan(
    found.loan_id,
    ['active', 'closed'],
    'This loan was restructured, so its repayments can no longer be cancelled',
    async (connection, loan) => {
      // Read again now that the loan is locked: someone else may just have cancelled it.
      const [[repayment]] = await connection.query<RowDataPacket[]>(
        'SELECT branch_id, cancelled_at FROM repayments WHERE id = ?',
        [id],
      );
      if (repayment!.cancelled_at !== null) throw new HttpError(409, 'This repayment is already cancelled');
      if (repayment!.branch_id !== loan.branch_id) {
        throw new HttpError(409, 'Another branch received this money. Transfer the loan back to that branch first');
      }
      await connection.query('UPDATE repayments SET cancelled_at = NOW(), cancelled_by = ?, cancel_reason = ? WHERE id = ?', [
        user.id,
        reason,
        id,
      ]);
      await cancelEntry(connection, 'repayment', id, user.id, reason);
      await settleLoan(connection, loan.id, loan.closed_on ?? loan.released_on!);
    },
  );
  res.json({ ok: true });
});
