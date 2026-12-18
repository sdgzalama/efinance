// The shapes of the data the API sends back. Each one matches a reply from server/src/routes.

import type { Permission } from './permissions'

// A signed-in staff member (from /api/auth/login and /api/auth/me).
export type User = {
  id: number
  username: string
  fullName: string | null
  role: string // the name of their role, e.g. "Administrator"
  isAdmin: boolean // may do everything
  permissions: Permission[] // what the role allows; ask with can(user, 'loans.approve')
  allBranches: boolean // false = only works in some branches
  mustChangePassword: boolean // the password was given by someone else: choose a new one first
  secondsSinceLastSeen: number | null // time since the previous sign-in; null = first sign-in ever
}

export type Branch = {
  id: number
  name: string
}

// --- Staff (from /api/staff and /api/roles) ---

// Someone who signs in to the admin side.
export type StaffMember = {
  id: number
  staffNumber: string // "0004"
  username: string
  fullName: string | null
  gender: 'Male' | 'Female' | null
  address: string | null
  phone: string | null
  email: string | null
  roleId: number
  role: string
  isAdmin: boolean
  allBranches: boolean
  branches: Branch[] // the ones they work in, when allBranches is false
  isActive: boolean // false = blocked
  suspendedUntil: string | null // the last day they can't sign in
  mustChangePassword: boolean
  lastLoginAt: string | null
}

// A role and what it allows. The Administrator role may do everything and never changes.
export type Role = { id: number; name: string; isAdmin: boolean; permissions: Permission[]; staff: number }

// One borrower (from /api/borrowers). Empty optional fields come back as null.
export type Borrower = {
  id: number
  clientId: string // the id padded to 8 digits, e.g. "00000016"
  branchId: number
  branchName: string
  groupId: number | null // the group they are a member of
  groupName: string | null
  fullName: string
  gender: 'Male' | 'Female'
  occupation: string
  position: string | null
  address1: string | null
  address2: string | null
  placeOfBirth: string | null
  dateOfBirth: string | null // "YYYY-MM-DD"
  phone: string | null
  checkNumber: string | null // government employees only
  idType: string | null
  idNumber: string | null
  registrationDate: string // "YYYY-MM-DD"
  paymentMethod: string | null
  bankName: string | null
  accountNumber: string | null
  registeredBy: string // the staff member who added the borrower
  activeLoans: number // loans waiting for approval/rejection/disbursal or being repaid
}

export type Guarantor = {
  slot: number // 1 or 2
  fullName: string
  address: string | null
  phone: string | null
  relationship: string | null
}

export type Collateral = {
  itemName: string
  value: number | null
}

// Where a loan is on its journey (see the loans table in server/database/schema.sql):
// pending = Awaiting Approval, reject_requested = Awaiting Reject, approved = Awaiting Disbursal,
// active = paid out and being repaid, closed = fully repaid, restructured, rejected.
export type LoanStatus = 'pending' | 'reject_requested' | 'approved' | 'active' | 'closed' | 'restructured' | 'rejected'

// How often an instalment is due ("Loan Term" in eFinance).
export type RepaymentCycle = 'monthly' | 'weekly' | 'daily'

// One loan as listed on the borrower profile.
export type LoanSummary = {
  id: number
  loanType: string
  interestRate: number
  principal: number
  interest: number
  fees: number
  penalty: number
  paid: number
  outstanding: number
  installments: number
  status: LoanStatus
  releasedOn: string | null
  endDate: string | null
}

// --- Loans (from /api/loans) ---

// Something picked from a list: a loan product or a loan officer.
export type NamedItem = { id: number; name: string }

// isGroup = only for group loans (GROUP LOAN), so the normal application form leaves it out.
export type LoanProduct = NamedItem & { isGroup: boolean }

// The choices on the loan forms (from /api/loans/options). moneyAccounts = where money is kept
// (Cash in Hand, Mobile Money, a bank account): "Payment Mode" and "Paid from".
export type LoanOptions = { products: LoanProduct[]; officers: NamedItem[]; moneyAccounts: NamedItem[] }

// One instalment of the repayment schedule.
export type ScheduleLine = {
  number: number
  dueDate: string
  principal: number
  interest: number
  fees: number
  amount: number // principal + interest + fees
}

// What a loan will cost, worked out by the server (from /api/loans/preview).
export type LoanPlan = { interest: number; total: number; endDate: string; schedule: ScheduleLine[] }

// The loan lists, as in eFinance's Loans menu.
export type LoanView = 'active' | 'awaiting' | 'approval' | 'disbursal' | 'reject' | 'rejected'

