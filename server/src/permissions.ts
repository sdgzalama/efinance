// Everything a role can be allowed to do. This is the only list: the Roles screen shows it, and
// the routes name one of these in front of every address ("requirePermission('loans.approve')").
// To add a permission: add a line here and use its key in a route and in the app's `can(…)`.

export const PERMISSION_GROUPS = [
  {
    name: 'Borrowers',
    permissions: [
      { key: 'borrowers.view', label: 'See borrowers and groups' },
      { key: 'borrowers.save', label: 'Add and change borrowers and groups' },
      { key: 'borrowers.delete', label: 'Delete borrowers and groups' },
    ],
  },
  {
    name: 'Loans',
    permissions: [
      { key: 'loans.view', label: 'See loans and repayments' },
      { key: 'loans.apply', label: 'Apply for a loan, change an application, ask to reject it' },
      { key: 'loans.approve', label: 'Approve and reject loans' },
      { key: 'loans.disburse', label: 'Pay out a loan, or cancel that' },
      { key: 'loans.charge', label: 'Add charges to a loan' },
      { key: 'loans.change', label: 'Addition loans, restructure, end date, loan officer' },
      { key: 'loans.transfer', label: 'Move a loan to another branch' },
      { key: 'loans.delete', label: 'Delete loan applications' },
    ],
  },
  {
    name: 'Repayments',
    permissions: [
      { key: 'repayments.receive', label: 'Receive money' },
      { key: 'repayments.cancel', label: 'Cancel a repayment' },
    ],
  },
  {
    name: 'Finance',
    permissions: [
      { key: 'finance.view', label: 'See expenses, incomes, debtors and creditors' },
      { key: 'finance.record', label: 'Add expenses, incomes, debtors and creditors' },
      { key: 'expenses.approve', label: 'Approve expenses (and add them without asking)' },
      { key: 'finance.cancel', label: 'Cancel expenses, incomes, debtors and creditors' },
    ],
  },
  {
    name: 'Bank and accounting',
    permissions: [
      { key: 'books.view', label: 'See the cash book, banking, ledgers and accounts' },
      { key: 'banking.transfer', label: 'Move money between cash, mobile money and bank' },
      { key: 'banking.capital', label: 'Capital, and money to another branch' },
      { key: 'books.change', label: 'Journal entries, accounts, cancel banking' },
    ],
  },
  {
    name: 'Reports',
    permissions: [
      { key: 'reports.loans', label: 'Dashboard, loan and borrower reports' },
      { key: 'reports.money', label: 'Financial and accounting reports' },
    ],
  },
  {
    name: 'H Resource',
    permissions: [
      { key: 'hr.view', label: 'See staff, contracts, leaves, advances and payroll' },
      { key: 'staff.save', label: 'Add and change staff, block them, reset passwords' },
      { key: 'hr.save', label: 'Contracts and payroll' },
      { key: 'hr.approve', label: 'Approve leaves and advances' },
      { key: 'announcements.save', label: 'Write announcements' },
    ],
  },
  {
    name: 'Settings',
    permissions: [
      { key: 'settings.save', label: 'Company, branches and loan products' },
      { key: 'roles.save', label: 'Roles and permissions' },
    ],
  },
] as const;

export type Permission = (typeof PERMISSION_GROUPS)[number]['permissions'][number]['key'];

export const ALL_PERMISSIONS: Permission[] = PERMISSION_GROUPS.flatMap((group) =>
  group.permissions.map((permission) => permission.key),
);

// What the role "Staff" starts with (db:setup creates it). Change it on the Roles screen.
export const STAFF_PERMISSIONS: Permission[] = [
  'borrowers.view',
  'borrowers.save',
  'loans.view',
  'loans.apply',
  'loans.charge',
  'repayments.receive',
  'finance.view',
  'finance.record',
  'books.view',
  'banking.transfer',
  'reports.loans',
  'reports.money',
];
