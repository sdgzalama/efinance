// The reports about loans and borrowers. Definitions (the same as on the dashboard):
//   outstanding = what the loan costs in total − what was repaid
//   aging       = an active loan past its end date with something outstanding
//   defaulted   = the same, but more than 90 days past its end date
//   in arrears  = the instalments due up to today − what was repaid on the schedule

import type { RowDataPacket } from 'mysql2';
import { db } from '../db.js';
import { cents } from '../loanAccount.js';
import { coverInstallments, today } from '../loanMath.js';
import {
  addUp,
  date,
  loan,
  money,
  number,
  optional,
  round,
  staffName,
  text,
  type Filters,
  type Report,
  type ReportMaker,
  type Row,
} from './report.js';

const DEFAULTED_AFTER = 90; // days past the end date

// Whole days from one "YYYY-MM-DD" to another.
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

type Parts = { principal: number; interest: number; fees: number; penalty: number };

type LoanState = {
  id: number;
  name: string;
  phone: string | null;
  officer: string | null;
  endDate: string;
  closedOn: string | null;
  installments: number;
  paidInstallments: number;
  cost: Parts;
  paid: Parts;
  due: number; // what the loan costs in total
  totalPaid: number;
  outstanding: number;
  // Up to today: what had to be paid by now, what was paid of that, and what is missing.
  arrears: { due: number; paid: number; missing: number; principal: number; interest: number; since: string | null };
};

// Loads loans and works out where each one stands. `where` picks the loans ("l." columns).
async function loadLoans(filters: Filters, where: string, params: unknown[]): Promise<LoanState[]> {
  const branch = optional('l.branch_id', filters.branchId);
  const officer = optional('l.loan_officer_id', filters.officerId);
  const [loans] = await db.query<RowDataPacket[]>(
    `SELECT l.id, b.full_name AS name, b.phone, ${staffName('o')} AS officer, l.end_date, l.closed_on,
            l.principal, l.interest, l.fees, l.penalty,
            COALESCE(r.principal, 0) AS principal_paid, COALESCE(r.interest, 0) AS interest_paid,
            COALESCE(r.fees, 0) AS fees_paid, COALESCE(r.penalty, 0) AS penalty_paid
       FROM loans l
       JOIN borrowers b ON b.id = l.borrower_id
       LEFT JOIN users o ON o.id = l.loan_officer_id
       LEFT JOIN (SELECT loan_id, SUM(principal_part) AS principal, SUM(interest_part) AS interest,
                         SUM(fees_part) AS fees, SUM(penalty_part) AS penalty
                    FROM repayments WHERE cancelled_at IS NULL GROUP BY loan_id) r ON r.loan_id = l.id
      WHERE ${where}${branch.sql}${officer.sql}
      ORDER BY b.full_name, l.id`,
    [...params, ...branch.params, ...officer.params],
  );
  if (loans.length === 0) return [];

  const [lines] = await db.query<RowDataPacket[]>(
    `SELECT loan_id, due_date, principal_part, interest_part, fees_part, amount
       FROM loan_installments WHERE loan_id IN (?) ORDER BY loan_id, number`,
    [loans.map((row) => row.id)],
  );
  const schedules = new Map<number, RowDataPacket[]>();
  for (const line of lines) schedules.set(line.loan_id, [...(schedules.get(line.loan_id) ?? []), line]);

  const now = today();
  return loans.map((row) => {
    const schedule = schedules.get(row.id) ?? [];
    const cost = { principal: row.principal, interest: row.interest, fees: row.fees, penalty: row.penalty };
    const paid = {
      principal: row.principal_paid,
      interest: row.interest_paid,
      fees: row.fees_paid,
      penalty: row.penalty_paid,
    };
    const total = (parts: Parts) => round(parts.principal + parts.interest + parts.fees + parts.penalty);
    // Repayments fill the instalments in order; inside one: fees, then interest, then principal.
    const covered = coverInstallments(
      schedule.map((line) => line.amount),
      paid.principal + paid.interest + paid.fees,
    );
    const arrears: LoanState['arrears'] = { due: 0, paid: 0, missing: 0, principal: 0, interest: 0, since: null };
    schedule.forEach((line, index) => {
      if (line.due_date > now) return;
      const done = covered[index]!;
      const interestDone = Math.min(Math.max(done - line.fees_part, 0), line.interest_part);
      const principalDone = Math.max(done - line.fees_part - line.interest_part, 0);
      arrears.due += line.amount;
      arrears.paid += done;
      arrears.interest += line.interest_part - interestDone;
      arrears.principal += line.principal_part - principalDone;
      if (arrears.since === null && cents(done) < cents(line.amount)) arrears.since = line.due_date;
    });
    for (const key of ['due', 'paid', 'principal', 'interest'] as const) arrears[key] = round(arrears[key]);
    arrears.missing = round(arrears.due - arrears.paid);
    return {
      id: row.id,
      name: row.name,
      phone: row.phone,
      officer: row.officer,
      endDate: row.end_date,
      closedOn: row.closed_on,
      installments: schedule.length,
      paidInstallments: covered.filter((done, index) => cents(done) >= cents(schedule[index]!.amount)).length,
      cost,
      paid,
      due: total(cost),
      totalPaid: total(paid),
      outstanding: round(total(cost) - total(paid)),
      arrears,
    };
  });
}

