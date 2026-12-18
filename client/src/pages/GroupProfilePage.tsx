import { faCircleArrowLeft, faRotateRight } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { apiDelete, apiPut, errorMessage } from '../api'
import Dialog from '../components/Dialog'
import GroupMemberDialog from '../components/GroupMemberDialog'
import GroupMembers from '../components/GroupMembers'
import LoanActions from '../components/LoanActions'
import PageMessage from '../components/PageMessage'
import { useToast } from '../components/toast-context'
import { dateText, loanTerm, money, STATUS_LABELS } from '../format'
import { useApi } from '../hooks'
import { can } from '../permissions'
import type { GroupDetails, GroupMember, LoanListItem, User } from '../types'

type TabKey = 'members' | 'loans' | 'rejected'

// What is open on top of the page: nothing, "Add members" (for one member, or asking who),
// or a question before removing a member or deleting the group.
type Open = null | { kind: 'add'; member?: GroupMember } | { kind: 'remove'; member: GroupMember } | { kind: 'delete' }

// One group (#/grouploans/3): its details on the left; its members and their loans on the right.
// The loans are ordinary loans, so they can be approved and disbursed from here too.
function GroupProfilePage({ user }: { user: User }) {
  const { id = '' } = useParams()
  return <Profile key={id} id={id} user={user} />
}

function Profile({ id, user }: { id: string; user: User }) {
  const navigate = useNavigate()
  const toast = useToast()
  const { data, error, loading, reload } = useApi<GroupDetails>(`/api/groups/${id}`)
  const branchId = data?.group.branchId
  const loansAnswer = useApi<{ loans: LoanListItem[] }>(
    branchId === undefined ? null : `/api/loans?view=all&groupId=${id}&branchId=${branchId}&limit=500`,
  )
  const [tab, setTab] = useState<TabKey>('members')
  const [open, setOpen] = useState<Open>(null)
  const [busy, setBusy] = useState(false)

  const allLoans = loansAnswer.data?.loans ?? []
  const loans = allLoans.filter((loan) => loan.status !== 'rejected')
  const rejected = allLoans.filter((loan) => loan.status === 'rejected')

  function reloadAll() {
    reload()
    loansAnswer.reload()
  }

  // Runs the "Yes" of a question, then closes it.
  async function confirm(work: () => Promise<unknown>, message: string, after: () => void) {
    setBusy(true)
    try {
      await work()
      toast.success(message)
      after()
    } catch (err) {
      toast.error(errorMessage(err)) // e.g. "This group has loans, so it can't be deleted"
    }
    setBusy(false)
    setOpen(null)
  }

  let body
  if (error) body = <PageMessage text={error} onRetry={reload} />
  else if (!data) body = <PageMessage text="Loading…" />
  else {
    const { group, members } = data
    const tabs: { key: TabKey; label: string; count: number }[] = [
      { key: 'members', label: 'Members', count: members.length },
      { key: 'loans', label: 'Group Loans', count: loans.length },
      { key: 'rejected', label: 'Rejected Loans', count: rejected.length },
    ]
    body = (
      <div className={loading ? 'profile-grid is-loading' : 'profile-grid'}>
        <section className="card profile-card" aria-label="Group details">
          <dl className="detail-list">
            <Detail label="Group ID" value={group.groupNumber} />
            <Detail label="Group Name" value={group.name} />
            <Detail label="Group Leader" value={group.leaderName} />
            <Detail label="Phone" value={group.phone} />
            <Detail label="Address" value={group.address} />
            <Detail label="Group Loan Amount" value={money(group.loanAmount)} />
            <Detail label="Members' Loans" value={money(group.usedAmount)} />
            <Detail label="Amount Left" value={money(group.leftAmount)} />
            <Detail label="Interest Rate" value={group.interestRate === null ? null : `${group.interestRate} %`} />
            <Detail label="Disbursement Date" value={dateText(group.disbursementDate)} />
            <Detail label="Loan Officer" value={group.officer} />
            <Detail label="Branch" value={group.branchName} />
            <Detail label="RegisteredBy" value={`${group.registeredBy} · ${dateText(group.registeredOn)}`} />
          </dl>
        </section>

        <section className="card profile-card" aria-label="Members and loans">
          <nav className="tabs is-plain" aria-label="Group tabs">
            {tabs.map((item) => (
              <button
                key={item.key}
                type="button"
                className={tab === item.key ? 'tab is-active' : 'tab'}
                aria-current={tab === item.key ? 'page' : undefined}
                onClick={() => setTab(item.key)}
              >
                {item.label}({item.count})
              </button>
            ))}
          </nav>

          {tab === 'members' && (
            <GroupMembers
              members={members}
              // Only members without a running loan here can get one, or leave the group.
              actions={(member) =>
                member.loanAmount === 0 && (
                  <>
                    {can(user, 'loans.apply') && (
                      <button type="button" className="btn btn-row" onClick={() => setOpen({ kind: 'add', member })}>
                        New loan
                      </button>
                    )}
                    {can(user, 'borrowers.save') && (
                      <button
                        type="button"
                        className="btn btn-row is-danger"
                        onClick={() => setOpen({ kind: 'remove', member })}
                      >
                        Remove
                      </button>
                    )}
                  </>
                )
              }
            />
          )}
          {tab !== 'members' && loansAnswer.error && (
            <PageMessage text={loansAnswer.error} onRetry={loansAnswer.reload} />
          )}
          {tab !== 'members' && !loansAnswer.error && (
            <GroupLoansTable loans={tab === 'loans' ? loans : rejected} user={user} onChanged={reloadAll} />
          )}
        </section>

        {open?.kind === 'add' && (
          <GroupMemberDialog group={group} member={open.member} onClose={() => setOpen(null)} onAdded={reloadAll} />
        )}
        {open?.kind === 'remove' && (
          <Question
            title="Remove member"
            yes="Yes, remove"
            busy={busy}
            onClose={() => setOpen(null)}
            onYes={() =>
              void confirm(
                () => apiPut(`/api/borrowers/${open.member.id}/group`, { groupId: null }),
                'Removed from the group',
                reload,
              )
            }
          >
            Remove <strong>{open.member.fullName}</strong> from <strong>{group.name}</strong>? They stay a borrower.
          </Question>
        )}
        {open?.kind === 'delete' && (
          <Question
            title="Delete group"
            yes="Yes, delete"
            busy={busy}
            onClose={() => setOpen(null)}
            onYes={() =>
              void confirm(
                () => apiDelete(`/api/groups/${group.id}`),
                'Group deleted',
                () => navigate('/grouploans', { replace: true }),
              )
            }
          >
            Delete <strong>{group.name}</strong>? Its members stay borrowers. This cannot be undone.
          </Question>
        )}
      </div>
    )
  }

  return (
    <div className="page-band">
      <div className="page-container is-wide">
        <div className="action-bar" role="toolbar" aria-label="Group actions">
          <Link to="/grouploans" className="btn btn-outlined">
            <FontAwesomeIcon icon={faCircleArrowLeft} /> Groups
          </Link>
          {data && (
            <>
              {can(user, 'loans.apply') && (
                <button type="button" className="btn btn-outlined" onClick={() => setOpen({ kind: 'add' })}>
                  Add Members
                </button>
              )}
              {can(user, 'borrowers.save') && (
                <Link to={`/grouploans/${id}/edit`} className="btn btn-outlined">
                  Edit
                </Link>
              )}
              {can(user, 'borrowers.delete') && (
                <button type="button" className="btn btn-outlined" onClick={() => setOpen({ kind: 'delete' })}>
                  Delete
                </button>
              )}
            </>
          )}
          <button type="button" className="btn btn-outlined" aria-label="Refresh" onClick={reloadAll}>
            <FontAwesomeIcon icon={faRotateRight} spin={loading && Boolean(data)} />
          </button>
        </div>

        {body}
      </div>
    </div>
  )
}

