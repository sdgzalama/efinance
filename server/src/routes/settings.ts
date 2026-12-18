// Settings: the company, its branches and its loan products. Everyone who is signed in may read
// them (receipts and forms need them); changing them needs the permission settings.save.
//
//   GET    /api/settings                 { company: { name, phone, … }, logo }
//   PUT    /api/settings                 save the company's details
//   GET    /api/settings/logo            the logo itself (also without signing in: it is printed)
//   PUT    /api/settings/logo            a new logo: the picture as it is
//   DELETE /api/settings/logo
//   GET    /api/settings/branches        the branches with their details
//   POST   /api/settings/branches        PUT and DELETE /api/settings/branches/2
//   GET    /api/settings/products        the loan products, also the ones no longer offered
//   POST   /api/settings/products        PUT /api/settings/products/1

import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { requireAuth, requirePermission, signedInUser } from '../auth.js';
import { db, mysqlErrorCode } from '../db.js';
import { REPAYMENT_CYCLES } from '../loanMath.js';
import { deleteFile, receiveFile, saveFile, sendFile } from '../files.js';
import { HttpError, idParam, oneOf, optionalAmount, optionalPhone, optionalText, percent, requiredText, wholeNumber } from '../validate.js';

export const settingsRouter = Router();

// --- The company ---

// Name in the database, the word in messages, and the most characters.
const COMPANY = [
  ['name', 'Company name', 100],
  ['address', 'Address', 255],
  ['phone', 'Phone', 50],
  ['email', 'Email', 150],
  ['website', 'Website', 150],
  ['tin', 'TIN', 50],
  // How borrowers can pay: printed on loan statements.
  ['mpesa', 'M-Pesa Lipa number', 50],
  ['airtel', 'Airtel Money Lipa number', 50],
  ['mixx', 'Mixx by Yas Lipa number', 50],
  ['bankName', 'Bank name', 100],
  ['bankAccount', 'Bank account number', 50],
] as const;

async function readSettings(): Promise<Map<string, string>> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT name, value FROM settings');
  return new Map(rows.map((row) => [row.name, row.value]));
}

// Before requireAuth on purpose: the browser can't send the sign-in token along with a picture.
settingsRouter.get('/logo', async (_req, res) => {
  const logo = (await readSettings()).get('logo');
  if (!logo) throw new HttpError(404, 'There is no logo yet');
  await sendFile(res, logo);
});

settingsRouter.use(requireAuth);

settingsRouter.get('/', async (_req, res) => {
  const saved = await readSettings();
  const company = Object.fromEntries(COMPANY.map(([name]) => [name, saved.get(name) ?? '']));
  res.json({ company, logo: saved.get('logo') ?? null });
});

async function saveSetting(name: string, value: string | null) {
  if (value === null) await db.query('DELETE FROM settings WHERE name = ?', [name]);
  else await db.query('INSERT INTO settings (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', [name, value]);
}

settingsRouter.put('/', requirePermission('settings.save'), async (req, res) => {
  requiredText(req.body?.name, 'the company name', 100);
  const values = COMPANY.map(([name, label, max]) => [name, optionalText(req.body?.[name], label, max)] as const);
  for (const [name, value] of values) await saveSetting(name, value);
  res.json({ ok: true });
});

settingsRouter.put('/logo', requirePermission('settings.save'), receiveFile, async (req, res) => {
  const old = (await readSettings()).get('logo');
  const file = await saveFile(req.body, 'images');
  await saveSetting('logo', file.name);
  if (old) await deleteFile(old);
  res.json({ logo: file.name });
});

settingsRouter.delete('/logo', requirePermission('settings.save'), async (_req, res) => {
  const old = (await readSettings()).get('logo');
  await saveSetting('logo', null);
  if (old) await deleteFile(old);
  res.json({ ok: true });
});

// --- Branches ---

function explain(duplicate: string) {
  return (error: unknown): never => {
    if (mysqlErrorCode(error) === 'ER_DUP_ENTRY') throw new HttpError(409, duplicate);
    if (mysqlErrorCode(error) === 'ER_ROW_IS_REFERENCED_2') {
      throw new HttpError(409, 'This branch has borrowers, loans or money in its books, so it must stay');
    }
    throw error;
  };
}
const sameBranch = explain('There is already a branch with this name');
const sameProduct = explain('There is already a loan product with this name');

const readBranch = (body: Record<string, unknown> | undefined) => ({
  name: requiredText(body?.name, 'the name of the branch', 100),
  address: optionalText(body?.address, 'Address', 255),
  phone: optionalPhone(body?.phone, 'Phone'),
});

// Opening and closing branches is for staff who see all of them.
const requireAllBranches: typeof requireAuth = async (_req, res, next) => {
  if (signedInUser(res).branchIds) throw new HttpError(403, 'Only staff of all branches can change the branches');
  next();
};

