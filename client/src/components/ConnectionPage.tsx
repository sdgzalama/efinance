import { faPlugCircleXmark } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useEffect } from 'react'

type Props = {
  message: string // what went wrong, when the phone itself does have internet
  busy: boolean // trying again right now
  onRetry: () => void
}

// Shown instead of the app when it starts and the server can't be reached. You stay signed in:
// the app opens by itself once the internet is back, or when you tap "Try again".
function ConnectionPage({ message, busy, onRetry }: Props) {
  const offline = !navigator.onLine

  useEffect(() => {
    window.addEventListener('online', onRetry)
    return () => window.removeEventListener('online', onRetry)
  }, [onRetry])

  return (
    <main className="connection-page" role="alert">
      <FontAwesomeIcon icon={faPlugCircleXmark} className="connection-icon" />
      <h1>{offline ? 'You are offline' : "Can't open eFinance"}</h1>
      <p>{offline ? 'Connect to the internet to see your borrowers and loans.' : message}</p>
      <button type="button" className="btn btn-small" disabled={busy} onClick={onRetry}>
        {busy ? 'Trying…' : 'Try again'}
      </button>
    </main>
  )
}

export default ConnectionPage
