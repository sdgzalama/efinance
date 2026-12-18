// The accounts and the books behind them. Every route needs a signed-in staff member; changing
// accounts and writing in the journal by hand needs the permission books.change.
//
//   GET    /api/accounts?branchId=1          the chart of accounts with their balances (no branch = all)
//   GET    /api/accounts/options?branchId=1  the choices for the forms: money, income and expense accounts
//   POST   /api/accounts                     a new account ("accounting rule" in eFinance)
//   PUT    /api/accounts/5                   rename, bank details, notes, switch on or off
//   DELETE /api/accounts/5                   only an account that was never used
//
//   GET    /api/ledger?account=5&branchId&from&to&userId    one account: opening balance, lines, closing
//          account=money: all the money accounts together (the cash book)
//   GET    /api/journal?branchId&from&to&search&manual=1&cancelled=1     the entries with their lines
//   POST   /api/journal                      an entry typed in by hand
//   POST   /api/journal/12/cancel            … it was a mistake (needs a reason)
//   POST   /api/journal/cancel-all           cancels every hand-typed entry of a period

import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { can, chosenBranch, guardBranch, requireAuth, requirePermission, signedInUser } from '../auth.js';
import { db, mysqlErrorCode, withTransaction } from '../db.js';
import { postEntry } from '../ledger.js';
import { listFilter, MAX_ROWS, staffName } from '../lists.js';
import { cents, round } from '../loanAccount.js';
import {
  HttpError,
  idParam,
  oneOf,
  optionalAmount,
  optionalText,
  pastDate,
  requiredDate,
  requiredId,
  requiredText,
} from '../validate.js';

export const accountsRouter = Router();
export const ledgerRouter = Router();
export const journalRouter = Router();
for (const router of [accountsRouter, ledgerRouter, journalRouter]) router.use(requireAuth);
journalRouter.param('id', guardBranch('journal_entries'));

const TYPES = ['asset', 'liability', 'equity', 'income', 'expense'] as const;
type AccountType = (typeof TYPES)[number];

// What we have and what we spend grow with a debit; what we owe, own and earn grow with a credit.
const growsWithDebit = (type: AccountType) => type === 'asset' || type === 'expense';

// These always match the loans, debtors … they belong to, so nobody may write on them by hand.
const KEPT_BY_APP = ['loans', 'debtors', 'creditors', 'advances', 'interbranch'];

// --- The chart of accounts ---

type AccountRow = RowDataPacket & {
  id: number;
  code: string;
  name: string;
  type: AccountType;
  system_key: string | null;
  is_money: 0 | 1;
  bank_name: string | null;
  account_number: string | null;
  notes: string | null;
  is_active: 0 | 1;
  debit: number;
  credit: number;
};

async function loadAccounts(branchId: number) {
  const [rows] = await db.query<AccountRow[]>(
    `SELECT a.id, a.code, a.name, a.type, a.system_key, a.is_money, a.bank_name, a.account_number, a.notes, a.is_active,
            COALESCE(SUM(IF(e.id IS NULL, 0, l.debit)), 0) AS debit,
            COALESCE(SUM(IF(e.id IS NULL, 0, l.credit)), 0) AS credit
       FROM accounts a
       LEFT JOIN journal_lines l ON l.account_id = a.id
       LEFT JOIN journal_entries e ON e.id = l.entry_id AND e.cancelled_at IS NULL AND (? = 0 OR e.branch_id = ?)
      GROUP BY a.id
      ORDER BY a.code`,
    [branchId, branchId],
  );
  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    type: row.type,
    isMoney: row.is_money === 1,
    isSystem: row.system_key !== null, // used by the app itself: can be renamed, not switched off
    byHand: !KEPT_BY_APP.includes(row.system_key ?? ''), // may be used in a journal entry
    bankName: row.bank_name,
    accountNumber: row.account_number,
    notes: row.notes,
    isActive: row.is_active === 1,
    balance: round(growsWithDebit(row.type) ? row.debit - row.credit : row.credit - row.debit),
  }));
}

accountsRouter.get('/', requirePermission('books.view'), async (req, res) => {
  res.json({ accounts: await loadAccounts(chosenBranch(req, res)) });
});

accountsRouter.get('/options', requirePermission('books.view', 'finance.record', 'banking.transfer', 'banking.capital', 'loans.disburse', 'loans.change', 'hr.view', 'hr.save'), async (req, res) => {
  const accounts = (await loadAccounts(chosenBranch(req, res))).filter((account) => account.isActive);
  const choices = (type: AccountType) =>
    accounts.filter((account) => account.type === type).map(({ id, name }) => ({ id, name }));
  res.json({
    money: accounts.filter((account) => account.isMoney).map(({ id, name, balance }) => ({ id, name, balance })),
    income: choices('income'),
    expense: choices('expense'),
  });
});

