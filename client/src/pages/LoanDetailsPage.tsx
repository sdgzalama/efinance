import { faCircleArrowLeft, faRotateRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useCallback, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import LoanActions from '../components/LoanActions'
import {
  AdditionDialog,
  ChargeDialog,
  EndDateDialog,
  OfficerDialog,
  RestructureDialog,
  TransferDialog,
} from '../components/LoanChangeDialogs'
import LoanStatementPrint from '../components/LoanStatementPrint'
import PageMessage from '../components/PageMessage'
import ReasonDialog from '../components/ReasonDialog'
import ReceiptPrint from '../components/ReceiptPrint'
import ReceiveDialog from '../components/ReceiveDialog'
import { CYCLE_LABELS, dateText, dateTimeText, loanTerm, money, REPAYMENT_TYPES, STATUS_LABELS } from '../format'
import { useApi } from '../hooks'
import { can, type Permission } from '../permissions'
import type { LoanDetails, LoanStatus, PartAmounts, Repayment, ScheduleState, User } from '../types'

type TabKey = 'account' | 'collateral' | 'schedule' | 'additions' | 'charges' | 'payments' | 'history'

const TABS: { key: TabKey; label: string }[] = [
  { key: 'account', label: 'Account Details' },
  { key: 'collateral', label: 'Loan Collateral' },
  { key: 'schedule', label: 'Loan Repayment Schedule' },
  { key: 'additions', label: 'Addition Loans' },
  { key: 'charges', label: 'Loan Charges' },
  { key: 'payments', label: 'Payments Transactions' },
  { key: 'history', label: 'History' },
]

// The buttons that change the loan itself, and when they show. (Approve, Reject, Disburse … are
// in LoanActions.)
type ChangeKey = 'receive' | 'addition' | 'charge' | 'restructure' | 'transfer' | 'officer' | 'endDate'
const CHANGES: { key: ChangeKey; label: string; statuses: LoanStatus[]; needs: Permission }[] = [
  { key: 'receive', label: 'Receive', statuses: ['active'], needs: 'repayments.receive' },
  { key: 'addition', label: 'Addition Loan', statuses: ['active'], needs: 'loans.change' },
  { key: 'charge', label: 'Add Charges', statuses: ['active'], needs: 'loans.charge' },
  { key: 'restructure', label: 'Restructure', statuses: ['active'], needs: 'loans.change' },
  { key: 'transfer', label: 'Transfer', statuses: ['active', 'approved', 'pending', 'reject_requested'], needs: 'loans.transfer' },
  { key: 'officer', label: 'Change Officer', statuses: ['active', 'approved', 'pending', 'reject_requested'], needs: 'loans.change' },
  { key: 'endDate', label: 'Change End Date', statuses: ['active'], needs: 'loans.change' },
]

// Something on this loan that is about to be cancelled, with its reason pop-up.
type Cancelling = { title: string; path: string; done: string; text: string }

const STATE_LABELS: Record<ScheduleState, string> = {
  planned: 'Not yet due',
  due: 'Due',
  partly: 'Partly paid',
  overdue: 'Overdue',
  paid: 'Paid',
}

type Props = { user: User }

// One loan (#/loans/16), like eFinance's loan details: what it cost and what is left
// (Original / Paid / OutStanding), the balance and arrears, and tabs with the details.
// The buttons on top move the loan along (Approve, Disburse, …).
function LoanDetailsPage({ user }: Props) {
  const { id = '' } = useParams()
  // key: opening another loan starts fresh, on the first tab.
  return <Details key={id} id={id} user={user} />
}

function Details({ id, user }: Props & { id: string }) {
  const navigate = useNavigate()
  const { data, error, loading, reload } = useApi<LoanDetails>(`/api/loans/${id}`)
  const [tab, setTab] = useState<TabKey>('account')
  const [changing, setChanging] = useState<ChangeKey | null>(null)
  const [cancelling, setCancelling] = useState<Cancelling | null>(null)
  const [receipt, setReceipt] = useState<Repayment | null>(null) // the receipt being printed
  const [statement, setStatement] = useState(false) // the statement is being printed
  const stopPrinting = useCallback(() => {
    setReceipt(null)
    setStatement(false)
  }, [])
  // Once something has happened on the loan, its payout can't be cancelled any more.
  const touched =
    data !== null &&
    (data.loan.restructuredFromId !== null ||
      [...data.repayments, ...data.additions, ...data.charges].some((item) => !item.cancelled))

  function goBack() {
    const historyIndex = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (historyIndex > 0) navigate(-1)
    else navigate('/loans')
  }

  let body
  if (error) body = <PageMessage text={error} onRetry={reload} />
  else if (!data) body = <PageMessage text="Loading…" />
  else {
    const { loan, balance, schedule, repayments, collaterals, additions, charges, events } = data
    const canCancel = can(user, 'loans.change') && loan.status === 'active' // an addition or a charge
    const added = additions.filter((item) => !item.cancelled).reduce((total, item) => total + item.principal, 0)
    body = (
      <div className={loading ? 'loan-details is-loading' : 'loan-details'}>
        <section className="card loan-head" aria-label="Loan summary">
          <div className="loan-head-title">
            <h1>
              Loan {loan.loanNumber} <span className="muted-text">· {loan.product}</span>
            </h1>
            <span className={`loan-chip is-${loan.status}`}>{STATUS_LABELS[loan.status]}</span>
          </div>
          <p className="loan-head-borrower">
            <Link to={`/borrowers/${loan.borrowerId}`}>{loan.borrowerName}</Link>
            <span className="muted-text"> · Client ID {loan.clientId}</span>
          </p>
          {loan.restructuredToId && (
            <p className="loan-head-borrower">
              What was still owed moved to{' '}
              <Link to={`/loans/${loan.restructuredToId}`}>loan {String(loan.restructuredToId).padStart(6, '0')}</Link>
            </p>
          )}
          {loan.restructuredFromId && (
            <p className="loan-head-borrower">
              Replaces <Link to={`/loans/${loan.restructuredFromId}`}>loan {String(loan.restructuredFromId).padStart(6, '0')}</Link>
            </p>
          )}

          <div className="loan-summary">
            <div className="table-wrap">
              <table className="data-table balance-table">
                <thead>
                  <tr>
                    <th />
                    <th className="is-number">Original</th>
                    <th className="is-number">Paid</th>
                    <th className="is-number">OutStanding</th>
                  </tr>
                </thead>
                <tbody>
                  {(['principal', 'interest', 'fees', 'penalty', 'total'] as (keyof PartAmounts)[]).map((part) => (
                    <tr key={part} className={part === 'total' ? 'is-total' : undefined}>
                      <th scope="row">{part === 'fees' ? 'Fees' : part[0]!.toUpperCase() + part.slice(1)}</th>
                      <td className="is-number">{money(balance.original[part])}</td>
                      <td className="is-number">{money(balance.paid[part])}</td>
                      <td className="is-number">{money(balance.outstanding[part])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <dl className="loan-figures">
              <div>
                <dt>Current Balance</dt>
                <dd>TZS {money(balance.outstanding.total)}</dd>
              </div>
              <div>
                <dt>Arreas By</dt>
                <dd className={balance.arrears > 0 ? 'tone-red' : undefined}>TZS {money(balance.arrears)}</dd>
              </div>
              <div>
                <dt>Next payment</dt>
                <dd>
                  {balance.nextDue
                    ? `${money(balance.nextDue.amount)} on ${dateText(balance.nextDue.dueDate)}`
                    : loan.status === 'active' || loan.status === 'closed'
                      ? 'Nothing left to pay'
                      : 'After disbursement'}
                </dd>
              </div>
            </dl>
          </div>
        </section>

        <section className="card loan-tabs-card" aria-label="Loan details">
          <nav className="tabs is-plain" aria-label="Loan detail tabs">
            {TABS.map((item) => (
              <button
                key={item.key}
                type="button"
                className={tab === item.key ? 'tab is-active' : 'tab'}
                aria-current={tab === item.key ? 'page' : undefined}
                onClick={() => setTab(item.key)}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {tab === 'account' && (
            <dl className="detail-list detail-columns">
              <Detail label="BorrowerID" value={loan.clientId} />
              <Detail label="LoanType" value={loan.product} />
              {loan.groupName && (
                <Detail label="GroupName" value={<Link to={`/grouploans/${loan.groupId}`}>{loan.groupName}</Link>} />
              )}
              <Detail label="MobileNo" value={loan.borrowerPhone} />
              <Detail label="Position" value={loan.borrowerPosition} />
              <Detail label="ProposedAmount" value={money(loan.proposedAmount)} />
              <Detail label="ApprovedAmount" value={loan.approvedOn ? money(loan.principal - added) : null} />
              {added > 0 && <Detail label="AdditionAmount" value={money(added)} />}
              <Detail label="DisbursedAmount" value={loan.releasedOn ? money(loan.principal) : null} />
              <Detail label="Interest Type" value={`Flat ${loan.interestRate} %`} />
              <Detail label="Loan Term" value={`${CYCLE_LABELS[loan.cycle]} · ${loanTerm(loan.installments, loan.cycle)}`} />
              <Detail label="No of Repayments" value={String(loan.installments)} />
              <Detail label="SubmittedBy" value={loan.submittedBy} />
              <Detail label="Submitted on" value={dateText(loan.submittedOn)} />
              <Detail label="ApprovedBy" value={loan.approvedBy} />
              <Detail label="Approved on" value={dateText(loan.approvedOn)} />
              <Detail label="DisbursedBy" value={loan.disbursedBy} />
              <Detail label="Disbursed on" value={dateText(loan.releasedOn)} />
              <Detail label="Disbursement Date" value={dateText(loan.disbursementDate)} />
              <Detail label="First Payment Date" value={dateText(loan.firstPaymentDate)} />
              <Detail label="EndOn" value={dateText(loan.endDate)} />
              {loan.closedOn && <Detail label="Closed on" value={dateText(loan.closedOn)} />}
              <Detail label="Loan Officer" value={loan.officer} />
              <Detail label="Branch" value={loan.branchName} />
              <Detail label="Approval notes" value={loan.approvalNotes} />
              {loan.rejectReason && <Detail label="Reject reason" value={loan.rejectReason} />}
              {loan.rejectRequestedBy && <Detail label="Reject requested by" value={loan.rejectRequestedBy} />}
              {loan.rejectedBy && (
                <Detail label="RejectedBy" value={`${loan.rejectedBy} · ${dateText(loan.rejectedOn)}`} />
              )}
            </dl>
          )}

          {tab === 'collateral' &&
            (collaterals.length === 0 ? (
              <p className="muted-text tab-empty">No data found</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>No.</th>
                      <th>Description</th>
                      <th className="is-number">Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {collaterals.map((item, index) => (
                      <tr key={index}>
                        <td>{index + 1}</td>
                        <td>{item.itemName}</td>
                        <td className="is-number">{item.value === null ? '' : money(item.value)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}

          {tab === 'schedule' && (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>No</th>
                    <th>Date</th>
                    <th className="is-number">PrincipalDue</th>
                    <th className="is-number">Interest</th>
                    <th className="is-number">Fees</th>
                    <th className="is-number">Due</th>
                    <th className="is-number">Paid</th>
                    <th className="is-number">UnPaid</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {schedule.map((line) => (
                    <tr key={line.number}>
                      <td>{line.number}</td>
                      <td>{dateText(line.dueDate)}</td>
                      <td className="is-number">{money(line.principal)}</td>
                      <td className="is-number">{money(line.interest)}</td>
                      <td className="is-number">{money(line.fees)}</td>
                      <td className="is-number">{money(line.amount)}</td>
                      <td className="is-number">{money(line.paid)}</td>
                      <td className="is-number">{money(line.unpaid)}</td>
                      <td>
                        <span className={`schedule-state is-${line.state}`}>{STATE_LABELS[line.state]}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={2}>Total</td>
                    <td className="is-number">{money(balance.original.principal)}</td>
                    <td className="is-number">{money(balance.original.interest)}</td>
                    <td className="is-number">{money(balance.original.fees)}</td>
                    <td className="is-number">{money(schedule.reduce((t, line) => t + line.amount, 0))}</td>
                    <td className="is-number">{money(schedule.reduce((t, line) => t + line.paid, 0))}</td>
                    <td className="is-number">{money(schedule.reduce((t, line) => t + line.unpaid, 0))}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          {tab === 'additions' &&
            (additions.length === 0 ? (
              <p className="muted-text tab-empty">No data found</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>No</th>
                      <th>DateAdded</th>
                      <th className="is-number">Principal</th>
                      <th className="is-number">Interest</th>
                      <th>Paid from</th>
                      <th>Staff Name</th>
                      <th className="is-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {additions.map((item, index) => (
                      <tr key={item.id} className={item.cancelled ? 'is-cancelled' : undefined}>
                        <td>{index + 1}</td>
                        <td>{dateText(item.date)}</td>
                        <td className="is-number">{money(item.principal)}</td>
                        <td className="is-number">{money(item.interest)}</td>
                        <td>{item.account}</td>
                        <td>{item.addedBy}</td>
                        <td className="is-center is-kept">
                          {item.cancelled
                            ? `Cancelled: ${item.cancelReason}`
                            : canCancel && (
                                <button
                                  type="button"
                                  className="btn btn-row is-danger"
                                  onClick={() =>
                                    setCancelling({
                                      title: 'Cancel addition loan',
                                      path: `/api/loans/${loan.id}/additions/${item.id}/cancel`,
                                      done: 'Addition cancelled',
                                      text: `Cancel the addition of TZS ${money(item.principal)}? The schedule goes back to what it was, and the money returns to ${item.account} in the books.`,
                                    })
                                  }
                                >
                                  Cancel
                                </button>
                              )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}

          {tab === 'charges' &&
            (charges.length === 0 ? (
              <p className="muted-text tab-empty">No data found</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>No</th>
                      <th>Charges Type</th>
                      <th>DateAdded</th>
                      <th className="is-number">Amount</th>
                      <th>Staff Name</th>
                      <th className="is-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {charges.map((item, index) => (
                      <tr key={item.id} className={item.cancelled ? 'is-cancelled' : undefined}>
                        <td>{index + 1}</td>
                        <td>{item.type === 'fees' ? 'Fees' : 'Penalty'}</td>
                        <td>{dateText(item.date)}</td>
                        <td className="is-number">{money(item.amount)}</td>
                        <td>{item.addedBy}</td>
                        <td className="is-center is-kept">
                          {item.cancelled
                            ? `Cancelled: ${item.cancelReason}`
                            : canCancel && (
                                <button
                                  type="button"
                                  className="btn btn-row is-danger"
                                  onClick={() =>
                                    setCancelling({
                                      title: 'Cancel charges',
                                      path: `/api/loans/${loan.id}/charges/${item.id}/cancel`,
                                      done: 'Charges cancelled',
                                      text: `Cancel the ${item.type === 'fees' ? 'fee' : 'penalty'} of TZS ${money(item.amount)}?`,
                                    })
                                  }
                                >
                                  Cancel
                                </button>
                              )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}

          {tab === 'history' &&
            (events.length === 0 ? (
              <p className="muted-text tab-empty">No changes yet</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Date and time</th>
                      <th>Change</th>
                      <th>Details</th>
                      <th>Staff Name</th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.map((item) => (
                      <tr key={item.id}>
                        <td>{dateTimeText(item.happenedAt)}</td>
                        <td>{item.action}</td>
                        <td className="is-wrap">{item.detail}</td>
                        <td>{item.userName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}

          {tab === 'payments' &&
            (repayments.length === 0 ? (
              <p className="muted-text tab-empty">No data found</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Date Paid</th>
                      <th>Transaction</th>
                      <th className="is-number">Amount Paid</th>
                      <th className="is-number">Principal</th>
                      <th className="is-number">Interest</th>
                      <th className="is-number">Fees</th>
                      <th className="is-number">Penalty</th>
                      <th>Mode</th>
                      <th>Reference</th>
                      <th>Staff Name</th>
                      <th className="is-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {repayments.map((item) => (
                      <tr key={item.id} className={item.cancelled ? 'is-cancelled' : undefined}>
                        <td>
                          {dateText(item.paidOn)}
                          {item.cancelled && <span className="tone-red"> (cancelled)</span>}
                        </td>
                        <td>{REPAYMENT_TYPES[item.type]}</td>
                        <td className="is-number">{money(item.amount)}</td>
                        <td className="is-number">{money(item.principal)}</td>
                        <td className="is-number">{money(item.interest)}</td>
                        <td className="is-number">{money(item.fees)}</td>
                        <td className="is-number">{money(item.penalty)}</td>
                        <td>{item.paymentMode}</td>
                        <td>{item.reference}</td>
                        <td>{item.receivedBy}</td>
                        <td className="is-center is-kept">
                          {item.cancelled ? (
                            item.cancelReason
                          ) : (
                            <div className="row-actions">
                              <button type="button" className="btn btn-row" onClick={() => setReceipt(item)}>
                                Print
                              </button>
                              {can(user, 'repayments.cancel') && loan.status !== 'restructured' && (
                                <button
                                  type="button"
                                  className="btn btn-row is-danger"
                                  onClick={() =>
                                    setCancelling({
                                      title: 'Cancel repayment',
                                      path: `/api/repayments/${item.id}/cancel`,
                                      done: 'Repayment cancelled',
                                      text: `Cancel the TZS ${money(item.amount)} received on ${dateText(item.paidOn)}? The loan then owes it again, and it is taken out of the cash book.`,
                                    })
                                  }
                                >
                                  Cancel
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
        </section>
      </div>
    )
  }

  return (
    <div className="page-band">
      <div className="page-container is-wide">
        <div className="action-bar" role="toolbar" aria-label="Loan actions">
          <button type="button" className="btn btn-outlined" onClick={goBack}>
            <FontAwesomeIcon icon={faCircleArrowLeft} /> Go back
          </button>
          {data?.loan.status === 'pending' && can(user, 'loans.apply') && (
            <Link to={`/loans/${id}/edit`} className="btn btn-outlined">
              Edit
            </Link>
          )}
          {data &&
            CHANGES.filter((item) => item.statuses.includes(data.loan.status) && can(user, item.needs)).map((item) => (
              <button key={item.key} type="button" className="btn btn-outlined" onClick={() => setChanging(item.key)}>
                {item.label}
              </button>
            ))}
          {data && (
            <LoanActions
              loan={data.loan}
              user={user}
              variant="bar"
              hide={touched ? ['cancelDisburse'] : undefined}
              onChanged={(action) => {
                if (action === 'delete') navigate('/loans/awaiting', { replace: true })
                else reload()
              }}
            />
          )}
          {data?.loan.releasedOn && (
            <button type="button" className="btn btn-outlined" onClick={() => setStatement(true)}>
              Print statement
            </button>
          )}
          <button type="button" className="btn btn-outlined" aria-label="Refresh" onClick={reload}>
            <FontAwesomeIcon icon={faRotateRight} spin={loading && Boolean(data)} />
          </button>
        </div>

        {body}

        {data && changing && (
          <ChangeDialog
            which={changing}
            data={data}
            user={user}
            onClose={() => setChanging(null)}
            onSaved={reload}
            onRestructured={(newId) => navigate(`/loans/${newId}`)}
          />
        )}
        {cancelling && (
          <ReasonDialog
            title={cancelling.title}
            path={cancelling.path}
            done={cancelling.done}
            onClose={() => setCancelling(null)}
            onDone={reload}
          >
            {cancelling.text}
          </ReasonDialog>
        )}
        {data && statement && <LoanStatementPrint data={data} user={user} onDone={stopPrinting} />}
        {data && receipt && (
          <ReceiptPrint
            repayment={{
              ...receipt,
              receiptNumber: String(receipt.id).padStart(6, '0'),
              recordedAt: '',
              notes: null,
              loanId: data.loan.id,
              loanNumber: data.loan.loanNumber,
              borrowerId: data.loan.borrowerId,
              borrowerName: data.loan.borrowerName,
              branchName: data.loan.branchName,
              cancelledOn: null,
              cancelledBy: null,
            }}
            user={user}
            onDone={stopPrinting}
          />
        )}
      </div>
    </div>
  )
}

type ChangeDialogProps = {
  which: ChangeKey
  data: LoanDetails
  user: User
  onClose: () => void
  onSaved: () => void
  onRestructured: (newLoanId: number) => void
}

// The pop-up that belongs to one of the CHANGES buttons.
function ChangeDialog({ which, data, user, onClose, onSaved, onRestructured }: ChangeDialogProps) {
  const { loan } = data
  const loans = [{ id: loan.id, loanNumber: loan.loanNumber, interestRate: loan.interestRate }]
  switch (which) {
    case 'receive':
      return <ReceiveDialog loanId={loan.id} user={user} onClose={onClose} onSaved={onSaved} />
    case 'addition':
      return <AdditionDialog loans={loans} onClose={onClose} onSaved={onSaved} />
    case 'charge':
      return <ChargeDialog loans={loans} onClose={onClose} onSaved={onSaved} />
    case 'transfer':
      return <TransferDialog loans={loans} fromBranchId={loan.branchId} onClose={onClose} onSaved={onSaved} />
    case 'restructure':
      return <RestructureDialog data={data} onClose={onClose} onSaved={onRestructured} />
    case 'officer':
      return <OfficerDialog data={data} onClose={onClose} onSaved={onSaved} />
    case 'endDate':
      return <EndDateDialog data={data} onClose={onClose} onSaved={onSaved} />
  }
}

// One "label over value" pair, as on the borrower profile.
function Detail({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="detail-row">
      <dt>{label}</dt>
      <dd>{value || <span className="muted-text">—</span>}</dd>
    </div>
  )
}

export default LoanDetailsPage