const NAME = [text('name', 'Full Name'), loan('loan', 'LoanID')];
const MONEY = ['principal', 'interest', 'fees', 'penalty', 'due', 'paid', 'outstanding'];
const MONEY_COLUMNS = [
  money('principal', 'Principal'),
  money('interest', 'Interest'),
  money('fees', 'Fees'),
  money('penalty', 'Penalty'),
  money('due', 'Due'),
  money('paid', 'Paid'),
  money('outstanding', 'OutStanding'),
];
const install = (item: LoanState) => `${item.paidInstallments}/${item.installments}`;

// The full line of a loan, used by several reports.
const fullRow = (item: LoanState) => ({
  name: item.name,
  loan: item.id,
  ...item.cost,
  due: item.due,
  paid: item.totalPaid,
  outstanding: item.outstanding,
  install: install(item),
  endDate: item.endDate,
  officer: item.officer,
});

// Active Loans. "Report Type" can also show only the principal (interest, fees, penalty):
// what it was, what was paid, and what is left.
async function active(filters: Filters): Promise<Report> {
  const loans = await loadLoans(filters, "l.status = 'active'", []);
  const part = (['principal', 'interest', 'fees', 'penalty'] as const).find((name) => name === filters.type);
  if (part) {
    const word = part[0]!.toUpperCase() + part.slice(1);
    const rows: Row[] = loans
      .filter((item) => item.cost[part] > 0)
      .map((item) => ({
        values: {
          name: item.name,
          loan: item.id,
          derived: item.cost[part],
          paid: item.paid[part],
          outstanding: round(item.cost[part] - item.paid[part]),
          install: install(item),
          endDate: item.endDate,
          officer: item.officer,
        },
      }));
    return {
      columns: [
        ...NAME,
        money('derived', `${word} Derived`),
        money('paid', `${word} Paid`),
        money('outstanding', `${word} OutStanding`),
        text('install', 'Install'),
        date('endDate', 'EndDate'),
        text('officer', 'Loan Officer'),
      ],
      rows,
      totals: addUp(rows, ['derived', 'paid', 'outstanding']),
    };
  }
  const rows: Row[] = loans.map((item) => ({ values: fullRow(item) }));
  return {
    columns: [...NAME, ...MONEY_COLUMNS, text('install', 'Install'), date('endDate', 'EndDate'), text('officer', 'Loan Officer')],
    rows,
    totals: addUp(rows, MONEY),
  };
}

