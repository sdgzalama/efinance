import { faRotateRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState } from 'react'
import { Link, NavLink, useNavigate } from 'react-router'
import Breadcrumb from '../components/Breadcrumb'
import { SelectField, TextField } from '../components/Field'
import LoanActions, { type ActionKey } from '../components/LoanActions'
import PageMessage from '../components/PageMessage'
import { dateText, loanTerm, money, STATUS_LABELS } from '../format'
import { useApi, useDebounced } from '../hooks'
import type { LoanListItem, LoanOptions, LoanView, User } from '../types'

// The eFinance loan lists, one address each, with the same tabs on top:
//   #/loans            All Loans (paid out, being repaid)
//   #/loans/awaiting   Awaiting Loans (everything not paid out yet)
//   #/loans/approval   Awaiting Approval      #/loans/disbursal  Awaiting Disbursal
//   #/loans/reject     Awaiting Reject        #/loans/rejected   Rejected Loans
// Each list shows the buttons that belong to it (Approve, Disburse, …).
const VIEWS: { key: LoanView; path: string; label: string; actions: ActionKey[] }[] = [
  { key: 'active', path: '/loans', label: 'All Loans', actions: [] },
  { key: 'awaiting', path: '/loans/awaiting', label: 'Awaiting Loans', actions: ['delete'] },
  { key: 'approval', path: '/loans/approval', label: 'Awaiting Approval', actions: ['approve', 'requestReject'] },
  { key: 'disbursal', path: '/loans/disbursal', label: 'Awaiting Disbursal', actions: ['disburse', 'cancelApproval'] },
  { key: 'reject', path: '/loans/reject', label: 'Awaiting Reject', actions: ['reject', 'cancelReject'] },
  { key: 'rejected', path: '/loans/rejected', label: 'Rejected Loans', actions: ['unreject', 'delete'] },
]

const SORTS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'name', label: 'Sort by Name' },
  { value: 'disbursed-asc', label: 'Sort by disbursement date (Asc)' },
  { value: 'disbursed-desc', label: 'Sort by disbursement date (Desc)' },
  { value: 'end-asc', label: 'Sort by end date (Asc)' },
  { value: 'end-desc', label: 'Sort by end date (Desc)' },
]
const ROWS = ['25', '50', '100', '200', '500']

type Props = { view: LoanView; user: User; branchId: number | null }

