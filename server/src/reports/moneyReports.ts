// The financial and accounting reports. All of them are added up from the books (journal_entries
// and journal_lines, see ledger.ts), so they always agree with each other and with the cash book.
// Cancelled entries never count.

import type { RowDataPacket } from 'mysql2';
import { db } from '../db.js';
import type { EntryKind } from '../ledger.js';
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

// The books of one branch (or all), as the FROM part of the queries below.
const BOOKS = `
    FROM journal_lines l
    JOIN journal_entries e ON e.id = l.entry_id AND e.cancelled_at IS NULL
    JOIN accounts a ON a.id = l.account_id`;

type AccountSum = { code: string; name: string; type: string; debit: number; credit: number };

// Debit and credit per account, from `from` (null = the very beginning) up to `to`.
async function sumAccounts(branchId: number, from: string | null, to: string): Promise<AccountSum[]> {
  const branch = optional('e.branch_id', branchId);
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT a.code, a.name, a.type, SUM(l.debit) AS debit, SUM(l.credit) AS credit ${BOOKS}
      WHERE e.entry_date <= ?${from ? ' AND e.entry_date >= ?' : ''}${branch.sql}
      GROUP BY a.id ORDER BY a.code`,
    [to, ...(from ? [from] : []), ...branch.params],
  );
  return rows as unknown as AccountSum[];
}

const sum = (values: number[]) => round(values.reduce((total, value) => total + value, 0));
const heading = (name: string): Row => ({ values: { name }, look: 'heading' });

// "2026-12-16", 1 → "2026-12-15".
function daysEarlier(day: string, days: number): string {
  const earlier = new Date(`${day}T00:00:00Z`);
  earlier.setUTCDate(earlier.getUTCDate() - days);
  return earlier.toISOString().slice(0, 10);
}

// --- Financial ---

// Cash Summary: money in and out per day, over all money accounts.
async function cashSummary(filters: Filters): Promise<Report> {
  const branch = optional('e.branch_id', filters.branchId);
  const account = optional('a.id', filters.accountId);
  const [[before]] = await db.query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(l.debit - l.credit), 0) AS balance ${BOOKS}
      WHERE a.is_money = 1 AND e.entry_date < ?${branch.sql}${account.sql}`,
    [filters.from, ...branch.params, ...account.params],
  );
  const [days] = await db.query<RowDataPacket[]>(
    `SELECT e.entry_date AS day, SUM(l.debit) AS cash_in, SUM(l.credit) AS cash_out ${BOOKS}
      WHERE a.is_money = 1 AND e.entry_date BETWEEN ? AND ?${branch.sql}${account.sql}
      GROUP BY e.entry_date ORDER BY e.entry_date`,
    [filters.from, filters.to, ...branch.params, ...account.params],
  );
  let balance = round(before!.balance);
  const rows: Row[] = [{ values: { date: filters.from, cashIn: null, cashOut: null, balance }, look: 'total' }];
  for (const day of days) {
    balance = round(balance + day.cash_in - day.cash_out);
    rows.push({ values: { date: day.day, cashIn: day.cash_in, cashOut: day.cash_out, balance } });
  }
  return {
    columns: [date('date', 'Date'), money('cashIn', 'Cash In'), money('cashOut', 'Cash Out'), money('balance', 'Balance')],
    rows,
    totals: { ...addUp(rows, ['cashIn', 'cashOut']), balance },
    note: 'The first line is the opening balance. Moving money between two accounts counts as both in and out.',
  };
}

// Revenues: what was earned, per income account.
async function revenues(filters: Filters): Promise<Report> {
  const branch = optional('e.branch_id', filters.branchId);
  const [found] = await db.query<RowDataPacket[]>(
    `SELECT a.code, a.name, COUNT(DISTINCT e.id) AS count, SUM(l.credit - l.debit) AS amount ${BOOKS}
      WHERE a.type = 'income' AND e.entry_date BETWEEN ? AND ?${branch.sql}
      GROUP BY a.id ORDER BY a.code`,
    [filters.from, filters.to, ...branch.params],
  );
  const rows: Row[] = found.map(({ code, name, count, amount }) => ({ values: { code, name, count, amount } }));
  return {
    columns: [text('code', 'Code'), text('name', 'Name'), number('count', 'Transactions'), money('amount', 'Amount')],
    rows,
    totals: addUp(rows, ['count', 'amount']),
    note: 'Interest, fees and penalties count when they are received.',
  };
}

