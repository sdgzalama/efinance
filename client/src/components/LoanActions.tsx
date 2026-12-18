import { useState } from 'react'
import { apiDelete, apiPost, errorMessage } from '../api'
import { addPeriod, money, todayIso } from '../format'
import { useApi } from '../hooks'
import { can, type Permission } from '../permissions'
import type { LoanForActions, LoanOptions, LoanStatus, User } from '../types'
import Dialog from './Dialog'
import { SelectField, TextField } from './Field'
import { useToast } from './toast-context'

// The buttons that move a loan along its journey, each with its own pop-up:
//   Awaiting Approval:  Approve (admins)          Reject → Awaiting Reject (needs a reason)
//   Awaiting Reject:    Reject (admins, confirms)  Cancel reject → back to Awaiting Approval
//   Awaiting Disbursal: Disburse (admins)          Cancel approval (admins)
//   Active:             Cancel disbursement (admins, only while nothing has been repaid)
//   Rejected:           Unreject (admins)
//   Not paid out yet:   Delete (admins)
// The server checks all of this again; the buttons only hide what you can't do.

export type ActionKey =
  | 'approve'
  | 'requestReject'
  | 'reject'
  | 'cancelReject'
  | 'disburse'
  | 'cancelApproval'
  | 'cancelDisburse'
  | 'unreject'
  | 'delete'

type Action = { key: ActionKey; label: string; statuses: LoanStatus[]; needs: Permission; danger?: boolean }

const ACTIONS: Action[] = [
  { key: 'approve', label: 'Approve', statuses: ['pending'], needs: 'loans.approve' },
  { key: 'requestReject', label: 'Reject', statuses: ['pending'], needs: 'loans.apply', danger: true },
  { key: 'reject', label: 'Reject', statuses: ['reject_requested'], needs: 'loans.approve', danger: true },
  { key: 'cancelReject', label: 'Cancel reject', statuses: ['reject_requested'], needs: 'loans.apply' },
  { key: 'disburse', label: 'Disburse', statuses: ['approved'], needs: 'loans.disburse' },
  { key: 'cancelApproval', label: 'Cancel approval', statuses: ['approved'], needs: 'loans.approve' },
  { key: 'cancelDisburse', label: 'Cancel disbursement', statuses: ['active'], needs: 'loans.disburse', danger: true },
  { key: 'unreject', label: 'Unreject', statuses: ['rejected'], needs: 'loans.approve' },
  {
    key: 'delete',
    label: 'Delete',
    statuses: ['pending', 'reject_requested', 'approved', 'rejected'],
    needs: 'loans.delete',
    danger: true,
  },
]

// The web address after /api/loans/16/ for each action, and the green message afterwards.
const PATHS: Record<Exclude<ActionKey, 'delete'>, string> = {
  approve: 'approve',
  requestReject: 'request-reject',
  reject: 'reject',
  cancelReject: 'cancel-reject',
  disburse: 'disburse',
  cancelApproval: 'cancel-approval',
  cancelDisburse: 'cancel-disburse',
  unreject: 'unreject',
}
const DONE: Record<ActionKey, string> = {
  approve: 'Loan approved',
  requestReject: 'Sent to Awaiting Reject',
  reject: 'Loan rejected',
  cancelReject: 'Back in Awaiting Approval',
  disburse: 'Loan disbursed',
  cancelApproval: 'Approval cancelled',
  cancelDisburse: 'Back in Awaiting Disbursal',
  unreject: 'Back in Awaiting Approval',
  delete: 'Loan deleted',
}

type Form = {
  date: string
  amount: string
  notes: string
  reason: string
  firstPaymentDate: string
  accountId: string // Disburse: what the money is paid from; '' = the first one in the list
}

type Props = {
  loan: LoanForActions
  user: User
  onChanged: (action: ActionKey) => void // e.g. reload the list
  only?: ActionKey[] // show only these (each loan list shows the actions that belong to it)
  hide?: ActionKey[] // never show these
  variant?: 'bar' | 'row' // joined outlined buttons in the action bar, or small buttons in a table row
}

