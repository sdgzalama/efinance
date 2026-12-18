import { useState } from 'react'
import { useApi } from '../hooks'
import { money } from '../format'
import type { Borrower, BorrowerProfile, User } from '../types'
import Dialog from './Dialog'
import ReceiveDialog from './ReceiveDialog'
import SuggestField from './SuggestField'

type Props = { user: User; branchId: number; onClose: () => void; onSaved: () => void }

// "Add Repayment" on the Repayments screen: first find the borrower, then pick one of their
// running loans; from there it is the same Receive pop-up as everywhere else.
function AddRepaymentDialog({ user, branchId, onClose, onSaved }: Props) {
  const [name, setName] = useState('')
  const [borrowerId, setBorrowerId] = useState<number | null>(null)
  const [loanId, setLoanId] = useState<number | null>(null)
  const { data, error } = useApi<BorrowerProfile>(borrowerId === null ? null : `/api/borrowers/${borrowerId}`)
  const current = data?.borrower.id === borrowerId ? data : null // not the borrower picked before
  const loans = current?.loans.filter((loan) => loan.status === 'active') ?? []

  if (loanId !== null) return <ReceiveDialog loanId={loanId} user={user} onClose={onClose} onSaved={onSaved} />

  return (
    <Dialog title="Add Repayment" onClose={onClose}>
      <div className="dialog-body is-roomy">
        <SuggestField<Borrower>
          label="Borrower"
          required
          placeholder="Search name, phone or ID"
          value={name}
          onChange={(value) => {
            setName(value)
            setBorrowerId(null)
          }}
          onPick={(borrower) => {
            setName(borrower.fullName)
            setBorrowerId(borrower.id)
          }}
          path={(search) => `/api/borrowers?branchId=${branchId}&limit=10&search=${encodeURIComponent(search)}`}
          listKey="borrowers"
          itemName={(borrower) => borrower.fullName}
          itemDetail={(borrower) => borrower.clientId}
          emptyText="No borrowers found"
        />
        {error && <p className="dialog-warning">{error}</p>}
        {current && loans.length === 0 && <p className="dialog-text">{current.borrower.fullName} has no loan to repay.</p>}
        {loans.map((loan) => (
          <div key={loan.id} className="pick-row">
            <span>
              <strong>{String(loan.id).padStart(6, '0')}</strong> {loan.loanType}
              <br />
              <span className="muted-text">Balance {money(loan.outstanding)}</span>
            </span>
            <button type="button" className="btn btn-receive" onClick={() => setLoanId(loan.id)}>
              Receive
            </button>
          </div>
        ))}
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn btn-plain" onClick={onClose}>
          Close
        </button>
      </div>
    </Dialog>
  )
}

export default AddRepaymentDialog
