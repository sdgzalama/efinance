import {
  faBook,
  faBuildingColumns,
  faCalculator,
  faChartSimple,
  faCreditCard,
  faGear,
  faHandHoldingDollar,
  faIdCard,
  faList,
  faMoneyBill1Wave,
  faMoneyBillTransfer,
  faMoneyCheck,
  faPeopleGroup,
  faScaleBalanced,
  faUserGroup,
  faUserPlus,
} from '@fortawesome/free-solid-svg-icons'
import TileMenu, { type Tile } from '../components/TileMenu'
import type { User } from '../types'

// The tiles in the same order as the eFinance system, four per row, with a row of our own in
// between (Incomes … Accounts): phones have no top menu, so every screen must start from here.
const TILES: Tile[] = [
  { label: 'Borrowers', icon: faUserGroup, to: '/borrowers', needs: ['borrowers.view'] },
  { label: 'Add Borrower', icon: faUserPlus, to: '/borrowers/new', needs: ['borrowers.save'] },
  { label: 'Groups', icon: faPeopleGroup, to: '/grouploans', needs: ['borrowers.view'] },
  { label: 'Loans', icon: faScaleBalanced, to: '/loans', needs: ['loans.view'] },
  { label: 'Repayments', icon: faCalculator, to: '/repayments', needs: ['loans.view'] },
  { label: 'Expenses', icon: faMoneyBill1Wave, to: '/expenses', needs: ['finance.view'] },
  { label: 'Debtors', icon: faCreditCard, to: '/debtors', needs: ['finance.view'] },
  { label: 'Creditors', icon: faMoneyCheck, to: '/creditors', needs: ['finance.view'] },
  { label: 'Cash Book', icon: faBuildingColumns, to: '/cashbook' },
  { label: 'Incomes', icon: faHandHoldingDollar, to: '/incomes', needs: ['finance.view'] },
  { label: 'Banking', icon: faMoneyBillTransfer, to: '/banking', needs: ['books.view'] },
  { label: 'Journal Entry', icon: faBook, to: '/journal', needs: ['books.view'] },
  { label: 'Accounts', icon: faList, to: '/accounts', needs: ['books.view'] },
  { label: 'H Resource', icon: faIdCard, to: '/hr', needs: ['hr.view', 'staff.save'] },
  { label: 'Reports', icon: faChartSimple, to: '/reports', needs: ['reports.loans', 'reports.money'] },
  { label: 'Settings', icon: faGear, to: '/settings', needs: ['settings.save', 'roles.save'] },
]

// The first screen staff see after login: one big tile for each part of the system.
function HomePage({ user }: { user: User }) {
  return (
    <div className="home-band">
      <TileMenu label="Home" tiles={TILES} user={user} />
    </div>
  )
}

export default HomePage
