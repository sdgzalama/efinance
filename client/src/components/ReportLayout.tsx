import type { ReactNode } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router'
import { can } from '../permissions'
import { REPORT_GROUPS } from '../reports'
import type { User } from '../types'
import Breadcrumb from './Breadcrumb'

type Link = { to: string; label: string }

const DASHBOARD: Link = { to: '/reports', label: 'Dashboard Reports' }

// The headings with their links. The Cash Book is a screen of its own (LedgerPage); eFinance has
// it among the accounting reports, so it is listed there too.
const GROUPS = REPORT_GROUPS.map(({ heading, needs, reports }) => ({
  heading,
  needs,
  links: [
    ...(heading === 'Accounting' ? [{ to: '/cashbook', label: 'Cash Book' }] : []),
    ...reports.map((report) => ({ to: `/reports/${report.name}`, label: report.title })),
  ],
}))

// The frame around every report: the list of reports on the left, the title and the report itself.
// On phones and tablets the list is a drop-down above the report (main.css shows one or the other).
function ReportLayout({ title, user, children }: { title: string; user: User; children: ReactNode }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const groups = GROUPS.filter((group) => can(user, group.needs))
  const withDashboard = can(user, 'reports.loans')

  const item = ({ to, label }: Link) => (
    // `end`: "Dashboard Reports" (/reports) is not marked while /reports/active is open.
    <NavLink
      key={to}
      to={to}
      end
      className={({ isActive }) => (isActive ? 'report-menu-item is-active' : 'report-menu-item')}
    >
      {label}
    </NavLink>
  )

  return (
    <div className="page-band">
      <div className="reports">
        <nav className="report-menu" aria-label="Reports">
          {withDashboard && item(DASHBOARD)}
          {groups.map((group) => (
            <div key={group.heading} role="group" aria-label={group.heading}>
              <p className="report-menu-heading">{group.heading}</p>
              {group.links.map(item)}
            </div>
          ))}
        </nav>

        <div className="reports-main">
          <Breadcrumb title={title} />

          <div className="field has-value report-picker">
            <select id="report-picker" value={pathname} onChange={(event) => navigate(event.target.value)}>
              {withDashboard && <option value={DASHBOARD.to}>{DASHBOARD.label}</option>}
              {groups.map((group) => (
                <optgroup key={group.heading} label={group.heading}>
                  {group.links.map((link) => (
                    <option key={link.to} value={link.to}>
                      {link.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <label htmlFor="report-picker">Report</label>
          </div>

          {children}
        </div>
      </div>
    </div>
  )
}

export default ReportLayout
