import { useNavigate, useParams } from 'react-router'
import Breadcrumb from '../components/Breadcrumb'
import LoanApplicationForm from '../components/LoanApplicationForm'
import PageMessage from '../components/PageMessage'
import { useApi } from '../hooks'
import type { BorrowerProfile, User } from '../types'

// New Loan for an existing borrower (#/borrowers/16/loans/new), opened from the profile.
// After SUBMIT the new loan's details page opens; the loan waits in Awaiting Approval.
function LoanApplicationPage({ user }: { user: User }) {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { data, error, reload } = useApi<BorrowerProfile>(`/api/borrowers/${id}`)

  let content
  if (error) content = <PageMessage text={error} onRetry={reload} />
  else if (!data || data.borrower.id !== Number(id)) content = <PageMessage text="Loading…" />
  else
    content = (
      <div className="card form-card">
        <LoanApplicationForm
          key={id}
          borrower={data.borrower}
          user={user}
          onSubmitted={(loanId) => navigate(`/loans/${loanId}`, { replace: true })}
        />
      </div>
    )

  return (
    <div className="page-band">
      <div className="page-container">
        <Breadcrumb title="Loan Application Details" small />
        {content}
      </div>
    </div>
  )
}

export default LoanApplicationPage
