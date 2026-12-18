import { faCaretDown } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useEffect, useRef, useState } from 'react'
import { NavLink, useLocation } from 'react-router'
import { can, type Permission } from '../permissions'
import type { User } from '../types'

// One line in a drop-down. `needs`: what someone must be allowed to do to see it (none = everyone).
type Item = { label: string; to: string; needs?: Permission[] }

// One word in the bar: either a link straight to a screen (`to`), or a drop-down (`items`).
// `sections` is how the addresses of its screens begin; the word is green while you are in one.
type Entry = { label: string; sections?: string[]; to?: string; needs?: Permission[]; items?: Item[] }

// The names come from eFinance, without its hospital, hotel and shop parts.
// A drop-down in which nothing is left for this person disappears altogether.
const MENU: Entry[] = [
  { label: 'Home', to: '/home' },
  {
    label: 'Borrowers',
    sections: ['/borrowers', '/grouploans'],
    items: [
      { label: 'View Borrowers', to: '/borrowers', needs: ['borrowers.view'] },
      { label: 'Add Borrower', to: '/borrowers/new', needs: ['borrowers.save'] },
      { label: 'Groups', to: '/grouploans', needs: ['borrowers.view'] },
    ],
  },
  {
    label: 'Loans',
    sections: ['/loans'],
    items: [
      { label: 'All Loans', to: '/loans', needs: ['loans.view'] },
      { label: 'Awaiting Loans', to: '/loans/awaiting', needs: ['loans.view'] },
      { label: 'Awaiting Approval', to: '/loans/approval', needs: ['loans.view'] },
      { label: 'Awaiting Disbursal', to: '/loans/disbursal', needs: ['loans.view'] },
      { label: 'Awaiting Reject', to: '/loans/reject', needs: ['loans.view'] },
      { label: 'Rejected Loans', to: '/loans/rejected', needs: ['loans.view'] },
    ],
  },
  {
    label: 'Finance',
    sections: ['/repayments', '/expenses', '/incomes', '/debtors', '/creditors', '/cashbook'],
    items: [
      { label: 'Repayments', to: '/repayments', needs: ['loans.view'] },
      { label: 'Expenses', to: '/expenses', needs: ['finance.view'] },
      { label: 'Incomes', to: '/incomes', needs: ['finance.view'] },
      { label: 'Debtors', to: '/debtors', needs: ['finance.view'] },
      { label: 'Creditors', to: '/creditors', needs: ['finance.view'] },
      { label: 'Cash Book', to: '/cashbook' },
    ],
  },
  {
    label: 'Bank',
    sections: ['/banking', '/transactions', '/statement', '/bank-accounts'],
    items: [
      { label: 'Banking', to: '/banking', needs: ['books.view'] },
      { label: 'Transactions', to: '/transactions', needs: ['books.view'] },
      { label: 'Statement', to: '/statement', needs: ['books.view'] },
      { label: 'Bank Accounts', to: '/bank-accounts', needs: ['books.view'] },
    ],
  },
  {
    label: 'Accounting',
    sections: ['/journal', '/ledgers', '/accounts'],
    items: [
      { label: 'Journal Entry', to: '/journal', needs: ['books.view'] },
      { label: 'General Ledgers', to: '/ledgers', needs: ['books.view'] },
      { label: 'Chart of Accounts', to: '/accounts', needs: ['books.view'] }, // also eFinance's "Accounting Rule"
    ],
  },
  {
    label: 'H Resource',
    sections: ['/hr'],
    items: [
      { label: 'Staff', to: '/hr/staff', needs: ['hr.view', 'staff.save'] },
    ],
  },
  { label: 'Reports', to: '/reports', needs: ['reports.loans', 'reports.money'] },
  { label: 'Settings', to: '/settings', needs: ['settings.save', 'roles.save'] },
]

// The menu under the top bar on computers and tablets. Phones have BottomNav instead
// (main.css shows one or the other), and Home has neither: its tiles lead everywhere.
function TopMenu({ user }: { user: User }) {
  const { pathname } = useLocation()
  const [open, setOpen] = useState<string | null>(null) // the drop-down that is open, by its label
  const menuRef = useRef<HTMLElement>(null)

  // Close the open drop-down on a click anywhere else, or with the Esc key.
  useEffect(() => {
    if (!open) return
    const closeIfOutside = (event: Event) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(null)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      menuRef.current?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus() // back to its word
      setOpen(null)
    }
    document.addEventListener('pointerdown', closeIfOutside)
    document.addEventListener('focusin', closeIfOutside) // moving on with the Tab key
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeIfOutside)
      document.removeEventListener('focusin', closeIfOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  if (pathname === '/home') return null

  const allowed = ({ needs }: { needs?: Permission[] }) => !needs || can(user, ...needs)
  const menu = MENU.filter(allowed)
    .map((entry) => ({ ...entry, items: entry.items?.filter(allowed) }))
    .filter((entry) => entry.items?.length !== 0)

  return (
    <nav className="top-menu" aria-label="Menu" ref={menuRef}>
      <ul className="top-menu-bar">
        {menu.map(({ label, sections, to, items }) => (
          <li key={label}>
            {to && (
              <NavLink to={to} className="top-menu-entry" onClick={() => setOpen(null)}>
                {label}
              </NavLink>
            )}

            {items && (
              <button
                type="button"
                className={
                  sections?.some((start) => pathname.startsWith(start)) ? 'top-menu-entry active' : 'top-menu-entry'
                }
                aria-expanded={open === label}
                onClick={() => setOpen(open === label ? null : label)}
              >
                {label} <FontAwesomeIcon icon={faCaretDown} className="top-menu-caret" />
              </button>
            )}

            {items && open === label && (
              <ul className="top-menu-list">
                {items.map((item) => (
                  <li key={item.label}>
                    {/* `end`: "All Loans" (/loans) is not marked while /loans/approval is open. */}
                    <NavLink to={item.to} end className="top-menu-item" onClick={() => setOpen(null)}>
                      {item.label}
                    </NavLink>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </nav>
  )
}

export default TopMenu