// Expenses: every one, or one line per expense name ("Summary").
async function expenses(filters: Filters): Promise<Report> {
  const branch = optional('e.branch_id', filters.branchId);
  const params = [filters.from, filters.to, ...branch.params];
  const where = `WHERE a.type = 'expense' AND e.entry_date BETWEEN ? AND ?${branch.sql}`;
  if (filters.type === 'summary') {
    const [found] = await db.query<RowDataPacket[]>(
      `SELECT a.code, a.name, COUNT(DISTINCT e.id) AS count, SUM(l.debit - l.credit) AS amount ${BOOKS} ${where}
        GROUP BY a.id ORDER BY a.code`,
      params,
    );
    const rows: Row[] = found.map(({ code, name, count, amount }) => ({ values: { code, name, count, amount } }));
    return {
      columns: [text('code', 'Code'), text('name', 'Name'), number('count', 'Transactions'), money('amount', 'Amount')],
      rows,
      totals: addUp(rows, ['count', 'amount']),
    };
  }
  const [found] = await db.query<RowDataPacket[]>(
    `SELECT e.entry_date, a.code, a.name, e.title, e.description, l.debit - l.credit AS amount, ${staffName('u')} AS staff
       ${BOOKS} JOIN users u ON u.id = e.created_by ${where} ORDER BY e.entry_date, e.id`,
    params,
  );
  const rows: Row[] = found.map((row) => ({
    values: {
      date: row.entry_date,
      code: row.code,
      name: row.name,
      // An expense is titled with its own name; saying it twice adds nothing.
      description: [row.title === row.name ? null : row.title, row.description].filter(Boolean).join(' · '),
      amount: row.amount,
      staff: row.staff,
    },
  }));
  return {
    columns: [
      date('date', 'Date'),
      text('code', 'Code'),
      text('name', 'Name'),
      text('description', 'Descriptions'),
      money('amount', 'Amount'),
      text('staff', 'Staff Name'),
    ],
    rows,
    totals: addUp(rows, ['amount']),
  };
}

const DEBT_PAID =
  '(SELECT COALESCE(SUM(p.amount), 0) FROM debt_payments p WHERE p.debt_id = d.id AND p.cancelled_at IS NULL)';

// Receivable: everything the business is still owed today: running loans and debtors.
async function receivable(filters: Filters): Promise<Report> {
  const branch = optional('l.branch_id', filters.branchId);
  const [loans] = await db.query<RowDataPacket[]>(
    `SELECT l.id, b.full_name AS name, b.phone, l.released_on, l.principal + l.interest + l.fees + l.penalty AS amount,
            COALESCE((SELECT SUM(r.amount) FROM repayments r WHERE r.loan_id = l.id AND r.cancelled_at IS NULL), 0) AS paid
       FROM loans l JOIN borrowers b ON b.id = l.borrower_id
      WHERE l.status = 'active'${branch.sql} ORDER BY b.full_name, l.id`,
    branch.params,
  );
  const rows: Row[] = filters.type === 'debtors' ? [] : loans.map((row) => ({
    values: {
      name: row.name,
      phone: row.phone,
      type: 'Loan',
      loan: row.id,
      date: row.released_on,
      amount: row.amount,
      paid: row.paid,
      balance: round(row.amount - row.paid),
    },
  }));
  if (filters.type !== 'loans') rows.push(...(await openDebts('debtor', filters.branchId)));
  return {
    columns: [
      text('name', 'Full Name'),
      text('phone', 'MobileNo'),
      text('type', 'Type'),
      loan('loan', 'LoanID'),
      date('date', 'Date'),
      money('amount', 'Amount'),
      money('paid', 'Paid'),
      money('balance', 'Balance'),
    ],
    rows,
    totals: addUp(rows, ['amount', 'paid', 'balance']),
    note: 'What is still owed to the business today. For loans this includes the interest still to come.',
  };
}

