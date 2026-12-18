import mysql, { type PoolConnection } from 'mysql2/promise';
import { config } from './config.js';

// The API's connection to MySQL, using the DB_ settings from server/.env.
// A "pool" keeps a few connections open and lends one to each request,
// which is much faster than connecting from scratch every time.
export const db = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  connectionLimit: 10,
  // Give dates back as plain text like "2026-12-15", never shifted by time zones.
  dateStrings: true,
  // Give money (DECIMAL columns) back as numbers instead of text.
  decimalNumbers: true,
});

// Every new connection first gets the clock of the business: NOW() and CURDATE() would otherwise use
// the hosting company's own time. MySQL handles this before the first real question.
db.pool.on('connection', (connection) => {
  connection.query('SET time_zone = ?', [config.db.timeZone]);
});

// Runs several changes as one "transaction": either all of them are saved, or (if anything fails
// half-way) none of them are. This keeps the database consistent, e.g. guarantors are never
// half-replaced.
export async function withTransaction<T>(work: (connection: PoolConnection) => Promise<T>): Promise<T> {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

// For searching with LIKE: "amos" → "%amos%" (contains "amos"). LIKE treats % and _ as
// wildcards; this makes them match themselves instead.
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

// MySQL's name for an error, e.g. 'ER_DUP_ENTRY' when a unique value (like a phone number) is taken.
export function mysqlErrorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : undefined;
}