settingsRouter.get('/branches', async (_req, res) => {
  const [branches] = await db.query<RowDataPacket[]>(
    `SELECT b.id, b.name, b.address, b.phone, (SELECT COUNT(*) FROM borrowers x WHERE x.branch_id = b.id) AS borrowers
       FROM branches b ORDER BY b.name`,
  );
  res.json({ branches });
});

settingsRouter.post('/branches', requirePermission('settings.save'), requireAllBranches, async (req, res) => {
  const [result] = await db
    .query<ResultSetHeader>('INSERT INTO branches SET ?', [readBranch(req.body)])
    .catch(sameBranch);
  res.status(201).json({ id: result.insertId });
});

settingsRouter.put('/branches/:id', requirePermission('settings.save'), requireAllBranches, async (req, res) => {
  const [changed] = await db
    .query<ResultSetHeader>('UPDATE branches SET ? WHERE id = ?', [readBranch(req.body), idParam(req.params.id)])
    .catch(sameBranch);
  if (changed.affectedRows === 0) throw new HttpError(404, 'Branch not found');
  res.json({ ok: true });
});

settingsRouter.delete('/branches/:id', requirePermission('settings.save'), requireAllBranches, async (req, res) => {
  const id = idParam(req.params.id);
  const [[count]] = await db.query<RowDataPacket[]>('SELECT COUNT(*) AS branches FROM branches');
  if (count!.branches === 1) throw new HttpError(409, 'There must always be at least one branch');
  const [[only]] = await db.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS staff FROM users u JOIN user_branches ub ON ub.user_id = u.id
      WHERE u.all_branches = 0 AND ub.branch_id = ?`,
    [id],
  );
  if (only!.staff > 0) throw new HttpError(409, `${only!.staff} staff work in this branch. Give them another branch first`);
  const [gone] = await db.query<ResultSetHeader>('DELETE FROM branches WHERE id = ?', [id]).catch(sameBranch);
  if (gone.affectedRows === 0) throw new HttpError(404, 'Branch not found');
  res.json({ ok: true });
});

// --- Loan products ---

// What a new application starts with; each may stay empty.
function readProduct(body: Record<string, unknown> | undefined) {
  const empty = (value: unknown) => value === undefined || value === null || value === '';
  return {
    name: requiredText(body?.name, 'the name of the loan product', 100),
    is_active: body?.isActive === false ? 0 : 1,
    interest_rate: empty(body?.interestRate) ? null : percent(body?.interestRate, 'Interest rate'),
    repayment_cycle: empty(body?.cycle) ? null : oneOf(body?.cycle, 'the loan term', REPAYMENT_CYCLES),
    installments: empty(body?.installments) ? null : wholeNumber(body?.installments, 'No. of repayments', 1, 1000),
    application_fee: optionalAmount(body?.applicationFee, 'Application fee'),
  };
}

settingsRouter.get('/products', async (_req, res) => {
  const [products] = await db.query<RowDataPacket[]>(
    `SELECT p.*, (SELECT COUNT(*) FROM loans l WHERE l.product_id = p.id) AS loans FROM loan_products p ORDER BY p.name`,
  );
  res.json({
    products: products.map((product) => ({
      id: product.id,
      name: product.name,
      isGroup: product.is_group === 1,
      isActive: product.is_active === 1,
      interestRate: product.interest_rate,
      cycle: product.repayment_cycle,
      installments: product.installments,
      applicationFee: product.application_fee,
      loans: product.loans,
    })),
  });
});

settingsRouter.post('/products', requirePermission('settings.save'), async (req, res) => {
  const [result] = await db
    .query<ResultSetHeader>('INSERT INTO loan_products SET ?', [readProduct(req.body)])
    .catch(sameProduct);
  res.status(201).json({ id: result.insertId });
});

settingsRouter.put('/products/:id', requirePermission('settings.save'), async (req, res) => {
  const id = idParam(req.params.id);
  const product = readProduct(req.body);
  const [[old]] = await db.query<RowDataPacket[]>('SELECT is_group FROM loan_products WHERE id = ?', [id]);
  if (!old) throw new HttpError(404, 'Loan product not found');
  // Without it, or without any normal product, nobody could apply for a loan.
  const [[others]] = await db.query<RowDataPacket[]>(
    'SELECT COUNT(*) AS count FROM loan_products WHERE is_active = 1 AND is_group = ? AND id <> ?',
    [old.is_group, id],
  );
  if (product.is_active === 0 && others!.count === 0) {
    throw new HttpError(409, 'This is the last one that is offered, so it must stay on');
  }
  await db.query('UPDATE loan_products SET ? WHERE id = ?', [product, id]).catch(sameProduct);
  res.json({ ok: true });
});
