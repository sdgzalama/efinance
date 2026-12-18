import { faPlus } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState } from 'react'
import { apiPost } from '../api'
import ActionDialog from '../components/ActionDialog'
import { SelectField, TextField } from '../components/Field'
import ListPage, { type Tab } from '../components/ListPage'
import PeriodFilter from '../components/PeriodFilter'
import ReasonDialog from '../components/ReasonDialog'
import { dateText, dateTimeText, money, periodDates, plural, todayIso, toNumber } from '../format'
import { useApi, useDebounced } from '../hooks'
import { can } from '../permissions'
import type { Account, CountAmount, JournalEntry, User } from '../types'

// manual: only the entries typed in by hand (Accounting → Journal Entry, #/journal);
// otherwise every entry, also those the app makes itself (Bank → Transactions, #/transactions).
type Props = { manual: boolean; user: User; branchId: number | null }
type View = 'done' | 'cancelled'

function JournalPage({ manual, user, branchId }: Props) {
  const [view, setView] = useState<View>('done')
  const [period, setPeriod] = useState(() => periodDates('month'))
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [cancelling, setCancelling] = useState<JournalEntry | 'all' | null>(null)
  const canChange = can(user, 'books.change')
  const title = manual ? 'Journal Entry' : 'Transactions'
  const tabs: Tab<View>[] = [
    { value: 'done', label: title },
    { value: 'cancelled', label: 'Cancelled Transactions' },
  ]

  const query = new URLSearchParams({
    branchId: String(branchId ?? ''),
    from: period.from,
    to: period.to,
    search: useDebounced(search.trim(), 300),
    manual: manual ? '1' : '',
    cancelled: view === 'cancelled' ? '1' : '',
  })
  const api = useApi<{ entries: JournalEntry[]; total: CountAmount }>(
    branchId === null ? null : `/api/journal?${query.toString()}`,
  )
  const entries = api.data?.entries ?? []
  const total = api.data?.total
  const hasOptions = canChange && manual && view === 'done'
  // Cancelling everything needs a clear period, and a search would hide part of what it cancels.
  const canCancelAll = hasOptions && entries.length > 0 && search.trim() === '' && period.from !== '' && period.to !== ''

  return (
    <>
      <ListPage
        title={title}
        tabs={tabs}
        tab={view}
        onTab={setView}
        api={api}
        empty={entries.length === 0}
        note={total && plural(total.count, 'transaction')}
        filters={
          <>
            <TextField
              label="Search transaction…"
              type="search"
              floating
              value={search}
              onChange={setSearch}
              className="list-search"
            />
            <PeriodFilter value={period} onChange={setPeriod} />
          </>
        }
        actions={
          <>
            {manual && canChange && (
              <button
                type="button"
                className="btn btn-outlined"
                disabled={branchId === null}
                onClick={() => setAdding(true)}
              >
                <FontAwesomeIcon icon={faPlus} /> Add Journal Entry
              </button>
            )}
            {canCancelAll && (
              <button type="button" className="btn btn-outlined" onClick={() => setCancelling('all')}>
                Cancel all
              </button>
            )}
          </>
        }
      >
        <table className="data-table">
          <thead>
            <tr>
              <th>Transaction Date</th>
              <th>TransID</th>
              <th>Title</th>
              <th>Account</th>
              <th className="is-number">Debit</th>
              <th className="is-number">Credit</th>
              <th>Created By</th>
              {view === 'cancelled' && <th>Cancelled By</th>}
              {view === 'cancelled' && <th>Reason</th>}
              {hasOptions && <th className="is-center">Options</th>}
            </tr>
          </thead>
          {/* One group of rows per entry: the cells of the entry itself span all its lines. */}
          {entries.map((entry) => (
            <tbody key={entry.id} className="journal-entry">
              {entry.lines.map((line, index) => (
                <tr key={index}>
                  {index === 0 && (
                    <>
                      <td rowSpan={entry.lines.length} title={`Recorded ${dateTimeText(entry.createdAt)}`}>
                        {dateText(entry.date)}
                      </td>
                      <td rowSpan={entry.lines.length}>{entry.number}</td>
                      <td rowSpan={entry.lines.length} className="is-wrap">
                        {entry.title}
                        {entry.description && <div className="muted-text">{entry.description}</div>}
                      </td>
                    </>
                  )}
                  <td className={line.credit > 0 ? 'is-credit' : undefined}>{line.account}</td>
                  <td className="is-number">{line.debit > 0 && money(line.debit)}</td>
                  <td className="is-number">{line.credit > 0 && money(line.credit)}</td>
                  {index === 0 && (
                    <>
                      <td rowSpan={entry.lines.length}>{entry.createdBy}</td>
                      {view === 'cancelled' && (
                        <>
                          <td rowSpan={entry.lines.length}>
                            {entry.cancelledBy} · {dateTimeText(entry.cancelledOn)}
                          </td>
                          <td rowSpan={entry.lines.length} className="is-wrap">
                            {entry.cancelReason}
                          </td>
                        </>
                      )}
                      {hasOptions && (
                        <td rowSpan={entry.lines.length} className="is-center">
                          <button type="button" className="btn btn-row is-danger" onClick={() => setCancelling(entry)}>
                            Cancel
                          </button>
                        </td>
                      )}
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          ))}
          <tfoot>
            <tr>
              <td colSpan={4}>Total</td>
              <td className="is-number">{money(total?.amount ?? 0)}</td>
              <td className="is-number">{money(total?.amount ?? 0)}</td>
              <td colSpan={3} />
            </tr>
          </tfoot>
        </table>
      </ListPage>

      {adding && branchId !== null && (
        <AddDialog branchId={branchId} onClose={() => setAdding(false)} onSaved={api.reload} />
      )}
      {cancelling === 'all' && (
        <CancelAllDialog
          branchId={branchId}
          from={period.from}
          to={period.to}
          count={total?.count ?? 0}
          onClose={() => setCancelling(null)}
          onDone={api.reload}
        />
      )}
      {cancelling !== null && cancelling !== 'all' && (
        <ReasonDialog
          title="Cancel transaction"
          path={`/api/journal/${cancelling.id}/cancel`}
          done="Transaction cancelled"
          onClose={() => setCancelling(null)}
          onDone={api.reload}
        >
          Cancel transaction <strong>{cancelling.number}</strong> ({cancelling.title})? It then no longer counts in the books.
        </ReasonDialog>
      )}
    </>
  )
}

type Line = { key: number; accountId: string; debit: string; credit: string }
const emptyLine = (key: number): Line => ({ key, accountId: '', debit: '', credit: '' })

// "Add Journal Entry", for what no other screen covers (bank charges, a correction …).
// Every line is one account; together the debits and the credits must be the same.
function AddDialog({ branchId, onClose, onSaved }: { branchId: number; onClose: () => void; onSaved: () => void }) {
  const { data } = useApi<{ accounts: Account[] }>(`/api/accounts?branchId=${branchId}`)
  const choices = (data?.accounts ?? [])
    .filter((account) => account.isActive && account.byHand)
    .map((account) => ({ value: String(account.id), label: `${account.code} ${account.name}` }))
  const [title, setTitle] = useState('')
  const [date, setDate] = useState(todayIso)
  const [notes, setNotes] = useState('')
  const [lines, setLines] = useState<Line[]>([emptyLine(1), emptyLine(2)])
  const debit = lines.reduce((total, line) => total + toNumber(line.debit), 0)
  const credit = lines.reduce((total, line) => total + toNumber(line.credit), 0)
  const balanced = Math.round(debit * 100) === Math.round(credit * 100)

  const change = (key: number, part: Partial<Line>) =>
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...part } : line)))

  return (
    <ActionDialog
      title="Add Journal Entry"
      confirmLabel="Submit"
      done="Transaction added"
      ready={title.trim() !== '' && date !== '' && debit > 0 && balanced && lines.every((line) => line.accountId !== '')}
      onClose={onClose}
      onSubmit={async () => {
        const sent = lines.map((line) => ({ accountId: line.accountId, debit: line.debit, credit: line.credit }))
        await apiPost('/api/journal', { branchId, title, date, notes, lines: sent })
        onSaved()
      }}
    >
      <TextField
        label="Transaction Name"
        required
        maxLength={200}
        placeholder="e.g. Bank charges"
        value={title}
        onChange={setTitle}
      />
      <TextField label="Transaction Date" type="date" required value={date} onChange={setDate} />
      {lines.map((line, index) => (
        <fieldset key={line.key} className="journal-line">
          <legend>Line {index + 1}</legend>
          <SelectField
            label="Account"
            required
            options={choices}
            value={line.accountId}
            onChange={(accountId) => change(line.key, { accountId })}
          />
          <div className="form-row">
            {/* Typing on one side empties the other: a line is either a debit or a credit. */}
            <TextField
              label="Debit"
              inputMode="decimal"
              maxLength={20}
              placeholder="0.00"
              value={line.debit}
              onChange={(value) => change(line.key, { debit: value, credit: '' })}
            />
            <TextField
              label="Credit"
              inputMode="decimal"
              maxLength={20}
              placeholder="0.00"
              value={line.credit}
              onChange={(value) => change(line.key, { credit: value, debit: '' })}
            />
          </div>
          {lines.length > 2 && (
            <button
              type="button"
              className="btn btn-row is-danger"
              onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}
            >
              Remove line
            </button>
          )}
        </fieldset>
      ))}
      <button
        type="button"
        className="btn btn-outlined"
        disabled={lines.length >= 20}
        onClick={() => setLines((current) => [...current, emptyLine(Math.max(...current.map((line) => line.key)) + 1)])}
      >
        <FontAwesomeIcon icon={faPlus} /> Add line
      </button>
      <p className={balanced ? 'dialog-text' : 'dialog-warning'}>
        Debit {money(debit)} · Credit {money(credit)}
        {!balanced && `. They must be the same; the difference is ${money(Math.abs(debit - credit))}`}
      </p>
      <TextField label="Notes" maxLength={500} placeholder="Additional notes" value={notes} onChange={setNotes} />
    </ActionDialog>
  )
}

type CancelAllProps = {
  branchId: number | null
  from: string
  to: string
  count: number
  onClose: () => void
  onDone: () => void
}

// eFinance's "cancel all": every hand-typed entry of the chosen period at once.
function CancelAllDialog({ branchId, from, to, count, onClose, onDone }: CancelAllProps) {
  const [reason, setReason] = useState('')
  return (
    <ActionDialog
      title="Cancel all transactions"
      confirmLabel="Yes, cancel them"
      danger
      done="Transactions cancelled"
      ready={reason.trim() !== ''}
      onClose={onClose}
      onSubmit={async () => {
        await apiPost('/api/journal/cancel-all', { branchId, from, to, reason })
        onDone()
      }}
    >
      <p className="dialog-text">
        Cancel all <strong>{plural(count, 'transaction')}</strong> typed in by hand from {dateText(from)} to {dateText(to)}?
        They stay visible under Cancelled Transactions but no longer count.
      </p>
      <TextField label="Reasons" required maxLength={500} placeholder="Enter the reason" value={reason} onChange={setReason} />
    </ActionDialog>
  )
}

export default JournalPage
