import { useCallback, useEffect, useState } from 'react'
import { HashRouter, Navigate, Route, Routes, useNavigate } from 'react-router'
import { apiGet, apiPost, clearToken, errorMessage, getToken, whenSessionEnds } from './api'
import AppLayout from './components/AppLayout'
import ConnectionPage from './components/ConnectionPage'
import ToastProvider from './components/Toast'
import { useToast } from './components/toast-context'
import AccountsPage from './pages/AccountsPage'
import BankingPage from './pages/BankingPage'
import BorrowerFormPage from './pages/BorrowerFormPage'
import BorrowerProfilePage from './pages/BorrowerProfilePage'
import BorrowersPage from './pages/BorrowersPage'
import DebtsPage from './pages/DebtsPage'
import ExpensesPage from './pages/ExpensesPage'
import GroupFormPage from './pages/GroupFormPage'
import GroupProfilePage from './pages/GroupProfilePage'
import GroupsPage from './pages/GroupsPage'
import HomePage from './pages/HomePage'
import HrPage from './pages/HrPage'
import JournalPage from './pages/JournalPage'
import LedgerPage from './pages/LedgerPage'
import LoanApplicationPage from './pages/LoanApplicationPage'
import LoanDetailsPage from './pages/LoanDetailsPage'
import LoanEditPage from './pages/LoanEditPage'
import LoansPage from './pages/LoansPage'
import LoginPage from './pages/LoginPage'
import NewPasswordPage from './pages/NewPasswordPage'
import ProfilePage from './pages/ProfilePage'
import RepaymentsPage from './pages/RepaymentsPage'
import ReportPage from './pages/ReportPage'
import ReportsPage from './pages/ReportsPage'
import SettingsPage from './pages/SettingsPage'
import StaffFormPage from './pages/StaffFormPage'
import StaffPage from './pages/StaffPage'
import type { Branch, User } from './types'

// Remembers the branch picked in the top bar, so it stays picked after a reload.
const BRANCH_KEY = 'efinance.branch'

// HashRouter gives every screen its own address after the # sign, like eFinance:
// #/home, #/borrowers/16, #/reports … Reloading keeps you on the same screen and the
// phone's back button goes to the previous screen.
// ToastProvider wraps everything so any screen can show notifications.
function App() {
  return (
    <ToastProvider>
      <HashRouter>
        <SignedInApp />
      </HashRouter>
    </ToastProvider>
  )
}

