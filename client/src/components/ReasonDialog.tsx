import { useState, type ReactNode } from 'react'
import { apiPost } from '../api'
import ActionDialog from './ActionDialog'
import { TextField } from './Field'

type Props = {
  title: string // "Cancel repayment"
  path: string // the API address that cancels it; it gets { reason }
  done: string
  confirmLabel?: string // "Yes, cancel it" unless something else is asked
  children: ReactNode // what is being cancelled, in a sentence
  onClose: () => void
  onDone: () => void
}

// "Are you sure, and why?" Money that was entered wrongly is never deleted but cancelled with a
// reason, so everyone can see later what happened. Used for repayments, additions, charges …
function ReasonDialog({ title, path, done, confirmLabel = 'Yes, cancel it', children, onClose, onDone }: Props) {
  const [reason, setReason] = useState('')
  return (
    <ActionDialog
      title={title}
      confirmLabel={confirmLabel}
      danger
      ready={reason.trim() !== ''}
      done={done}
      onClose={onClose}
      onSubmit={async () => {
        await apiPost(path, { reason })
        onDone()
      }}
    >
      <p className="dialog-text">{children}</p>
      <TextField label="Reasons" required maxLength={500} placeholder="Enter the reason" value={reason} onChange={setReason} />
    </ActionDialog>
  )
}

export default ReasonDialog
