// Grey placeholder card shown while the login page loads, like EMS:
// a circle and a short line where the logo goes, two blocks for the fields, a line for the button.
function LoginSkeleton() {
  return (
    <div className="login-skeleton" role="status" aria-label="Loading">
      <div className="skeleton skeleton-circle" />
      <div className="skeleton skeleton-line skeleton-logo-line" />
      <div className="skeleton skeleton-field" />
      <div className="skeleton skeleton-field skeleton-field-rounded" />
      <div className="skeleton skeleton-line skeleton-wide-line" />
    </div>
  )
}

export default LoginSkeleton