// Closed Loans: fully repaid, or replaced by a new loan, in the chosen period.
async function closed(filters: Filters): Promise<Report> {
  const statuses = filters.type === 'restructured' ? ['restructured'] : filters.type === 'closed' ? ['closed'] : ['closed', 'restructured'];
  const loans = await loadLoans(filters, 'l.status IN (?) AND l.closed_on BETWEEN ? AND ?', [statuses, filters.from, filters.to]);
  const rows: Row[] = loans.map((item) => ({ values: { ...fullRow(item), closedOn: item.closedOn } }));
  return {
    columns: [...NAME, ...MONEY_COLUMNS, text('install', 'Install'), date('closedOn', 'ClosedOn'), text('officer', 'Loan Officer')],
    rows,
    totals: addUp(rows, MONEY),
    note: 'A restructured loan shows as outstanding what moved to its new loan.',
  };
}

// Aging and Defaulted: past the end date and not fully paid, the longest first.
async function pastEnd(filters: Filters, minDays: number): Promise<Report> {
  const now = today();
  // "Report Type" of the aging report: 31-60 → only loans from 31 to 60 days late.
  const [low, high] = /^\d+-\d+$/.test(filters.type) ? filters.type.split('-').map(Number) : [1, Infinity];
  const loans = await loadLoans(filters, "l.status = 'active' AND l.end_date < ?", [now]);
  const rows: Row[] = loans
    .map((item) => ({ item, days: daysBetween(item.endDate, now) }))
    .filter(({ item, days }) => item.outstanding > 0 && days >= Math.max(minDays, low!) && days <= high!)
    .sort((a, b) => b.days - a.days)
    .map(({ item, days }) => ({ values: { ...fullRow(item), days } }));
  return {
    columns: [
      ...NAME,
      ...MONEY_COLUMNS,
      text('install', 'Install'),
      date('endDate', 'EndDate'),
      number('days', 'Days'),
      text('officer', 'Loan Officer'),
    ],
    rows,
    totals: addUp(rows, MONEY),
  };
}

async function aging(filters: Filters): Promise<Report> {
  return { ...(await pastEnd(filters, 1)), note: 'Active loans past their end date. Days: since the end date.' };
}

async function defaulted(filters: Filters): Promise<Report> {
  const report = await pastEnd({ ...filters, type: '' }, DEFAULTED_AFTER + 1);
  return { ...report, note: `Loans more than ${DEFAULTED_AFTER} days past their end date.` };
}

// In Arrears: instalments that should have been paid by today but weren't.
async function arrears(filters: Filters): Promise<Report> {
  const now = today();
  const loans = await loadLoans(filters, "l.status = 'active'", []);
  const rows: Row[] = loans
    .filter((item) => item.arrears.missing > 0)
    .sort((a, b) => a.arrears.since!.localeCompare(b.arrears.since!))
    .map((item) => ({
      values: {
        name: item.name,
        phone: item.phone,
        loan: item.id,
        principal: item.arrears.principal,
        interest: item.arrears.interest,
        due: item.arrears.due,
        paid: item.arrears.paid,
        arrears: item.arrears.missing,
        since: item.arrears.since,
        days: daysBetween(item.arrears.since!, now),
        officer: item.officer,
      },
    }));
  return {
    columns: [
      text('name', 'Full Name'),
      text('phone', 'MobileNo'),
      loan('loan', 'LoanID'),
      money('principal', 'Principal'),
      money('interest', 'Interest'),
      money('due', 'DueAmount'),
      money('paid', 'PaidAmount'),
      money('arrears', 'InArreasAmount'),
      date('since', 'Unpaid Since'),
      number('days', 'Days'),
      text('officer', 'Loan Officer'),
    ],
    rows,
    totals: addUp(rows, ['principal', 'interest', 'due', 'paid', 'arrears']),
    note: 'DueAmount is everything due up to today. Principal and Interest are the unpaid parts of it.',
  };
}