type QuestionProps = {
  title: string
  yes: string
  busy: boolean
  onYes: () => void
  onClose: () => void
  children: ReactNode
}

// "Are you sure?" with a purple Yes button.
function Question({ title, yes, busy, onYes, onClose, children }: QuestionProps) {
  return (
    <Dialog title={title} onClose={() => !busy && onClose()}>
      <p className="dialog-text">{children}</p>
      <div className="dialog-actions">
        <button type="button" className="btn btn-plain" disabled={busy} onClick={onClose}>
          Close
        </button>
        <button type="button" className="btn btn-small btn-danger-solid" disabled={busy} onClick={onYes}>
          {busy ? 'Please wait…' : yes}
        </button>
      </div>
    </Dialog>
  )
}

// The members' loans, with the same buttons as the loan lists (Approve, Disburse, …).
function GroupLoansTable({ loans, user, onChanged }: { loans: LoanListItem[]; user: User; onChanged: () => void }) {
  const navigate = useNavigate()
  if (loans.length === 0) return <p className="muted-text tab-empty">No data found</p>
  const sum = (key: 'principal' | 'interest' | 'due' | 'paid' | 'outstanding') =>
    money(loans.reduce((total, loan) => total + loan[key], 0))
  return (
    <div className="table-wrap">
      <table className="data-table is-clickable">
        <thead>
          <tr>
            <th>No.</th>
            <th>Member</th>
            <th>LoanID</th>
            <th>LoanTerm</th>
            <th className="is-number">Principal</th>
            <th className="is-number">Interest</th>
            <th className="is-number">Due</th>
            <th className="is-number">Paid</th>
            <th className="is-number">OutStanding</th>
            <th>Status</th>
            <th className="is-center">Actions</th>
          </tr>
        </thead>
        <tbody>
          {loans.map((loan, index) => (
            <tr key={loan.id} onClick={() => navigate(`/loans/${loan.id}`)}>
              <td>{index + 1}</td>
              <td>{loan.borrowerName}</td>
              <td className="is-blue">
                {/* A real link too, so the keyboard and screen readers can open it. */}
                <Link to={`/loans/${loan.id}`} onClick={(event) => event.stopPropagation()}>
                  {loan.loanNumber}
                </Link>
              </td>
              <td>{loanTerm(loan.installments, loan.cycle)}</td>
              <td className="is-number">{money(loan.principal)}</td>
              <td className="is-number">{money(loan.interest)}</td>
              <td className="is-number">{money(loan.due)}</td>
              <td className="is-number">{money(loan.paid)}</td>
              <td className="is-number is-blue">{money(loan.outstanding)}</td>
              <td>
                <span className={`loan-chip is-${loan.status}`}>{STATUS_LABELS[loan.status]}</span>
              </td>
              <td className="is-center">
                <LoanActions loan={loan} user={user} hide={['cancelDisburse']} onChanged={onChanged} />
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={4}>Total</td>
            <td className="is-number">{sum('principal')}</td>
            <td className="is-number">{sum('interest')}</td>
            <td className="is-number">{sum('due')}</td>
            <td className="is-number">{sum('paid')}</td>
            <td className="is-number">{sum('outstanding')}</td>
            <td colSpan={2} />
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

// One "label over value" pair, as on the borrower profile.
function Detail({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="detail-row">
      <dt>{label}</dt>
      <dd>{value || <span className="muted-text">—</span>}</dd>
    </div>
  )
}

export default GroupProfilePage
