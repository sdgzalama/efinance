import { faEye, faEyeSlash } from '@fortawesome/free-regular-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useId, useState } from 'react'

type Props = {
  label: string
  value: string
  onChange: (value: string) => void
  // Tells the browser's password manager what this is: the password of now, or a new one.
  autoComplete: 'current-password' | 'new-password'
  startShown?: boolean // readable from the start: a password you are choosing for someone else
}

// A password box with an eye to show or hide what was typed.
function PasswordField({ label, value, onChange, autoComplete, startShown = false }: Props) {
  const id = useId()
  const [shown, setShown] = useState(startShown)
  return (
    <div className={value === '' ? 'field has-button' : 'field has-button has-value'}>
      <input
        id={id}
        type={shown ? 'text' : 'password'}
        value={value}
        required
        maxLength={72}
        autoComplete={autoComplete}
        autoCapitalize="none"
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
      />
      <label htmlFor={id}>
        {label}
        <span className="field-star"> *</span>
      </label>
      <button
        type="button"
        className="field-button"
        aria-label={shown ? 'Hide password' : 'Show password'}
        onClick={() => setShown(!shown)}
      >
        <FontAwesomeIcon icon={shown ? faEyeSlash : faEye} />
      </button>
    </div>
  )
}

export default PasswordField