async function openDebts(kind: 'debtor' | 'creditor', branchId: number): Promise<Row[]> {
  const branch = optional('d.branch_id', branchId);
  const [debts] = await db.query<RowDataPacket[]>(
    `SELECT d.name, d.phone, d.started_on, d.notes, d.amount, ${DEBT_PAID} AS paid FROM debts d
      WHERE d.kind = ? AND d.cancelled_at IS NULL AND d.amount > ${DEBT_PAID}${branch.sql} ORDER BY d.name`,
    [kind, ...branch.params],
  );
  return debts.map((row) => ({
    values: {
      name: row.name,
      phone: row.phone,
      type: kind === 'debtor' ? 'Debtor' : 'Creditor',
      loan: null,
      date: row.started_on,
      notes: row.notes,
      amount: row.amount,
      paid: row.paid,
      balance: round(row.amount - row.paid),
    },
  }));
}

// Payable: everything the business still owes today.
async function payable(filters: Filters): Promise<Report> {
  const rows = await openDebts('creditor', filters.branchId);
  return {
    columns: [
      text('name', 'Full Name'),
      text('phone', 'MobileNo'),
      date('date', 'Date'),
      text('notes', 'Descriptions'),
      money('amount', 'Amount'),
      money('paid', 'Paid'),
      money('balance', 'Balance'),
    ],
    rows,
    totals: addUp(rows, ['amount', 'paid', 'balance']),
    note: 'What the business still owes to creditors today.',
  };
}

// Debtors (or creditors) that began in the period, also the ones already paid.
async function debtors(filters: Filters): Promise<Report> {
  const branch = optional('d.branch_id', filters.branchId);
  const [debts] = await db.query<RowDataPacket[]>(
    `SELECT d.name, d.phone, d.started_on, d.notes, d.amount, ${DEBT_PAID} AS paid, ${staffName('u')} AS created_by
       FROM debts d JOIN users u ON u.id = d.created_by
      WHERE d.kind = ? AND d.cancelled_at IS NULL AND d.started_on BETWEEN ? AND ?${branch.sql}
      ORDER BY d.started_on, d.id`,
    [filters.type === 'creditor' ? 'creditor' : 'debtor', filters.from, filters.to, ...branch.params],
  );
  const rows: Row[] = debts.map((row) => ({
    values: {
      date: row.started_on,
      name: row.name,
      phone: row.phone,
      notes: row.notes,
      amount: row.amount,
      paid: row.paid,
      balance: round(row.amount - row.paid),
      status: row.amount > row.paid ? 'Open' : 'Closed',
      by: row.created_by,
    },
  }));
  return {
    columns: [
      date('date', 'Date'),
      text('name', 'Full Name'),
      text('phone', 'MobileNo'),
      text('notes', 'Descriptions'),
      money('amount', 'Amount'),
      money('paid', 'Paid'),
      money('balance', 'Balance'),
      text('status', 'Status'),
      text('by', 'Created By'),
    ],
    rows,
    totals: addUp(rows, ['amount', 'paid', 'balance']),
  };
}

// Profit & Loss: this period next to the one of the same length just before it.
async function profitLoss(filters: Filters): Promise<Report> {
  const length = Math.round((Date.parse(filters.to) - Date.parse(filters.from)) / 86_400_000) + 1;
  const previousTo = daysEarlier(filters.from, 1);
  const previousFrom = daysEarlier(filters.from, length);
  const [now, before] = await Promise.all([
    sumAccounts(filters.branchId, filters.from, filters.to),
    sumAccounts(filters.branchId, previousFrom, previousTo),
  ]);

  const section = (type: 'income' | 'expense') => {
    const amount = (item?: AccountSum) =>
      item ? round(type === 'income' ? item.credit - item.debit : item.debit - item.credit) : 0;
    const names = new Map([...now, ...before].filter((item) => item.type === type).map((item) => [item.code, item.name]));
    return [...names].sort().map(([code, name]) => {
      const current = amount(now.find((item) => item.code === code));
      const previous = amount(before.find((item) => item.code === code));
      return { values: { name, current, previous, change: round(current - previous) } };
    });
  };
  const income = section('income');
  const spent = section('expense');
  const total = (name: string, values: (key: 'current' | 'previous' | 'change') => number): Row => ({
    values: { name, current: values('current'), previous: values('previous'), change: values('change') },
    look: 'total',
  });
  const of = (rows: typeof income, key: 'current' | 'previous' | 'change') => sum(rows.map((row) => row.values[key]));
  return {
    columns: [
      text('name', 'Name'),
      money('current', 'This period'),
      money('previous', 'Period before'),
      money('change', 'Change'),
    ],
    rows: [
      heading('Revenues'),
      ...income,
      total('Total revenues', (key) => of(income, key)),
      heading('Expenses'),
      ...spent,
      total('Total expenses', (key) => of(spent, key)),
      total('Profit (or loss)', (key) => round(of(income, key) - of(spent, key))),
    ],
    note: `Period before: ${previousFrom.split('-').reverse().join('.')} to ${previousTo.split('-').reverse().join('.')}.`,
  };
}