function LoanActions({ loan, user, onChanged, only, hide, variant = 'row' }: Props) {
  const toast = useToast()
  const [open, setOpen] = useState<ActionKey | null>(null)
  const [form, setForm] = useState<Form>({ date: '', amount: '', notes: '', reason: '', firstPaymentDate: '', accountId: '' })
  const [busy, setBusy] = useState(false)
  // Cash in Hand, Mobile Money …: only asked for when the Disburse pop-up opens.
  const { data: options } = useApi<LoanOptions>(open === 'disburse' ? '/api/loans/options' : null)
  const moneyAccounts = options?.moneyAccounts ?? []
  const accountId = form.accountId || String(moneyAccounts[0]?.id ?? '')

  const actions = ACTIONS.filter(
    (action) =>
      action.statuses.includes(loan.status) &&
      can(user, action.needs) &&
      (!only || only.includes(action.key)) &&
      !hide?.includes(action.key),
  )
  if (actions.length === 0) return null

  const change = (name: keyof Form) => (value: string) => setForm((current) => ({ ...current, [name]: value }))

  function start(key: ActionKey) {
    const today = todayIso()
    setForm({
      date: today,
      amount: String(loan.principal),
      notes: '',
      // Confirming a requested reject starts with the reason given when it was requested.
      reason: key === 'reject' ? (loan.rejectReason ?? '') : '',
      // Keep the planned first payment date if it is still after today; otherwise one period on.
      firstPaymentDate: loan.firstPaymentDate > today ? loan.firstPaymentDate : addPeriod(today, loan.cycle),
      accountId: '',
    })
    setOpen(key)
  }

  async function submit() {
    if (!open) return
    const bodies: Partial<Record<ActionKey, object>> = {
      approve: { approvedOn: form.date, approvedAmount: form.amount, notes: form.notes },
      requestReject: { reason: form.reason },
      reject: { reason: form.reason },
      cancelDisburse: { reason: form.reason },
      disburse: { disbursedOn: form.date, firstPaymentDate: form.firstPaymentDate, accountId },
    }
    setBusy(true)
    try {
      if (open === 'delete') await apiDelete(`/api/loans/${loan.id}`)
      else await apiPost(`/api/loans/${loan.id}/${PATHS[open]}`, bodies[open] ?? {})
      toast.success(DONE[open])
      const done = open
      setOpen(null)
      onChanged(done)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const who = (
    <>
      loan <strong>{loan.loanNumber}</strong> for <strong>{loan.borrowerName}</strong>
    </>
  )

  // What each pop-up asks, and whether its main button can be pressed yet.
  let title = ''
  let body = null
  let ready = true
  let confirmLabel = ''
  switch (open) {
    case 'approve':
      title = 'Approve loan'
      confirmLabel = 'Approve now'
      ready = form.date !== '' && form.amount.trim() !== ''
      body = (
        <>
          <p className="dialog-text">Approve {who}. It then waits in Awaiting Disbursal.</p>
          <TextField label="Approve Date" type="date" required value={form.date} onChange={change('date')} />
          <TextField
            label="Approved Amount"
            required
            inputMode="decimal"
            maxLength={20}
            value={form.amount}
            onChange={change('amount')}
          />
          <TextField label="Notes" maxLength={500} placeholder="Enter addition notes" value={form.notes} onChange={change('notes')} />
        </>
      )
      break
    case 'requestReject':
    case 'reject':
      title = open === 'reject' ? 'Reject loan' : 'Request reject'
      confirmLabel = open === 'reject' ? 'Reject now' : 'Request reject'
      ready = form.reason.trim() !== ''
      body = (
        <>
          <p className="dialog-text">
            {open === 'reject'
              ? <>Reject {who}. It moves to Rejected Loans.</>
              : <>Send {who} to Awaiting Reject, where an administrator confirms it.</>}
          </p>
          <TextField
            label="Reasons for reject"
            required
            maxLength={500}
            placeholder="Enter reasons for reject"
            value={form.reason}
            onChange={change('reason')}
          />
        </>
      )
      break
    case 'disburse':
      title = 'Disburse loan'
      confirmLabel = 'Disburse now'
      ready = form.date !== '' && form.firstPaymentDate > form.date && accountId !== ''
      body = (
        <>
          <p className="dialog-text">
            Pay out <strong>TZS {money(loan.principal)}</strong> for {who}. The schedule starts from these dates.
          </p>
          <SelectField
            label="Paid from"
            required
            noEmpty
            options={moneyAccounts.map((account) => ({ value: String(account.id), label: account.name }))}
            value={accountId}
            onChange={change('accountId')}
          />
          <TextField label="Disbursement Date" type="date" required value={form.date} onChange={change('date')} />
          <TextField
            label="First Payment Date"
            type="date"
            required
            min={form.date ? addPeriod(form.date, 'daily') : undefined}
            value={form.firstPaymentDate}
            onChange={change('firstPaymentDate')}
          />
          {form.date !== '' && form.firstPaymentDate !== '' && form.firstPaymentDate <= form.date && (
            <p className="dialog-warning">The first payment must be after the disbursement date.</p>
          )}
        </>
      )
      break
    case 'cancelReject':
    case 'unreject':
      title = open === 'unreject' ? 'Unreject loan' : 'Cancel reject'
      confirmLabel = open === 'unreject' ? 'Unreject' : 'Cancel reject'
      body = <p className="dialog-text">Move {who} back to Awaiting Approval?</p>
      break
    case 'cancelApproval':
      title = 'Cancel approval'
      confirmLabel = 'Cancel approval'
      body = (
        <p className="dialog-text">
          Move {who} back to Awaiting Approval? The approval (date, amount and notes) is undone.
        </p>
      )
      break
    case 'cancelDisburse':
      title = 'Cancel disbursement'
      confirmLabel = 'Yes, cancel it'
      ready = form.reason.trim() !== ''
      body = (
        <>
          <p className="dialog-text">
            Was the <strong>TZS {money(loan.principal)}</strong> for {who} not paid out after all? The loan goes back to
            Awaiting Disbursal, and the payment is taken out of the cash book.
          </p>
          <TextField
            label="Reasons"
            required
            maxLength={500}
            placeholder="Enter the reason"
            value={form.reason}
            onChange={change('reason')}
          />
        </>
      )
      break
    case 'delete':
      title = 'Delete loan'
      confirmLabel = 'Yes, delete'
      body = <p className="dialog-text">Delete {who}? Its schedule is deleted too. This cannot be undone.</p>
      break
  }

  const danger = ACTIONS.find((action) => action.key === open)?.danger ?? false
  const buttonClass = (action: Action) =>
    variant === 'bar' ? 'btn btn-outlined' : `btn btn-row${action.danger ? ' is-danger' : ''}`

  const buttons = actions.map((action) => (
    <button key={action.key} type="button" className={buttonClass(action)} onClick={() => start(action.key)}>
      {action.label}
    </button>
  ))

  const dialog = open && (
    <Dialog title={title} onClose={() => !busy && setOpen(null)}>
      <div className="dialog-body">{body}</div>
      <div className="dialog-actions">
        <button type="button" className="btn btn-plain" disabled={busy} onClick={() => setOpen(null)}>
          Close
        </button>
        <button
          type="button"
          className={danger ? 'btn btn-small btn-danger-solid' : 'btn btn-primary btn-compact'}
          disabled={!ready || busy}
          onClick={() => void submit()}
        >
          {busy ? 'Please wait…' : confirmLabel}
        </button>
      </div>
    </Dialog>
  )

  // In a table row the whole row opens the loan, so clicks on the buttons (and inside the
  // pop-up) must stop here.
  if (variant === 'row') {
    return (
      <div className="row-actions" onClick={(event) => event.stopPropagation()}>
        {buttons}
        {dialog}
      </div>
    )
  }
  return (
    <>
      {buttons}
      {dialog}
    </>
  )
}

export default LoanActions
