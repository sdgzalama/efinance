import ChangePasswordForm from '../components/ChangePasswordForm'

type Props = { username: string; onChanged: () => void; onSignOut: () => void }

// Shown instead of the app when you sign in with a password that someone else chose for you
// (a new account, or after "Reset password"): only you should know your password.
function NewPasswordPage({ username, onChanged, onSignOut }: Props) {
  return (
    <main className="password-page">
      <section className="card form-card password-card">
        <h1 className="form-heading">Choose your own password</h1>
        <p className="muted-text">
          You are signed in as <strong>{username}</strong> with a password that was given to you. Choose one that only
          you know, then you can start.
        </p>
        <ChangePasswordForm onChanged={onChanged} />
        <button type="button" className="btn-link" onClick={onSignOut}>
          Sign out
        </button>
      </section>
    </main>
  )
}

export default NewPasswordPage
