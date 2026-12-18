// Signing in and staying signed in.
//
// How it works:
//   1. POST /api/auth/login checks the username and password. If they are right it makes a long
//      random "token", stores only its SHA-256 fingerprint in the sessions table, and sends the
//      token to the app.
//   2. The app keeps the token and sends it with every request in the header
//      "Authorization: Bearer <token>".
//   3. requireAuth (below) looks the fingerprint up. No match, expired, or account switched off
//      means 401 "please sign in again".
//   4. POST /api/auth/logout deletes the session, so that token stops working at once.
//
// What someone may do comes from their role (see permissions.ts). Routes ask for it like this:
//   loansRouter.post('/:id/approve', requirePermission('loans.approve'), …)
// Staff can also be limited to some branches; requireAuth and guardBranch refuse the others.

import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { RowDataPacket } from 'mysql2';
import { db } from './db.js';
import { ALL_PERMISSIONS, type Permission } from './permissions.js';
import { HttpError } from './validate.js';

// How long a sign-in lasts before the app asks for the password again.
const SESSION_DAYS = 7;

// After this many wrong passwords for one username, it must wait this long.
const MAX_WRONG = 10;
const WAIT_MINUTES = 15;

// The signed-in staff member, available to every route after requireAuth.
export type SignedInUser = {
  id: number;
  username: string;
  fullName: string | null;
  role: string; // the role's name, e.g. "Administrator"
  isAdmin: boolean; // may do everything
  permissions: Permission[];
  branchIds: number[] | null; // the branches this person may work in; null = all
  mustChangePassword: boolean;
  sessionId: number;
  // Seconds since this user's previous sign-in (for "Last seen 2 days ago"); null the first time.
  secondsSinceLastSeen: number | null;
};

interface UserRow extends RowDataPacket {
  id: number;
  password_hash: string;
  is_active: number;
  last_login_at: string | null;
  suspended_until: string | null; // only when that day hasn't passed yet
}

// A real bcrypt hash of a random password. When the username doesn't exist we still check
// against this, so a wrong username takes as long as a wrong password and nobody can find
// out which usernames exist by timing the answer.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

function fingerprint(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

// A password as it is stored: scrambled in a way that can't be turned back.
export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export function checkNewPassword(value: unknown): string {
  if (typeof value !== 'string' || value.length < 8) {
    throw new HttpError(400, 'The new password must have at least 8 characters');
  }
  // bcrypt only looks at the first 72 bytes, so a longer password would be weaker than it seems.
  if (Buffer.byteLength(value) > 72) throw new HttpError(400, 'The new password is too long');
  return value;
}

// The person behind a token, with everything their role allows; null when the token is no good.
async function loadSession(token: string): Promise<SignedInUser | null> {
  const [[row]] = await db.query<RowDataPacket[]>(
    `SELECT s.id AS session_id, u.id, u.username, u.full_name, u.all_branches, u.must_change_password,
            r.id AS role_id, r.name AS role, r.is_admin,
            TIMESTAMPDIFF(SECOND, s.previous_login_at, NOW()) AS seconds_since_last_seen
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN roles r ON r.id = u.role_id
      WHERE s.token_hash = ? AND s.expires_at > NOW() AND u.is_active = 1
        AND (u.suspended_until IS NULL OR u.suspended_until < CURDATE())`,
    [fingerprint(token)],
  );
  if (!row) return null;

  let permissions = ALL_PERMISSIONS;
  if (!row.is_admin) {
    const [allowed] = await db.query<RowDataPacket[]>('SELECT permission FROM role_permissions WHERE role_id = ?', [
      row.role_id,
    ]);
    const names = new Set(allowed.map((item) => item.permission));
    permissions = ALL_PERMISSIONS.filter((permission) => names.has(permission));
  }
  let branchIds: number[] | null = null;
  if (!row.is_admin && !row.all_branches) {
    const [branches] = await db.query<RowDataPacket[]>('SELECT branch_id FROM user_branches WHERE user_id = ?', [row.id]);
    branchIds = branches.map((item) => item.branch_id);
  }
  return {
    id: row.id,
    username: row.username,
    fullName: row.full_name,
    role: row.role,
    isAdmin: row.is_admin === 1,
    permissions,
    branchIds,
    mustChangePassword: row.must_change_password === 1,
    sessionId: row.session_id,
    secondsSinceLastSeen: row.seconds_since_last_seen,
  };
}

// What the app is told about a user (never the password hash).
function publicUser({ sessionId: _sessionId, branchIds, ...user }: SignedInUser) {
  return { ...user, allBranches: branchIds === null };
}

// Put this in front of any route that needs a signed-in user.
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
  if (!token) throw new HttpError(401, 'Please sign in');
  const user = await loadSession(token);
  if (!user) throw new HttpError(401, 'Your session has ended. Please sign in again');
  if (user.mustChangePassword && req.baseUrl !== '/api/auth') {
    throw new HttpError(403, 'Choose a new password first');
  }
  // The branch a list is asked for (?branchId=1), or something new is put in.
  for (const asked of [req.query.branchId, req.body?.branchId]) checkBranch(user, Number(asked) || 0);
  res.locals.user = user;
  next();
}

