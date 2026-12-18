// The account of a running loan: what it costs, what has been paid, what is still owed, and what
// happens to its schedule when something is added. Used by the repayments and loan routes.
// Everything here works inside the caller's transaction, with the loan already locked.

import type { RowDataPacket } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import { addExtras, planFlatLoan, type Extra, type LoanPlan, type Parts, type ScheduleLine } from './loanMath.js';
import { HttpError } from './validate.js';

export const round = (amount: number) => Math.round(amount * 100) / 100;
export const cents = (amount: number) => Math.round(amount * 100);

export type Balance = {
  original: Parts; // what the loan costs
  paid: Parts; // what was repaid (cancelled repayments don't count)
  owed: Parts; // what is left
  totalPaid: number;
  totalOwed: number;
};

const PARTS = ['principal', 'interest', 'fees', 'penalty'] as const;

export async function loanBalance(connection: PoolConnection, loanId: number): Promise<Balance> {
  const [[loan]] = await connection.query<RowDataPacket[]>(
    'SELECT principal, interest, fees, penalty FROM loans WHERE id = ?',
    [loanId],
  );
  const [[sums]] = await connection.query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(principal_part), 0) AS principal, COALESCE(SUM(interest_part), 0) AS interest,
            COALESCE(SUM(fees_part), 0) AS fees, COALESCE(SUM(penalty_part), 0) AS penalty
       FROM repayments WHERE loan_id = ? AND cancelled_at IS NULL`,
    [loanId],
  );
  const parts = (value: (part: keyof Parts) => number) =>
    Object.fromEntries(PARTS.map((part) => [part, round(value(part))])) as Parts;
  const original = parts((part) => loan![part]);
  const paid = parts((part) => sums![part]);
  const owed = parts((part) => original[part] - paid[part]);
  const total = (all: Parts) => round(PARTS.reduce((sum, part) => sum + all[part], 0));
  return { original, paid, owed, totalPaid: total(paid), totalOwed: total(owed) };
}

export async function loadSchedule(connection: PoolConnection, loanId: number): Promise<ScheduleLine[]> {
  const [lines] = await connection.query<RowDataPacket[]>(
    `SELECT number, due_date, principal_part, interest_part, fees_part, amount
       FROM loan_installments WHERE loan_id = ? ORDER BY number`,
    [loanId],
  );
  return lines.map((line) => ({
    number: line.number,
    dueDate: line.due_date,
    principal: line.principal_part,
    interest: line.interest_part,
    fees: line.fees_part,
    amount: line.amount,
  }));
}

// Replaces a loan's schedule with a newly worked-out one.
export async function saveSchedule(connection: PoolConnection, loanId: number, plan: Pick<LoanPlan, 'schedule'>) {
  await connection.query('DELETE FROM loan_installments WHERE loan_id = ?', [loanId]);
  await connection.query(
    'INSERT INTO loan_installments (loan_id, number, due_date, principal_part, interest_part, fees_part, amount) VALUES ?',
    [plan.schedule.map((line) => [loanId, line.number, line.dueDate, line.principal, line.interest, line.fees, line.amount])],
  );
}

// The additions and charges of a loan that count (not cancelled), oldest first.
async function loadExtras(connection: PoolConnection, loanId: number) {
  const [additions] = await connection.query<RowDataPacket[]>(
    'SELECT added_on, principal, interest FROM loan_additions WHERE loan_id = ? AND cancelled_at IS NULL ORDER BY id',
    [loanId],
  );
  const [charges] = await connection.query<RowDataPacket[]>(
    'SELECT type, charged_on, amount FROM loan_charges WHERE loan_id = ? AND cancelled_at IS NULL ORDER BY id',
    [loanId],
  );
  const extras: Extra[] = [
    ...additions.map((a) => ({ date: a.added_on, principal: a.principal, interest: a.interest, fees: 0 })),
    ...charges
      .filter((c) => c.type === 'fees')
      .map((c) => ({ date: c.charged_on, principal: 0, interest: 0, fees: c.amount })),
  ];
  const sum = (part: 'principal' | 'interest' | 'fees') => round(extras.reduce((total, extra) => total + extra[part], 0));
  const penalty = round(charges.filter((c) => c.type === 'penalty').reduce((total, c) => total + c.amount, 0));
  return { extras, principal: sum('principal'), interest: sum('interest'), fees: sum('fees'), penalty };
}

// Adds or cancels an addition, a charge or an end date (`change`), then works the whole loan out
// again: the plan it started with + everything that was added. Doing it from the start every time
// means cancelling something brings back exactly the schedule from before.
export async function changeExtras(
  connection: PoolConnection,
  loanId: number,
  day: string,
  change: () => Promise<unknown>,
) {
  const readLoan = async () => {
    const [[loan]] = await connection.query<RowDataPacket[]>(
      `SELECT principal, fees, interest_rate, installments, repayment_cycle, first_payment_date, custom_end_date
         FROM loans WHERE id = ?`,
      [loanId],
    );
    return loan!;
  };

  // What the loan was before anything was added to it.
  const [before, start] = [await loadExtras(connection, loanId), await readLoan()];
  const startPrincipal = round(start.principal - before.principal);
  const startFees = round(start.fees - before.fees);

  await change();

  const [after, loan] = [await loadExtras(connection, loanId), await readLoan()];
  const plan = planFlatLoan({
    principal: startPrincipal,
    interestRate: loan.interest_rate,
    fees: startFees,
    installments: loan.installments,
    cycle: loan.repayment_cycle,
    firstPaymentDate: loan.first_payment_date,
  });
  if (loan.custom_end_date) plan.schedule[plan.schedule.length - 1]!.dueDate = loan.custom_end_date;
  const schedule = addExtras(plan.schedule, after.extras);
  await connection.query('UPDATE loans SET principal = ?, interest = ?, fees = ?, penalty = ?, end_date = ? WHERE id = ?', [
    round(startPrincipal + after.principal),
    round(plan.interest + after.interest),
    round(startFees + after.fees),
    after.penalty,
    schedule[schedule.length - 1]!.dueDate,
    loanId,
  ]);

  // Cancelling may not take away what was already repaid.
  const { owed } = await loanBalance(connection, loanId);
  if (PARTS.some((part) => cents(owed[part]) < 0)) {
    throw new HttpError(409, 'Part of this has already been repaid. Cancel that repayment first');
  }
  await saveSchedule(connection, loanId, { schedule });
  await settleLoan(connection, loanId, day);
}

// Closes a loan once nothing is owed any more, and opens it again when something is (for example
// when its last repayment is cancelled).
export async function settleLoan(connection: PoolConnection, loanId: number, day: string): Promise<'active' | 'closed'> {
  const { totalOwed } = await loanBalance(connection, loanId);
  if (cents(totalOwed) === 0) {
    await connection.query("UPDATE loans SET status = 'closed', closed_on = ? WHERE id = ? AND status = 'active'", [day, loanId]);
    return 'closed';
  }
  await connection.query("UPDATE loans SET status = 'active', closed_on = NULL WHERE id = ? AND status = 'closed'", [loanId]);
  return 'active';
}

// Writes a line in the loan's history.
export async function logEvent(
  connection: PoolConnection,
  loanId: number,
  userId: number,
  action: string,
  detail: string | null = null,
) {
  await connection.query('INSERT INTO loan_events (loan_id, user_id, action, detail) VALUES (?, ?, ?, ?)', [
    loanId,
    userId,
    action,
    detail?.slice(0, 700) ?? null,
  ]);
}