// Disbursement: the money paid out in the period.
const disbursement = (filters: Filters) => paidOut(filters, false);

// Expected Disbursement: every approved loan whose money still has to be paid out.
const expectedDisbursement = (filters: Filters) => paidOut({ ...filters, type: '' }, true);

async function paidOut(filters: Filters, expected: boolean): Promise<Report> {
  const branch = optional('l.branch_id', filters.branchId);
  const officer = optional('l.loan_officer_id', filters.officerId);
  const chosen = [...branch.params, ...officer.params];
  const params = [filters.from, filters.to, ...chosen];
  const who = `
       JOIN borrowers b ON b.id = l.borrower_id
       LEFT JOIN users o ON o.id = l.loan_officer_id`;

  let rows: Row[] = [];
  if (filters.type !== 'addition') {
    const only =
      filters.type === 'new'
        ? ' AND l.restructured_from_id IS NULL'
        : filters.type === 'restructured'
          ? ' AND l.restructured_from_id IS NOT NULL'
          : '';
    // A loan's principal includes later additions; those are rows of their own below.
    const [loans] = await db.query<RowDataPacket[]>(
      `SELECT l.id, b.full_name AS name, l.restructured_from_id, l.fees,
              l.principal - COALESCE(x.principal, 0) AS principal, l.interest - COALESCE(x.interest, 0) AS interest,
              l.disbursement_date, l.released_on, ${staffName('o')} AS officer, ${staffName('d')} AS disbursed_by
         FROM loans l ${who}
         LEFT JOIN users d ON d.id = l.disbursed_by
         LEFT JOIN (SELECT loan_id, SUM(principal) AS principal, SUM(interest) AS interest
                      FROM loan_additions WHERE cancelled_at IS NULL GROUP BY loan_id) x ON x.loan_id = l.id
        WHERE ${
          expected
            ? "l.status = 'approved'"
            : "l.status IN ('active', 'closed', 'restructured') AND l.released_on BETWEEN ? AND ?"
        }${branch.sql}${officer.sql}${only}`,
      expected ? chosen : params,
    );
    rows = loans.map((row) => ({
      values: {
        name: row.name,
        loan: row.id,
        type: row.restructured_from_id ? 'Restructured' : 'New Loan',
        principal: row.principal,
        interest: row.interest,
        fees: row.fees,
        total: round(row.principal + row.interest + row.fees),
        date: expected ? row.disbursement_date : row.released_on,
        officer: row.officer,
        by: row.disbursed_by,
      },
    }));
  }
  if (!expected && (filters.type === '' || filters.type === 'addition')) {
    const [additions] = await db.query<RowDataPacket[]>(
      `SELECT l.id, b.full_name AS name, x.principal, x.interest, x.added_on, ${staffName('o')} AS officer,
              ${staffName('d')} AS disbursed_by
         FROM loan_additions x JOIN loans l ON l.id = x.loan_id ${who}
         JOIN users d ON d.id = x.created_by
        WHERE x.cancelled_at IS NULL AND x.added_on BETWEEN ? AND ?${branch.sql}${officer.sql}`,
      params,
    );
    for (const row of additions) {
      rows.push({
        values: {
          name: row.name,
          loan: row.id,
          type: 'Addition',
          principal: row.principal,
          interest: row.interest,
          fees: 0,
          total: round(row.principal + row.interest),
          date: row.added_on,
          officer: row.officer,
          by: row.disbursed_by,
        },
      });
    }
  }
  rows.sort((a, b) => String(a.values.date).localeCompare(String(b.values.date)) || Number(a.values.loan) - Number(b.values.loan));
  return {
    columns: [
      ...NAME,
      text('type', 'Type'),
      money('principal', 'Principal'),
      money('interest', 'Interest'),
      money('fees', 'Fees'),
      money('total', 'TotalAmount'),
      date('date', expected ? 'ExpectedOn' : 'DisburseOn'),
      text('officer', 'Loan Officer'),
      ...(expected ? [] : [text('by', 'DisbursedBy')]),
    ],
    rows,
    totals: addUp(rows, ['principal', 'interest', 'fees', 'total']),
    note: expected ? 'Approved loans whose money has not been paid out yet.' : undefined,
  };
}