// Every type has its own thousand: assets 1…, liabilities 2…, equity 3…, income 4…, expenses 5….
// The next code is ten after the last one; when those run out, the first gap.
function nextCode(type: AccountType, isMoney: boolean, used: string[]): string {
  const first = (TYPES.indexOf(type) + 1) * 1000;
  const [from, to] = type === 'asset' ? (isMoney ? [first, first + 99] : [first + 100, first + 899]) : [first, first + 999];
  const taken = new Set(used.map(Number).filter((code) => code >= from && code <= to));
  const next = taken.size === 0 ? from : Math.floor(Math.max(...taken) / 10) * 10 + 10;
  if (next <= to) return String(next);
  for (let code = from; code <= to; code++) if (!taken.has(code)) return String(code);
  throw new HttpError(409, 'There are no free account codes left for this type');
}

// Two accounts with the same name would be mixed up in every list.
function explainDuplicate(error: unknown): never {
  if (mysqlErrorCode(error) === 'ER_DUP_ENTRY') throw new HttpError(409, 'An account with this name already exists');
  throw error;
}

const readDetails = (body: Record<string, unknown> | undefined, isMoney: boolean) => ({
  name: requiredText(body?.name, 'the account name', 100),
  notes: optionalText(body?.notes, 'Notes', 500),
  bank_name: isMoney ? optionalText(body?.bankName, 'Bank Name', 100) : null,
  account_number: isMoney ? optionalText(body?.accountNumber, 'Account Number', 50) : null,
});

accountsRouter.post('/', requirePermission('books.change'), async (req, res) => {
  const type = oneOf(req.body?.type, 'the account type', TYPES);
  const isMoney = type === 'asset' && req.body?.isMoney === true;
  const details = readDetails(req.body, isMoney);
  const id = await withTransaction(async (connection) => {
    const [codes] = await connection.query<RowDataPacket[]>('SELECT code FROM accounts FOR UPDATE');
    const code = nextCode(type, isMoney, codes.map((row) => row.code));
    const [result] = await connection
      .query<ResultSetHeader>('INSERT INTO accounts SET ?', [{ ...details, code, type, is_money: isMoney ? 1 : 0 }])
      .catch(explainDuplicate);
    return result.insertId;
  });
  res.status(201).json({ id });
});

accountsRouter.put('/:id', requirePermission('books.change'), async (req, res) => {
  const id = idParam(req.params.id);
  const isActive = req.body?.isActive !== false;
  const account = (await loadAccounts(0)).find((item) => item.id === id);
  if (!account) throw new HttpError(404, 'Account not found');
  if (!isActive && account.isSystem) throw new HttpError(409, 'The app uses this account itself, so it must stay on');
  if (!isActive && account.isMoney && cents(account.balance) !== 0) {
    throw new HttpError(409, 'There is still money on this account. Move it to another account first');
  }
  await db
    .query('UPDATE accounts SET ? WHERE id = ?', [
      { ...readDetails(req.body, account.isMoney), is_active: isActive ? 1 : 0 },
      id,
    ])
    .catch(explainDuplicate);
  res.json({ ok: true });
});

accountsRouter.delete('/:id', requirePermission('books.change'), async (req, res) => {
  const id = idParam(req.params.id);
  const [[account]] = await db.query<RowDataPacket[]>('SELECT system_key FROM accounts WHERE id = ?', [id]);
  if (!account) throw new HttpError(404, 'Account not found');
  if (account.system_key !== null) throw new HttpError(409, 'The app uses this account itself, so it can\'t be deleted');
  try {
    await db.query('DELETE FROM accounts WHERE id = ?', [id]);
  } catch (error) {
    // MySQL refuses as long as anything points at it (a foreign key), even something cancelled.
    if (mysqlErrorCode(error) !== 'ER_ROW_IS_REFERENCED_2') throw error;
    throw new HttpError(409, 'This account has been used, so it can\'t be deleted. Switch it off instead');
  }
  res.json({ ok: true });
});

// --- One account over a period: cash book, bank statement, general ledger ---

const MAX_LINES = 5000;

