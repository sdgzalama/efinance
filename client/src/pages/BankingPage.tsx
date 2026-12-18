import { faPlus } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState } from 'react'
import { Link } from 'react-router'
import { apiPost } from '../api'
import ActionDialog from '../components/ActionDialog'
import { SelectField, TextField } from '../components/Field'
import ListPage, { type Tab } from '../components/ListPage'
import PeriodFilter from '../components/PeriodFilter'
import ReasonDialog from '../components/ReasonDialog'
import { dateText, dateTimeText, money, periodDates, plural, todayIso, toNumber } from '../format'
import { useApi, useDebounced } from '../hooks'
import { can, type Permission } from '../permissions'
import type { AccountOptions, Branch, MoneyTransfer, User } from '../types'

type Props = { user: User; branchId: number | null }
type View = 'done' | 'cancelled'
type Kind = MoneyTransfer['kind']

const TABS: Tab<View>[] = [
  { value: 'done', label: 'Banking' },
  { value: 'cancelled', label: 'Cancelled Banking' },
]

const KINDS: { value: Kind; label: string; needs: Permission }[] = [
  { value: 'transfer', label: 'Deposit, withdraw or move money', needs: 'banking.transfer' },
  { value: 'branch', label: 'Send money to another branch', needs: 'banking.capital' },
  { value: 'capital_in', label: 'Put capital in (or the opening balance)', needs: 'banking.capital' },
  { value: 'capital_out', label: 'Take capital out', needs: 'banking.capital' },
]

const withBranch = (account: string, branch: string | null) => (branch ? `${account} (${branch})` : account)