// --- Accounting ---

// Income Statement: revenues − expenses = net income.
async function incomeStatement(filters: Filters): Promise<Report> {
  const accounts = await sumAccounts(filters.branchId, filters.from, filters.to);
  const income = accounts.filter((item) => item.type === 'income');
  const spent = accounts.filter((item) => item.type === 'expense');
  const totalIncome = sum(income.map((item) => item.credit - item.debit));
  const totalSpent = sum(spent.map((item) => item.debit - item.credit));
  return {
    columns: [text('code', 'Code'), text('name', 'Name'), money('amount', 'Amount')],
    rows: [
      heading('Revenues'),
      ...income.map((item) => ({ values: { code: item.code, name: item.name, amount: round(item.credit - item.debit) } })),
      { values: { name: 'Total revenues', amount: totalIncome }, look: 'total' },
      heading('Expenses'),
      ...spent.map((item) => ({ values: { code: item.code, name: item.name, amount: round(item.debit - item.credit) } })),
      { values: { name: 'Total expenses', amount: totalSpent }, look: 'total' },
      { values: { name: 'Net Income', amount: round(totalIncome - totalSpent) }, look: 'total' },
    ],
  };
}

// What each kind of entry is called in the cash flow.
const FLOWS: Record<EntryKind, [cashIn: string, cashOut: string]> = {
  repayment: ['Loan repayments received', 'Loan repayments'],
  disbursement: ['Loans', 'Loans paid out'],
  addition: ['Addition loans', 'Addition loans paid out'],
  restructure: ['Restructured loans', 'Restructured loans'],
  loan_transfer: ['Loans moved between branches', 'Loans moved between branches'],
  expense: ['Expenses', 'Expenses'],
  income: ['Other incomes', 'Other incomes'],
  debtor: ['Debtors', 'Given to debtors'],
  debtor_payment: ['Received from debtors', 'Debtors'],
  creditor: ['Borrowed from creditors', 'Creditors'],
  creditor_payment: ['Creditors', 'Paid to creditors'],
  banking: ['Capital put in, or money from another branch', 'Capital taken out, or money to another branch'],
  advance: ['Staff advances paid back', 'Staff advances'],
  payroll: ['Payroll', 'Salaries'],
  manual: ['Journal entries', 'Journal entries'],
};