// One row of a loan list.
export type LoanListItem = {
  id: number
  loanNumber: string // "000015"
  borrowerId: number
  borrowerName: string
  product: string
  cycle: RepaymentCycle
  installments: number
  paidInstallments: number // fully paid instalments ("Install 3/4")
  disbursementDate: string
  firstPaymentDate: string
  releasedOn: string | null
  endDate: string | null
  principal: number
  interest: number
  fees: number
  penalty: number
  due: number // principal + interest + fees + penalty
  paid: number
  outstanding: number
  officer: string | null
  status: LoanStatus
  submittedOn: string
  rejectReason: string | null
}

// The part of a loan the approve / reject / disburse buttons need.
export type LoanForActions = {
  id: number
  loanNumber: string
  borrowerName: string
  status: LoanStatus
  principal: number
  cycle: RepaymentCycle
  disbursementDate: string
  firstPaymentDate: string
  rejectReason: string | null
}

export type PartAmounts = { principal: number; interest: number; fees: number; penalty: number; total: number }

// An instalment on the loan details page, with what has been paid towards it.
export type ScheduleState = 'planned' | 'due' | 'partly' | 'overdue' | 'paid'
export type ScheduleRow = ScheduleLine & { paid: number; unpaid: number; state: ScheduleState }

// "Payment Type": repayment = Loan Repayments, fees = Loan Application Fees, penalty = Penalty.
export type RepaymentType = 'repayment' | 'fees' | 'penalty'

export type Repayment = {
  id: number
  type: RepaymentType
  paidOn: string
  amount: number
  principal: number
  interest: number
  fees: number
  penalty: number
  paymentMode: string
  reference: string | null
  receivedBy: string
  cancelled: boolean
  cancelReason: string | null
}

// A repayment with everything its receipt needs (from /api/repayments).
export type ReceivedRepayment = Repayment & {
  receiptNumber: string // "000012"
  recordedAt: string // when it was typed in: "2026-12-16 10:20:30"
  notes: string | null
  loanId: number
  loanNumber: string
  borrowerId: number
  borrowerName: string
  branchName: string
  cancelledOn: string | null
  cancelledBy: string | null
}

// "Addition Loan": more money lent on a running loan.
export type LoanAddition = {
  id: number
  date: string
  principal: number
  interest: number
  account: string // what it was paid from
  addedBy: string
  cancelled: boolean
  cancelReason: string | null
}

// "Add Charges": an extra fee or a penalty.
export type LoanCharge = {
  id: number
  type: 'fees' | 'penalty'
  date: string
  amount: number
  addedBy: string
  cancelled: boolean
  cancelReason: string | null
}

// One line of the loan's history: officer changed, transferred …
export type LoanEvent = { id: number; happenedAt: string; action: string; detail: string | null; userName: string }

// Everything on the loan details page (from /api/loans/:id).
export type LoanDetails = {
  loan: LoanForActions & {
    clientId: string
    borrowerId: number
    borrowerPhone: string | null
    borrowerPosition: string | null
    borrowerCheckNumber: string | null
    branchId: number
    branchName: string
    groupId: number | null // set for a group loan
    groupName: string | null
    productId: number
    product: string
    interestMethod: 'flat'
    interestRate: number
    installments: number
    proposedAmount: number
    fees: number
    releasedOn: string | null
    endDate: string | null
    closedOn: string | null // the day it was fully repaid or restructured
    restructuredFromId: number | null // the older loan this one replaced
    restructuredToId: number | null // the newer loan that replaced this one
    officerId: number | null
    officer: string | null
    submittedBy: string
    submittedOn: string
    approvedBy: string | null
    approvedOn: string | null
    approvalNotes: string | null
    disbursedBy: string | null
    rejectRequestedBy: string | null
    rejectedBy: string | null
    rejectedOn: string | null
  }
  balance: {
    original: PartAmounts
    paid: PartAmounts
    outstanding: PartAmounts
    arrears: number
    nextDue: { dueDate: string; amount: number } | null
  }
  schedule: ScheduleRow[]
  repayments: Repayment[]
  additions: LoanAddition[]
  charges: LoanCharge[]
  events: LoanEvent[]
  collaterals: Collateral[]
}

// Everything on the borrower profile (from /api/borrowers/:id).
export type BorrowerProfile = {
  borrower: Borrower
  guarantors: Guarantor[]
  collaterals: Collateral[]
  loans: LoanSummary[]
}

// --- Groups (from /api/groups) ---

// People who borrow together. Their running loans may not add up to more than loanAmount.
export type Group = {
  id: number
  groupNumber: string // "000003"
  branchId: number
  branchName: string
  name: string
  leaderName: string
  phone: string | null
  address: string | null
  loanAmount: number
  usedAmount: number // the members' running loans added up
  leftAmount: number // loanAmount − usedAmount
  interestRate: number | null // what a new member's loan starts with
  disbursementDate: string
  officerId: number
  officer: string
  registeredBy: string
  registeredOn: string
  activeMembers: number
}

