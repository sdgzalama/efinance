import { useState, type FormEvent } from 'react'
import { apiPost, errorMessage } from '../api'
import { addPeriod, CYCLE_LABELS, money, todayIso } from '../format'
import type { Borrower, Group, GroupMember, RepaymentCycle } from '../types'
import Dialog from './Dialog'
import { SelectField, TextField } from './Field'
import SuggestField from './SuggestField'
import { useToast } from './toast-context'

const CYCLES: RepaymentCycle[] = ['monthly', 'weekly', 'daily']
const CYCLE_CHOICES = CYCLES.map((cycle) => ({ value: cycle, label: CYCLE_LABELS[cycle] }))
const NOBODY = { fullName: '', gender: '', phone: '', address: '' }

// An existing borrower, as much of them as the pop-up needs.
type Existing = Pick<GroupMember, 'id' | 'clientId' | 'fullName' | 'phone'>

type Props = {
  group: Group
  member?: Existing // a member of the group who has no loan yet; empty = ask who
  onClose: () => void
  onAdded: () => void // a loan was saved: load the group again
}

// "Add members" → eFinance's "Loan Details" pop-up: who the member is and the terms of their loan.
// Pick an existing borrower from the suggestions, or type someone new: they are registered as a
// borrower together with the loan. It stays open so the next member can be added straight away.
function GroupMemberDialog({ group, member, onClose, onAdded }: Props) {
  const toast = useToast()
  const [existing, setExisting] = useState<Existing | null>(member ?? null)
  const [person, setPerson] = useState(NOBODY)
  const [terms, setTerms] = useState(() => {
    const today = todayIso()
    const disbursementDate = group.disbursementDate > today ? group.disbursementDate : today
    return {
      cycle: 'monthly' as RepaymentCycle,
      installments: '',
      interestRate: group.interestRate === null ? '' : String(group.interestRate),
      principal: '',
      disbursementDate,
      firstPaymentDate: addPeriod(disbursementDate, 'monthly'),
    }
  })
  // Once you type a first payment date yourself, changing the other dates no longer moves it.
  const [firstDateTyped, setFirstDateTyped] = useState(false)
  const [busy, setBusy] = useState(false)

  const changePerson = (name: keyof typeof NOBODY) => (value: string) =>
    setPerson((current) => ({ ...current, [name]: value }))

  const changeTerms = (name: keyof typeof terms) => (value: string) =>
    setTerms((current) => {
      const next = { ...current, [name]: value } as typeof terms
      // Suggest the first payment one period after the disbursement.
      if ((name === 'disbursementDate' || name === 'cycle') && !firstDateTyped && next.disbursementDate) {
        next.firstPaymentDate = addPeriod(next.disbursementDate, next.cycle)
      }
      return next
    })

  const amount = Number(terms.principal.replace(/,/g, '')) || 0
  const tooMuch = amount > group.leftAmount
  const badDates = terms.firstPaymentDate !== '' && terms.firstPaymentDate <= terms.disbursementDate
  const ready =
    (existing !== null || Object.values(person).every((text) => text.trim() !== '')) &&
    terms.installments.trim() !== '' &&
    terms.interestRate.trim() !== '' &&
    terms.disbursementDate !== '' &&
    terms.firstPaymentDate !== '' &&
    amount > 0 &&
    !tooMuch &&
    !badDates &&
    !busy

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!ready) return
    setBusy(true)
    try {
      const who = existing ? { borrowerId: existing.id } : person
      const { loan } = await apiPost<{ loan: { id: number; loanNumber: string } }>(`/api/groups/${group.id}/loans`, {
        ...who,
        ...terms,
      })
      toast.success(`Loan ${loan.loanNumber} for ${existing?.fullName ?? person.fullName.trim()} submitted`)
      onAdded()
      if (member) {
        onClose()
        return
      }
      // Ready for the next member: a new person, the same terms. The amount stays too, unless
      // what is left of the group's amount is now less than that.
      setExisting(null)
      setPerson(NOBODY)
      if (amount > group.leftAmount - amount) changeTerms('principal')('')
    } catch (error) {
      toast.error(errorMessage(error))
    }
    setBusy(false)
  }

  return (
    <Dialog title="Loan Details" onClose={() => !busy && onClose()}>
      <form onSubmit={(event) => void submit(event)}>
        <div className="dialog-body">
          <p className="dialog-text">
            Group <strong>{group.name}</strong>: TZS <strong>{money(group.leftAmount)}</strong> of{' '}
            {money(group.loanAmount)} is left.
          </p>

          {existing ? (
            <div className="member-chosen">
              <p>
                <strong>{existing.fullName}</strong>
                <span>
                  Borrower ID: {existing.clientId} · Phone: {existing.phone ?? '—'}
                </span>
              </p>
              {!member && (
                <button type="button" className="btn-link" onClick={() => setExisting(null)}>
                  Change
                </button>
              )}
            </div>
          ) : (
            <>
              <SuggestField<Borrower>
                label="Full Name"
                required
                placeholder="Enter full name"
                maxLength={150}
                value={person.fullName}
                onChange={changePerson('fullName')}
                onPick={setExisting}
                path={(search) => `/api/borrowers?limit=20&search=${encodeURIComponent(search)}`}
                listKey="borrowers"
                itemName={(borrower) => borrower.fullName}
                itemDetail={(borrower) => borrower.clientId}
                emptyText="Not a borrower yet: fill in the boxes below to register them"
              />
              <div className="form-row is-even">
                <SelectField
                  label="Gender"
                  required
                  options={['Male', 'Female']}
                  value={person.gender}
                  onChange={changePerson('gender')}
                />
                <TextField
                  label="Phone"
                  type="tel"
                  required
                  maxLength={20}
                  placeholder="Enter member phone"
                  value={person.phone}
                  onChange={changePerson('phone')}
                />
              </div>
              <TextField
                label="Address"
                required
                maxLength={255}
                placeholder="Enter member address"
                value={person.address}
                onChange={changePerson('address')}
              />
            </>
          )}

          <div className="form-row is-even">
            <SelectField
              label="Loan Term"
              required
              noEmpty
              options={CYCLE_CHOICES}
              value={terms.cycle}
              onChange={changeTerms('cycle')}
            />
            <TextField
              label="No. of Repayments"
              required
              inputMode="numeric"
              maxLength={4}
              placeholder="Enter number"
              value={terms.installments}
              onChange={changeTerms('installments')}
            />
          </div>
          <div className="form-row is-even">
            <TextField
              label="Interest Rate (%)"
              required
              inputMode="decimal"
              maxLength={8}
              placeholder="Enter interest rate"
              value={terms.interestRate}
              onChange={changeTerms('interestRate')}
            />
            <TextField
              label="Loan Amount"
              required
              inputMode="decimal"
              maxLength={20}
              placeholder="Enter amount"
              value={terms.principal}
              onChange={changeTerms('principal')}
            />
          </div>
          {tooMuch && <p className="dialog-warning">Total loan amount exceeds the group loan amount.</p>}
          <div className="form-row is-even">
            <TextField
              label="Disbursement Date"
              type="date"
              required
              value={terms.disbursementDate}
              onChange={changeTerms('disbursementDate')}
            />
            <TextField
              label="First Payment Date"
              type="date"
              required
              value={terms.firstPaymentDate}
              onChange={(value) => {
                setFirstDateTyped(true)
                changeTerms('firstPaymentDate')(value)
              }}
            />
          </div>
          {badDates && <p className="dialog-warning">The first payment must be after the disbursement date.</p>}
        </div>

        <div className="dialog-actions">
          <button type="button" className="btn btn-plain" disabled={busy} onClick={onClose}>
            Close
          </button>
          <button type="submit" className="btn btn-primary btn-compact" disabled={!ready}>
            {busy ? 'Please wait…' : 'Apply loan'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

export default GroupMemberDialog
