import { faPlus, faRotateRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useCallback, useState } from 'react'
import { Link } from 'react-router'
import AddRepaymentDialog from '../components/AddRepaymentDialog'
import Breadcrumb from '../components/Breadcrumb'
import { TextField } from '../components/Field'
import PageMessage from '../components/PageMessage'
import PeriodFilter from '../components/PeriodFilter'
import ReasonDialog from '../components/ReasonDialog'
import ReceiptPrint from '../components/ReceiptPrint'
import { dateText, dateTimeText, money, periodDates, REPAYMENT_TYPES } from '../format'
import { useApi, useDebounced } from '../hooks'
import { can } from '../permissions'
import type { CountAmount, ReceivedRepayment, User } from '../types'

type Props = { user: User; branchId: number | null }

// eFinance's Repayments screen (#/repayments): the money this branch received in a period, with
// a receipt for each payment, and the cancelled ones on the second tab.
function RepaymentsPage({ user, branchId }: Props) {
  const [cancelled, setCancelled] = useState(false)
  const [period, setPeriod] = useState(() => periodDates('today'))
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [cancelling, setCancelling] = useState<ReceivedRepayment | null>(null)
  const [printing, setPrinting] = useState<ReceivedRepayment | null>(null)
  const stopPrinting = useCallback(() => setPrinting(null), [])

  const query = new URLSearchParams({
    branchId: String(branchId ?? ''),
    from: period.from,
    to: period.to,
    search: useDebounced(search.trim(), 300),
    cancelled: cancelled ? '1' : '',
  })
  const { data, error, loading, reload } = useApi<{ repayments: ReceivedRepayment[]; total: CountAmount }>(
    branchId === null ? null : `/api/repayments?${query.toString()}`,
  )
  const repayments = data?.repayments ?? []

  let message = ''
  if (error) message = error
  else if (!data) message = 'Loading…'
  else if (repayments.length === 0) message = 'No data found'

  return (
    <div className="page-band">
      <div className="page-container is-wide">
        <Breadcrumb title="Repayments" />

        <nav className="tabs is-plain loan-views" aria-label="Repayments">
          {[false, true].map((value) => (
            <button
              key={String(value)}
              type="button"
              className={cancelled === value ? 'tab is-active' : 'tab'}
              aria-current={cancelled === value ? 'page' : undefined}
              onClick={() => setCancelled(value)}
            >
              {value ? 'Cancelled Repayments' : 'Repayments'}
            </button>
          ))}
        </nav>

        <div className="card list-card">
          <div className="list-filters">
            <TextField
              label="Search name, loan ID, reference…"
              type="search"
              floating
              value={search}
              onChange={setSearch}
              className="list-search"
            />
            <PeriodFilter value={period} onChange={setPeriod} />
            <button type="button" className="btn btn-outlined btn-icon" aria-label="Refresh" onClick={reload}>
              <FontAwesomeIcon icon={faRotateRight} spin={loading && Boolean(data)} />
            </button>
            {can(user, 'repayments.receive') && (
              <button
                type="button"
                className="btn btn-outlined"
                disabled={branchId === null}
                onClick={() => setAdding(true)}
              >
                <FontAwesomeIcon icon={faPlus} /> Add Repayment
              </button>
            )}
          </div>

          {message ? (
            <PageMessage text={message} onRetry={error ? reload : undefined} />
          ) : (
            <div className={loading ? 'table-wrap is-loading' : 'table-wrap'}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>No.</th>
                    <th>Repayments Date</th>
                    <th>Full Name</th>
                    <th>LoanID</th>
                    <th>Repayments Type</th>
                    <th className="is-number">Amount</th>
                    <th>Payment Mode</th>
                    <th>Reference</th>
                    <th>Received By</th>
                    {cancelled && <th>Cancelled By</th>}
                    {cancelled && <th>Reason</th>}
                    <th className="is-center">Options</th>
                  </tr>
                </thead>
                <tbody>
                  {repayments.map((item, index) => (
                    <tr key={item.id}>
                      <td>{index + 1}</td>
                      <td title={`Recorded ${dateTimeText(item.recordedAt)}`}>{dateText(item.paidOn)}</td>
                      <td>
                        <Link to={`/borrowers/${item.borrowerId}`}>{item.borrowerName}</Link>
                      </td>
                      <td className="is-blue">
                        <Link to={`/loans/${item.loanId}`}>{item.loanNumber}</Link>
                      </td>
                      <td>{REPAYMENT_TYPES[item.type]}</td>
                      <td className="is-number">{money(item.amount)}</td>
                      <td>{item.paymentMode}</td>
                      <td>{item.reference}</td>
                      <td>{item.receivedBy}</td>
                      {cancelled && (
                        <td>
                          {item.cancelledBy} · {dateTimeText(item.cancelledOn)}
                        </td>
                      )}
                      {cancelled && <td className="is-wrap">{item.cancelReason}</td>}
                      <td className="is-center">
                        <div className="row-actions">
                          <button type="button" className="btn btn-row" onClick={() => setPrinting(item)}>
                            Receipt
                          </button>
                          {!cancelled && can(user, 'repayments.cancel') && (
                            <button type="button" className="btn btn-row is-danger" onClick={() => setCancelling(item)}>
                              Cancel
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={5}>Total</td>
                    <td className="is-number">{money(data?.total.amount ?? 0)}</td>
                    <td colSpan={cancelled ? 6 : 4} />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
          {data && repayments.length > 0 && (
            <p className="list-count">
              {data.total.count} repayment{data.total.count === 1 ? '' : 's'}
              {data.total.count > repayments.length && ` (the first ${repayments.length} are shown; choose a shorter period)`}
            </p>
          )}
        </div>

        {adding && branchId !== null && (
          <AddRepaymentDialog user={user} branchId={branchId} onClose={() => setAdding(false)} onSaved={reload} />
        )}
        {cancelling && (
          <ReasonDialog
            title="Cancel repayment"
            path={`/api/repayments/${cancelling.id}/cancel`}
            done="Repayment cancelled"
            onClose={() => setCancelling(null)}
            onDone={reload}
          >
            Cancel the <strong>TZS {money(cancelling.amount)}</strong> received from{' '}
            <strong>{cancelling.borrowerName}</strong> on {dateText(cancelling.paidOn)}? The loan then owes it again, and it
            is taken out of the cash book.
          </ReasonDialog>
        )}
        {printing && <ReceiptPrint repayment={printing} user={user} onDone={stopPrinting} />}
      </div>
    </div>
  )
}

export default RepaymentsPage
