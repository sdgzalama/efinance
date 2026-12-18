import Breadcrumb from '../components/Breadcrumb'
import ChangePasswordForm from '../components/ChangePasswordForm'
import UserAvatar from '../components/UserAvatar'
import type { Branch, User } from '../types'

// My Profile (#/profile): who you are signed in as, and your password.
function ProfilePage({ user, branches }: { user: User; branches: Branch[] }) {
  const facts = [
    ['Full name', user.fullName],
    ['Username', user.username],
    ['Role', user.role],
    ['Branches', user.allBranches ? 'All branches' : branches.map((branch) => branch.name).join(', ')],
  ]
  return (
    <div className="page-band">
      <div className="page-container">
        <Breadcrumb title="My Profile" />
        <div className="two-cards">
          <section className="card form-card" aria-label="My details">
            <UserAvatar />
            <dl className="detail-list">
              {facts.map(([label, value]) => (
                <div key={label} className="detail-row">
                  <dt>{label}</dt>
                  <dd>{value || <span className="muted-text">—</span>}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="card form-card" aria-label="Change password">
            <h2 className="form-heading">Change password</h2>
            <ChangePasswordForm />
          </section>
        </div>
      </div>
    </div>
  )
}

export default ProfilePage
