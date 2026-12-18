// Checks for what the app sends, before anything goes into the database.
// Each helper either returns a clean value or throws an HttpError; the error handler in index.ts
// turns that into { "error": "message" }, which the app shows as a red notification.

// An error with an HTTP status: 400 = wrong input, 401 = not signed in, 403 = not allowed,
// 404 = not found, 409 = conflicts with what is already stored.
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

// Text that must be filled in, at most `max` characters.
export function requiredText(value: unknown, label: string, max: number): string {
  const text = clean(value);
  if (!text) throw new HttpError(400, `Enter ${label}`);
  if (text.length > max) throw new HttpError(400, `${label} is too long (at most ${max} characters)`);
  return text;
}

// Text that may be left empty (stored as NULL).
export function optionalText(value: unknown, label: string, max: number): string | null {
  const text = clean(value);
  if (text.length > max) throw new HttpError(400, `${label} is too long (at most ${max} characters)`);
  return text || null;
}

// One of a fixed list of choices, e.g. gender.
export function oneOf<T extends string>(value: unknown, label: string, allowed: readonly T[]): T {
  const text = clean(value);
  const match = allowed.find((choice) => choice === text);
  if (!match) throw new HttpError(400, `Choose ${label}`);
  return match;
}

// A date as "YYYY-MM-DD" that really exists (so 2026-02-30 is refused).
export function optionalDate(value: unknown, label: string): string | null {
  const text = clean(value);
  if (!text) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const date = match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
  if (!match || !date || date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3])) {
    throw new HttpError(400, `${label} is not a valid date`);
  }
  return text;
}

export function requiredDate(value: unknown, label: string): string {
  const date = optionalDate(value, label);
  if (!date) throw new HttpError(400, `Enter ${label}`);
  return date;
}

// The day something happened (money received, paid out …): it can't be in the future.
export function pastDate(value: unknown, label: string): string {
  const date = requiredDate(value, label);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  if (date > today) throw new HttpError(400, `${label} can't be in the future`);
  return date;
}

// A phone number: spaces and dashes are removed; then 9 to 15 digits, optionally starting with +.
export function optionalPhone(value: unknown, label: string): string | null {
  const text = clean(value).replace(/[\s-]/g, '');
  if (!text) return null;
  if (!/^\+?\d{9,15}$/.test(text)) throw new HttpError(400, `${label} is not a valid phone number`);
  return text;
}

// An amount of money: zero or more, at most 2 decimals. Empty = NULL.
export function optionalAmount(value: unknown, label: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) throw new HttpError(400, `${label} must be an amount like 150000 or 150000.50`);
  const amount = Number(text);
  if (amount > 9_999_999_999_999) throw new HttpError(400, `${label} is too large`);
  return amount;
}

// An amount of money that must be filled in and be more than zero (e.g. a loan's principal).
export function requiredAmount(value: unknown, label: string): number {
  const amount = optionalAmount(value, label);
  if (amount === null) throw new HttpError(400, `Enter ${label}`);
  if (amount <= 0) throw new HttpError(400, `${label} must be more than 0`);
  return amount;
}

// A whole number from `min` to `max`, e.g. the number of repayments.
export function wholeNumber(value: unknown, label: string, min: number, max: number): number {
  const text = String(value ?? '').trim();
  if (!text) throw new HttpError(400, `Enter ${label}`);
  if (!/^\d+$/.test(text)) throw new HttpError(400, `${label} must be a whole number`);
  const number = Number(text);
  if (number < min || number > max) throw new HttpError(400, `${label} must be from ${min} to ${max}`);
  return number;
}

// A percentage such as 10 or 12.5 (0 to 1000, at most 3 decimals).
export function percent(value: unknown, label: string): number {
  const text = String(value ?? '').trim();
  if (!text) throw new HttpError(400, `Enter ${label}`);
  if (!/^\d+(\.\d{1,3})?$/.test(text)) throw new HttpError(400, `${label} must be a number like 10 or 12.5`);
  const number = Number(text);
  if (number > 1000) throw new HttpError(400, `${label} is too large`);
  return number;
}

// The id of something picked from a list, e.g. the loan officer.
export function requiredId(value: unknown, label: string): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, `Choose ${label}`);
  return id;
}

// The number in a web address such as /api/borrowers/16.
export function idParam(value: unknown): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(404, 'Not found');
  return id;
}
