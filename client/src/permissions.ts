import type { User } from './types'

// What someone may do. The same names as in server/src/permissions.ts, which is where the rules are
// kept: the server refuses anything that isn't allowed. The app only uses them to leave out buttons
// and links that wouldn't work.
export type Permission =
  | 'borrowers.view'
  | 'borrowers.save'
  | 'borrowers.delete'
  | 'loans.view'
  | 'loans.apply'
  | 'loans.approve'
  | 'loans.disburse'
  | 'loans.charge'
  | 'loans.change'
  | 'loans.transfer'
  | 'loans.delete'
  | 'repayments.receive'
  | 'repayments.cancel'
  | 'finance.view'
  | 'finance.record'
  | 'expenses.approve'
  | 'finance.cancel'
  | 'books.view'
  | 'banking.transfer'
  | 'banking.capital'
  | 'books.change'
  | 'reports.loans'
  | 'reports.money'
  | 'hr.view'
  | 'staff.save'
  | 'hr.save'
  | 'hr.approve'
  | 'announcements.save'
  | 'settings.save'
  | 'roles.save'

// can(user, 'loans.approve'): may this person do that? With more than one name: any of them.
export function can(user: User, ...permissions: Permission[]): boolean {
  return permissions.some((permission) => user.permissions.includes(permission))
}
