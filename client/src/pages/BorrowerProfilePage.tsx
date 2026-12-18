import { faCircleArrowLeft, faPen, faRotateRight, faTrashCan } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { apiDelete, errorMessage } from '../api'
import AssignGroupDialog from '../components/AssignGroupDialog'
import { AdditionDialog, ChargeDialog, TransferDialog, type LoanChoice } from '../components/LoanChangeDialogs'
import PageMessage from '../components/PageMessage'
import PhotoBox from '../components/PhotoBox'
import ReceiveDialog from '../components/ReceiveDialog'
import { useToast } from '../components/toast-context'
import { dateText, money, STATUS_LABELS } from '../format'
import { useApi } from '../hooks'
import { can } from '../permissions'
import type { BorrowerProfile, Guarantor, LoanStatus, LoanSummary, User } from '../types'

type TabKey = 'active' | 'closed' | 'restructured' | 'guarantors' | 'more'

// Which loans each loan tab lists. Loans waiting for approval, rejection or disbursement count
// as active. (Rejected loans are in the Loans → Rejected Loans list.)
const LOAN_TABS: { key: TabKey; label: string; statuses: LoanStatus[] }[] = [
  { key: 'active', label: 'Active Loans', statuses: ['active', 'approved', 'pending', 'reject_requested'] },
  { key: 'closed', label: 'Closed Loans', statuses: ['closed'] },
  { key: 'restructured', label: 'Restructured Loans', statuses: ['restructured'] },
]

// The buttons along the top that change a running loan, each with its own pop-up.
const LOAN_BUTTONS = [
  { key: 'addition', label: 'Addition Loan', needs: 'loans.change' },
  { key: 'charge', label: 'Add Charges', needs: 'loans.charge' },
  { key: 'transfer', label: 'Transfer', needs: 'loans.transfer' },
] as const
type LoanButton = (typeof LOAN_BUTTONS)[number]['key']

type Props = { user: User }

// The borrower profile (#/borrowers/16), laid out like eFinance: action buttons on top,
// the borrower's details on the left, their loans and other details in tabs on the right.
function BorrowerProfilePage({ user }: Props) {
  const { id = '' } = useParams()
  // key: opening another borrower (e.g. from the search) starts with fresh tabs and no
  // half-finished delete question left over from the previous borrower.
  return <Profile key={id} id={id} user={user} />
}

