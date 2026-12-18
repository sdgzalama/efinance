import type { Choice } from './components/Field'
import type { Permission } from './permissions'

// One report: its name is both the address of its screen (#/reports/active) and what the server
// is asked for (GET /api/reports/active). The rest says which boxes stand above the table.
export type ReportInfo = {
  name: string
  title: string
  dates: 'period' | 'day' | 'now' // from–to, the books as they stood on one day, or as of today
  start?: string // the period it opens with (default: this month). 'all' also offers "All dates"
  types?: Choice[] // "Report Type"; the first one is chosen when it opens
  staff?: string // asks for a member of staff, with this label
  account?: boolean // asks for the Payment Mode
}

const ANY = { value: 'any', label: '(Any)' }

// Every report in the list on the left, under its heading. To add a report: write it on the server
// (server/src/reports/) and give it a line here.
export const REPORT_GROUPS: { heading: string; needs: Permission; reports: ReportInfo[] }[] = [
  {
    heading: 'Loans',
    needs: 'reports.loans',
    reports: [
      {
        name: 'active',
        title: 'Active Loans',
        dates: 'now',
        types: [
          ANY,
          { value: 'principal', label: 'Principal' },
          { value: 'interest', label: 'Interest' },
          { value: 'fees', label: 'Fees' },
          { value: 'penalty', label: 'Penalty' },
        ],
        staff: 'Loan Officer',
      },
      {
        name: 'closed',
        title: 'Closed Loans',
        dates: 'period',
        types: [ANY, { value: 'closed', label: 'Fully paid' }, { value: 'restructured', label: 'Restructured' }],
        staff: 'Loan Officer',
      },
      {
        name: 'aging',
        title: 'Aging Loans',
        dates: 'now',
        types: [
          ANY,
          { value: '1-30', label: '1 to 30 days' },
          { value: '31-60', label: '31 to 60 days' },
          { value: '61-90', label: '61 to 90 days' },
          { value: '91-99999', label: 'More than 90 days' },
        ],
        staff: 'Loan Officer',
      },
      { name: 'defaulted', title: 'Defaulted Loans', dates: 'now', staff: 'Loan Officer' },
      { name: 'arrears', title: 'In Arrears', dates: 'now', staff: 'Loan Officer' },
      {
        name: 'disbursement',
        title: 'Disbursement',
        dates: 'period',
        types: [
          ANY,
          { value: 'new', label: 'New Loans' },
          { value: 'restructured', label: 'Restructured Loans' },
          { value: 'addition', label: 'Addition Loans' },
        ],
        staff: 'Loan Officer',
      },
      { name: 'expected-disbursement', title: 'Expected Disbursement', dates: 'now', staff: 'Loan Officer' },
      {
        name: 'collections',
        title: 'Collections',
        dates: 'period',
        types: [
          ANY,
          { value: 'repayment', label: 'Loan Repayments' },
          { value: 'fees', label: 'Application Fees' },
          { value: 'penalty', label: 'Penalty' },
        ],
        staff: 'Received By',
        account: true,
      },
      { name: 'expected-collections', title: 'Expected Collections', dates: 'period', start: 'today', staff: 'Loan Officer' },
    ],
  },
  {
    heading: 'Borrowers',
    needs: 'reports.loans',
    reports: [
      {
        name: 'borrowers',
        title: 'Borrowers',
        dates: 'period',
        start: 'all',
        types: [
          ANY,
          { value: 'active', label: 'With a running loan' },
          { value: 'inactive', label: 'Without a running loan' },
        ],
      },
    ],
  },
  {
    heading: 'Financial',
    needs: 'reports.money',
    reports: [
      { name: 'cash-summary', title: 'Cash Summary', dates: 'period', account: true },
      { name: 'revenues', title: 'Revenues', dates: 'period' },
      {
        name: 'receivable',
        title: 'Receivable',
        dates: 'now',
        types: [ANY, { value: 'loans', label: 'Loans' }, { value: 'debtors', label: 'Debtors' }],
      },
      { name: 'payable', title: 'Payable', dates: 'now' },
      {
        name: 'expenses',
        title: 'Expenses',
        dates: 'period',
        types: [
          { value: 'details', label: 'Every expense' },
          { value: 'summary', label: 'Summary' },
        ],
      },
      {
        name: 'debtors',
        title: 'Debtors',
        dates: 'period',
        types: [
          { value: 'debtor', label: 'Debtors' },
          { value: 'creditor', label: 'Creditors' },
        ],
      },
      { name: 'profit-loss', title: 'Profit & Loss', dates: 'period' },
    ],
  },
  {
    heading: 'Accounting',
    needs: 'reports.money',
    reports: [
      { name: 'income-statement', title: 'Income Statement', dates: 'period' },
      { name: 'cash-flow', title: 'Cash Flow', dates: 'period' },
      { name: 'trial-balance', title: 'Trial Balance', dates: 'day' },
      { name: 'balance-sheet', title: 'Balance Sheet', dates: 'day' },
    ],
  },
]

export function findReport(name: string | undefined): ReportInfo | undefined {
  return REPORT_GROUPS.flatMap((group) => group.reports).find((report) => report.name === name)
}