// Collections: the money received in the period.
async function collections(filters: Filters): Promise<Report> {
  const branch = optional('r.branch_id', filters.branchId);
  const staff = optional('r.received_by', filters.officerId);
  const account = optional('r.account_id', filters.accountId);
  const typed = ['repayment', 'fees', 'penalty'].includes(filters.type);
  const [found] = await db.query<RowDataPacket[]>(
    `SELECT b.full_name AS name, r.loan_id, r.principal_part, r.interest_part, r.fees_part, r.penalty_part, r.amount,
            r.paid_on, r.payment_mode, r.reference, ${staffName('u')} AS received_by
       FROM repayments r
       JOIN loans l ON l.id = r.loan_id
       JOIN borrowers b ON b.id = l.borrower_id
       JOIN users u ON u.id = r.received_by
      WHERE r.cancelled_at IS NULL AND r.paid_on BETWEEN ? AND ?${typed ? ' AND r.type = ?' : ''}
            ${branch.sql}${staff.sql}${account.sql}
      ORDER BY r.paid_on, r.id`,
    [filters.from, filters.to, ...(typed ? [filters.type] : []), ...branch.params, ...staff.params, ...account.params],
  );
  const rows: Row[] = found.map((row) => ({
    values: {
      name: row.name,
      loan: row.loan_id,
      principal: row.principal_part,
      interest: row.interest_part,
      fees: row.fees_part,
      penalty: row.penalty_part,
      amount: row.amount,
      date: row.paid_on,
      mode: row.payment_mode,
      reference: row.reference,
      by: row.received_by,
    },
  }));
  return {
    columns: [
      ...NAME,
      money('principal', 'Principal'),
      money('interest', 'Interest'),
      money('fees', 'Fees'),
      money('penalty', 'Penalty'),
      money('amount', 'ReceivedAmount'),
      date('date', 'PaymentDate'),
      text('mode', 'Payment Mode'),
      text('reference', 'Reference'),
      text('by', 'ReceivedBy'),
    ],
    rows,
    totals: addUp(rows, ['principal', 'interest', 'fees', 'penalty', 'amount']),
  };
}

// Expected Collections: the instalments due in the period.
async function expectedCollections(filters: Filters): Promise<Report> {
  const branch = optional('l.branch_id', filters.branchId);
  const officer = optional('l.loan_officer_id', filters.officerId);
  // Every instalment of these loans: to know how much of one is paid, the earlier ones count too.
  const [lines] = await db.query<RowDataPacket[]>(
    `SELECT l.id, b.full_name AS name, ${staffName('o')} AS officer, i.due_date, i.principal_part, i.interest_part,
            i.fees_part, i.amount,
            COALESCE((SELECT SUM(r.amount - r.penalty_part) FROM repayments r
                       WHERE r.loan_id = l.id AND r.cancelled_at IS NULL), 0) AS paid
       FROM loans l
       JOIN borrowers b ON b.id = l.borrower_id
       JOIN loan_installments i ON i.loan_id = l.id
       LEFT JOIN users o ON o.id = l.loan_officer_id
      WHERE l.status IN ('active', 'closed') AND i.due_date <= ?${branch.sql}${officer.sql}
      ORDER BY l.id, i.number`,
    [filters.to, ...branch.params, ...officer.params],
  );
  const rows: Row[] = [];
  let left = 0; // what was repaid on this loan and not yet used up by its earlier instalments
  lines.forEach((line, index) => {
    if (index === 0 || lines[index - 1]!.id !== line.id) left = line.paid;
    const paid = Math.min(line.amount, left);
    left = round(left - paid);
    if (line.due_date < filters.from) return;
    rows.push({
      values: {
        name: line.name,
        loan: line.id,
        principal: line.principal_part,
        interest: line.interest_part,
        fees: line.fees_part,
        due: line.amount,
        paid: round(paid),
        unpaid: round(line.amount - paid),
        date: line.due_date,
        officer: line.officer,
      },
    });
  });
  rows.sort((a, b) => String(a.values.date).localeCompare(String(b.values.date)));
  return {
    columns: [
      ...NAME,
      money('principal', 'Principal Due'),
      money('interest', 'Interest Due'),
      money('fees', 'Fees Due'),
      money('due', 'Total Due'),
      money('paid', 'TotalPaid'),
      money('unpaid', 'UnPaid'),
      date('date', 'ExpectedDate'),
      text('officer', 'Loan Officer'),
    ],
    rows,
    totals: addUp(rows, ['principal', 'interest', 'fees', 'due', 'paid', 'unpaid']),
    note: 'The instalments due in this period, and how much of each has been paid so far.',
  };
}