ledgerRouter.get('/', async (req, res) => {
  const user = signedInUser(res);
  const branchId = chosenBranch(req, res); // 0 = all branches
  const userId = Number(req.query.userId) || 0; // 0 = everyone; otherwise "My Cashbook"
  // Everyone may see what they recorded themselves.
  if (!can(user, 'books.view') && userId !== user.id) throw new HttpError(403, 'You can only see your own cash book');
  const from = requiredDate(req.query.from, 'Start Date');
  const to = requiredDate(req.query.to, 'End Date');
  const allMoney = req.query.account === 'money';

  let account: { name: string; type: AccountType } = { name: 'All money accounts', type: 'asset' };
  if (!allMoney) {
    const id = requiredId(req.query.account, 'the account');
    const [[row]] = await db.query<AccountRow[]>('SELECT name, type FROM accounts WHERE id = ?', [id]);
    if (!row) throw new HttpError(404, 'Account not found');
    account = { name: row.name, type: row.type };
  }

  // The same choice of lines for the opening balance, the list and the totals.
  const source = `
      FROM journal_lines l
      JOIN journal_entries e ON e.id = l.entry_id AND e.cancelled_at IS NULL
      JOIN accounts a ON a.id = l.account_id
      JOIN users u ON u.id = e.created_by
     WHERE ${allMoney ? 'a.is_money = 1' : 'a.id = ?'} AND (? = 0 OR e.branch_id = ?) AND (? = 0 OR e.created_by = ?)`;
  const params = [...(allMoney ? [] : [Number(req.query.account)]), branchId, branchId, userId, userId];

  const [[before]] = await db.query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(l.debit), 0) AS debit, COALESCE(SUM(l.credit), 0) AS credit ${source} AND e.entry_date < ?`,
    [...params, from],
  );
  const [[during]] = await db.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count, COALESCE(SUM(l.debit), 0) AS debit, COALESCE(SUM(l.credit), 0) AS credit
       ${source} AND e.entry_date BETWEEN ? AND ?`,
    [...params, from, to],
  );
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT l.id, e.id AS entry_id, e.entry_date, e.kind, e.title, e.description, l.debit, l.credit,
            a.name AS account, ${staffName('u')} AS created_by
       ${source} AND e.entry_date BETWEEN ? AND ?
      ORDER BY e.entry_date, e.id, l.id LIMIT ${MAX_LINES}`,
    [...params, from, to],
  );

  const change = (debit: number, credit: number) => (growsWithDebit(account.type) ? debit - credit : credit - debit);
  const opening = round(change(before!.debit, before!.credit));
  let balance = opening;
  res.json({
    account: account.name,
    opening,
    lines: rows.map((row) => {
      balance = round(balance + change(row.debit, row.credit));
      return {
        id: row.id,
        entryId: row.entry_id,
        date: row.entry_date,
        kind: row.kind,
        title: row.title,
        description: row.description,
        account: row.account,
        debit: row.debit,
        credit: row.credit,
        balance, // after this line
        createdBy: row.created_by,
      };
    }),
    count: during!.count,
    debit: round(during!.debit),
    credit: round(during!.credit),
    closing: round(opening + change(during!.debit, during!.credit)),
  });
});

// --- The journal ---

journalRouter.get('/', requirePermission('books.view'), async (req, res) => {
  const { where, params } = listFilter(req.query, {
    branch: 'e.branch_id',
    date: 'e.entry_date',
    search: ['e.title', 'e.description', 'CAST(e.id AS CHAR)'],
  });
  where.push(req.query.cancelled === '1' ? 'e.cancelled_at IS NOT NULL' : 'e.cancelled_at IS NULL');
  if (req.query.manual === '1') where.push("e.kind = 'manual'");

  const [entries] = await db.query<RowDataPacket[]>(
    `SELECT e.id, e.entry_date, e.kind, e.title, e.description, e.created_at, e.cancelled_at, e.cancel_reason,
            ${staffName('u')} AS created_by, ${staffName('x')} AS cancelled_by
       FROM journal_entries e
       JOIN users u ON u.id = e.created_by
       LEFT JOIN users x ON x.id = e.cancelled_by
      WHERE ${where.join(' AND ')}
      ORDER BY e.entry_date DESC, e.id DESC LIMIT ${MAX_ROWS}`,
    params,
  );
  const [lines] =
    entries.length === 0
      ? [[]]
      : await db.query<RowDataPacket[]>(
          `SELECT l.entry_id, l.debit, l.credit, a.name AS account
             FROM journal_lines l JOIN accounts a ON a.id = l.account_id
            WHERE l.entry_id IN (?) ORDER BY l.id`,
          [entries.map((entry) => entry.id)],
        );
  const [[total]] = await db.query<RowDataPacket[]>(
    `SELECT COUNT(DISTINCT e.id) AS count, COALESCE(SUM(l.debit), 0) AS amount
       FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id WHERE ${where.join(' AND ')}`,
    params,
  );

  // Each entry gets its own lines. A Map finds them at once, also with thousands of lines.
  const byEntry = new Map<number, { account: string; debit: number; credit: number }[]>();
  for (const { entry_id, account, debit, credit } of lines) {
    const list = byEntry.get(entry_id) ?? [];
    list.push({ account, debit, credit });
    byEntry.set(entry_id, list);
  }
  res.json({
    entries: entries.map((entry) => ({
      id: entry.id,
      number: String(entry.id).padStart(6, '0'),
      date: entry.entry_date,
      kind: entry.kind,
      title: entry.title,
      description: entry.description,
      lines: byEntry.get(entry.id) ?? [],
      createdBy: entry.created_by,
      createdAt: entry.created_at,
      cancelledOn: entry.cancelled_at,
      cancelledBy: entry.cancelled_by,
      cancelReason: entry.cancel_reason,
    })),
    total: { count: total!.count, amount: round(total!.amount) },
  });
});

journalRouter.post('/', requirePermission('books.change'), async (req, res) => {
  const user = signedInUser(res);
  const branchId = requiredId(req.body?.branchId, 'the branch');
  const date = pastDate(req.body?.date, 'Transaction Date');
  const title = requiredText(req.body?.title, 'Transaction Name', 200);
  const notes = optionalText(req.body?.notes, 'Notes', 500);
  const sent: unknown[] = Array.isArray(req.body?.lines) ? req.body.lines : [];
  if (sent.length < 2 || sent.length > 20) throw new HttpError(400, 'An entry needs 2 to 20 lines');

  const lines = sent.map((value, index) => {
    const line = value as { accountId?: unknown; debit?: unknown; credit?: unknown } | null;
    const debit = optionalAmount(line?.debit, `Debit on line ${index + 1}`) ?? 0;
    const credit = optionalAmount(line?.credit, `Credit on line ${index + 1}`) ?? 0;
    if (debit > 0 === credit > 0) throw new HttpError(400, `Fill in either the debit or the credit on line ${index + 1}`);
    return { account: requiredId(line?.accountId, `the account on line ${index + 1}`), debit, credit };
  });
  const debit = lines.reduce((total, line) => total + cents(line.debit), 0);
  const credit = lines.reduce((total, line) => total + cents(line.credit), 0);
  if (debit !== credit) throw new HttpError(400, 'Debit and credit must be the same in total');

  const allowed = new Set((await loadAccounts(branchId)).filter((item) => item.isActive && item.byHand).map((item) => item.id));
  if (lines.some((line) => !allowed.has(line.account))) {
    throw new HttpError(400, 'One of these accounts is kept by the app itself. Use its own screen instead');
  }
  const [[branch]] = await db.query<RowDataPacket[]>('SELECT id FROM branches WHERE id = ?', [branchId]);
  if (!branch) throw new HttpError(400, 'Choose the branch');

  const id = await withTransaction((connection) =>
    postEntry(connection, { kind: 'manual', sourceId: null, branchId, date, title, description: notes, userId: user.id, lines }),
  );
  res.status(201).json({ id });
});

// Only entries typed in by hand. The others belong to a repayment, an expense … and are cancelled
// there, so the books and the rest can't disagree.
journalRouter.post('/cancel-all', requirePermission('books.change'), async (req, res) => {
  const user = signedInUser(res);
  const branchId = requiredId(req.body?.branchId, 'the branch');
  const from = requiredDate(req.body?.from, 'Start Date');
  const to = requiredDate(req.body?.to, 'End Date');
  const reason = requiredText(req.body?.reason, 'the reason', 500);
  const [changed] = await db.query<ResultSetHeader>(
    `UPDATE journal_entries SET cancelled_at = NOW(), cancelled_by = ?, cancel_reason = ?
      WHERE kind = 'manual' AND cancelled_at IS NULL AND branch_id = ? AND entry_date BETWEEN ? AND ?`,
    [user.id, reason, branchId, from, to],
  );
  res.json({ cancelled: changed.affectedRows });
});

journalRouter.post('/:id/cancel', requirePermission('books.change'), async (req, res) => {
  const id = idParam(req.params.id);
  const user = signedInUser(res);
  const reason = requiredText(req.body?.reason, 'the reason', 500);
  const [[entry]] = await db.query<RowDataPacket[]>('SELECT kind FROM journal_entries WHERE id = ?', [id]);
  if (!entry) throw new HttpError(404, 'Transaction not found');
  if (entry.kind !== 'manual') throw new HttpError(409, 'The app made this entry. Cancel the repayment, expense … it belongs to');
  const [changed] = await db.query<ResultSetHeader>(
    `UPDATE journal_entries SET cancelled_at = NOW(), cancelled_by = ?, cancel_reason = ?
      WHERE id = ? AND cancelled_at IS NULL`,
    [user.id, reason, id],
  );
  if (changed.affectedRows === 0) throw new HttpError(409, 'This is already cancelled');
  res.json({ ok: true });
});