// The signed-in user inside a route that is behind requireAuth.
export function signedInUser(res: Response): SignedInUser {
  return res.locals.user as SignedInUser;
}

// --- What someone may do ---

export function can(user: SignedInUser, permission: Permission): boolean {
  return user.permissions.includes(permission);
}

// Put this after requireAuth on an address: only roles with this permission get through. With
// more than one, having any of them is enough.
export function requirePermission(...permissions: Permission[]) {
  return (_req: Request, res: Response, next: NextFunction) => {
    if (!permissions.some((permission) => can(signedInUser(res), permission))) {
      throw new HttpError(403, "You don't have permission to do this");
    }
    next();
  };
}

// --- Branches ---

function checkBranch(user: SignedInUser, branchId: number) {
  if (branchId !== 0 && user.branchIds && !user.branchIds.includes(branchId)) {
    throw new HttpError(403, "You don't work in this branch");
  }
}

// The branch asked for with ?branchId=1; 0 = all branches, only for staff who may see all.
export function chosenBranch(req: Request, res: Response): number {
  const branchId = Number(req.query.branchId) || 0;
  if (branchId === 0 && signedInUser(res).branchIds) throw new HttpError(403, 'Choose one of your branches');
  return branchId;
}

type BranchTable =
  | 'borrowers'
  | 'borrower_groups'
  | 'loans'
  | 'repayments'
  | 'cash_items'
  | 'debts'
  | 'money_transfers'
  | 'journal_entries';

// Refuses a row of another branch.
export async function checkBranchOf(user: SignedInUser, table: BranchTable, id: number) {
  if (!user.branchIds) return;
  const [[row]] = await db.query<RowDataPacket[]>(`SELECT branch_id FROM ${table} WHERE id = ?`, [id]);
  if (row) checkBranch(user, row.branch_id);
}

// The same for every address with an :id in a router:  loansRouter.param('id', guardBranch('loans'))
export function guardBranch(table: BranchTable) {
  return async (_req: Request, res: Response, next: NextFunction, id: string) => {
    await checkBranchOf(signedInUser(res), table, Number(id) || 0);
    next();
  };
}

// --- Signing in and out ---

export const authRouter = Router();

// Wrong passwords per username, kept in memory. It stops someone from trying thousands of them.
const wrongTries = new Map<string, { count: number; until: number }>();

function tooManyTries(name: string): boolean {
  const tries = wrongTries.get(name);
  if (tries && tries.until < Date.now()) wrongTries.delete(name);
  return (wrongTries.get(name)?.count ?? 0) >= MAX_WRONG;
}

