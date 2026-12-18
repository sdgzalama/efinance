// Roles and permissions (Settings → Users & Roles).
//
//   GET    /api/roles        every role with its permissions and how many staff have it, and the
//                            list of all permissions with their labels (for the check boxes)
//   POST   /api/roles        a new role: { name, permissions: ['loans.view', …] }
//   PUT    /api/roles/2      change it; it works at once for everyone who has the role
//   DELETE /api/roles/2      refused while staff have it
//
// Nobody can hand out more than they may do themselves, and "Administrator" never changes.

import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { requireAuth, requirePermission, signedInUser, type SignedInUser } from '../auth.js';
import { db, mysqlErrorCode, withTransaction } from '../db.js';
import { ALL_PERMISSIONS, PERMISSION_GROUPS, type Permission } from '../permissions.js';
import { HttpError, idParam, requiredText } from '../validate.js';

export const rolesRouter = Router();
rolesRouter.use(requireAuth);

type Role = { id: number; name: string; isAdmin: boolean; permissions: Permission[]; staff: number };

async function loadRoles(): Promise<Role[]> {
  const [roles] = await db.query<RowDataPacket[]>(
    `SELECT r.id, r.name, r.is_admin, (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) AS staff
       FROM roles r ORDER BY r.is_admin DESC, r.name`,
  );
  const [allowed] = await db.query<RowDataPacket[]>('SELECT role_id, permission FROM role_permissions');
  return roles.map((role) => {
    const names = new Set(allowed.filter((item) => item.role_id === role.id).map((item) => item.permission));
    return {
      id: role.id,
      name: role.name,
      isAdmin: role.is_admin === 1,
      permissions: role.is_admin ? ALL_PERMISSIONS : ALL_PERMISSIONS.filter((permission) => names.has(permission)),
      staff: role.staff,
    };
  });
}

export async function loadRole(id: number): Promise<Role> {
  const role = (await loadRoles()).find((item) => item.id === id);
  if (!role) throw new HttpError(404, 'Role not found');
  return role;
}

// True when `role` can do nothing that `user` can't do. Also used for staff (routes/staff.ts).
export function isWithin(user: SignedInUser, role: Pick<Role, 'isAdmin' | 'permissions'>): boolean {
  if (user.isAdmin) return true;
  return !role.isAdmin && role.permissions.every((permission) => user.permissions.includes(permission));
}

function readRole(user: SignedInUser, body: Record<string, unknown> | undefined) {
  const name = requiredText(body?.name, 'the name of the role', 50);
  const asked: unknown[] = Array.isArray(body?.permissions) ? body.permissions : [];
  const permissions = ALL_PERMISSIONS.filter((permission) => asked.includes(permission));
  if (!isWithin(user, { isAdmin: false, permissions })) {
    throw new HttpError(403, "You can't allow something you may not do yourself");
  }
  return { name, permissions };
}

// The role someone wants to change or delete.
async function changeable(user: SignedInUser, id: number): Promise<Role> {
  const role = await loadRole(id);
  if (role.isAdmin) throw new HttpError(403, "The role Administrator can always do everything, so it can't be changed");
  if (!isWithin(user, role)) throw new HttpError(403, "This role may do more than you, so you can't change it");
  if (role.name === user.role && !user.isAdmin) throw new HttpError(403, "You can't change your own role");
  return role;
}

function explainDuplicate(error: unknown): never {
  if (mysqlErrorCode(error) === 'ER_DUP_ENTRY') throw new HttpError(409, 'There is already a role with this name');
  throw error;
}

rolesRouter.get('/', requirePermission('roles.save', 'staff.save'), async (_req, res) => {
  res.json({ roles: await loadRoles(), groups: PERMISSION_GROUPS });
});

rolesRouter.post('/', requirePermission('roles.save'), async (req, res) => {
  const { name, permissions } = readRole(signedInUser(res), req.body);
  const id = await withTransaction(async (connection) => {
    const [result] = await connection.query<ResultSetHeader>('INSERT INTO roles (name) VALUES (?)', [name]);
    if (permissions.length > 0) {
      await connection.query('INSERT INTO role_permissions (role_id, permission) VALUES ?', [
        permissions.map((permission) => [result.insertId, permission]),
      ]);
    }
    return result.insertId;
  }).catch(explainDuplicate);
  res.status(201).json({ role: await loadRole(id) });
});

rolesRouter.put('/:id', requirePermission('roles.save'), async (req, res) => {
  const user = signedInUser(res);
  const role = await changeable(user, idParam(req.params.id));
  const { name, permissions } = readRole(user, req.body);
  await withTransaction(async (connection) => {
    await connection.query('UPDATE roles SET name = ? WHERE id = ?', [name, role.id]);
    await connection.query('DELETE FROM role_permissions WHERE role_id = ?', [role.id]);
    if (permissions.length > 0) {
      await connection.query('INSERT INTO role_permissions (role_id, permission) VALUES ?', [
        permissions.map((permission) => [role.id, permission]),
      ]);
    }
  }).catch(explainDuplicate);
  res.json({ role: await loadRole(role.id) });
});

rolesRouter.delete('/:id', requirePermission('roles.save'), async (req, res) => {
  const role = await changeable(signedInUser(res), idParam(req.params.id));
  if (role.staff > 0) {
    throw new HttpError(409, `${role.staff} staff still have this role. Give them another role first`);
  }
  await db.query('DELETE FROM roles WHERE id = ?', [role.id]);
  res.json({ ok: true });
});
