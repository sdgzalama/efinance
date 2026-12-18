import { useEffect, useState } from 'react'
import { apiPost, apiPut, errorMessage } from '../api'
import { addPeriod, CYCLE_LABELS, dateText, loanTerm, money, todayIso } from '../format'
import { useApi, useDebounced } from '../hooks'
import type { LoanDetails, LoanOptions, LoanPlan, RepaymentCycle, User } from '../types'
import { SelectField, TextField } from './Field'
import PageMessage from './PageMessage'
import { useToast } from './toast-context'

// eFinance's Loan Application: the loan's terms on the left, and on the right a live review of
// what the loan will cost (worked out by the server, the same way it will be saved).
//
// Used in three places: the last tab of Add Borrower, New Loan on the borrower profile, and
// Edit on a loan that still waits for approval (then `loan` fills in the boxes).

const CYCLES: RepaymentCycle[] = ['monthly', 'weekly', 'daily']
const CYCLE_CHOICES = CYCLES.map((cycle) => ({ value: cycle, label: CYCLE_LABELS[cycle] }))
const METHOD_CHOICES = [{ value: 'flat', label: 'Flat' }]

type Terms = {
  interestMethod: string
  cycle: RepaymentCycle
  installments: string
  interestRate: string
  principal: string
  applicationFee: string
  disbursementDate: string
  firstPaymentDate: string
}

type Props = {
  borrower: { id: number; clientId: string; fullName: string }
  user: User
  onSubmitted: (loanId: number) => void
  onSkip?: () => void // shows a Skip button (Add Borrower: finish without a loan)
  loan?: LoanDetails['loan'] // the loan being edited; left out for a new one
}