// Shows the login page until someone signs in; after that the top bar with the screen
// for the current address inside it.
function SignedInApp() {
  const toast = useToast()
  const navigate = useNavigate()

  // undefined = still checking a saved sign-in; null = nobody signed in.
  const [user, setUser] = useState<User | null | undefined>(() => (getToken() ? undefined : null))
  // Checking the saved sign-in can fail because there is no internet. `attempt` counts the tries;
  // `startError` holds the message and which try it belongs to.
  const [attempt, setAttempt] = useState(1)
  const [startError, setStartError] = useState<{ attempt: number; message: string } | null>(null)
  const tryAgain = useCallback(() => setAttempt((current) => current + 1), [])

  const [branches, setBranches] = useState<Branch[]>([])
  const [chosenBranchId, setChosenBranchId] = useState(() => Number(localStorage.getItem(BRANCH_KEY)) || 0)

  // When the server says the sign-in has ended, show the login page again.
  useEffect(() => whenSessionEnds(() => setUser(null)), [])

  // On start: if a token was saved, ask the server whether it is still good.
  useEffect(() => {
    if (!getToken()) return
    let active = true
    apiGet<{ user: User }>('/api/auth/me').then(
      ({ user }) => {
        if (active) setUser(user)
      },
      (error: unknown) => {
        if (!active) return
        // api.ts forgets the token only when the server refuses it. Still there = the server
        // couldn't be reached, so stay signed in and show the connection page.
        if (getToken()) {
          setStartError({ attempt, message: errorMessage(error) })
          return
        }
        setUser(null)
        toast.error(errorMessage(error))
      },
    )
    return () => {
      active = false
    }
  }, [toast, attempt])

  // After sign-in: load the branches for the picker in the top bar.
  useEffect(() => {
    if (!user || user.mustChangePassword) return
    let active = true
    apiGet<{ branches: Branch[] }>('/api/branches').then(
      ({ branches }) => {
        if (active) setBranches(branches)
      },
      (error: unknown) => {
        if (active) toast.error(errorMessage(error))
      },
    )
    return () => {
      active = false
    }
  }, [user, toast])

  // The branch in use: the one picked before if it still exists, otherwise the first one.
  const branchId = branches.some((branch) => branch.id === chosenBranchId)
    ? chosenBranchId
    : (branches[0]?.id ?? null)

  function chooseBranch(id: number) {
    setChosenBranchId(id)
    localStorage.setItem(BRANCH_KEY, String(id))
  }

  async function signOut() {
    try {
      await apiPost('/api/auth/logout', {}) // the token stops working on the server too
    } catch {
      // Offline or already expired: forgetting the token below is enough.
    }
    clearToken()
    setUser(null)
    navigate('/home', { replace: true }) // the next person to sign in starts on the home tiles
  }

  if (user === undefined) {
    if (!startError) return null // a split second while the saved sign-in is checked
    return <ConnectionPage message={startError.message} busy={startError.attempt !== attempt} onRetry={tryAgain} />
  }
  if (user === null) return <LoginPage onSignedIn={setUser} />
  // Signed in with a password that someone else chose: first choose your own.
  if (user.mustChangePassword) {
    return (
      <NewPasswordPage
        username={user.username}
        onChanged={() => setUser({ ...user, mustChangePassword: false })}
        onSignOut={() => void signOut()}
      />
    )
  }

  return (
    <AppLayout user={user} branches={branches} branchId={branchId} onBranchChange={chooseBranch} onSignOut={signOut}>
      <Routes>
        <Route path="/home" element={<HomePage user={user} />} />
        <Route path="/borrowers" element={<BorrowersPage user={user} />} />
        <Route path="/borrowers/new" element={<BorrowerFormPage user={user} branchId={branchId} />} />
        <Route path="/borrowers/:id" element={<BorrowerProfilePage user={user} />} />
        <Route path="/borrowers/:id/edit" element={<BorrowerFormPage user={user} branchId={branchId} />} />
        <Route path="/borrowers/:id/loans/new" element={<LoanApplicationPage user={user} />} />
        {/* Groups and their loans, at the same address as in eFinance. */}
        <Route path="/grouploans" element={<GroupsPage user={user} branchId={branchId} />} />
        <Route path="/grouploans/new" element={<GroupFormPage user={user} branchId={branchId} />} />
        <Route path="/grouploans/:id" element={<GroupProfilePage user={user} />} />
        <Route path="/grouploans/:id/edit" element={<GroupFormPage user={user} branchId={branchId} />} />
        {/* The loan lists. Fixed words like "approval" win over /loans/:id, so 16 opens loan 16. */}
        <Route path="/loans" element={<LoansPage view="active" user={user} branchId={branchId} />} />
        <Route path="/loans/awaiting" element={<LoansPage view="awaiting" user={user} branchId={branchId} />} />
        <Route path="/loans/approval" element={<LoansPage view="approval" user={user} branchId={branchId} />} />
        <Route path="/loans/disbursal" element={<LoansPage view="disbursal" user={user} branchId={branchId} />} />
        <Route path="/loans/reject" element={<LoansPage view="reject" user={user} branchId={branchId} />} />
        <Route path="/loans/rejected" element={<LoansPage view="rejected" user={user} branchId={branchId} />} />
        <Route path="/loans/:id" element={<LoanDetailsPage user={user} />} />
        <Route path="/loans/:id/edit" element={<LoanEditPage user={user} />} />
        <Route path="/repayments" element={<RepaymentsPage user={user} branchId={branchId} />} />
        {/* Finance, Bank and Accounting. One page file can serve two or three addresses; `key` makes
            React start it afresh when you go from one to the other (Expenses → Incomes). */}
        <Route path="/expenses" element={<ExpensesPage key="expense" kind="expense" user={user} branchId={branchId} />} />
        <Route path="/incomes" element={<ExpensesPage key="income" kind="income" user={user} branchId={branchId} />} />
        <Route path="/debtors" element={<DebtsPage key="debtor" kind="debtor" user={user} branchId={branchId} />} />
        <Route path="/creditors" element={<DebtsPage key="creditor" kind="creditor" user={user} branchId={branchId} />} />
        {(['cashbook', 'statement', 'ledger'] as const).map((mode) => (
          <Route
            key={mode}
            path={mode === 'ledger' ? '/ledgers' : `/${mode}`}
            element={<LedgerPage key={mode} mode={mode} user={user} branches={branches} branchId={branchId} />}
          />
        ))}
        <Route path="/banking" element={<BankingPage user={user} branchId={branchId} />} />
        <Route path="/bank-accounts" element={<AccountsPage key="bank" bank user={user} branchId={branchId} />} />
        <Route path="/accounts" element={<AccountsPage key="all" bank={false} user={user} branchId={branchId} />} />
        <Route path="/transactions" element={<JournalPage key="all" manual={false} user={user} branchId={branchId} />} />
        <Route path="/journal" element={<JournalPage key="manual" manual user={user} branchId={branchId} />} />
        <Route path="/reports" element={<ReportsPage user={user} branchId={branchId} />} />
        <Route path="/reports/:name" element={<ReportPage user={user} branches={branches} branchId={branchId} />} />
        <Route path="/hr" element={<HrPage user={user} />} />
        <Route path="/hr/staff" element={<StaffPage user={user} />} />
        <Route path="/hr/staff/new" element={<StaffFormPage user={user} branches={branches} />} />
        <Route path="/hr/staff/:id/edit" element={<StaffFormPage user={user} branches={branches} />} />
        <Route path="/profile" element={<ProfilePage user={user} branches={branches} />} />
        <Route path="/settings" element={<SettingsPage />} />
        {/* Any other address (including the empty one) opens the home tiles. */}
        <Route path="*" element={<Navigate to="/home" replace />} />
      </Routes>
    </AppLayout>
  )
}

export default App
