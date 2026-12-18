// Reports.
//
//   GET /api/reports/dashboard?branchId=1        the "Dashboard Reports" screen (worked out below)
//   GET /api/reports/trial-balance?branchId&from&to&type&officerId&accountId     any other report:
//       its name is looked up in reports/loanReports.ts and reports/moneyReports.ts
//
// Every figure of the dashboard is calculated from the loans, loan_installments and repayments tables, so the
// dashboard always agrees with the data. Definitions:
//   outstanding        = what the loan costs in total (principal + interest + fees + penalty) − repaid
//   aging loan         = an active loan past its end date that still has something outstanding
//   in arrears         = instalments due up to today − what has been repaid towards them
//   expected disbursement = approved loans whose money hasn't been paid out yet
//   expecting collections = instalments due today
//   goal completion    = repaid in the period ÷ due in the period (today / this week / this month)
// Cancelled repayments (cancelled_at set) never count as money received.

import { Router } from 'express';
import type { RowDataPacket } from 'mysql2';
import { can, chosenBranch, requireAuth, requirePermission, signedInUser } from '../auth.js';
import { db } from '../db.js';
import { loanReports } from '../reports/loanReports.js';
import { moneyReports } from '../reports/moneyReports.js';
import { HttpError, requiredDate } from '../validate.js';

export const reportsRouter = Router();
reportsRouter.use(requireAuth);

// Loans whose money has been paid out (they count for disbursements).
const RELEASED = "('active', 'closed', 'restructured')";

// --- Dates as "YYYY-MM-DD" in the server's local time (Tanzania) ---
function localDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function addDays(day: string, days: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return localDate(new Date(y!, m! - 1, d! + days));
}
function round(amount: number): number {
  return Math.round(amount * 100) / 100;
}

interface ActiveLoanRow extends RowDataPacket {
  principal: number;
  interest: number;
  fees: number;
  penalty: number;
  end_date: string | null;
  principal_paid: number;
  interest_paid: number;
  fees_paid: number;
  penalty_paid: number;
  due_to_date: number;
}

