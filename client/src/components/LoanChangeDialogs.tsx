import { useState } from 'react'
import { apiPost, apiPut } from '../api'
import { addPeriod, CYCLE_LABELS, loanTerm, money, todayIso, toNumber } from '../format'
import { useApi } from '../hooks'
import type { Branch, LoanDetails, LoanOptions, RepaymentCycle } from '../types'
import ActionDialog from './ActionDialog'
import { SelectField, TextField } from './Field'

// The pop-ups that change a running loan, as in eFinance: Addition Loan, Add Charges, Transfer,
// Restructure, Change Officer and Change End Date.
//
// The first three open from the borrower's profile too, where there may be several loans, so
// they get a list and show a "Loan ID" box when there is more than one to choose from.

export type LoanChoice = { id: number; loanNumber: string; interestRate: number }

type ChoiceProps = { loans: LoanChoice[]; onClose: () => void; onSaved: () => void }

function LoanPicker({ loans, value, onChange }: { loans: LoanChoice[]; value: string; onChange: (value: string) => void }) {
  if (loans.length === 1) return <p className="dialog-text">Loan <strong>{loans[0]!.loanNumber}</strong></p>
  return (
    <SelectField
      label="Loan ID"
      required
      options={loans.map((loan) => ({ value: String(loan.id), label: loan.loanNumber }))}
      value={value}
      onChange={onChange}
    />
  )
}

const onlyLoan = (loans: LoanChoice[]) => (loans.length === 1 ? String(loans[0]!.id) : '')

// More money lent on the same loan. The interest follows the loan's own rate, and both are
// spread over the instalments that are still to come.
export function AdditionDialog({ loans, onClose, onSaved }: ChoiceProps) {
  const { data: options } = useApi<LoanOptions>('/api/loans/options')
  const [loanId, setLoanId] = useState(() => onlyLoan(loans))
  const [addedOn, setAddedOn] = useState(todayIso)
  const [amount, setAmount] = useState('')
  const [typedAccount, setAccountId] = useState('')
  const accounts = options?.moneyAccounts ?? []
  const accountId = typedAccount || String(accounts[0]?.id ?? '')
  const loan = loans.find((item) => String(item.id) === loanId)
  const principal = toNumber(amount)
  const interest = loan ? (principal * loan.interestRate) / 100 : 0

  return (
    <ActionDialog
      title="Addition Loan"
      confirmLabel="Submit"
      done="Addition loan added"
      ready={loanId !== '' && addedOn !== '' && principal > 0 && accountId !== ''}
      onClose={onClose}
      onSubmit={async () => {
        await apiPost(`/api/loans/${loanId}/additions`, { addedOn, amount, accountId })
        onSaved()
      }}
    >
      <LoanPicker loans={loans} value={loanId} onChange={setLoanId} />
      <TextField label="Addition Date" type="date" required value={addedOn} onChange={setAddedOn} />
      <TextField
        label="Amount"
        required
        inputMode="decimal"
        maxLength={20}
        placeholder="Enter amount"
        value={amount}
        onChange={setAmount}
      />
      <SelectField
        label="Paid from"
        required
        noEmpty
        options={accounts.map((a) => ({ value: String(a.id), label: a.name }))}
        value={accountId}
        onChange={setAccountId}
      />
      {loan && principal > 0 && (
        <p className="dialog-text">
          With {loan.interestRate} % interest ({money(interest)}) the loan grows by{' '}
          <strong>TZS {money(principal + interest)}</strong>, spread over the instalments still to come.
        </p>
      )}
    </ActionDialog>
  )
}

