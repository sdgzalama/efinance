// Staff: the people who sign in to the admin side (H Resource → Staff).
//
//   GET  /api/staff?view=active&search=…   the list; view: active | duty (not on leave) | suspended |
//                                          blocked
//   GET  /api/staff/4                      one of them
//   POST /api/staff                        a new member of staff, with a first password
//   PUT  /api/staff/4                      change details, role or branches
//   POST /api/staff/4/block                { "blocked": true } or false
//   POST /api/staff/4/suspend              { "until": "2026-12-31" }, or null to end it
//   POST /api/staff/4/password             a new password, when someone forgot theirs
//
// Staff are never deleted: their name stays on every loan and payment they worked on. A password
// given here works once: the person must choose their own when they sign in.

import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import { checkNewPassword, hashPassword, requireAuth, requirePermission, signedInUser, type SignedInUser } from '../auth.js';
import { db, likePattern, mysqlErrorCode, withTransaction } from '../db.js';
import { visibleStaff } from '../lists.js';
import { today } from '../loanMath.js';
import { HttpError, idParam, oneOf, optionalPhone, optionalText, requiredDate, requiredId, requiredText } from '../validate.js';
import { isWithin, loadRole } from './roles.js';

export const staffRouter = Router();
staffRouter.use(requireAuth);

// --- Reading ---

async function loadStaff(where: string, params: unknown[]) {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT u.id, u.username, u.full_name, u.gender, u.address, u.phone, u.email, u.all_branches, u.is_active,
            IF(u.suspended_until >= CURDATE(), u.suspended_until, NULL) AS suspended_until,
            u.must_change_password, u.last_login_at, r.id AS role_id, r.name AS role, r.is_admin
       FROM users u JOIN roles r ON r.id = u.role_id
      WHERE ${where} ORDER BY COALESCE(NULLIF(u.full_name, ''), u.username)`,
    params,
  );
  const [branches] = await db.query<RowDataPacket[]>(
    'SELECT ub.user_id, b.id, b.name FROM user_branches ub JOIN branches b ON b.id = ub.branch_id ORDER BY b.name',
  );
  return rows.map((row) => ({
    id: row.id as number,
    staffNumber: String(row.id).padStart(4, '0'),
    username: row.username as string,
    fullName: row.full_name as string | null,
    gender: row.gender as string | null,
    address: row.address as string | null,
    phone: row.phone as string | null,
    email: row.email as string | null,
    roleId: row.role_id as number,
    role: row.role as string,
    isAdmin: row.is_admin === 1,
    allBranches: row.all_branches === 1,
    branches: branches.filter((item) => item.user_id === row.id).map(({ id, name }) => ({ id, name })),
    isActive: row.is_active === 1,
    suspendedUntil: row.suspended_until as string | null,
    mustChangePassword: row.must_change_password === 1,
    lastLoginAt: row.last_login_at as string | null,
  }));
}

async function loadOne(id: number) {
  const [member] = await loadStaff('u.id = ?', [id]);
  if (!member) throw new HttpError(404, 'Staff member not found');
  return member;
}

const NOT_SUSPENDED = '(u.suspended_until IS NULL OR u.suspended_until < CURDATE())';
const VIEWS: Record<string, string> = {
  active: `u.is_active = 1 AND ${NOT_SUSPENDED}`,
  duty: `u.is_active = 1 AND ${NOT_SUSPENDED} AND NOT EXISTS (
    SELECT 1 FROM leaves l WHERE l.user_id = u.id AND l.status = 'approved' AND CURDATE() BETWEEN l.from_on AND l.to_on)`,
  suspended: 'u.is_active = 1 AND u.suspended_until >= CURDATE()',
  blocked: 'u.is_active = 0',
};

staffRouter.get('/', requirePermission('hr.view', 'staff.save'), async (req, res) => {
  const view = VIEWS[String(req.query.view)] ?? VIEWS.active!;
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
  const like = likePattern(search);
  const visible = visibleStaff(signedInUser(res), 'u');
  const staff = await loadStaff(
    `${view} AND ${visible.sql} AND (u.full_name LIKE ? OR u.username LIKE ? OR u.phone LIKE ? OR u.email LIKE ? OR r.name LIKE ?)`,
    [...visible.params, like, like, like, like, like],
  );
  res.json({ staff });
});

staffRouter.get('/:id', requirePermission('hr.view', 'staff.save'), async (req, res) => {
  res.json({ member: await loadOne(idParam(req.params.id)) });
});

// --- Changing ---

// Nobody can change someone who may do more than they do: whoever resets an administrator's
// password could sign in as that administrator.
async function changeable(user: SignedInUser, id: number) {
  const member = await loadOne(id);
  const role = await loadRole(member.roleId);
  const branchesWithin =
    !user.branchIds || (!member.allBranches && member.branches.every((branch) => user.branchIds!.includes(branch.id)));
  if (!isWithin(user, role) || !branchesWithin) {
    throw new HttpError(403, "This person may do more than you, so you can't change them");
  }
  return member;
}

type Details = {
  details: Record<string, string | number | null>;
  branchIds: number[]; // empty = all branches
};

async function readDetails(user: SignedInUser, body: Record<string, unknown>): Promise<Details> {
  const email = optionalText(body.email, 'Email', 150);
  if (email && !/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, 'Email is not a valid address');
  const username = requiredText(body.username, 'the username', 50);
  if (!/^[\w.-]{3,50}$/.test(username)) {
    throw new HttpError(400, 'A username has 3 letters or more: letters, numbers, dots and dashes, no spaces');
  }
  const roleId = requiredId(body.roleId, 'the role');
  if (!isWithin(user, await loadRole(roleId))) {
    throw new HttpError(403, "You can't give a role that may do more than you");
  }

  const allBranches = body.allBranches === true;
  const branchIds = allBranches || !Array.isArray(body.branchIds) ? [] : [...new Set(body.branchIds.map(Number))];
  if (!allBranches && branchIds.length === 0) throw new HttpError(400, 'Choose at least one branch');
  if (user.branchIds && (allBranches || !branchIds.every((id) => user.branchIds!.includes(id)))) {
    throw new HttpError(403, 'You can only choose branches you work in yourself');
  }
  if (branchIds.length > 0) {
    const [found] = await db.query<RowDataPacket[]>('SELECT id FROM branches WHERE id IN (?)', [branchIds]);
    if (found.length !== branchIds.length) throw new HttpError(400, 'Choose the branches again');
  }
  return {
    details: {
      username,
      full_name: requiredText(body.fullName, 'full name', 100),
      gender: oneOf(body.gender, 'gender', ['Male', 'Female'] as const),
      address: optionalText(body.address, 'Address', 255),
      phone: optionalPhone(body.phone, 'Phone'),
      email,
      role_id: roleId,
      all_branches: allBranches ? 1 : 0,
    },
    branchIds,
  };
}

async function saveBranches(connection: PoolConnection, userId: number, branchIds: number[]) {
  await connection.query('DELETE FROM user_branches WHERE user_id = ?', [userId]);
  if (branchIds.length > 0) {
    await connection.query('INSERT INTO user_branches (user_id, branch_id) VALUES ?', [
      branchIds.map((branchId) => [userId, branchId]),
    ]);
  }
}

function explainDuplicate(error: unknown): never {
  if (mysqlErrorCode(error) === 'ER_DUP_ENTRY') throw new HttpError(409, 'This username is already taken');
  throw error;
}

staffRouter.post('/', requirePermission('staff.save'), async (req, res) => {
  const body = req.body ?? {};
  const { details, branchIds } = await readDetails(signedInUser(res), body);
  const passwordHash = await hashPassword(checkNewPassword(body.password));
  const id = await withTransaction(async (connection) => {
    const [result] = await connection.query<ResultSetHeader>('INSERT INTO users SET ?', [
      { ...details, password_hash: passwordHash, must_change_password: 1 },
    ]);
    await saveBranches(connection, result.insertId, branchIds);
    return result.insertId;
  }).catch(explainDuplicate);
  res.status(201).json({ member: await loadOne(id) });
});

staffRouter.put('/:id', requirePermission('staff.save'), async (req, res) => {
  const user = signedInUser(res);
  const member = await changeable(user, idParam(req.params.id));
  const { details, branchIds } = await readDetails(user, req.body ?? {});
  // Your own role and branches: someone else must change those, so nobody locks themselves out
  // and there is always an administrator left.
  if (member.id === user.id) {
    const before = [...member.branches.map((branch) => branch.id)].sort().join();
    if (
      details.role_id !== member.roleId ||
      details.all_branches !== Number(member.allBranches) ||
      [...branchIds].sort().join() !== before
    ) {
      throw new HttpError(403, "You can't change your own role or branches");
    }
  }
  await withTransaction(async (connection) => {
    await connection.query('UPDATE users SET ? WHERE id = ?', [details, member.id]);
    await saveBranches(connection, member.id, branchIds);
  }).catch(explainDuplicate);
  res.json({ member: await loadOne(member.id) });
});

// Someone else on whom the buttons Block, Suspend and Reset password work.
async function otherMember(user: SignedInUser, id: number, word: string) {
  if (id === user.id) throw new HttpError(403, `You can't ${word} yourself`);
  return changeable(user, id);
}