// Bank → Banking (#/banking): how much this branch has on each account, and the moves between
// them: cash taken to the bank, money sent to another branch, capital put in by the owners.
function BankingPage({ user, branchId }: Props) {
  const [view, setView] = useState<View>('done')
  const [period, setPeriod] = useState(() => periodDates('month'))
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [cancelling, setCancelling] = useState<MoneyTransfer | null>(null)

  const query = new URLSearchParams({
    branchId: String(branchId ?? ''),
    from: period.from,
    to: period.to,
    search: useDebounced(search.trim(), 300),
    cancelled: view === 'cancelled' ? '1' : '',
  })
  const api = useApi<{ transfers: MoneyTransfer[] }>(branchId === null ? null : `/api/banking?${query.toString()}`)
  const options = useApi<AccountOptions>(branchId === null ? null : `/api/accounts/options?branchId=${branchId}`)
  const transfers = api.data?.transfers ?? []

  function reload() {
    api.reload()
    options.reload()
  }

  return (
    <>
      <ListPage
        title="Banking"
        tabs={TABS}
        tab={view}
        onTab={setView}
        api={{ ...api, reload }}
        empty={transfers.length === 0}
        note={plural(transfers.length, 'transaction')}
        above={
          <ul className="money-balances" aria-label="Money on each account">
            {options.data?.money.map((account) => (
              <li key={account.id}>
                <Link to={`/cashbook?account=${account.id}`} className="card">
                  <span>{account.name}</span>
                  <strong className={account.balance < 0 ? 'tone-red' : undefined}>TZS {money(account.balance)}</strong>
                </Link>
              </li>
            ))}
          </ul>
        }
        filters={
          <>
            <TextField
              label="Search account, reference…"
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
          can(user, 'banking.transfer', 'banking.capital') && (
            <button type="button" className="btn btn-outlined" disabled={!options.data} onClick={() => setAdding(true)}>
              <FontAwesomeIcon icon={faPlus} /> Add Banking
            </button>
          )
        }
      >
        <table className="data-table">
          <thead>
            <tr>
              <th>No.</th>
              <th>Date</th>
              <th>From</th>
              <th>To</th>
              <th className="is-number">Amount</th>
              <th>Reference</th>
              <th>Notes</th>
              <th>Created By</th>
              {view === 'cancelled' && <th>Cancelled By</th>}
              {view === 'cancelled' && <th>Reason</th>}
              {view === 'done' && can(user, 'books.change') && <th className="is-center">Options</th>}
            </tr>
          </thead>
          <tbody>
            {transfers.map((item, index) => (
              <tr key={item.id}>
                <td>{index + 1}</td>
                <td title={`Recorded ${dateTimeText(item.createdAt)}`}>{dateText(item.date)}</td>
                <td>{withBranch(item.from, item.fromBranch)}</td>
                <td>{withBranch(item.to, item.toBranch)}</td>
                <td className="is-number">{money(item.amount)}</td>
                <td>{item.reference}</td>
                <td className="is-wrap">{item.notes}</td>
                <td>{item.createdBy}</td>
                {view === 'cancelled' && (
                  <td>
                    {item.cancelledBy} · {dateTimeText(item.cancelledOn)}
                  </td>
                )}
                {view === 'cancelled' && <td className="is-wrap">{item.cancelReason}</td>}
                {view === 'done' && can(user, 'books.change') && (
                  <td className="is-center">
                    <button type="button" className="btn btn-row is-danger" onClick={() => setCancelling(item)}>
                      Cancel
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </ListPage>

      {adding && branchId !== null && options.data && (
        <AddDialog
          user={user}
          branchId={branchId}
          accounts={options.data.money}
          onClose={() => setAdding(false)}
          onSaved={reload}
        />
      )}
      {cancelling && (
        <ReasonDialog
          title="Cancel banking"
          path={`/api/banking/${cancelling.id}/cancel`}
          done="Banking cancelled"
          onClose={() => setCancelling(null)}
          onDone={reload}
        >
          Cancel the <strong>TZS {money(cancelling.amount)}</strong> from{' '}
          {withBranch(cancelling.from, cancelling.fromBranch)} to {withBranch(cancelling.to, cancelling.toBranch)} on{' '}
          {dateText(cancelling.date)}? It is taken out of the books.
        </ReasonDialog>
      )}
    </>
  )
}

type AddProps = {
  user: User
  branchId: number
  accounts: AccountOptions['money']
  onClose: () => void
  onSaved: () => void
}

function AddDialog({ user, branchId, accounts, onClose, onSaved }: AddProps) {
  const { data: branchData } = useApi<{ branches: Branch[] }>('/api/branches?all=1')
  const kinds = KINDS.filter((item) => can(user, item.needs))
  const [kind, setKind] = useState<Kind>(kinds[0]?.value ?? 'transfer')
  const [form, setForm] = useState({
    fromAccountId: String(accounts[0]?.id ?? ''),
    toAccountId: '',
    toBranchId: '',
    amount: '',
    date: todayIso(),
    reference: '',
    notes: '',
  })
  const set = (name: keyof typeof form) => (value: string) => setForm((current) => ({ ...current, [name]: value }))
  const from = accounts.find((account) => String(account.id) === form.fromAccountId)
  const amount = toNumber(form.amount)
  const hasFrom = kind !== 'capital_in'
  const hasTo = kind !== 'capital_out'
  const choices = accounts.map((account) => ({ value: String(account.id), label: account.name }))
  // Between two of our own accounts they can't be the same one.
  const toChoices = kind === 'transfer' ? choices.filter((choice) => choice.value !== form.fromAccountId) : choices
  const toAccountId = toChoices.some((choice) => choice.value === form.toAccountId) ? form.toAccountId : ''

  return (
    <ActionDialog
      title="Add Banking"
      confirmLabel="Submit"
      done="Banking added"
      ready={
        amount > 0 &&
        form.date !== '' &&
        (!hasFrom || form.fromAccountId !== '') &&
        (!hasTo || toAccountId !== '') &&
        (kind !== 'branch' || form.toBranchId !== '')
      }
      onClose={onClose}
      onSubmit={async () => {
        await apiPost('/api/banking', { ...form, toAccountId, kind, branchId })
        onSaved()
      }}
    >
      <SelectField
        label="What happened"
        required
        noEmpty
        options={kinds}
        value={kind}
        onChange={(value) => setKind(value as Kind)}
      />
      {hasFrom && (
        <div>
          <SelectField
            label="From"
            required
            noEmpty
            options={choices}
            value={form.fromAccountId}
            onChange={set('fromAccountId')}
          />
          {from && (
            <p className={amount > from.balance ? 'field-hint tone-red' : 'field-hint'}>
              Balance TZS {money(from.balance)}
              {amount > from.balance && ': this is more than there is'}
            </p>
          )}
        </div>
      )}
      {kind === 'branch' && (
        <SelectField
          label="To Branch"
          required
          options={(branchData?.branches ?? [])
            .filter((branch) => branch.id !== branchId)
            .map((branch) => ({ value: String(branch.id), label: branch.name }))}
          value={form.toBranchId}
          onChange={set('toBranchId')}
        />
      )}
      {hasTo && <SelectField label="To" required options={toChoices} value={toAccountId} onChange={set('toAccountId')} />}
      <TextField
        label="Amount"
        required
        inputMode="decimal"
        maxLength={20}
        placeholder="Enter amount"
        value={form.amount}
        onChange={set('amount')}
      />
      <TextField label="Date" type="date" required value={form.date} onChange={set('date')} />
      <TextField
        label="Reference"
        maxLength={100}
        placeholder="Deposit slip number"
        value={form.reference}
        onChange={set('reference')}
      />
      <TextField label="Notes" maxLength={500} placeholder="Additional notes" value={form.notes} onChange={set('notes')} />
    </ActionDialog>
  )
}

export default BankingPage
