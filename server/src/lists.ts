// What every list of the finance screens has in common: one branch, a period, a search box, and
// the same way of writing a staff member's name.

import type { Request } from 'express';
import type { SignedInUser } from './auth.js';
import { likePattern } from './db.js';
import { optionalDate } from './validate.js';

// For messages: 1500 → "TZS 1,500.00".
export const tzs = (amount: number) =>
  `TZS ${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// SQL for a staff member's name; `table` is how the users table is called in the query.
export const staffName = (table: string) => `COALESCE(NULLIF(${table}.full_name, ''), ${table}.username)`;

// Builds the WHERE part of a list from ?branchId=1&from=2026-12-01&to=2026-12-31&search=rent.
// `branch` and `date` are the columns to compare; `search` are the columns to look in.
// The typed values go in `params` (the ? marks), never in the SQL text itself.
export function listFilter(query: Request['query'], columns: { branch: string; date: string; search: string[] }) {
  const where = [`${columns.branch} = ?`];
  const params: unknown[] = [Number(query.branchId) || 0];
  const from = optionalDate(query.from, 'Start Date');
  const to = optionalDate(query.to, 'End Date');
  const search = typeof query.search === 'string' ? query.search.trim().slice(0, 100) : '';
  if (from) {
    where.push(`${columns.date} >= ?`);
    params.push(from);
  }
  if (to) {
    where.push(`${columns.date} <= ?`);
    params.push(to);
  }
  if (search) {
    where.push(`(${columns.search.map((column) => `${column} LIKE ?`).join(' OR ')})`);
    params.push(...columns.search.map(() => likePattern(search)));
  }
  return { where, params };
}

// The most rows a list sends at once. Totals are always added up over everything that matches.
export const MAX_ROWS = 1000;

// In the lists of H Resource, staff of some branches only see colleagues who work in one of those
// branches (and themselves). `table` is how the users table is called in the query.
export function visibleStaff(user: SignedInUser, table: string): { sql: string; params: unknown[] } {
  if (!user.branchIds) return { sql: '1 = 1', params: [] };
  return {
    sql: `(${table}.id = ? OR (${table}.all_branches = 0 AND EXISTS (
             SELECT 1 FROM user_branches vb WHERE vb.user_id = ${table}.id AND vb.branch_id IN (?))))`,
    params: [user.id, [0, ...user.branchIds]],
  };
}