staffRouter.post('/:id/block', requirePermission('staff.save'), async (req, res) => {
  const member = await otherMember(signedInUser(res), idParam(req.params.id), 'block');
  const blocked = req.body?.blocked === true;
  await db.query('UPDATE users SET is_active = ? WHERE id = ?', [blocked ? 0 : 1, member.id]);
  if (blocked) await db.query('DELETE FROM sessions WHERE user_id = ?', [member.id]); // signed out everywhere
  res.json({ member: await loadOne(member.id) });
});

staffRouter.post('/:id/suspend', requirePermission('staff.save'), async (req, res) => {
  const member = await otherMember(signedInUser(res), idParam(req.params.id), 'suspend');
  const until = req.body?.until ? requiredDate(req.body.until, 'The last day') : null;
  if (until && until < today()) throw new HttpError(400, 'The last day is already over');
  await db.query('UPDATE users SET suspended_until = ? WHERE id = ?', [until, member.id]);
  if (until) await db.query('DELETE FROM sessions WHERE user_id = ?', [member.id]);
  res.json({ member: await loadOne(member.id) });
});

staffRouter.post('/:id/password', requirePermission('staff.save'), async (req, res) => {
  const user = signedInUser(res);
  if (idParam(req.params.id) === user.id) throw new HttpError(403, 'Change your own password in My Profile');
  const member = await changeable(user, idParam(req.params.id));
  await db.query('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?', [
    await hashPassword(checkNewPassword(req.body?.password)),
    member.id,
  ]);
  await db.query('DELETE FROM sessions WHERE user_id = ?', [member.id]);
  res.json({ ok: true });
});
