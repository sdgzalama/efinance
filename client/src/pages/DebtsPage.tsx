import { faPlus } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useState } from 'react'
import { apiPost } from '../api'
import ActionDialog from '../components/ActionDialog'
import Dialog from '../components/Dialog'
import { SelectField, TextField } from '../components/Field'
import ListPage, { type Tab } from '../components/ListPage'
import MoneyAccountField from '../components/MoneyAccountField'
import PageMessage from '../components/PageMessage'
import PeriodFilter from '../components/PeriodFilter'
import ReasonDialog from '../components/ReasonDialog'
import { dateText, dateTimeText, money, periodDates, plural, todayIso, toNumber } from '../format'
import { useApi, useDebounced, useMoneyAccount } from '../hooks'
import { can } from '../permissions'
import type { Debt, DebtPayment, User } from '../types'

type Kind = 'debtor' | 'creditor'
type View = 'open' | 'closed' | 'cancelled'

type Props = { kind: Kind; user: User; branchId: number | null }

const TABS: Record<Kind, Tab<View>[]> = {
  debtor: [
    { value: 'open', label: 'Debtors' },
    { value: 'closed', label: 'Closed Debtors' },
    { value: 'cancelled', label: 'Cancelled Debtors' },
  ],
  creditor: [
    { value: 'open', label: 'Creditors' },
    { value: 'closed', label: 'Closed Creditors' },
    { value: 'cancelled', label: 'Cancelled Creditors' },
  ],
}

type Opened = { what: 'pay' | 'payments' | 'cancel'; debt: Debt }

