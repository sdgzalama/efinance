import { useState, type FormEvent } from 'react'
import { apiPost, errorMessage } from '../api'
import PasswordField from './PasswordField'
import { useToast } from './toast-context'

// Your own password: the current one, and the new one twice. Used in My Profile, and right after
// signing in with a password that someone else gave you.
function ChangePasswordForm({ onChanged }: { onChanged?: () => void }) {
  const toast = useToast()
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const differs = again !== '' && again !== password

  async function save(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (password !== again) {
      toast.error('The two new passwords are not the same')
      return
    }
    setBusy(true)
    try {
      await apiPost('/api/auth/password', { current, password })
      toast.success('Password changed')
      setCurrent('')
      setPassword('')
      setAgain('')
      onChanged?.()
    } catch (error) {
      toast.error(errorMessage(error))
    }
    setBusy(false)
  }

  return (
    <form className="form-fields password-form" noValidate onSubmit={(event) => void save(event)}>
      <PasswordField label="Current password" autoComplete="current-password" value={current} onChange={setCurrent} />
      <div>
        <PasswordField label="New password" autoComplete="new-password" value={password} onChange={setPassword} />
        <p className="field-hint">At least 8 characters</p>
      </div>
      <div>
        <PasswordField label="New password again" autoComplete="new-password" value={again} onChange={setAgain} />
        {differs && <p className="field-hint tone-red">Not the same as the new password</p>}
      </div>
      <div className="form-actions">
        <span />
        <button
          type="submit"
          className="btn btn-primary btn-compact"
          disabled={busy || current === '' || password.length < 8 || password !== again}
        >
          {busy ? 'Please wait…' : 'Change password'}
        </button>
      </div>
    </form>
  )
}

export default ChangePasswordForm
