import { faPlus } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState } from 'react'
import { apiPost } from '../api'
import ActionDialog from '../components/ActionDialog'
import { SelectField, TextField } from '../components/Field'
import ListPage, { type Tab } from '../components/ListPage'
import MoneyAccountField from '../components/MoneyAccountField'
import PeriodFilter from '../components/PeriodFilter'
import ReasonDialog from '../components/ReasonDialog'
import { useToast } from '../components/toast-context'
import { dateText, dateTimeText, money, periodDates, plural, todayIso, toNumber } from '../format'
import { useApi, useDebounced, useMoneyAccount } from '../hooks'
import { can } from '../permissions'
import type { CashItem, CountAmount, User } from '../types'

type Kind = 'expense' | 'income'
type View = 'done' | 'requested' | 'rejected' | 'cancelled'

type Props = { kind: Kind; user: User; branchId: number | null }

const TABS: Record<Kind, Tab<View>[]> = {
  expense: [
    { value: 'done', label: 'Expenses' },
    { value: 'requested', label: 'Awaiting Approval' },
    { value: 'rejected', label: 'Rejected Expenses' },
    { value: 'cancelled', label: 'Cancelled Expenses' },
  ],
  income: [
    { value: 'done', label: 'Incomes' },
    { value: 'cancelled', label: 'Cancelled Incomes' },
  ],
}

// What can be done with one row, each with its own pop-up.
type Doing = { what: 'approve' | 'reject' | 'cancel'; item: CashItem }

