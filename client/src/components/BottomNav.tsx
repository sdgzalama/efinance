import {
  faChartSimple,
  faHouse,
  faMoneyBill1Wave,
  faScaleBalanced,
  faUserGroup,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { NavLink, useLocation } from 'react-router'
import { can, type Permission } from '../permissions'
import type { User } from '../types'

// The five main places, in eFinance's order. NavLink marks the one you are in (blue);
// it also counts the pages under it, so "Loan" stays blue on /loans/approval or a loan's page.
const LINKS: { to: string; label: string; icon: IconDefinition; needs?: Permission[] }[] = [
  { to: '/home', label: 'Home', icon: faHouse },
  { to: '/borrowers', label: 'Borrower', icon: faUserGroup, needs: ['borrowers.view'] },
  { to: '/loans', label: 'Loan', icon: faScaleBalanced, needs: ['loans.view'] },
  { to: '/expenses', label: 'Expense', icon: faMoneyBill1Wave, needs: ['finance.view'] },
  { to: '/reports', label: 'Report', icon: faChartSimple, needs: ['reports.loans', 'reports.money'] },
]

// eFinance's bar along the bottom of the phone screen: Home, Borrower, Loan, Expense, Report.
// It only shows on phones (main.css hides it on wider screens, where the home tiles are enough),
// and never on the Home screen itself: there the tiles already lead everywhere.
function BottomNav({ user }: { user: User }) {
  const { pathname } = useLocation()

  if (pathname === '/home') return null

  return (
    <nav className="bottom-nav" aria-label="Main">
      {LINKS.filter((link) => !link.needs || can(user, ...link.needs)).map((link) => (
        <NavLink key={link.to} to={link.to} className="bottom-nav-item">
          <FontAwesomeIcon icon={link.icon} aria-hidden />
          <span>{link.label}</span>
        </NavLink>
      ))}
    </nav>
  )
}

export default BottomNav