function Profile({ id, user }: Props & { id: string }) {
  const navigate = useNavigate()
  const toast = useToast()
  const { data, error, loading, reload } = useApi<BorrowerProfile>(`/api/borrowers/${id}`)
  const [tab, setTab] = useState<TabKey>('active')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [assigningGroup, setAssigningGroup] = useState(false) // the Assign Group pop-up is open
  const [changing, setChanging] = useState<LoanButton | null>(null) // the open loan pop-up
  const [receivingId, setReceivingId] = useState<number | null>(null) // the loan money is received on

  // Running loans, for the pop-ups. A loan that waits for its money can only be transferred.
  const choices = (statuses: LoanStatus[]): LoanChoice[] =>
    (data?.loans ?? [])
      .filter((loan) => statuses.includes(loan.status))
      .map((loan) => ({ id: loan.id, loanNumber: String(loan.id).padStart(6, '0'), interestRate: loan.interestRate }))
  const activeLoans = choices(['active'])
  const movableLoans = choices(['active', 'approved', 'pending', 'reject_requested'])

  function goBack() {
    // Back to the previous screen; if the profile was opened directly, to the borrowers list.
    const historyIndex = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (historyIndex > 0) navigate(-1)
    else navigate('/borrowers')
  }

  async function deleteBorrower() {
    setDeleting(true)
    try {
      await apiDelete(`/api/borrowers/${id}`)
      toast.success('Borrower deleted')
      navigate('/borrowers', { replace: true })
    } catch (err) {
      toast.error(errorMessage(err)) // e.g. "This borrower has loans, so they can't be deleted"
      setDeleting(false)
      setConfirmDelete(false)
    }
  }

  let body
  if (error) body = <PageMessage text={error} onRetry={reload} />
  else if (!data) body = <PageMessage text="Loading…" />
  else {
    const { borrower, guarantors, collaterals, loans } = data
    const loansIn = (statuses: LoanStatus[]) => loans.filter((loan) => statuses.includes(loan.status))
    const loanTab = LOAN_TABS.find((item) => item.key === tab)

    body = (
      <div className={loading ? 'profile-grid is-loading' : 'profile-grid'}>
        {/* Left: photo and main details. */}
        <section className="card profile-card" aria-label="Borrower details">
          <div className="profile-card-top">
            {can(user, 'borrowers.delete') ? (
              <button
                type="button"
                className="btn btn-outlined btn-danger"
                disabled={deleting}
                onClick={() => setConfirmDelete(true)}
              >
                <FontAwesomeIcon icon={faTrashCan} /> Delete
              </button>
            ) : (
              <span />
            )}
            <PhotoBox />
            {can(user, 'borrowers.save') ? (
              <Link to={`/borrowers/${borrower.id}/edit`} className="btn btn-outlined">
                <FontAwesomeIcon icon={faPen} /> Edit
              </Link>
            ) : (
              <span />
            )}
          </div>

          {/* Deleting asks twice, so one accidental tap can't remove a borrower. */}
          {confirmDelete && (
            <div className="confirm-box" role="alert">
              <p>
                Delete <strong>{borrower.fullName}</strong>? Their guarantors and collaterals are deleted too. This
                cannot be undone.
              </p>
              <div className="confirm-box-buttons">
                <button
                  type="button"
                  className="btn btn-small btn-danger-solid"
                  disabled={deleting}
                  onClick={() => void deleteBorrower()}
                >
                  {deleting ? 'Deleting…' : 'Yes, delete'}
                </button>
                <button type="button" className="btn btn-plain" disabled={deleting} onClick={() => setConfirmDelete(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          <dl className="detail-list">
            <Detail
              label="Client ID"
              value={borrower.clientId}
              extra={
                <button type="button" className="btn-link" onClick={() => setAssigningGroup(true)}>
                  {borrower.groupId === null ? 'Assign Group' : 'Change Group'}
                </button>
              }
            />
            {borrower.groupId !== null && (
              <Detail label="Group" value={<Link to={`/grouploans/${borrower.groupId}`}>{borrower.groupName}</Link>} />
            )}
            <Detail label="Name" value={borrower.fullName} />
            <Detail label="Gender" value={borrower.gender} />
            <Detail label="MobileNo" value={borrower.phone} />
            <Detail label="Position" value={borrower.position} />
            <Detail label="Address" value={borrower.address1} />
            <Detail label="ID Type" value={borrower.idType} />
            <Detail label="ID Number" value={borrower.idNumber} />
            <Detail label="PlaceOfBirth" value={borrower.placeOfBirth} />
            <Detail label="RegisteredBy" value={borrower.registeredBy} />
          </dl>
          {assigningGroup && (
            <AssignGroupDialog borrower={borrower} onClose={() => setAssigningGroup(false)} onSaved={reload} />
          )}
        </section>

        {/* Right: loans and other details, in tabs. */}
        <section className="card profile-card" aria-label="Loans and more details">
          <nav className="tabs is-plain" aria-label="Profile tabs">
            {LOAN_TABS.map((item) => (
              <button
                key={item.key}
                type="button"
                className={tab === item.key ? 'tab is-active' : 'tab'}
                aria-current={tab === item.key ? 'page' : undefined}
                onClick={() => setTab(item.key)}
              >
                {item.label}({loansIn(item.statuses).length})
              </button>
            ))}
            {(['guarantors', 'more'] as const).map((key) => (
              <button
                key={key}
                type="button"
                className={tab === key ? 'tab is-active' : 'tab'}
                aria-current={tab === key ? 'page' : undefined}
                onClick={() => setTab(key)}
              >
                {key === 'guarantors' ? 'Guarantor Details' : 'More Details'}
              </button>
            ))}
          </nav>

          {loanTab && (
            <LoansTable loans={loansIn(loanTab.statuses)} kind={loanTab.label} onReceive={can(user, 'repayments.receive') ? setReceivingId : null} />
          )}

          {tab === 'guarantors' && <GuarantorDetails guarantors={guarantors} />}

          {tab === 'more' && (
            <div className="profile-more">
              <dl className="detail-list">
                <Detail label="Occupation" value={borrower.occupation} />
                {borrower.checkNumber && <Detail label="Check Number" value={borrower.checkNumber} />}
                <Detail label="Address 2" value={borrower.address2} />
                <Detail label="Date Of Birth" value={dateText(borrower.dateOfBirth)} />
                <Detail label="Registration Date" value={dateText(borrower.registrationDate)} />
                <Detail label="Branch" value={borrower.branchName} />
                <Detail label="Payment Method" value={borrower.paymentMethod} />
                <Detail label="Bank Name" value={borrower.bankName} />
                <Detail label="Acc Number" value={borrower.accountNumber} />
              </dl>
              <h3 className="form-heading">Collaterals</h3>
              {collaterals.length === 0 ? (
                <p className="muted-text">No collaterals</p>
              ) : (
                <dl className="detail-list">
                  {collaterals.map((item, index) => (
                    <Detail
                      key={index}
                      label={item.itemName}
                      value={item.value === null ? null : money(item.value)}
                    />
                  ))}
                </dl>
              )}
            </div>
          )}
        </section>
      </div>
    )
  }

  return (
    <div className="page-band">
      <div className="page-container is-wide">
        {/* The row of blue outlined buttons above the profile, as in eFinance. */}
        <div className="action-bar" role="toolbar" aria-label="Borrower actions">
          <button type="button" className="btn btn-outlined" onClick={goBack}>
            <FontAwesomeIcon icon={faCircleArrowLeft} /> Go back
          </button>
          {can(user, 'loans.apply') && (
            <Link to={`/borrowers/${id}/loans/new`} className="btn btn-outlined">
              New Loan
            </Link>
          )}
          {LOAN_BUTTONS.filter((button) => can(user, button.needs)).map((button) => (
            <button
              key={button.key}
              type="button"
              className="btn btn-outlined"
              disabled={(button.key === 'transfer' ? movableLoans : activeLoans).length === 0}
              onClick={() => setChanging(button.key)}
            >
              {button.label}
            </button>
          ))}
          <button type="button" className="btn btn-outlined" aria-label="Refresh" onClick={reload}>
            <FontAwesomeIcon icon={faRotateRight} spin={loading && Boolean(data)} />
          </button>
        </div>

        {body}

        {changing === 'addition' && (
          <AdditionDialog loans={activeLoans} onClose={() => setChanging(null)} onSaved={reload} />
        )}
        {changing === 'charge' && <ChargeDialog loans={activeLoans} onClose={() => setChanging(null)} onSaved={reload} />}
        {changing === 'transfer' && data && (
          <TransferDialog
            loans={movableLoans}
            fromBranchId={data.borrower.branchId}
            onClose={() => setChanging(null)}
            onSaved={reload}
          />
        )}
        {receivingId !== null && (
          <ReceiveDialog loanId={receivingId} user={user} onClose={() => setReceivingId(null)} onSaved={reload} />
        )}
      </div>
    </div>
  )
}

// One "label over value" pair, separated by a thin line, as on the eFinance profile.
function Detail({ label, value, extra }: { label: string; value: ReactNode; extra?: ReactNode }) {
  return (
    <div className="detail-row">
      <dt>
        {label}
        {extra}
      </dt>
      <dd>{value || <span className="muted-text">—</span>}</dd>
    </div>
  )
}

// The loans table: light-blue heading row, grey rows, green Receive button.
type LoansTableProps = { loans: LoanSummary[]; kind: string; onReceive: ((loanId: number) => void) | null }

function LoansTable({ loans, kind, onReceive }: LoansTableProps) {
  return (
    <div className="table-wrap">
      <table className="loans-table">
        <thead>
          <tr>
            <th>LoanID</th>
            <th>LoanType</th>
            <th className="is-number">Principal</th>
            <th className="is-number">Interest</th>
            <th className="is-number">Fees</th>
            <th className="is-number">Penalty</th>
            <th className="is-number">Paid</th>
            <th className="is-number">OutStanding</th>
            <th className="is-center">Actions</th>
          </tr>
        </thead>
        <tbody>
          {loans.length === 0 && (
            <tr>
              <td colSpan={9} className="is-empty">
                No {kind.toLowerCase()}
              </td>
            </tr>
          )}
          {loans.map((loan) => (
            <tr key={loan.id}>
              <td>
                <Link to={`/loans/${loan.id}`} className="loan-link">
                  {String(loan.id).padStart(6, '0')}
                </Link>
              </td>
              <td>{loan.loanType}</td>
              <td className="is-number">{money(loan.principal)}</td>
              <td className="is-number">{money(loan.interest)}</td>
              <td className="is-number">{money(loan.fees)}</td>
              <td className="is-number">{money(loan.penalty)}</td>
              <td className="is-number">{money(loan.paid)}</td>
              <td className="is-number">{money(loan.outstanding)}</td>
              <td className="is-center">
                {loan.status === 'active' && onReceive ? (
                  <button type="button" className="btn btn-receive" onClick={() => onReceive(loan.id)}>
                    Receive
                  </button>
                ) : (
                  <Link to={`/loans/${loan.id}`} className="loan-status">
                    {STATUS_LABELS[loan.status]}
                  </Link>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function GuarantorDetails({ guarantors }: { guarantors: Guarantor[] }) {
  if (guarantors.length === 0) return <p className="muted-text profile-more">No guarantors yet. Use Edit to add them.</p>
  return (
    <div className="guarantor-grid">
      {guarantors.map((guarantor) => (
        <div key={guarantor.slot}>
          <h3 className="form-heading">Guarantor {guarantor.slot}</h3>
          <dl className="detail-list">
            <Detail label="Full name" value={guarantor.fullName} />
            <Detail label="Address" value={guarantor.address} />
            <Detail label="Phone" value={guarantor.phone} />
            <Detail label="Relationship" value={guarantor.relationship} />
          </dl>
        </div>
      ))}
    </div>
  )
}

export default BorrowerProfilePage