reportsRouter.get('/dashboard', requirePermission('reports.loans'), async (req, res) => {
  const branchId = Number(req.query.branchId) || 0;
  const now = new Date();
  const today = localDate(now);
  const monday = addDays(today, -((now.getDay() + 6) % 7)); // weeks run Monday → Sunday
  const sunday = addDays(monday, 6);
  const previousMonday = addDays(monday, -7);
  const monthStart = today.slice(0, 8) + '01';
  const monthEnd = localDate(new Date(now.getFullYear(), now.getMonth() + 1, 0));

  // 1. Every active loan with what has been repaid (split by part) and what is due up to today.
  const [activeLoans] = await db.query<ActiveLoanRow[]>(
    `SELECT l.principal, l.interest, l.fees, l.penalty, l.end_date,
            COALESCE(p.principal_paid, 0) AS principal_paid, COALESCE(p.interest_paid, 0) AS interest_paid,
            COALESCE(p.fees_paid, 0) AS fees_paid, COALESCE(p.penalty_paid, 0) AS penalty_paid,
            COALESCE(d.due_to_date, 0) AS due_to_date
       FROM loans l
       LEFT JOIN (SELECT loan_id, SUM(principal_part) AS principal_paid, SUM(interest_part) AS interest_paid,
                         SUM(fees_part) AS fees_paid, SUM(penalty_part) AS penalty_paid
                    FROM repayments WHERE cancelled_at IS NULL GROUP BY loan_id) p ON p.loan_id = l.id
       LEFT JOIN (SELECT loan_id, SUM(amount) AS due_to_date
                    FROM loan_installments WHERE due_date <= ? GROUP BY loan_id) d ON d.loan_id = l.id
      WHERE l.status = 'active' AND l.branch_id = ?`,
    [today, branchId],
  );

  // A running count + amount for each box on the dashboard.
  const box = () => ({ count: 0, amount: 0 });
  const totals = {
    total: box(),
    principal: box(),
    interest: box(),
    fees: box(),
    penalty: box(),
    aging: box(),
    arrears: box(),
  };
  const add = (target: { count: number; amount: number }, amount: number) => {
    if (amount > 0) {
      target.count += 1;
      target.amount += amount;
    }
  };

  for (const loan of activeLoans) {
    const principal = loan.principal - loan.principal_paid;
    const interest = loan.interest - loan.interest_paid;
    const fees = loan.fees - loan.fees_paid;
    const penalty = loan.penalty - loan.penalty_paid;
    const total = principal + interest + fees + penalty;
    add(totals.principal, principal);
    add(totals.interest, interest);
    add(totals.fees, fees);
    add(totals.penalty, penalty);
    add(totals.total, total);
    if (loan.end_date && loan.end_date < today) add(totals.aging, total);
    // Instalments cover principal + interest + fees, so compare with what was paid towards those.
    add(totals.arrears, loan.due_to_date - (loan.principal_paid + loan.interest_paid + loan.fees_paid));
  }

  // 2. Simple totals straight from SQL.
  const one = async (sql: string, params: unknown[]) => {
    const [rows] = await db.query<RowDataPacket[]>(sql, params);
    return { count: Number(rows[0]?.count ?? 0), amount: round(Number(rows[0]?.amount ?? 0)) };
  };

  const expectedDisbursement = await one(
    "SELECT COUNT(*) AS count, SUM(principal) AS amount FROM loans WHERE branch_id = ? AND status = 'approved'",
    [branchId],
  );
  const disbursementToday = await one(
    `SELECT COUNT(*) AS count, SUM(principal) AS amount FROM loans
      WHERE branch_id = ? AND released_on = ? AND status IN ${RELEASED}`,
    [branchId, today],
  );
  const expectingCollections = await one(
    `SELECT COUNT(DISTINCT i.loan_id) AS count, SUM(i.amount) AS amount
       FROM loan_installments i JOIN loans l ON l.id = i.loan_id
      WHERE l.branch_id = ? AND l.status = 'active' AND i.due_date = ?`,
    [branchId, today],
  );
  const collectedBetween = (from: string, to: string) =>
    one(
      `SELECT COUNT(*) AS count, SUM(r.amount) AS amount
         FROM repayments r
        WHERE r.branch_id = ? AND r.cancelled_at IS NULL AND r.paid_on BETWEEN ? AND ?`,
      [branchId, from, to],
    );
  const dueBetween = (from: string, to: string) =>
    one(
      `SELECT COUNT(*) AS count, SUM(i.amount) AS amount
         FROM loan_installments i JOIN loans l ON l.id = i.loan_id
        WHERE l.branch_id = ? AND l.status IN ('active', 'closed') AND i.due_date BETWEEN ? AND ?`,
      [branchId, from, to],
    );
  const collectionsToday = await collectedBetween(today, today);

  // Loans paid out today: brand-new ones vs. restructured (replacing an older loan).
  const [[released]] = await db.query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(restructured_from_id IS NULL), 0) AS new_loans,
            COALESCE(SUM(restructured_from_id IS NOT NULL), 0) AS restructured
       FROM loans WHERE branch_id = ? AND released_on = ? AND status IN ${RELEASED}`,
    [branchId, today],
  );

  // 3. Goals: collected vs. due.
  const goal = async (from: string, to: string) => ({
    collected: (await collectedBetween(from, to)).amount,
    due: (await dueBetween(from, to)).amount,
  });

  // 4. Charts: amount per day, Monday → Sunday, this week and last week.
  const perDay = async (sql: string) => {
    const [rows] = await db.query<RowDataPacket[]>(sql, [branchId, previousMonday, sunday]);
    const byDay = new Map(rows.map((row) => [String(row.day), Number(row.amount)]));
    const week = (start: string) => Array.from({ length: 7 }, (_, i) => round(byDay.get(addDays(start, i)) ?? 0));
    return { current: week(monday), previous: week(previousMonday) };
  };

  res.json({
    totals: {
      ...Object.fromEntries(
        Object.entries(totals).map(([key, value]) => [key, { count: value.count, amount: round(value.amount) }]),
      ),
      expectedDisbursement,
      disbursementToday,
      expectingCollections,
      collectionsToday,
    },
    releasedToday: { newLoans: Number(released?.new_loans ?? 0), restructured: Number(released?.restructured ?? 0) },
    goals: {
      daily: await goal(today, today),
      weekly: await goal(monday, sunday),
      monthly: await goal(monthStart, monthEnd),
    },
    charts: {
      released: await perDay(
        `SELECT released_on AS day, SUM(principal) AS amount FROM loans
          WHERE branch_id = ? AND released_on BETWEEN ? AND ? AND status IN ${RELEASED}
          GROUP BY released_on`,
      ),
      collections: await perDay(
        `SELECT r.paid_on AS day, SUM(r.amount) AS amount
           FROM repayments r
          WHERE r.branch_id = ? AND r.cancelled_at IS NULL AND r.paid_on BETWEEN ? AND ?
          GROUP BY r.paid_on`,
      ),
    },
  });
});

// --- All the other reports ---

const REPORTS = { ...loanReports, ...moneyReports };

reportsRouter.get('/:name', requirePermission('reports.loans', 'reports.money'), async (req, res) => {
  const name = String(req.params.name);
  const make = Object.hasOwn(REPORTS, name) ? REPORTS[name] : undefined;
  if (!make) throw new HttpError(404, 'Report not found');
  if (!can(signedInUser(res), Object.hasOwn(moneyReports, name) ? 'reports.money' : 'reports.loans')) {
    throw new HttpError(403, "You don't have permission to see this report");
  }
  const from = requiredDate(req.query.from, 'Start Date');
  const to = requiredDate(req.query.to, 'End Date');
  if (from > to) throw new HttpError(400, 'Start Date must be before End Date');
  res.json(
    await make({
      branchId: chosenBranch(req, res),
      from,
      to,
      type: typeof req.query.type === 'string' ? req.query.type : '',
      officerId: Number(req.query.officerId) || 0,
      accountId: Number(req.query.accountId) || 0,
    }),
  );
});