// eFinance's Debtors (#/debtors) and Creditors (#/creditors): debts that are not loans.
// A debtor owes the business, a creditor is owed by it. A debt closes when it is fully paid.
function DebtsPage({ kind, user, branchId }: Props) {
  const [view, setView] = useState<View>('open')
  const [period, setPeriod] = useState(() => periodDates('all'))
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [opened, setOpened] = useState<Opened | null>(null)
  const isDebtor = kind === 'debtor'

  const query = new URLSearchParams({
    kind,
    view,
    branchId: String(branchId ?? ''),
    from: period.from,
    to: period.to,
    search: useDebounced(search.trim(), 300),
  })
  const api = useApi<{ debts: Debt[]; total: { count: number; amount: number; paid: number; balance: number } }>(
    branchId === null ? null : `/api/debts?${query.toString()}`,
  )
  const debts = api.data?.debts ?? []
  const total = api.data?.total

  return (
    <>
      <ListPage
        title={isDebtor ? 'Debtors' : 'Creditors'}
        tabs={TABS[kind]}
        tab={view}
        onTab={setView}
        api={api}
        empty={debts.length === 0}
        note={total && plural(total.count, kind)}
        filters={
          <>
            <TextField
              label="Search name, phone, notes…"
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
              <FontAwesomeIcon icon={faPlus} /> {isDebtor ? 'Add Debtor' : 'Add Creditor'}
            </button>
          )
        }
      >
        <table className="data-table">
          <thead>
            <tr>
              <th>No.</th>
              <th>Date</th>
              <th>Full Name</th>
              <th>Phone</th>
              <th>Descriptions</th>
              <th className="is-number">Amount</th>
              <th className="is-number">Paid</th>
              <th className="is-number">Balance</th>
              <th>Created By</th>
              {view === 'cancelled' ? (
                <>
                  <th>Cancelled By</th>
                  <th>Reason</th>
                </>
              ) : (
                <th className="is-center">Options</th>
              )}
            </tr>
          </thead>
          <tbody>
            {debts.map((debt, index) => (
              <tr key={debt.id}>
                <td>{index + 1}</td>
                <td title={`Recorded ${dateTimeText(debt.createdAt)}`}>{dateText(debt.date)}</td>
                <td>{debt.name}</td>
                <td>{debt.phone}</td>
                <td className="is-wrap">
                  {[debt.inCash ? null : `${debt.account} on credit`, debt.notes].filter(Boolean).join(' · ')}
                </td>
                <td className="is-number">{money(debt.amount)}</td>
                <td className="is-number">{money(debt.paid)}</td>
                <td className="is-number">{money(debt.balance)}</td>
                <td>{debt.createdBy}</td>
                {view === 'cancelled' ? (
                  <>
                    <td>
                      {debt.cancelledBy} · {dateTimeText(debt.cancelledOn)}
                    </td>
                    <td className="is-wrap">{debt.cancelReason}</td>
                  </>
                ) : (
                  <td className="is-center">
                    <div className="row-actions">
                      {view === 'open' && can(user, 'finance.record') && (
                        <button type="button" className="btn btn-row" onClick={() => setOpened({ what: 'pay', debt })}>
                          {isDebtor ? 'Payment' : 'Pay'}
                        </button>
                      )}
                      <button type="button" className="btn btn-row" onClick={() => setOpened({ what: 'payments', debt })}>
                        Details
                      </button>
                      {view === 'open' && debt.paid === 0 && can(user, 'finance.cancel') && (
                        <button
                          type="button"
                          className="btn btn-row is-danger"
                          onClick={() => setOpened({ what: 'cancel', debt })}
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
              <td className="is-number">{money(total?.amount ?? 0)}</td>
              <td className="is-number">{money(total?.paid ?? 0)}</td>
              <td className="is-number">{money(total?.balance ?? 0)}</td>
              <td colSpan={3} />
            </tr>
          </tfoot>
        </table>
      </ListPage>

      {adding && branchId !== null && (
        <AddDialog kind={kind} branchId={branchId} onClose={() => setAdding(false)} onSaved={api.reload} />
      )}
      {opened?.what === 'pay' && branchId !== null && (
        <PaymentDialog debt={opened.debt} branchId={branchId} onClose={() => setOpened(null)} onSaved={api.reload} />
      )}
      {opened?.what === 'payments' && (
        <PaymentsDialog debt={opened.debt} user={user} onClose={() => setOpened(null)} onChanged={api.reload} />
      )}
      {opened?.what === 'cancel' && (
        <ReasonDialog
          title={`Cancel ${kind}`}
          path={`/api/debts/${opened.debt.id}/cancel`}
          done={isDebtor ? 'Debtor cancelled' : 'Creditor cancelled'}
          onClose={() => setOpened(null)}
          onDone={api.reload}
        >
          Cancel the <strong>TZS {money(opened.debt.amount)}</strong> of <strong>{opened.debt.name}</strong>? It is taken out
          of the books.
        </ReasonDialog>
      )}
    </>
  )
}

type AddProps = { kind: Kind; branchId: number; onClose: () => void; onSaved: () => void }

// "+ Add Debtor" / "+ Add Creditor". A debt begins in one of two ways: money was handed over,
// or something was earned (or bought) without money yet. The books need to know which.
function AddDialog({ kind, branchId, onClose, onSaved }: AddProps) {
  const choice = useMoneyAccount(branchId)
  const [form, setForm] = useState({ name: '', phone: '', amount: '', date: todayIso(), notes: '', onCredit: '' })
  const [inCash, setInCash] = useState(true)
  const set = (name: keyof typeof form) => (value: string) => setForm((current) => ({ ...current, [name]: value }))
  const isDebtor = kind === 'debtor'
  const word = isDebtor ? 'Debtor' : 'Creditor'
  const accountId = inCash ? choice.id : form.onCredit

  return (
    <ActionDialog
      title={`Add ${word}`}
      confirmLabel="Submit"
      done={`${word} added`}
      ready={form.name.trim() !== '' && toNumber(form.amount) > 0 && form.date !== '' && accountId !== ''}
      onClose={onClose}
      onSubmit={async () => {
        const { name, phone, amount, date, notes } = form
        await apiPost('/api/debts', { kind, branchId, name, phone, amount, date, notes, accountId })
        onSaved()
      }}
    >
      <TextField label={`${word} Name`} required maxLength={150} placeholder="Enter full name" value={form.name} onChange={set('name')} />
      <TextField
        label={`${word} Phone`}
        type="tel"
        inputMode="tel"
        maxLength={20}
        placeholder="Enter phone"
        value={form.phone}
        onChange={set('phone')}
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
      <SelectField
        label="How it began"
        required
        noEmpty
        options={
          isDebtor
            ? [
                { value: 'cash', label: 'We gave them money' },
                { value: 'credit', label: 'They have not paid us yet' },
              ]
            : [
                { value: 'cash', label: 'They gave us money' },
                { value: 'credit', label: 'We have not paid them yet' },
              ]
        }
        value={inCash ? 'cash' : 'credit'}
        onChange={(value) => setInCash(value === 'cash')}
      />
      {inCash ? (
        <MoneyAccountField
          label={isDebtor ? 'Paid from' : 'Received in'}
          choice={choice}
          spending={isDebtor ? toNumber(form.amount) : undefined}
        />
      ) : (
        <SelectField
          label={isDebtor ? 'Income Name' : 'Expense Name'}
          required
          options={(choice.options?.[isDebtor ? 'income' : 'expense'] ?? []).map((item) => ({
            value: String(item.id),
            label: item.name,
          }))}
          value={form.onCredit}
          onChange={set('onCredit')}
        />
      )}
      <TextField label="Date" type="date" required value={form.date} onChange={set('date')} />
      <TextField label="Notes" maxLength={500} placeholder="Additional notes" value={form.notes} onChange={set('notes')} />
    </ActionDialog>
  )
}

type PaymentProps = { debt: Debt; branchId: number; onClose: () => void; onSaved: () => void }

// Money received from a debtor, or paid to a creditor. Starts with everything that is left.
function PaymentDialog({ debt, branchId, onClose, onSaved }: PaymentProps) {
  const choice = useMoneyAccount(branchId)
  const [amount, setAmount] = useState(() => money(debt.balance))
  const [date, setDate] = useState(todayIso)
  const [reference, setReference] = useState('')
  const isDebtor = debt.kind === 'debtor'

  return (
    <ActionDialog
      title={isDebtor ? 'Payment' : 'Pay Creditor'}
      confirmLabel="Submit"
      done={isDebtor ? 'Payment received' : 'Payment recorded'}
      ready={toNumber(amount) > 0 && date !== '' && choice.id !== ''}
      onClose={onClose}
      onSubmit={async () => {
        await apiPost(`/api/debts/${debt.id}/payments`, { amount, date, reference, accountId: choice.id })
        onSaved()
      }}
    >
      <p className="dialog-text">
        {isDebtor ? 'From' : 'To'} <strong>{debt.name}</strong>. Balance <strong>TZS {money(debt.balance)}</strong>.
      </p>
      <TextField label="Payment Date" type="date" required value={date} onChange={setDate} />
      <TextField label="Amount" required inputMode="decimal" maxLength={20} value={amount} onChange={setAmount} />
      <MoneyAccountField
        label={isDebtor ? 'Received in' : 'Paid from'}
        choice={choice}
        spending={isDebtor ? undefined : toNumber(amount)}
      />
      <TextField
        label="Payment Reference"
        maxLength={100}
        placeholder="Receipt or transaction number"
        value={reference}
        onChange={setReference}
      />
    </ActionDialog>
  )
}

type PaymentsProps = { debt: Debt; user: User; onClose: () => void; onChanged: () => void }

// "Payment Details": every payment on a debt; admins can cancel one here.
function PaymentsDialog({ debt, user, onClose, onChanged }: PaymentsProps) {
  const { data, error, reload } = useApi<{ debt: Debt; payments: DebtPayment[] }>(`/api/debts/${debt.id}`)
  const [cancelling, setCancelling] = useState<DebtPayment | null>(null)

  if (cancelling) {
    return (
      <ReasonDialog
        title="Cancel payment"
        path={`/api/debts/${debt.id}/payments/${cancelling.id}/cancel`}
        done="Payment cancelled"
        onClose={() => setCancelling(null)}
        onDone={() => {
          reload()
          onChanged()
        }}
      >
        Cancel the <strong>TZS {money(cancelling.amount)}</strong> of {dateText(cancelling.date)}? It is then owed again, and
        taken out of the cash book.
      </ReasonDialog>
    )
  }
  return (
    <Dialog title="Payment Details" onClose={onClose}>
      <div className="dialog-body">
        <p className="dialog-text">
          <strong>{debt.name}</strong> · {dateText(debt.date)} · Amount TZS {money(debt.amount)}
        </p>
        {!data ? (
          <PageMessage text={error ?? 'Loading…'} onRetry={error ? reload : undefined} />
        ) : data.payments.length === 0 ? (
          <p className="muted-text">No payments yet</p>
        ) : (
          data.payments.map((payment) => (
            <div key={payment.id} className={payment.cancelled ? 'pick-row is-cancelled' : 'pick-row'}>
              <div>
                <strong>TZS {money(payment.amount)}</strong> · {dateText(payment.date)}
                <br />
                {payment.paymentMode}
                {payment.reference && ` · ${payment.reference}`} · {payment.receivedBy}
                {payment.cancelled && <span className="tone-red"> · Cancelled: {payment.cancelReason}</span>}
              </div>
              {!payment.cancelled && can(user, 'finance.cancel') && (
                <button type="button" className="btn btn-row is-danger" onClick={() => setCancelling(payment)}>
                  Cancel
                </button>
              )}
            </div>
          ))
        )}
        {data && (
          <p className="dialog-text">
            Paid TZS {money(data.debt.paid)} · Balance <strong>TZS {money(data.debt.balance)}</strong>
          </p>
        )}
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn btn-plain" onClick={onClose}>
          Close
        </button>
      </div>
    </Dialog>
  )
}

export default DebtsPage
