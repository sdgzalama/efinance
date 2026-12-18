import { dateText, loanTerm, money, REPAYMENT_TYPES, STATUS_LABELS } from '../format'
import type { LoanDetails, User } from '../types'
import PrintSheet, { PrintFacts } from './PrintSheet'

type Props = { data: LoanDetails; user: User; onDone: () => void }

// "Print statement": the borrower, the loan, and every payment with the balance after it.
function LoanStatementPrint({ data, user, onDone }: Props) {
  const { loan, balance, repayments } = data
  // Oldest first, with what was left after each payment.
  const payments = repayments.filter((item) => !item.cancelled).reverse()
  const balances = payments.map((_, index) =>
    payments.slice(0, index + 1).reduce((left, item) => left - item.amount, balance.original.total),
  )

  return (
    <PrintSheet
      title={`LOAN STATEMENT ${loan.loanNumber}`}
      branchName={loan.branchName}
      printedBy={user.fullName ?? user.username}
      onDone={onDone}
    >
      <div className="print-columns">
        <section>
          <h2>Client Details</h2>
          <PrintFacts
            facts={[
              ['BorrowerID', loan.clientId],
              ['Name', loan.borrowerName],
              ['Phone', loan.borrowerPhone ?? '—'],
              ['Loan Officer', loan.officer ?? '—'],
              ['Status', STATUS_LABELS[loan.status]],
            ]}
          />
          <PrintFacts
            facts={[
              ['LoanType', loan.product],
              ['Disbursed on', dateText(loan.releasedOn) || '—'],
              ['EndOn', dateText(loan.endDate)],
              ['Loan Term', loanTerm(loan.installments, loan.cycle)],
              ['Interest', `Flat ${loan.interestRate} %`],
            ]}
          />
        </section>
        <section>
          <h2>Loan Details</h2>
          <PrintFacts
            facts={[
              ['Principal', money(balance.original.principal)],
              ['Interest', money(balance.original.interest)],
              ['Fees', money(balance.original.fees)],
              ['Penalties', money(balance.original.penalty)],
              ['Due', money(balance.original.total)],
              ['Paid', money(balance.paid.total)],
              ['Balance', <strong key="balance">{money(balance.outstanding.total)}</strong>],
            ]}
          />
        </section>
      </div>

      <h2>Loan Repayments</h2>
      <table className="print-table">
        <thead>
          <tr>
            <th>No.</th>
            <th>Transaction</th>
            <th>Date Paid</th>
            <th>Reference</th>
            <th>Staff Name</th>
            <th className="is-number">Amount Paid</th>
            <th className="is-number">Balance</th>
          </tr>
        </thead>
        <tbody>
          {payments.length === 0 && (
            <tr>
              <td colSpan={7}>No repayments yet</td>
            </tr>
          )}
          {payments.map((item, index) => (
            <tr key={item.id}>
              <td>{index + 1}</td>
              <td>{REPAYMENT_TYPES[item.type]}</td>
              <td>{dateText(item.paidOn)}</td>
              <td>{item.reference}</td>
              <td>{item.receivedBy}</td>
              <td className="is-number">{money(item.amount)}</td>
              <td className="is-number">{money(balances[index]!)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </PrintSheet>
  )
}

export default LoanStatementPrint
