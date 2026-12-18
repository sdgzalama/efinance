import { useNavigate, useParams } from 'react-router'
import Breadcrumb from '../components/Breadcrumb'
import LoanApplicationForm from '../components/LoanApplicationForm'
import PageMessage from '../components/PageMessage'
import { useApi } from '../hooks'
import type { LoanDetails, User } from '../types'

// Edit a loan application (#/loans/16/edit), as long as it waits for approval.
// It is the same form as New Loan, filled in with the loan as it is now.
function LoanEditPage({ user }: { user: User }) {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { data, error, reload } = useApi<LoanDetails>(`/api/loans/${id}`)

  let content
  if (error) content = <PageMessage text={error} onRetry={reload} />
  else if (!data || data.loan.id !== Number(id)) content = <PageMessage text="Loading…" />
  else if (data.loan.status !== 'pending')
    content = <PageMessage text="Only a loan awaiting approval can be edited. Cancel the approval first." />
  else
    content = (
      <div className="card form-card">
        <LoanApplicationForm
          key={id}
          borrower={{ id: data.loan.borrowerId, clientId: data.loan.clientId, fullName: data.loan.borrowerName }}
          user={user}
          loan={data.loan}
          onSubmitted={(loanId) => navigate(`/loans/${loanId}`, { replace: true })}
        />
      </div>
    )

  return (
    <div className="page-band">
      <div className="page-container">
        <Breadcrumb title={`Edit Loan ${id.padStart(6, '0')}`} small />
        {content}
      </div>
    </div>
  )
}

export default LoanEditPage