export function ChargeDialog({ loans, onClose, onSaved }: ChoiceProps) {
  const [loanId, setLoanId] = useState(() => onlyLoan(loans))
  const [chargedOn, setChargedOn] = useState(todayIso)
  const [type, setType] = useState('penalty')
  const [amount, setAmount] = useState('')

  return (
    <ActionDialog
      title="Add Charges"
      confirmLabel="Submit"
      done="Charges added"
      ready={loanId !== '' && chargedOn !== '' && toNumber(amount) > 0}
      onClose={onClose}
      onSubmit={async () => {
        await apiPost(`/api/loans/${loanId}/charges`, { chargedOn, type, amount })
        onSaved()
      }}
    >
      <LoanPicker loans={loans} value={loanId} onChange={setLoanId} />
      <TextField label="Charges Date" type="date" required value={chargedOn} onChange={setChargedOn} />
      <SelectField
        label="Charges Type"
        required
        noEmpty
        options={[
          { value: 'fees', label: 'Fees' },
          { value: 'penalty', label: 'Penalty' },
        ]}
        value={type}
        onChange={setType}
      />
      <TextField
        label="Amount"
        required
        inputMode="decimal"
        maxLength={20}
        placeholder="Enter amount"
        value={amount}
        onChange={setAmount}
      />
      <p className="dialog-text">
        {type === 'fees'
          ? 'Fees are added to the next instalment.'
          : 'A penalty is paid before anything else the next time money is received.'}
      </p>
    </ActionDialog>
  )
}

export function TransferDialog({ loans, onClose, onSaved, fromBranchId }: ChoiceProps & { fromBranchId: number }) {
  const { data } = useApi<{ branches: Branch[] }>('/api/branches?all=1')
  const [loanId, setLoanId] = useState(() => onlyLoan(loans))
  const [toBranchId, setToBranchId] = useState('')
  const branches = data?.branches ?? []
  const others = branches.filter((branch) => branch.id !== fromBranchId)

  return (
    <ActionDialog
      title="Transfer"
      confirmLabel="Submit"
      done="Loan transferred"
      ready={loanId !== '' && toBranchId !== ''}
      onClose={onClose}
      onSubmit={async () => {
        await apiPost(`/api/loans/${loanId}/transfer`, { toBranchId })
        onSaved()
      }}
    >
      <LoanPicker loans={loans} value={loanId} onChange={setLoanId} />
      <p className="dialog-text">
        From <strong>{branches.find((branch) => branch.id === fromBranchId)?.name}</strong>. The borrower moves to the new
        branch together with the loan; money already received stays with this branch.
      </p>
      <SelectField
        label="To"
        required
        options={others.map((branch) => ({ value: String(branch.id), label: branch.name }))}
        value={toBranchId}
        onChange={setToBranchId}
      />
      {data && others.length === 0 && <p className="dialog-warning">There is no other branch yet.</p>}
    </ActionDialog>
  )
}

// --- Only from the loan's own page ---

type LoanProps = { data: LoanDetails; onClose: () => void; onSaved: () => void }