function LoanApplicationForm({ borrower, user, onSubmitted, onSkip, loan }: Props) {
  const toast = useToast()
  const { data: options, error: optionsError, reload } = useApi<LoanOptions>('/api/loans/options')
  // Empty = not chosen yet: the officer then defaults to you and the product to the first one.
  const [officerId, setOfficerId] = useState(loan?.officerId ? String(loan.officerId) : '')
  const [productId, setProductId] = useState(loan ? String(loan.productId) : '')
  const [terms, setTerms] = useState<Terms>(() => {
    if (loan) {
      return {
        interestMethod: loan.interestMethod,
        cycle: loan.cycle,
        installments: String(loan.installments),
        interestRate: String(loan.interestRate),
        principal: String(loan.principal),
        applicationFee: loan.fees > 0 ? String(loan.fees) : '',
        disbursementDate: loan.disbursementDate,
        firstPaymentDate: loan.firstPaymentDate,
      }
    }
    const today = todayIso()
    return {
      interestMethod: 'flat',
      cycle: 'monthly',
      installments: '',
      interestRate: '',
      principal: '',
      applicationFee: '',
      disbursementDate: today,
      firstPaymentDate: addPeriod(today, 'monthly'),
    }
  })
  // Once you type a first payment date yourself, changing the other dates no longer moves it.
  const [firstDateTyped, setFirstDateTyped] = useState(false)
  const [busy, setBusy] = useState(false)

  const officers = options?.officers ?? []
  // Group loans start on the Groups screen, and a group loan being edited stays one.
  const products = (options?.products ?? []).filter((p) => p.isGroup === Boolean(loan?.groupId))
  const chosenOfficer = officerId || (officers.some((o) => o.id === user.id) ? String(user.id) : '')
  const chosenProduct = productId || (products[0] ? String(products[0].id) : '')

  function change(name: keyof Terms) {
    return (value: string) =>
      setTerms((current) => {
        const next = { ...current, [name]: value } as Terms
        // Suggest the first payment one period after the disbursement.
        if ((name === 'disbursementDate' || name === 'cycle') && !firstDateTyped && next.disbursementDate) {
          next.firstPaymentDate = addPeriod(next.disbursementDate, next.cycle)
        }
        return next
      })
  }

  // --- Live review: ask the server once typing pauses ---
  const complete =
    terms.installments.trim() !== '' &&
    terms.interestRate.trim() !== '' &&
    terms.principal.trim() !== '' &&
    terms.disbursementDate !== '' &&
    terms.firstPaymentDate !== ''
  const termsKey = complete ? JSON.stringify(terms) : null
  const settledKey = useDebounced(termsKey, 400)
  const [preview, setPreview] = useState<{ key: string; plan: LoanPlan | null; error: string | null } | null>(null)

  useEffect(() => {
    if (settledKey === null) return
    let active = true // a late answer for older numbers is ignored
    apiPost<{ plan: LoanPlan }>('/api/loans/preview', JSON.parse(settledKey) as Terms).then(
      ({ plan }) => {
        if (active) setPreview({ key: settledKey, plan, error: null })
      },
      (error: unknown) => {
        if (active) setPreview({ key: settledKey, plan: null, error: errorMessage(error) })
      },
    )
    return () => {
      active = false
    }
  }, [settledKey])

  // Only show a review that matches the boxes as they are now.
  const current = preview !== null && preview.key === termsKey ? preview : null
  const plan = current?.plan ?? null
  const ready = plan !== null && chosenOfficer !== '' && chosenProduct !== '' && !busy

  async function submit() {
    setBusy(true)
    try {
      const choices = { ...terms, officerId: chosenOfficer, productId: chosenProduct }
      if (loan) {
        await apiPut(`/api/loans/${loan.id}`, choices)
        toast.success('Loan application updated')
        onSubmitted(loan.id)
      } else {
        const answer = await apiPost<{ loan: { id: number } }>('/api/loans', { ...choices, borrowerId: borrower.id })
        toast.success('Loan application submitted')
        onSubmitted(answer.loan.id)
      }
    } catch (error) {
      toast.error(errorMessage(error))
      setBusy(false)
    }
  }

  if (optionsError) return <PageMessage text={optionsError} onRetry={reload} />
  if (!options) return <PageMessage text="Loading…" />

  const productName = products.find((p) => String(p.id) === chosenProduct)?.name ?? ''
  const fee = Number(terms.applicationFee.replace(/,/g, '')) || 0

  let review
  if (!complete) review = <p className="muted-text">Fill in the loan terms to see what the loan will cost.</p>
  else if (current?.error) review = <p className="review-error">{current.error}</p>
  else if (!plan) review = <p className="muted-text">Working it out…</p>
  else {
    const first = plan.schedule[0]
    review = (
      <dl className="review-list">
        <ReviewRow label="StartDate" value={dateText(terms.disbursementDate)} />
        <ReviewRow label="EndDate" value={dateText(plan.endDate)} />
        <ReviewRow label="LoanType" value={productName} />
        <ReviewRow label="Principal" value={money(plan.total - plan.interest - fee)} />
        <ReviewRow label="Interest rate" value={`${terms.interestRate} % (Flat)`} />
        <ReviewRow label="Interest" value={money(plan.interest)} />
        <ReviewRow label="Application fees" value={money(fee)} />
        <ReviewRow label="Installments" value={loanTerm(plan.schedule.length, terms.cycle)} />
        <ReviewRow label="Amount Due" value={first ? `${money(first.amount)} each` : ''} />
        <ReviewRow label="Total" value={`TZS ${money(plan.total)}`} strong />
      </dl>
    )
  }

  return (
    <div className="loan-form">
      <div className="loan-form-grid">
        <div className="form-fields loan-form-fields">
          <SelectField
            label="Loan Officer"
            required
            noEmpty={chosenOfficer !== ''}
            options={officers.map((o) => ({ value: String(o.id), label: o.name }))}
            value={chosenOfficer}
            onChange={setOfficerId}
          />
          <SelectField
            label="Loan Product"
            required
            noEmpty={chosenProduct !== ''}
            options={products.map((p) => ({ value: String(p.id), label: p.name }))}
            value={chosenProduct}
            onChange={setProductId}
          />
          <div className="form-row">
            <SelectField
              label="Interest Method"
              required
              noEmpty
              options={METHOD_CHOICES}
              value={terms.interestMethod}
              onChange={change('interestMethod')}
            />
            <TextField
              label="Interest Rate (%)"
              required
              inputMode="decimal"
              maxLength={8}
              placeholder="Enter interest rate"
              value={terms.interestRate}
              onChange={change('interestRate')}
            />
          </div>
          <div className="form-row">
            <SelectField
              label="Loan Term"
              required
              noEmpty
              options={CYCLE_CHOICES}
              value={terms.cycle}
              onChange={change('cycle')}
            />
            <TextField
              label="No. of Repayments"
              required
              inputMode="numeric"
              maxLength={4}
              placeholder="Enter number"
              value={terms.installments}
              onChange={change('installments')}
            />
          </div>
          <TextField
            label="Principal Amount"
            required
            inputMode="decimal"
            maxLength={20}
            placeholder="Enter amount"
            value={terms.principal}
            onChange={change('principal')}
          />
          <div className="form-row is-even">
            <TextField
              label="Disbursement Date"
              type="date"
              required
              value={terms.disbursementDate}
              onChange={change('disbursementDate')}
            />
            <TextField
              label="First Payment Date"
              type="date"
              required
              value={terms.firstPaymentDate}
              onChange={(value) => {
                setFirstDateTyped(true)
                change('firstPaymentDate')(value)
              }}
            />
          </div>
          <TextField
            label="Application fee (Tzs)"
            inputMode="decimal"
            maxLength={20}
            placeholder="Enter fee"
            value={terms.applicationFee}
            onChange={change('applicationFee')}
          />
          <div className={onSkip ? 'form-actions' : 'form-actions is-end'}>
            {onSkip && (
              <button type="button" className="btn btn-small" disabled={busy} onClick={onSkip}>
                Skip
              </button>
            )}
            <button type="button" className="btn btn-primary" disabled={!ready} onClick={() => void submit()}>
              {busy ? 'Please wait…' : loan ? 'Save changes' : 'Submit'}
            </button>
          </div>
        </div>

        {/* The REVIEWS panel: borrower, then what the loan will cost. */}
        <aside className="loan-review" aria-label="Loan review" aria-live="polite">
          <p className="review-borrower">
            <span>Borrower ID: {borrower.clientId}</span>
            <span>Date: {dateText(todayIso())}</span>
          </p>
          <p className="review-name">{borrower.fullName}</p>
          <h2 className="form-heading">Loan Details</h2>
          {review}
        </aside>
      </div>

      {plan && (
        <div className="loan-schedule">
          <h2 className="form-heading">Repayment Schedule</h2>
          <ScheduleTable schedule={plan.schedule} />
        </div>
      )}
    </div>
  )
}

function ReviewRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={strong ? 'review-row is-total' : 'review-row'}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}

// The planned instalments (before any payment).
function ScheduleTable({ schedule }: { schedule: LoanPlan['schedule'] }) {
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>
            <th>No</th>
            <th>Date</th>
            <th className="is-number">Principal</th>
            <th className="is-number">Interest</th>
            <th className="is-number">Fees</th>
            <th className="is-number">Amount Due</th>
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
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default LoanApplicationForm
