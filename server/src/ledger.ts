// The books. Every movement of money is written down here as a journal entry, in the same
// transaction as the thing that caused it: if saving a repayment fails, its entry is gone too, so
// the books and the loans can never disagree.
//
// Double entry in one minute: an entry has lines, and each line is on one account. For accounts
// that hold value (cash, loans) a debit means more and a credit means less; for income it is the
// other way round. Both sides are always equal. Examples:
//
//   loan of 1,000,000 paid out      debit  Loans to Borrowers 1,000,000   credit Cash 1,000,000
//   repayment of 287,500            debit  Cash 287,500                   credit Loans 250,000
//                                                                         credit Loan Interest 32,500
//                                                                         credit Loan Fees 5,000
//
// Interest, fees and penalties count as income when they are received, not when they are charged.

import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import { HttpError } from './validate.js';

// The accounts the app books to by itself (accounts.system_key, made by setup-db.ts).
export type SystemAccount =
  | 'cash'
  | 'mobile'
  | 'bank'
  | 'loans'
  | 'debtors'
  | 'advances'
  | 'interbranch'
  | 'creditors'
  | 'deductions'
  | 'capital'
  | 'interest'
  | 'fees'
  | 'penalties'
  | 'salaries';

export type EntryKind =
  | 'disbursement'
  | 'repayment'
  | 'addition'
  | 'restructure'
  | 'loan_transfer'
  | 'expense'
  | 'income'
  | 'debtor'
  | 'debtor_payment'
  | 'creditor'
  | 'creditor_payment'
  | 'banking'
  | 'advance'
  | 'payroll'
  | 'manual';

// One line: the account (its id, or its key), and either a debit or a credit.
export type EntryLine = { account: number | SystemAccount; debit?: number; credit?: number };

const toCents = (amount: number) => Math.round(amount * 100);

export async function postEntry(
  connection: PoolConnection,
  entry: {
    kind: EntryKind;
    sourceId: number | null;
    branchId: number;
    date: string;
    title: string;
    description?: string | null;
    userId: number;
    lines: EntryLine[];
  },
): Promise<number> {
  // A part that is zero (a repayment without a penalty, say) needs no line.
  const lines = entry.lines.filter((line) => toCents(line.debit ?? 0) !== 0 || toCents(line.credit ?? 0) !== 0);
  const debit = lines.reduce((total, line) => total + toCents(line.debit ?? 0), 0);
  const credit = lines.reduce((total, line) => total + toCents(line.credit ?? 0), 0);
  // A mistake in our own code, never in what was typed: stop before anything is saved.
  if (lines.length < 2 || debit !== credit) throw new Error(`Journal entry "${entry.title}" does not balance`);

  // Turn the keys ('cash') into account ids.
  const keys = lines.map((line) => line.account).filter((account) => typeof account === 'string');
  const ids = new Map<string, number>();
  if (keys.length > 0) {
    const [rows] = await connection.query<RowDataPacket[]>('SELECT id, system_key FROM accounts WHERE system_key IN (?)', [
      keys,
    ]);
    for (const row of rows) ids.set(row.system_key, row.id);
  }
  const idOf = (account: number | SystemAccount) => {
    const id = typeof account === 'number' ? account : ids.get(account);
    if (!id) throw new Error(`Account "${account}" is missing. Run "npm run db:setup"`);
    return id;
  };

  const [result] = await connection.query<ResultSetHeader>('INSERT INTO journal_entries SET ?', [
    {
      branch_id: entry.branchId,
      entry_date: entry.date,
      kind: entry.kind,
      source_id: entry.sourceId,
      title: entry.title.slice(0, 200),
      description: entry.description?.slice(0, 500) || null,
      created_by: entry.userId,
    },
  ]);
  await connection.query('INSERT INTO journal_lines (entry_id, account_id, debit, credit) VALUES ?', [
    lines.map((line) => [result.insertId, idOf(line.account), line.debit ?? 0, line.credit ?? 0]),
  ]);
  return result.insertId;
}

// Cancels what was booked for a repayment, expense … that is being cancelled. The entry stays
// visible but no longer counts.
export async function cancelEntry(
  connection: PoolConnection,
  kind: EntryKind,
  sourceId: number,
  userId: number,
  reason: string | null,
) {
  await connection.query(
    `UPDATE journal_entries SET cancelled_at = NOW(), cancelled_by = ?, cancel_reason = ?
      WHERE kind = ? AND source_id = ? AND cancelled_at IS NULL`,
    [userId, reason, kind, sourceId],
  );
}

// Checks the account picked as "Payment Mode" (Cash in Hand, Mobile Money, a bank account).
export async function moneyAccount(connection: PoolConnection, accountId: number): Promise<{ id: number; name: string }> {
  const [[account]] = await connection.query<RowDataPacket[]>(
    'SELECT id, name FROM accounts WHERE id = ? AND is_money = 1 AND is_active = 1',
    [accountId],
  );
  if (!account) throw new HttpError(400, 'Choose the payment mode');
  return { id: account.id, name: account.name };
}

// Checks an account that must be of a certain type, e.g. the expense name (Rent, Transport …).
export async function accountOfType(
  connection: PoolConnection,
  accountId: number,
  type: 'income' | 'expense',
  label: string,
): Promise<{ id: number; name: string }> {
  const [[account]] = await connection.query<RowDataPacket[]>(
    'SELECT id, name FROM accounts WHERE id = ? AND type = ? AND is_active = 1',
    [accountId, type],
  );
  if (!account) throw new HttpError(400, `Choose ${label}`);
  return { id: account.id, name: account.name };
}