// What is still owed becomes a new loan with new terms. `onSaved` gets the new loan's id.
export function RestructureDialog({ data, onClose, onSaved }: Omit<LoanProps, 'onSaved'> & { onSaved: (newId: number) => void }) {
  const { loan, balance } = data
  const [form, setForm] = useState(() => {
    const today = todayIso()
    return {
      restructuredOn: today,
      cycle: loan.cycle,
      installments: String(loan.installments),
      interestRate: String(loan.interestRate),
      applicationFee: '',
      firstPaymentDate: addPeriod(today, loan.cycle),
    }
  })
  const change = (name: keyof typeof form) => (value: string) =>
    setForm((current) => {
      const next = { ...current, [name]: value }
      if ((name === 'restructuredOn' || name === 'cycle') && next.restructuredOn) {
        next.firstPaymentDate = addPeriod(next.restructuredOn, next.cycle)
      }
      return next
    })

  const principal = balance.outstanding.total
  const interest = (principal * toNumber(form.interestRate)) / 100
  const total = principal + interest + toNumber(form.applicationFee)
  const interestMissing = balance.original.interest - balance.paid.total

  return (
    <ActionDialog
      title="Loan Restructure"
      confirmLabel="Restructure"
      done="Loan restructured"
      ready={
        interestMissing <= 0 &&
        toNumber(form.installments) > 0 &&
        form.interestRate.trim() !== '' &&
        form.firstPaymentDate > form.restructuredOn
      }
      onClose={onClose}
      onSubmit={async () => {
        const answer = await apiPost<{ loan: { id: number } }>(`/api/loans/${loan.id}/restructure`, form)
        onSaved(answer.loan.id)
      }}
    >
      <p className="dialog-text">
        The <strong>TZS {money(principal)}</strong> still owed on loan {loan.loanNumber} becomes the principal of a new loan,
        which starts at once. This can't be undone.
      </p>
      {interestMissing > 0 && (
        <p className="dialog-warning">
          First the interest has to be paid: at least {money(interestMissing)} more must be received.
        </p>
      )}
      <TextField label="Date" type="date" required value={form.restructuredOn} onChange={change('restructuredOn')} />
      <div className="form-row">
        <SelectField
          label="Loan Term"
          required
          noEmpty
          options={(Object.keys(CYCLE_LABELS) as RepaymentCycle[]).map((cycle) => ({ value: cycle, label: CYCLE_LABELS[cycle] }))}
          value={form.cycle}
          onChange={change('cycle')}
        />
        <TextField
          label="No. of Repayments"
          required
          inputMode="numeric"
          maxLength={4}
          value={form.installments}
          onChange={change('installments')}
        />
      </div>
      <TextField
        label="Interest Rate (%)"
        required
        inputMode="decimal"
        maxLength={8}
        value={form.interestRate}
        onChange={change('interestRate')}
      />
      <TextField
        label="Application fee (Tzs)"
        inputMode="decimal"
        maxLength={20}
        placeholder="Enter fee"
        value={form.applicationFee}
        onChange={change('applicationFee')}
      />
      <TextField
        label="First Payment Date"
        type="date"
        required
        value={form.firstPaymentDate}
        onChange={change('firstPaymentDate')}
      />
      {toNumber(form.installments) > 0 && (
        <p className="dialog-text">
          New total <strong>TZS {money(total)}</strong> in {loanTerm(toNumber(form.installments), form.cycle)}.
        </p>
      )}
    </ActionDialog>
  )
}

export function OfficerDialog({ data, onClose, onSaved }: LoanProps) {
  const { data: options } = useApi<LoanOptions>('/api/loans/options')
  const [officerId, setOfficerId] = useState(String(data.loan.officerId ?? ''))
  return (
    <ActionDialog
      title="Change Loan Officer"
      confirmLabel="Save"
      done="Loan officer changed"
      ready={officerId !== '' && officerId !== String(data.loan.officerId)}
      onClose={onClose}
      onSubmit={async () => {
        await apiPut(`/api/loans/${data.loan.id}/officer`, { officerId })
        onSaved()
      }}
    >
      <SelectField
        label="Loan Officer"
        required
        options={(options?.officers ?? []).map((o) => ({ value: String(o.id), label: o.name }))}
        value={officerId}
        onChange={setOfficerId}
      />
    </ActionDialog>
  )
}

export function EndDateDialog({ data, onClose, onSaved }: LoanProps) {
  const [endDate, setEndDate] = useState(data.loan.endDate ?? '')
  const [reason, setReason] = useState('')
  return (
    <ActionDialog
      title="Change End Date"
      confirmLabel="Save"
      done="End date changed"
      ready={endDate !== '' && endDate !== data.loan.endDate && reason.trim() !== ''}
      onClose={onClose}
      onSubmit={async () => {
        await apiPut(`/api/loans/${data.loan.id}/end-date`, { endDate, reason })
        onSaved()
      }}
    >
      <p className="dialog-text">The last instalment will then be due on this day. The amounts stay the same.</p>
      <TextField label="End Date" type="date" required value={endDate} onChange={setEndDate} />
      <TextField label="Reasons" required maxLength={500} placeholder="Enter the reason" value={reason} onChange={setReason} />
    </ActionDialog>
  )
}