export type GroupMember = {
  id: number // the borrower's id
  clientId: string
  fullName: string
  phone: string | null
  loanAmount: number // their running loan in this group; 0 = none
}

// A group with its members (from /api/groups/:id).
export type GroupDetails = { group: Group; members: GroupMember[] }

// A number of loans and their total amount.
export type CountAmount = { count: number; amount: number }

export type DashboardTotals = {
  total: CountAmount
  principal: CountAmount
  interest: CountAmount
  fees: CountAmount
  penalty: CountAmount
  aging: CountAmount
  arrears: CountAmount
  expectedDisbursement: CountAmount
  disbursementToday: CountAmount
  expectingCollections: CountAmount
  collectionsToday: CountAmount
}

export type Goal = { collected: number; due: number }

// Amount per day, Monday to Sunday.
export type WeekComparison = { current: number[]; previous: number[] }

// Reports → Dashboard Reports (from /api/reports/dashboard).
export type Dashboard = {
  totals: DashboardTotals
  releasedToday: { newLoans: number; restructured: number }
  goals: { daily: Goal; weekly: Goal; monthly: Goal }
  charts: { released: WeekComparison; collections: WeekComparison }
}

// --- Finance and accounting ---

export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense'

// One line of the chart of accounts (from /api/accounts).
export type Account = {
  id: number
  code: string // "1000"
  name: string
  type: AccountType
  isMoney: boolean // cash, mobile money or a bank account
  isSystem: boolean // used by the app itself
  byHand: boolean // may be used in a journal entry
  bankName: string | null
  accountNumber: string | null
  notes: string | null
  isActive: boolean
  balance: number
}

// The choices for the money forms (from /api/accounts/options).
export type AccountOptions = {
  money: { id: number; name: string; balance: number }[]
  income: { id: number; name: string }[]
  expense: { id: number; name: string }[]
}

// Every record of money can be cancelled; then these are filled in.
type Cancelled = { cancelledOn: string | null; cancelledBy: string | null; cancelReason: string | null }

// An expense or another income (from /api/cash-items).
export type CashItem = Cancelled & {
  id: number
  date: string
  account: string // what for: "Rent"
  moneyAccount: string // "Cash in Hand"
  amount: number
  person: string | null
  reference: string | null
  notes: string | null
  status: 'requested' | 'done' | 'rejected'
  createdBy: string
  createdAt: string
  decidedBy: string | null
  rejectReason: string | null
}

// A debtor or a creditor (from /api/debts).
export type Debt = Cancelled & {
  id: number
  kind: 'debtor' | 'creditor'
  name: string
  phone: string | null
  date: string
  amount: number
  paid: number
  balance: number
  account: string
  inCash: boolean // money changed hands when it began
  notes: string | null
  branchName: string
  createdBy: string
  createdAt: string
}

export type DebtPayment = {
  id: number
  date: string
  amount: number
  paymentMode: string
  reference: string | null
  receivedBy: string
  recordedAt: string
  cancelled: boolean
  cancelReason: string | null
}

// The business's own money moving about (from /api/banking).
export type MoneyTransfer = Cancelled & {
  id: number
  kind: 'transfer' | 'branch' | 'capital_in' | 'capital_out'
  date: string
  amount: number
  from: string
  to: string
  fromBranch: string | null
  toBranch: string | null
  reference: string | null
  notes: string | null
  createdBy: string
  createdAt: string
}

// One account over a period (from /api/ledger): cash book, statement, general ledger.
export type Ledger = {
  account: string
  opening: number
  lines: {
    id: number
    entryId: number
    date: string
    kind: string
    title: string
    description: string | null
    account: string
    debit: number
    credit: number
    balance: number // after this line
    createdBy: string
  }[]
  count: number
  debit: number
  credit: number
  closing: number
}

// One entry in the books with its lines (from /api/journal).
export type JournalEntry = Cancelled & {
  id: number
  number: string // "000012"
  date: string
  kind: string // 'manual' = typed in by hand
  title: string
  description: string | null
  lines: { account: string; debit: number; credit: number }[]
  createdBy: string
  createdAt: string
}

// Any report except the dashboard (from /api/reports/active, /api/reports/trial-balance …): a table
// that also says what its columns are, so one screen can show all of them (ReportPage.tsx).
export type ReportValue = string | number | null
export type ReportColumn = { key: string; label: string; kind: 'text' | 'money' | 'date' | 'number' | 'loan' }
export type Report = {
  columns: ReportColumn[]
  rows: { values: Record<string, ReportValue>; look?: 'heading' | 'total' }[] // look: a title or a sum between the rows
  totals?: Record<string, number> // the Total line at the bottom
  note?: string
}