// Borrowers, with what they still owe. The period is the registration date.
async function borrowers(filters: Filters): Promise<Report> {
  const branch = optional('b.branch_id', filters.branchId);
  const [found] = await db.query<RowDataPacket[]>(
    `SELECT b.id, b.full_name, b.gender, b.phone, b.address1, b.occupation, b.registration_date,
            ${staffName('u')} AS registered_by,
            (SELECT COUNT(*) FROM loans l WHERE l.borrower_id = b.id AND l.status IN ('active', 'closed', 'restructured')) AS loans,
            (SELECT COUNT(*) FROM loans l WHERE l.borrower_id = b.id AND l.status = 'active') AS active_loans,
            (SELECT COALESCE(SUM(l.principal + l.interest + l.fees + l.penalty), 0) FROM loans l
              WHERE l.borrower_id = b.id AND l.status = 'active') AS cost,
            (SELECT COALESCE(SUM(r.amount), 0) FROM repayments r JOIN loans l ON l.id = r.loan_id
              WHERE l.borrower_id = b.id AND l.status = 'active' AND r.cancelled_at IS NULL) AS paid
       FROM borrowers b JOIN users u ON u.id = b.registered_by
      WHERE b.registration_date BETWEEN ? AND ?${branch.sql}
      ORDER BY b.full_name`,
    [filters.from, filters.to, ...branch.params],
  );
  const rows: Row[] = found
    .filter((row) => filters.type === '' || (filters.type === 'active') === row.active_loans > 0)
    .map((row) => ({
      values: {
        number: String(row.id).padStart(8, '0'),
        name: row.full_name,
        gender: row.gender,
        phone: row.phone,
        address: row.address1,
        occupation: row.occupation,
        registeredOn: row.registration_date,
        registeredBy: row.registered_by,
        loans: row.loans,
        outstanding: round(row.cost - row.paid),
      },
    }));
  return {
    columns: [
      text('number', 'BorrowerID'),
      text('name', 'Full Name'),
      text('gender', 'Gender'),
      text('phone', 'MobileNo'),
      text('address', 'Address'),
      text('occupation', 'Occupation'),
      date('registeredOn', 'Registered On'),
      text('registeredBy', 'RegisteredBy'),
      number('loans', 'Loans'),
      money('outstanding', 'OutStanding'),
    ],
    rows,
    totals: addUp(rows, ['loans', 'outstanding']),
  };
}

export const loanReports: Record<string, ReportMaker> = {
  active,
  closed,
  aging,
  defaulted,
  arrears,
  disbursement,
  'expected-disbursement': expectedDisbursement,
  collections,
  'expected-collections': expectedCollections,
  borrowers,
};
