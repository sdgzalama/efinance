// Turning numbers and dates into text, the same way on every screen.

import type { AccountType, LoanStatus, RepaymentCycle, RepaymentType } from './types'

// 1050000 → "1,050,000.00" (eFinance shows every amount with two decimals).
export function money(amount: number): string {
  return amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// For chart axes: 250000 → "250K", 1500000 → "1.5M".
export function compactNumber(value: number): string {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value)
}

// "2026-12-15" → "15.12.2026" (the date style eFinance uses). Empty stays empty.
export function dateText(isoDate: string | null): string {
  if (!isoDate) return ''
  const [year, month, day] = isoDate.split('-')
  return `${day}.${month}.${year}`
}

// "2026-12-15 10:20:30" → "15.12.2026 10:20".
export function dateTimeText(value: string | null): string {
  if (!value) return ''
  const [date, time = ''] = value.split(' ')
  return `${dateText(date!)} ${time.slice(0, 5)}`
}

// A date as "YYYY-MM-DD" on this device's calendar (what date boxes expect).
export function isoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

export function todayIso(): string {
  return isoDate(new Date())
}

// eFinance's date choices above its lists and reports.
export const PERIODS = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This Week' },
  { value: 'month', label: 'This Month' },
  { value: 'last-month', label: 'Last Month' },
  { value: '3-months', label: 'Last 3 Months' },
  { value: '6-months', label: 'Last 6 Months' },
  { value: 'year', label: 'This Year' },
  { value: 'last-year', label: 'Last Year' },
]

// The chosen period and its first and last day. preset 'custom' = dates typed in by hand.
export type Period = { preset: string; from: string; to: string }

// 'last-month' → { from: "2026-11-01", to: "2026-11-30" }. Weeks run from Monday.
export function periodDates(preset: string): Period {
  const now = new Date()
  const [year, month, day] = [now.getFullYear(), now.getMonth(), now.getDate()]
  const range = (from: Date, to: Date = now) => ({ preset, from: isoDate(from), to: isoDate(to) })
  // new Date(year, month + 1, 0) is the last day of `month`.
  switch (preset) {
    case 'week':
      return range(new Date(year, month, day - ((now.getDay() + 6) % 7)))
    case 'month':
      return range(new Date(year, month, 1))
    case 'last-month':
      return range(new Date(year, month - 1, 1), new Date(year, month, 0))
    case '3-months':
      return range(new Date(year, month - 2, 1))
    case '6-months':
      return range(new Date(year, month - 5, 1))
    case 'year':
      return range(new Date(year, 0, 1))
    case 'last-year':
      return range(new Date(year - 1, 0, 1), new Date(year - 1, 11, 31))
    case 'all':
      return { preset, from: '', to: '' }
    default:
      return range(now)
  }
}

// What someone typed in an amount box as a number: "1,500" → 1500, nonsense → 0.
export function toNumber(text: string): number {
  return Number(text.replace(/,/g, '')) || 0
}

// 1, 'expense' → "1 expense"; 3, 'expense' → "3 expenses".
export function plural(count: number, word: string): string {
  if (count === 1) return `1 ${word}`
  return `${count.toLocaleString('en-US')} ${word.endsWith('y') ? `${word.slice(0, -1)}ies` : `${word}s`}`
}

// The names of the five types of account.
export const ACCOUNT_TYPES: Record<AccountType, string> = {
  asset: 'Asset',
  liability: 'Liability',
  equity: 'Equity',
  income: 'Income',
  expense: 'Expense',
}

// A date one period later: monthly "2026-01-31" → "2026-02-28", weekly +7 days, daily +1 day.
// Used to suggest the first payment date; the server works out the real schedule.
export function addPeriod(isoDate: string, cycle: RepaymentCycle): string {
  const [year, month, day] = isoDate.split('-').map(Number)
  let next: Date
  if (cycle === 'monthly') {
    const daysInNextMonth = new Date(year, month + 1, 0).getDate()
    next = new Date(year, month, Math.min(day, daysInNextMonth))
  } else {
    next = new Date(year, month - 1, day + (cycle === 'weekly' ? 7 : 1))
  }
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}`
}

// The words eFinance uses for a loan's status.
export const STATUS_LABELS: Record<LoanStatus, string> = {
  pending: 'Awaiting approval',
  reject_requested: 'Awaiting reject',
  approved: 'Awaiting disbursal',
  active: 'Active',
  closed: 'Closed',
  restructured: 'Restructured',
  rejected: 'Rejected',
}

// The "Payment Type" choices when money is received.
export const REPAYMENT_TYPES: Record<RepaymentType, string> = {
  repayment: 'Loan Repayments',
  fees: 'Loan Application Fees',
  penalty: 'Penalty',
}

// The "Loan Term" choices.
export const CYCLE_LABELS: Record<RepaymentCycle, string> = { monthly: 'Monthly', weekly: 'Weekly', daily: 'Daily' }

// 4 weekly instalments → "4 Week(s)", as in eFinance's LoanTerm column.
export function loanTerm(installments: number, cycle: RepaymentCycle): string {
  const unit = { monthly: 'Month(s)', weekly: 'Week(s)', daily: 'Day(s)' }[cycle]
  return `${installments} ${unit}`
}

// 172800 → "2 days ago". Used for "Last seen …".
export function timeAgo(seconds: number): string {
  const units: [number, string][] = [
    [365 * 24 * 3600, 'year'],
    [30 * 24 * 3600, 'month'],
    [24 * 3600, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
  ]
  for (const [size, name] of units) {
    const count = Math.floor(seconds / size)
    if (count >= 1) return `${count} ${name}${count === 1 ? '' : 's'} ago`
  }
  return 'just now'
}

// "Good morning" / "Good afternoon" / "Good evening" / "Good night", from the hour (0–23).
export function greeting(hour: number): string {
  if (hour >= 5 && hour < 12) return 'Good morning'
  if (hour >= 12 && hour < 17) return 'Good afternoon'
  if (hour >= 17 && hour < 21) return 'Good evening'
  return 'Good night'
}
