import { useCallback, useEffect, useState } from 'react'
import { apiPost, saveToken } from '../api'
import logo from '../assets/logo.png'
import BackgroundSlideshow from '../components/BackgroundSlideshow'
import LoginSkeleton from '../components/LoginSkeleton'
import { useToast } from '../components/toast-context'
import type { User } from '../types'
import { loadImage } from '../utils/loadImage'

type Props = {
  // Called with the user after a successful sign-in; App then opens the screen in the address bar
  // (the home tiles, unless the sign-in had expired while another screen was open).
  onSignedIn: (user: User) => void
}

function LoginPage({ onSignedIn }: Props) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const toast = useToast()

  // The form appears once the first background picture and the logo have loaded.
  // Until then the grey loading card shows, like EMS.
  const [backgroundReady, setBackgroundReady] = useState(false)
  const [logoReady, setLogoReady] = useState(false)

  // useCallback keeps this the same function between redraws, so the slideshow doesn't restart.
  const handleBackgroundReady = useCallback(() => setBackgroundReady(true), [])

  useEffect(() => {
    let active = true
    loadImage(logo).then(() => {
      if (active) setLogoReady(true)
    })
    return () => {
      active = false
    }
  }, [])

  async function signIn() {
    if (!username.trim() || !password) {
      toast.error('Enter username and password')
      return
    }

    setBusy(true)
    try {
      const { token, user } = await apiPost<{ token: string; user: User }>('/api/auth/login', {
        username: username.trim(),
        password,
      })
      saveToken(token) // every later request sends this token to prove who is asking
      toast.success('Signed in successfully')
      onSignedIn(user) // the login page closes and the app opens
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  const ready = backgroundReady && logoReady

  return (
    <div className="login-page">
      <BackgroundSlideshow onReady={handleBackgroundReady} />

      <main className="login-content">
        {!ready && <LoginSkeleton />}

        {ready && (
          <>
            <img className="login-logo" src={logo} alt="Royal Wabori Company Ltd" />

            <form
              className="login-form"
              noValidate
              onSubmit={(event) => {
                event.preventDefault() // stop the browser reloading the page
                void signIn()
              }}
            >
              <div className="login-fields">
                <input
                  type="text"
                  placeholder="Username"
                  aria-label="Username"
                  autoComplete="username"
                  autoCapitalize="none"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                />
                <input
                  type="password"
                  placeholder="Password"
                  aria-label="Password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>

              <button type="submit" disabled={busy}>
                {busy ? 'Signing in…' : 'Sign in'}
              </button>
            </form>
          </>
        )}
      </main>
    </div>
  )
}

export default LoginPage