// eFinance's Expenses screen (#/expenses), also used for other incomes (#/incomes).
// Staff who may not approve expenses ask for one; it counts once someone who may approves it.
function ExpensesPage({ kind, user, branchId }: Props) {
  const [view, setView] = useState<View>('done')
  const [period, setPeriod] = useState(() => periodDates('month'))
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [doing, setDoing] = useState<Doing | null>(null)
  const isExpense = kind === 'expense'

  const query = new URLSearchParams({
    kind,
    view,
    branchId: String(branchId ?? ''),
    from: period.from,
    to: period.to,
    search: useDebounced(search.trim(), 300),
  })
  const api = useApi<{ items: CashItem[]; total: CountAmount }>(
    branchId === null ? null : `/api/cash-items?${query.toString()}`,
  )
  const items = api.data?.items ?? []
  const hasOptions =
    (view === 'done' && can(user, 'finance.cancel')) || (view === 'requested' && can(user, 'expenses.approve'))

  return (
    <>
      <ListPage
        title={isExpense ? 'Expenses' : 'Incomes'}
        tabs={TABS[kind]}
        tab={view}
        onTab={setView}
        api={api}
        empty={items.length === 0}
        note={api.data && plural(api.data.total.count, kind)}
        filters={
          <>
            <TextField
              label={isExpense ? 'Search expenses…' : 'Search incomes…'}
              type="search"
              floating
              value={search}
              onChange={setSearch}
              className="list-search"
            />
            <PeriodFilter value={period} onChange={setPeriod} allowAll />
          </>
        }
        actions={
          can(user, 'finance.record') && (
            <button
              type="button"
              className="btn btn-outlined"
              disabled={branchId === null}
              onClick={() => setAdding(true)}
            >
              <FontAwesomeIcon icon={faPlus} /> {isExpense ? 'Add Expense' : 'Add Income'}
            </button>
          )
        }
      >
        <table className="data-table">
          <thead>
            <tr>
              <th>No.</th>
              <th>{isExpense ? 'Expense Date' : 'Income Date'}</th>
              <th>Title</th>
              <th>{isExpense ? 'Paid To' : 'Received From'}</th>
              <th>Descriptions</th>
              <th className="is-number">Amount</th>
              <th>Payment Mode</th>
              <th>Reference</th>
              <th>Created By</th>
              {view === 'done' && isExpense && <th>Approved By</th>}
              {view === 'rejected' && <th>Rejected By</th>}
              {view === 'cancelled' && <th>Cancelled By</th>}
              {(view === 'rejected' || view === 'cancelled') && <th>Reason</th>}
              {hasOptions && <th className="is-center">Options</th>}
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => (
              <tr key={item.id}>
                <td>{index + 1}</td>
                <td title={`Recorded ${dateTimeText(item.createdAt)}`}>{dateText(item.date)}</td>
                <td>{item.account}</td>
                <td>{item.person}</td>
                <td className="is-wrap">{item.notes}</td>
                <td className="is-number">{money(item.amount)}</td>
                <td>{item.moneyAccount}</td>
                <td>{item.reference}</td>
                <td>{item.createdBy}</td>
                {view === 'done' && isExpense && <td>{item.decidedBy ?? item.createdBy}</td>}
                {view === 'rejected' && <td>{item.decidedBy}</td>}
                {view === 'cancelled' && (
                  <td>
                    {item.cancelledBy} · {dateTimeText(item.cancelledOn)}
                  </td>
                )}
                {view === 'rejected' && <td className="is-wrap">{item.rejectReason}</td>}
                {view === 'cancelled' && <td className="is-wrap">{item.cancelReason}</td>}
                {hasOptions && (
                  <td className="is-center">
                    <div className="row-actions">
                      {view === 'requested' ? (
                        <>
                          <button type="button" className="btn btn-row" onClick={() => setDoing({ what: 'approve', item })}>
                            Approve
                          </button>
                          <button
                            type="button"
                            className="btn btn-row is-danger"
                            onClick={() => setDoing({ what: 'reject', item })}
                          >
                            Reject
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-row is-danger"
                          onClick={() => setDoing({ what: 'cancel', item })}
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={5}>Total</td>
              <td className="is-number">{money(api.data?.total.amount ?? 0)}</td>
              <td colSpan={6} />
            </tr>
          </tfoot>
        </table>
      </ListPage>

      {adding && branchId !== null && (
        <AddDialog kind={kind} user={user} branchId={branchId} onClose={() => setAdding(false)} onSaved={api.reload} />
      )}
      {doing && <DecideDialog kind={kind} doing={doing} onClose={() => setDoing(null)} onDone={api.reload} />}
    </>
  )
}

type AddProps = { kind: Kind; user: User; branchId: number; onClose: () => void; onSaved: () => void }

// "+ Add Expense" / "+ Add Income".
function AddDialog({ kind, user, branchId, onClose, onSaved }: AddProps) {
  const toast = useToast()
  const choice = useMoneyAccount(branchId)
  const [form, setForm] = useState({ accountId: '', amount: '', date: todayIso(), person: '', reference: '', notes: '' })
  const set = (name: keyof typeof form) => (value: string) => setForm((current) => ({ ...current, [name]: value }))
  const isExpense = kind === 'expense'
  const word = isExpense ? 'Expense' : 'Income'
  const mustWait = isExpense && !can(user, 'expenses.approve')

  return (
    <ActionDialog
      title={`Add ${word}`}
      confirmLabel={mustWait ? 'Ask for approval' : 'Submit'}
      ready={form.accountId !== '' && toNumber(form.amount) > 0 && form.date !== '' && choice.id !== ''}
      onClose={onClose}
      onSubmit={async () => {
        const saved = await apiPost<{ status: string }>('/api/cash-items', {
          ...form,
          kind,
          branchId,
          moneyAccountId: choice.id,
        })
        toast.success(saved.status === 'requested' ? 'Sent: an admin has to approve it' : `${word} added`)
        onSaved()
      }}
    >
      <SelectField
        label={`${word} Name`}
        required
        options={(choice.options?.[kind] ?? []).map((item) => ({ value: String(item.id), label: item.name }))}
        value={form.accountId}
        onChange={set('accountId')}
      />
      <TextField
        label="Amount"
        required
        inputMode="decimal"
        maxLength={20}
        placeholder="Enter amount"
        value={form.amount}
        onChange={set('amount')}
      />
      <MoneyAccountField
        label={isExpense ? 'Paid from' : 'Received in'}
        choice={choice}
        spending={isExpense ? toNumber(form.amount) : undefined}
      />
      <TextField label={`${word} Date`} type="date" required value={form.date} onChange={set('date')} />
      <TextField
        label={isExpense ? 'Paid To' : 'Received From'}
        maxLength={150}
        placeholder="Name of the person or company"
        value={form.person}
        onChange={set('person')}
      />
      <TextField
        label="Reference"
        maxLength={100}
        placeholder="Receipt or transaction number"
        value={form.reference}
        onChange={set('reference')}
      />
      <TextField label="Notes" maxLength={500} placeholder="Additional notes" value={form.notes} onChange={set('notes')} />
    </ActionDialog>
  )
}

type DecideProps = { kind: Kind; doing: Doing; onClose: () => void; onDone: () => void }

// Approve, reject or cancel one row.
function DecideDialog({ kind, doing: { what, item }, onClose, onDone }: DecideProps) {
  const text = (
    <>
      <strong>TZS {money(item.amount)}</strong> for <strong>{item.account}</strong>
      {item.person && ` (${item.person})`} on {dateText(item.date)}
    </>
  )
  if (what === 'approve') {
    return (
      <ActionDialog
        title="Approve expense"
        confirmLabel="Approve now"
        done="Expense approved"
        onClose={onClose}
        onSubmit={async () => {
          await apiPost(`/api/cash-items/${item.id}/approve`, {})
          onDone()
        }}
      >
        <p className="dialog-text">
          Approve {text}, asked for by {item.createdBy}? It is then taken from {item.moneyAccount}.
        </p>
      </ActionDialog>
    )
  }
  return (
    <ReasonDialog
      title={what === 'reject' ? 'Reject expense' : `Cancel ${kind}`}
      confirmLabel={what === 'reject' ? 'Reject now' : undefined}
      path={`/api/cash-items/${item.id}/${what}`}
      done={what === 'reject' ? 'Expense rejected' : kind === 'expense' ? 'Expense cancelled' : 'Income cancelled'}
      onClose={onClose}
      onDone={onDone}
    >
      {what === 'reject' ? 'Reject' : 'Cancel'} {text}?{what === 'cancel' && ' It is taken out of the cash book.'}
    </ReasonDialog>
  )
}

export default ExpensesPage
