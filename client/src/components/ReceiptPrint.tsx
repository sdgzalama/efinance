import { dateText, money, REPAYMENT_TYPES } from '../format'
import type { ReceivedRepayment, User } from '../types'
import PrintSheet, { PrintFacts } from './PrintSheet'

type Props = { repayment: ReceivedRepayment; user: User; onDone: () => void }

// The receipt for one repayment, with the same lines as eFinance's.
function ReceiptPrint({ repayment, user, onDone }: Props) {
  return (
    <PrintSheet
      title={`RECEIPT NO ${repayment.receiptNumber}`}
      branchName={repayment.branchName}
      printedBy={user.fullName ?? user.username}
      onDone={onDone}
    >
      {repayment.cancelled && <p className="print-warning">CANCELLED: {repayment.cancelReason}</p>}
      <PrintFacts
        facts={[
          ['LoanID', repayment.loanNumber],
          ['Name', repayment.borrowerName],
          ['Repayment Type', REPAYMENT_TYPES[repayment.type]],
          ['Amount', `TZS ${money(repayment.amount)}`],
          ['Date', dateText(repayment.paidOn)],
          ['Payment Mode', repayment.paymentMode],
          ['Reference', repayment.reference ?? '—'],
          ['ReceivedBy', repayment.receivedBy],
        ]}
      />
    </PrintSheet>
  )
}

export default ReceiptPrint
