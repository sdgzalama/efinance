import { faPlus } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState } from 'react'
import { Link } from 'react-router'
import { apiDelete, apiPost, apiPut } from '../api'
import ActionDialog from '../components/ActionDialog'
import { SelectField, TextField } from '../components/Field'
import ListPage, { type Tab } from '../components/ListPage'
import { ACCOUNT_TYPES, money, plural } from '../format'
import { useApi } from '../hooks'
import { can } from '../permissions'
import type { Account, AccountType, User } from '../types'

// bank: only the money accounts (Bank → Bank Accounts, #/bank-accounts), with bank and number;
// otherwise all of them (Accounting → Chart of Accounts, #/accounts).
type Props = { bank: boolean; user: User; branchId: number | null }
type View = 'all' | AccountType

const TABS: Tab<View>[] = [
  { value: 'all', label: 'All' },
  { value: 'asset', label: 'Assets' },
  { value: 'liability', label: 'Liabilities' },
  { value: 'equity', label: 'Equity' },
  { value: 'income', label: 'Incomes' },
  { value: 'expense', label: 'Expenses' },
]

// The headings money is booked under. eFinance calls adding one an "accounting rule"; a new
// expense or income account appears at once in the Expenses and Incomes forms.
function AccountsPage({ bank, user, branchId }: Props) {
  const [view, setView] = useState<View>('all')
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<Account | 'new' | null>(null)
  const [deleting, setDeleting] = useState<Account | null>(null)
  const canChange = can(user, 'books.change')

  const api = useApi<{ accounts: Account[] }>(branchId === null ? null : `/api/accounts?branchId=${branchId}`)
  const wanted = search.trim().toLowerCase()
  const accounts = (api.data?.accounts ?? []).filter((account) => {
    if (bank ? !account.isMoney : view !== 'all' && account.type !== view) return false
    const text = [account.code, account.name, account.bankName, account.accountNumber].join(' ')
    return text.toLowerCase().includes(wanted)
  })

  return (
    <>
      <ListPage
        title={bank ? 'Bank Accounts' : 'Chart of Accounts'}
        tabs={bank ? undefined : TABS}
        tab={view}
        onTab={setView}
        api={api}
        empty={accounts.length === 0}
        note={plural(accounts.length, 'account')}
        filters={
          <TextField
            label="Search accounts…"
            type="search"
            floating
            value={search}
            onChange={setSearch}
            className="list-search"
          />
        }
        actions={
          canChange && (
            <button type="button" className="btn btn-outlined" onClick={() => setEditing('new')}>
              <FontAwesomeIcon icon={faPlus} /> Add Account
            </button>
          )
        }
      >
        <table className="data-table">
          <thead>
            <tr>
              <th>Code</th>
              <th>A/c Name</th>
              {bank ? (
                <>
                  <th>Bank Name</th>
                  <th>Account Number</th>
                </>
              ) : (
                <th>A/c Type</th>
              )}
              <th>Notes</th>
              <th className="is-number">Balance</th>
              <th>Status</th>
              <th className="is-center">Options</th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((account) => (
              <tr key={account.id}>
                <td>{account.code}</td>
                <td>{account.name}</td>
                {bank ? (
                  <>
                    <td>{account.bankName}</td>
                    <td>{account.accountNumber}</td>
                  </>
                ) : (
                  <td>{ACCOUNT_TYPES[account.type]}</td>
                )}
                <td className="is-wrap">{account.notes}</td>
                <td className="is-number">{money(account.balance)}</td>
                <td>{account.isActive ? 'Active' : <span className="tone-red">Switched off</span>}</td>
                <td className="is-center">
                  <div className="row-actions">
                    <Link
                      to={bank ? `/cashbook?account=${account.id}` : `/ledgers?account=${account.id}`}
                      className="btn btn-row"
                    >
                      Statement
                    </Link>
                    {canChange && (
                      <button type="button" className="btn btn-row" onClick={() => setEditing(account)}>
                        Edit
                      </button>
                    )}
                    {canChange && !account.isSystem && (
                      <button type="button" className="btn btn-row is-danger" onClick={() => setDeleting(account)}>
                        Delete
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </ListPage>

      {editing && (
        <AccountDialog
          account={editing === 'new' ? null : editing}
          bank={bank}
          startType={view === 'all' ? 'expense' : view}
          onClose={() => setEditing(null)}
          onSaved={api.reload}
        />
      )}
      {deleting && (
        <ActionDialog
          title="Delete account"
          confirmLabel="Delete"
          danger
          done="Account deleted"
          onClose={() => setDeleting(null)}
          onSubmit={async () => {
            await apiDelete(`/api/accounts/${deleting.id}`)
            api.reload()
          }}
        >
          <p className="dialog-text">
            Delete <strong>{deleting.name}</strong>? This only works for an account that was never used.
          </p>
        </ActionDialog>
      )}
    </>
  )
}

type DialogProps = {
  account: Account | null // null = a new one
  bank: boolean
  startType: AccountType
  onClose: () => void
  onSaved: () => void
}

function AccountDialog({ account, bank, startType, onClose, onSaved }: DialogProps) {
  const [type, setType] = useState<string>(bank ? 'money' : startType) // 'money' = an asset that holds money
  const [form, setForm] = useState({
    name: account?.name ?? '',
    bankName: account?.bankName ?? '',
    accountNumber: account?.accountNumber ?? '',
    notes: account?.notes ?? '',
  })
  const [isActive, setIsActive] = useState(account?.isActive ?? true)
  const set = (name: keyof typeof form) => (value: string) => setForm((current) => ({ ...current, [name]: value }))
  const isMoney = account ? account.isMoney : type === 'money'

  return (
    <ActionDialog
      title={account ? `Edit account ${account.code}` : 'Add Account'}
      confirmLabel="Save"
      done="Account saved"
      ready={form.name.trim() !== ''}
      onClose={onClose}
      onSubmit={async () => {
        if (account) await apiPut(`/api/accounts/${account.id}`, { ...form, isActive })
        else await apiPost('/api/accounts', { ...form, type: isMoney ? 'asset' : type, isMoney })
        onSaved()
      }}
    >
      {!account && !bank && (
        <SelectField
          label="A/c Type"
          required
          noEmpty
          options={[
            { value: 'money', label: 'Asset: cash, mobile money or bank' },
            { value: 'asset', label: 'Asset: anything else' },
            { value: 'liability', label: 'Liability' },
            { value: 'equity', label: 'Equity' },
            { value: 'income', label: 'Income' },
            { value: 'expense', label: 'Expense' },
          ]}
          value={type}
          onChange={setType}
        />
      )}
      <TextField
        label="A/c Name"
        required
        maxLength={100}
        placeholder="Enter account name"
        value={form.name}
        onChange={set('name')}
      />
      {isMoney && (
        <div className="form-row">
          <TextField label="Bank Name" maxLength={100} placeholder="e.g. NMB" value={form.bankName} onChange={set('bankName')} />
          <TextField label="Account Number" maxLength={50} value={form.accountNumber} onChange={set('accountNumber')} />
        </div>
      )}
      <TextField label="Notes" maxLength={500} placeholder="Additional notes" value={form.notes} onChange={set('notes')} />
      {account && !account.isSystem && (
        <SelectField
          label="Status"
          noEmpty
          options={[
            { value: 'on', label: 'Active' },
            { value: 'off', label: 'Switched off (can no longer be chosen)' },
          ]}
          value={isActive ? 'on' : 'off'}
          onChange={(value) => setIsActive(value === 'on')}
        />
      )}
    </ActionDialog>
  )
}

export default AccountsPage