function LoansPage({ view, user, branchId }: Props) {
  const navigate = useNavigate()
  const current = VIEWS.find((item) => item.key === view) ?? VIEWS[0]
  const [search, setSearch] = useState('')
  const [productId, setProductId] = useState('')
  const [officerId, setOfficerId] = useState('')
  const [sort, setSort] = useState('newest')
  const [rows, setRows] = useState('50')
  const settledSearch = useDebounced(search.trim(), 300)

  const { data: options } = useApi<LoanOptions>('/api/loans/options')
  const query = new URLSearchParams({
    view,
    branchId: String(branchId ?? ''),
    search: settledSearch,
    productId,
    officerId,
    sort,
    limit: rows,
  })
  // Wait for the branch (top bar) before asking.
  const { data, error, loading, reload } = useApi<{ loans: LoanListItem[] }>(
    branchId === null ? null : `/api/loans?${query.toString()}`,
  )
  const loans = data?.loans ?? []
  const showActions = current.actions.length > 0
  const sum = (key: 'principal' | 'interest' | 'fees' | 'penalty' | 'due' | 'paid' | 'outstanding') =>
    loans.reduce((total, loan) => total + loan[key], 0)

  let message = ''
  if (error) message = error
  else if (!data) message = 'Loading…'
  else if (loans.length === 0) message = settledSearch ? 'No loans match your search' : 'No data found'

  return (
    <div className="page-band">
      <div className="page-container is-wide">
        <Breadcrumb title={current.label} />

        <nav className="tabs is-plain loan-views" aria-label="Loan lists">
          {VIEWS.map((item) => (
            <NavLink
              key={item.key}
              to={item.path}
              end
              className={({ isActive }) => (isActive ? 'tab is-active' : 'tab')}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="card list-card">
          <div className="list-filters">
            <TextField
              label="Search name, loan ID, check no…"
              type="search"
              floating
              value={search}
              onChange={setSearch}
              className="list-search"
            />
            <SelectField
              label="Loan Product"
              placeholder="(Any)"
              options={(options?.products ?? []).map((p) => ({ value: String(p.id), label: p.name }))}
              value={productId}
              onChange={setProductId}
            />
            <SelectField
              label="Loan Officer"
              placeholder="(Any)"
              options={(options?.officers ?? []).map((o) => ({ value: String(o.id), label: o.name }))}
              value={officerId}
              onChange={setOfficerId}
            />
            <SelectField label="Sort" noEmpty options={SORTS} value={sort} onChange={setSort} />
            <SelectField label="No. of rows" noEmpty options={ROWS} value={rows} onChange={setRows} className="is-narrow" />
            <button type="button" className="btn btn-outlined btn-icon" aria-label="Refresh" onClick={reload}>
              <FontAwesomeIcon icon={faRotateRight} spin={loading && Boolean(data)} />
            </button>
          </div>

          {message ? (
            <PageMessage text={message} onRetry={error ? reload : undefined} />
          ) : (
            <div className={loading ? 'table-wrap is-loading' : 'table-wrap'}>
              <table className="data-table is-clickable loans-list">
                <thead>
                  <tr>
                    <th>No.</th>
                    <th>Name</th>
                    <th>LoanID</th>
                    <th>LoanTerm</th>
                    <th>{view === 'active' ? 'DisburseOn' : 'Disburse Date'}</th>
                    <th>MatureOn</th>
                    <th className="is-number">Principal</th>
                    <th className="is-number">Interest</th>
                    <th className="is-number">Fees</th>
                    <th className="is-number">Penalty</th>
                    <th className="is-number">Due</th>
                    <th className="is-number">Paid</th>
                    <th className="is-number">OutStanding</th>
                    <th className="is-center">Install</th>
                    <th>Loan Officer</th>
                    {view === 'awaiting' && <th>Status</th>}
                    {(view === 'reject' || view === 'rejected') && <th>Reason</th>}
                    {showActions && <th className="is-center">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {loans.map((loan, index) => (
                    <tr key={loan.id} onClick={() => navigate(`/loans/${loan.id}`)}>
                      <td>{index + 1}</td>
                      <td>
                        {/* Real links too, so the keyboard and screen readers can open them. */}
                        <Link to={`/borrowers/${loan.borrowerId}`} onClick={(event) => event.stopPropagation()}>
                          {loan.borrowerName}
                        </Link>
                      </td>
                      <td className="is-blue">
                        <Link to={`/loans/${loan.id}`} onClick={(event) => event.stopPropagation()}>
                          {loan.loanNumber}
                        </Link>
                      </td>
                      <td>{loanTerm(loan.installments, loan.cycle)}</td>
                      <td>{dateText(loan.releasedOn ?? loan.disbursementDate)}</td>
                      <td>{dateText(loan.endDate)}</td>
                      <td className="is-number">{money(loan.principal)}</td>
                      <td className="is-number">{money(loan.interest)}</td>
                      <td className="is-number">{money(loan.fees)}</td>
                      <td className="is-number">{money(loan.penalty)}</td>
                      <td className="is-number">{money(loan.due)}</td>
                      <td className="is-number">{money(loan.paid)}</td>
                      <td className="is-number is-blue">{money(loan.outstanding)}</td>
                      <td className="is-center">
                        {loan.paidInstallments}/{loan.installments}
                      </td>
                      <td>{loan.officer}</td>
                      {view === 'awaiting' && <td>{STATUS_LABELS[loan.status]}</td>}
                      {(view === 'reject' || view === 'rejected') && <td className="is-wrap">{loan.rejectReason}</td>}
                      {showActions && (
                        <td className="is-center">
                          <LoanActions loan={loan} user={user} only={current.actions} onChanged={reload} />
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={6}>Total</td>
                    <td className="is-number">{money(sum('principal'))}</td>
                    <td className="is-number">{money(sum('interest'))}</td>
                    <td className="is-number">{money(sum('fees'))}</td>
                    <td className="is-number">{money(sum('penalty'))}</td>
                    <td className="is-number">{money(sum('due'))}</td>
                    <td className="is-number">{money(sum('paid'))}</td>
                    <td className="is-number">{money(sum('outstanding'))}</td>
                    <td colSpan={2 + (view === 'awaiting' || view === 'reject' || view === 'rejected' ? 1 : 0) + (showActions ? 1 : 0)} />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          {loans.length > 0 && (
            <p className="list-count">
              {loans.length} loan{loans.length === 1 ? '' : 's'}
              {String(loans.length) === rows && ` (the first ${rows}; search or choose more rows)`}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

export default LoansPage
