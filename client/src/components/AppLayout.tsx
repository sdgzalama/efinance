import { faBell } from '@fortawesome/free-regular-svg-icons'
import { faBook, faCaretDown, faDownload, faRightFromBracket, faUser } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { can } from '../permissions'
import { askToInstall, useInstallOption } from '../pwa'
import { applyTextSize, savedTextSize, TEXT_SIZES } from '../textSize'
import type { Branch, User } from '../types'
import BorrowerSearch from './BorrowerSearch'
import BottomNav from './BottomNav'
import { useToast } from './toast-context'
import TopMenu from './TopMenu'
import UserAvatar from './UserAvatar'

type Props = {
  user: User
  branches: Branch[]
  branchId: number | null // the branch picked in the top bar
  onBranchChange: (id: number) => void
  onSignOut: () => void
  children: ReactNode
}

// The frame around every screen after login, copied from eFinance: one white top bar
// (date, branch picker, borrower search, user name with avatar, bell) and the screen below it.
// The way around: the tiles on Home; on other screens the menu under the top bar (TopMenu)
// on computers and tablets, or the bar along the bottom (BottomNav) on phones.
function AppLayout({ user, branches, branchId, onBranchChange, onSignOut, children }: Props) {
  const toast = useToast()
  const location = useLocation()
  const installOption = useInstallOption() // null once eFinance is installed
  const [userMenuOpen, setUserMenuOpen] = useState(false) // the "admin" drop-down
  const [textSize, setTextSize] = useState(savedTextSize) // Normal, Large or Larger
  const [today] = useState(() => new Date().toDateString()) // e.g. "Tue Dec 15 2026"
  const userMenuRef = useRef<HTMLDivElement>(null)

  // Every newly opened screen starts at its top.
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [location.pathname])

  // Close the "admin" drop-down when the user taps anywhere outside it.
  useEffect(() => {
    if (!userMenuOpen) return
    const closeIfOutside = (event: PointerEvent) => {
      if (!userMenuRef.current?.contains(event.target as Node)) setUserMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeIfOutside)
    return () => document.removeEventListener('pointerdown', closeIfOutside)
  }, [userMenuOpen])

  function installApp() {
    setUserMenuOpen(false)
    if (installOption === 'iphone') toast.info('Tap the Share button, then "Add to Home Screen"')
    else askToInstall()
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-date">{today}</div>

        {/* Which branch you are working in. Reports and new borrowers use it. */}
        <select
          className="app-branch"
          aria-label="Branch"
          value={branchId ?? ''}
          onChange={(event) => onBranchChange(Number(event.target.value))}
        >
          {branches.length === 0 && <option value="">Loading…</option>}
          {branches.map((branch) => (
            <option key={branch.id} value={branch.id}>
              {branch.name}
            </option>
          ))}
        </select>

        {can(user, 'borrowers.view') && <BorrowerSearch />}

        <div className="app-header-actions">
          <div className="app-user" ref={userMenuRef}>
            <button
              type="button"
              className="app-user-button"
              aria-expanded={userMenuOpen}
              onClick={() => setUserMenuOpen(!userMenuOpen)}
            >
              <span className="app-user-name">{user.username}</span>
              <UserAvatar />
              <FontAwesomeIcon icon={faCaretDown} className="app-user-caret" />
            </button>

            {userMenuOpen && (
              <div className="app-user-menu">
                <div className="app-user-menu-name">{user.fullName ?? user.username}</div>
                <div className="app-user-menu-role">{user.role}</div>
                {/* Three "A"s, small to big: the text size on this device. */}
                <div className="app-text-size">
                  <span>Text size</span>
                  <div role="group" aria-label="Text size">
                    {TEXT_SIZES.map((size) => (
                      <button
                        key={size.value}
                        type="button"
                        className={`app-text-size-${size.value}`}
                        title={size.label}
                        aria-label={size.label}
                        aria-pressed={textSize === size.value}
                        onClick={() => {
                          applyTextSize(size.value, true)
                          setTextSize(size.value)
                        }}
                      >
                        A
                      </button>
                    ))}
                  </div>
                </div>
                {installOption && (
                  <button type="button" onClick={installApp}>
                    <FontAwesomeIcon icon={faDownload} /> Install app
                  </button>
                )}
                <Link to="/profile" onClick={() => setUserMenuOpen(false)}>
                  <FontAwesomeIcon icon={faUser} /> My Profile
                </Link>
                <Link to="/cashbook?mine=1" onClick={() => setUserMenuOpen(false)}>
                  <FontAwesomeIcon icon={faBook} /> My Cashbook
                </Link>
                <button type="button" onClick={onSignOut}>
                  <FontAwesomeIcon icon={faRightFromBracket} /> Sign out
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            className="app-bell"
            aria-label="Notifications"
            onClick={() => toast.info('Notifications: coming soon')}
          >
            <FontAwesomeIcon icon={faBell} />
          </button>
        </div>
      </header>

      {/* Computers and tablets only: Home | Borrowers | Loans | … under the top bar. */}
      <TopMenu user={user} />

      <main className="app-main">{children}</main>

      {/* Phones only: Home | Borrower | Loan | Expense | Report along the bottom. */}
      <BottomNav user={user} />
    </div>
  )
}

export default AppLayout
