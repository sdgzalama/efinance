// What every report looks like. Each one answers with columns and rows, so the app has a single
// screen (client/src/pages/ReportPage.tsx) that can show, print and export all of them.

import { staffName } from '../lists.js';
import { round } from '../loanAccount.js';

// How the app writes a value: money "1,500.00", date "16.12.2026", loan = a link to that loan.
export type ColumnKind = 'text' | 'money' | 'date' | 'number' | 'loan';
export type Column = { key: string; label: string; kind: ColumnKind };
export type Value = string | number | null;

// look: 'heading' = a title between the rows ("Revenues"), 'total' = a sum, both bold.
export type Row = { values: Record<string, Value>; look?: 'heading' | 'total' };

export type Report = {
  columns: Column[];
  rows: Row[];
  totals?: Record<string, number>; // the Total line at the bottom
  note?: string; // what the report counts, in a sentence
};

// What can be chosen above a report. Each report uses the ones that make sense for it.
export type Filters = {
  branchId: number; // 0 = all branches
  from: string; // reports about one day use only `to`
  to: string;
  type: string; // "Report Type", e.g. 'restructured'; '' = any
  officerId: number; // 0 = everyone
  accountId: number; // "Payment Mode"; 0 = any
};

export type ReportMaker = (filters: Filters) => Promise<Report>;

// Shorter ways to write the columns.
const column = (kind: ColumnKind) => (key: string, label: string): Column => ({ key, label, kind });
export const text = column('text');
export const money = column('money');
export const date = column('date');
export const number = column('number');
export const loan = column('loan');

// The Total line: adds up these columns of all rows (headings and totals don't count).
export function addUp(rows: Row[], keys: string[]): Record<string, number> {
  const plain = rows.filter((row) => !row.look);
  return Object.fromEntries(
    keys.map((key) => [key, round(plain.reduce((total, row) => total + Number(row.values[key] ?? 0), 0))]),
  );
}

// Adds "AND column = ?" to a query only when something was chosen.
export function optional(sql: string, value: number): { sql: string; params: number[] } {
  return value ? { sql: ` AND ${sql} = ?`, params: [value] } : { sql: '', params: [] };
}

export { round, staffName };