function countWrongTry(name: string) {
  for (const [key, tries] of wrongTries) if (tries.until < Date.now()) wrongTries.delete(key);
  const count = (wrongTries.get(name)?.count ?? 0) + 1;
  wrongTries.set(name, { count, until: Date.now() + WAIT_MINUTES * 60_000 });
}

// Sign-in: checks the username and password against the users table in MySQL.
authRouter.post('/login', async (req, res) => {
  const { username, password } = req.body ?? {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
    throw new HttpError(400, 'Enter username and password');
  }
  const name = username.trim().toLowerCase().slice(0, 50);
  if (tooManyTries(name)) {
    throw new HttpError(429, `Too many wrong passwords. Try again in ${WAIT_MINUTES} minutes`);
  }

  // "?" placeholders: mysql2 inserts the value safely, so typed text can never run as SQL (SQL injection).
  const [rows] = await db.query<UserRow[]>(
    `SELECT id, password_hash, is_active, last_login_at,
            IF(suspended_until >= CURDATE(), suspended_until, NULL) AS suspended_until
       FROM users WHERE username = ? LIMIT 1`,
    [username.trim()],
  );
  const user = rows[0];

  // bcrypt scrambles the typed password the same way and compares it with the stored hash.
  const passwordMatches = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);

  // Same message for a wrong username and a wrong password, so it doesn't reveal which usernames exist.
  if (!user || !passwordMatches) {
    countWrongTry(name);
    throw new HttpError(401, 'Invalid username or password');
  }
  wrongTries.delete(name);
  if (!user.is_active) throw new HttpError(403, 'This account is blocked');
  if (user.suspended_until) {
    const day = user.suspended_until.split('-').reverse().join('.');
    throw new HttpError(403, `This account is suspended until ${day}`);
  }

  // 32 random bytes = a token nobody can guess. Only its fingerprint is stored.
  const token = randomBytes(32).toString('base64url');
  await db.query('DELETE FROM sessions WHERE expires_at < NOW()'); // tidy up old sign-ins
  await db.query(
    `INSERT INTO sessions (user_id, token_hash, previous_login_at, expires_at)
     VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL ? DAY))`,
    [user.id, fingerprint(token), user.last_login_at, SESSION_DAYS],
  );
  await db.query('UPDATE users SET last_login_at = NOW() WHERE id = ?', [user.id]);

  const signedIn = await loadSession(token);
  if (!signedIn) throw new HttpError(403, 'This account is blocked');
  res.json({ token, user: publicUser(signedIn) });
});

// Who am I? The app calls this when it starts, to check the saved token is still good.
authRouter.get('/me', requireAuth, (_req, res) => {
  res.json({ user: publicUser(signedInUser(res)) });
});

// My Profile → Change password. Signs this person out on every other device.
authRouter.post('/password', requireAuth, async (req, res) => {
  const user = signedInUser(res);
  const { current } = req.body ?? {};
  const password = checkNewPassword(req.body?.password);
  if (typeof current !== 'string' || !current) throw new HttpError(400, 'Enter your current password');
  const key = user.username.toLowerCase();
  if (tooManyTries(key)) throw new HttpError(429, `Too many wrong passwords. Try again in ${WAIT_MINUTES} minutes`);
  const [[row]] = await db.query<UserRow[]>('SELECT password_hash FROM users WHERE id = ?', [user.id]);
  if (!(await bcrypt.compare(current, row!.password_hash))) {
    countWrongTry(key);
    throw new HttpError(400, 'Your current password is not right');
  }
  if (password === current) throw new HttpError(400, 'Choose a password that is different from the current one');
  await db.query('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?', [
    await hashPassword(password),
    user.id,
  ]);
  await db.query('DELETE FROM sessions WHERE user_id = ? AND id <> ?', [user.id, user.sessionId]);
  res.json({ ok: true });
});

// Sign out: this device's token stops working immediately.
authRouter.post('/logout', requireAuth, async (_req, res) => {
  await db.query('DELETE FROM sessions WHERE id = ?', [signedInUser(res).sessionId]);
  res.json({ ok: true });
});