// Cash Flow: why the cash went up or down. An entry that only moves money between two of our own
// accounts changes nothing in total, so it is left out.
async function cashFlow(filters: Filters): Promise<Report> {
  const branch = optional('e.branch_id', filters.branchId);
  const [[before]] = await db.query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(l.debit - l.credit), 0) AS balance ${BOOKS} WHERE a.is_money = 1 AND e.entry_date < ?${branch.sql}`,
    [filters.from, ...branch.params],
  );
  const [found] = await db.query<RowDataPacket[]>(
    `SELECT kind, net > 0 AS is_in, SUM(ABS(net)) AS amount
       FROM (SELECT e.id, e.kind, SUM(l.debit - l.credit) AS net ${BOOKS}
              WHERE a.is_money = 1 AND e.entry_date BETWEEN ? AND ?${branch.sql} GROUP BY e.id) entries
      WHERE net <> 0 GROUP BY kind, is_in ORDER BY amount DESC`,
    [filters.from, filters.to, ...branch.params],
  );
  const flows = (isIn: boolean): Row[] =>
    found
      .filter((row) => (row.is_in === 1) === isIn)
      .map((row) => ({ values: { name: FLOWS[row.kind as EntryKind][isIn ? 0 : 1], amount: round(row.amount) } }));
  const [cashIn, cashOut] = [flows(true), flows(false)];
  const total = (rows: Row[]) => addUp(rows, ['amount']).amount!;
  const change = round(total(cashIn) - total(cashOut));
  return {
    columns: [text('name', 'Name'), money('amount', 'Amount')],
    rows: [
      { values: { name: 'Opening balance', amount: round(before!.balance) }, look: 'total' },
      heading('Cash In'),
      ...cashIn,
      { values: { name: 'Total cash in', amount: total(cashIn) }, look: 'total' },
      heading('Cash Out'),
      ...cashOut,
      { values: { name: 'Total cash out', amount: total(cashOut) }, look: 'total' },
      { values: { name: 'Change', amount: change }, look: 'total' },
      { values: { name: 'Closing balance', amount: round(before!.balance + change) }, look: 'total' },
    ],
    note: 'Cash means all money accounts: Cash in Hand, Mobile Money and the bank.',
  };
}

// Trial Balance on a day: every account with its balance on the debit or the credit side.
// Both sides must be the same; that is the proof that the books are right.
async function trialBalance(filters: Filters): Promise<Report> {
  const rows: Row[] = (await sumAccounts(filters.branchId, null, filters.to))
    .map((item) => ({ item, balance: round(item.debit - item.credit) }))
    .filter(({ balance }) => balance !== 0)
    .map(({ item, balance }) => ({
      values: {
        code: item.code,
        name: item.name,
        debit: balance > 0 ? balance : null,
        credit: balance < 0 ? -balance : null,
      },
    }));
  return {
    columns: [text('code', 'Code'), text('name', 'A/c Name'), money('debit', 'Debit'), money('credit', 'Credit')],
    rows,
    totals: addUp(rows, ['debit', 'credit']),
  };
}

// Balance Sheet on a day: what the business has = what it owes + what belongs to the owners.
async function balanceSheet(filters: Filters): Promise<Report> {
  const accounts = await sumAccounts(filters.branchId, null, filters.to);
  const side = (type: string, sign: 1 | -1) =>
    accounts
      .filter((item) => item.type === type)
      .map((item) => ({ values: { code: item.code, name: item.name, amount: round(sign * (item.debit - item.credit)) } }))
      .filter((row) => row.values.amount !== 0);
  const total = (rows: { values: { amount: number } }[]) => sum(rows.map((row) => row.values.amount));
  const assets = side('asset', 1);
  const liabilities = side('liability', -1);
  // Everything earned minus everything spent since the beginning belongs to the owners too.
  const profit = round(total(side('income', -1)) - total(side('expense', 1)));
  const equity = [...side('equity', -1), { values: { code: '', name: 'Profit so far (incomes − expenses)', amount: profit } }];
  return {
    columns: [text('code', 'Code'), text('name', 'A/c Name'), money('amount', 'Amount')],
    rows: [
      heading('Assets (what we have)'),
      ...assets,
      { values: { name: 'Total assets', amount: total(assets) }, look: 'total' },
      heading('Liabilities (what we owe)'),
      ...liabilities,
      { values: { name: 'Total liabilities', amount: total(liabilities) }, look: 'total' },
      heading("Equity (the owners' part)"),
      ...equity,
      { values: { name: 'Total equity', amount: total(equity) }, look: 'total' },
      { values: { name: 'Total liabilities and equity', amount: round(total(liabilities) + total(equity)) }, look: 'total' },
    ],
  };
}

export const moneyReports: Record<string, ReportMaker> = {
  'cash-summary': cashSummary,
  revenues,
  receivable,
  payable,
  expenses,
  debtors,
  'profit-loss': profitLoss,
  'income-statement': incomeStatement,
  'cash-flow': cashFlow,
  'trial-balance': trialBalance,
  'balance-sheet': balanceSheet,
};
