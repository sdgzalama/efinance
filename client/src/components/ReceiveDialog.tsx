import { useCallback, useState } from 'react'
import { apiPost, errorMessage } from '../api'
import { dateText, money, REPAYMENT_TYPES, todayIso } from '../format'
import { useApi } from '../hooks'
import type { LoanDetails, LoanOptions, ReceivedRepayment, RepaymentType, User } from '../types'
import Dialog from './Dialog'
import { SelectField, TextField } from './Field'
import ReceiptPrint from './ReceiptPrint'
import { useToast } from './toast-context'

type Props = {
  loanId: number
  user: User
  onClose: () => void
  onSaved: () => void // reload the screen behind the pop-up
}

// "Receive": money from a borrower. You only fill in how much came in; the server works out what
// it pays off (penalty first, then fees, interest and principal of the oldest instalment).
// Afterwards the pop-up stays to offer the receipt.
function ReceiveDialog({ loanId, user, onClose, onSaved }: Props) {
  const { data, error } = useApi<LoanDetails>(`/api/loans/${loanId}`)
  const { data: options, error: optionsError } = useApi<LoanOptions>('/api/loans/options')
  const problem = error ?? optionsError

  if (!data || !options) {
    return (
      <Dialog title="Receive" onClose={onClose}>
        <div className="dialog-body">
          <p className="dialog-text">{problem ?? 'Loading…'}</p>
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn btn-plain" onClick={onClose}>
            Close
          </button>
        </div>
      </Dialog>
    )
  }
  return <ReceiveForm data={data} options={options} user={user} onClose={onClose} onSaved={onSaved} />
}

// What is usually paid now: the penalty plus what is overdue, or else the next instalment.
function usualAmount(data: LoanDetails, type: RepaymentType): string {
  const { outstanding, arrears, nextDue } = data.balance
  if (type !== 'repayment') return money(outstanding[type])
  return money(Math.min(outstanding.total, outstanding.penalty + (arrears > 0 ? arrears : (nextDue?.amount ?? 0))))
}

type FormProps = Omit<Props, 'loanId'> & { data: LoanDetails; options: LoanOptions }

function ReceiveForm({ data, options, user, onClose, onSaved }: FormProps) {
  const toast = useToast()
  const { loan, balance } = data
  const [type, setType] = useState<RepaymentType>('repayment')
  const [amount, setAmount] = useState(() => usualAmount(data, 'repayment'))
  const [paidOn, setPaidOn] = useState(todayIso)
  const [accountId, setAccountId] = useState(String(options.moneyAccounts[0]?.id ?? ''))
  const [reference, setReference] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<{ repayment: ReceivedRepayment; loanClosed: boolean } | null>(null)
  const [printing, setPrinting] = useState(false)
  const stopPrinting = useCallback(() => setPrinting(false), [])

  // Only the types there is something to pay for.
  const types = (Object.keys(REPAYMENT_TYPES) as RepaymentType[]).filter(
    (key) => key === 'repayment' || balance.outstanding[key] > 0,
  )
  const most = type === 'repayment' ? balance.outstanding.total : balance.outstanding[type]
  const typed = Number(amount.replace(/,/g, ''))
  const tooMuch = typed > most
  const ready = paidOn !== '' && accountId !== '' && typed > 0 && !tooMuch && !busy

  async function submit() {
    setBusy(true)
    try {
      const answer = await apiPost<{ repayment: ReceivedRepayment; loanClosed: boolean }>('/api/repayments', {
        loanId: loan.id,
        type,
        amount,
        paidOn,
        accountId,
        reference,
        notes,
      })
      toast.success(answer.loanClosed ? 'Payment added. This loan is now fully repaid' : 'Payment added')
      setSaved(answer)
      onSaved()
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  if (saved) {
    const { repayment } = saved
    return (
      <Dialog title={`Receipt ${repayment.receiptNumber}`} onClose={onClose}>
        <div className="dialog-body">
          <p className="dialog-text">
            <strong>TZS {money(repayment.amount)}</strong> received from <strong>{repayment.borrowerName}</strong> on loan{' '}
            {repayment.loanNumber}.{saved.loanClosed && ' The loan is fully repaid and closed.'}
          </p>
          <dl className="money-split">
            {(['penalty', 'fees', 'interest', 'principal'] as const)
              .filter((part) => repayment[part] > 0)
              .map((part) => (
                <div key={part}>
                  <dt>{part[0]!.toUpperCase() + part.slice(1)}</dt>
                  <dd>{money(repayment[part])}</dd>
                </div>
              ))}
          </dl>
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn btn-plain" onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn btn-primary btn-compact" onClick={() => setPrinting(true)}>
            Print receipt
          </button>
        </div>
        {printing && <ReceiptPrint repayment={repayment} user={user} onDone={stopPrinting} />}
      </Dialog>
    )
  }

  return (
    <Dialog title="Receive" onClose={() => !busy && onClose()}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          if (ready) void submit()
        }}
      >
        <div className="dialog-body">
          <p className="dialog-text">
            Loan <strong>{loan.loanNumber}</strong> of <strong>{loan.borrowerName}</strong>. Balance{' '}
            <strong>TZS {money(balance.outstanding.total)}</strong>
            {balance.arrears > 0 && (
              <>
                , of which <span className="tone-red">{money(balance.arrears)} is overdue</span>
              </>
            )}
            {balance.nextDue && balance.arrears === 0 && (
              <>
                ; {money(balance.nextDue.amount)} is due on {dateText(balance.nextDue.dueDate)}
              </>
            )}
            .
          </p>
          {balance.outstanding.penalty > 0 && type === 'repayment' && (
            <p className="dialog-warning">A penalty of {money(balance.outstanding.penalty)} is paid first.</p>
          )}
          <TextField label="Payment Date" type="date" required value={paidOn} onChange={setPaidOn} />
          <SelectField
            label="Payment Type"
            required
            noEmpty
            options={types.map((key) => ({ value: key, label: REPAYMENT_TYPES[key] }))}
            value={type}
            onChange={(value) => {
              setType(value as RepaymentType)
              setAmount(usualAmount(data, value as RepaymentType))
            }}
          />
          <TextField label="Amount" required inputMode="decimal" maxLength={20} value={amount} onChange={setAmount} />
          {tooMuch && <p className="dialog-warning">The payment can be at most {money(most)}.</p>}
          <SelectField
            label="Payment Mode"
            required
            noEmpty
            options={options.moneyAccounts.map((a) => ({ value: String(a.id), label: a.name }))}
            value={accountId}
            onChange={setAccountId}
          />
          <TextField
            label="Payment Reference"
            maxLength={100}
            placeholder="Receipt or transaction number"
            value={reference}
            onChange={setReference}
          />
          <TextField label="Notes" maxLength={500} placeholder="Additional notes" value={notes} onChange={setNotes} />
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn btn-plain" disabled={busy} onClick={onClose}>
            Close
          </button>
          <button type="submit" className="btn btn-primary btn-compact" disabled={!ready}>
            {busy ? 'Please wait…' : 'Submit'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

export default ReceiveDialog
