import { useState, type ReactNode } from 'react'
import { errorMessage } from '../api'
import Dialog from './Dialog'
import { useToast } from './toast-context'

type Props = {
  title: string
  confirmLabel: string // the text on the main button, e.g. "Submit"
  ready?: boolean // false = the main button can't be pressed yet (something is still empty)
  danger?: boolean // a red main button, for cancelling and deleting
  done?: string // the green message afterwards; leave it out when the screen shows its own
  onSubmit: () => Promise<unknown> // sends it to the server; an error keeps the pop-up open
  onClose: () => void
  children: ReactNode
}

// A pop-up with a small form and two buttons: Close, and the one that sends it.
// It takes care of what every such form needs: no double sending, "Please wait…", the green or
// red message, and closing when it worked. The form's own boxes are the children.
function ActionDialog({ title, confirmLabel, ready = true, danger, done, onSubmit, onClose, children }: Props) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (!ready || busy) return
    setBusy(true)
    try {
      await onSubmit()
      if (done) toast.success(done)
      onClose()
    } catch (error) {
      toast.error(errorMessage(error))
      setBusy(false)
    }
  }

  return (
    <Dialog title={title} onClose={() => !busy && onClose()}>
      {/* A real <form>, so Enter in a box (and "Go" on a phone keyboard) sends it too. */}
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <div className="dialog-body">{children}</div>
        <div className="dialog-actions">
          <button type="button" className="btn btn-plain" disabled={busy} onClick={onClose}>
            Close
          </button>
          <button
            type="submit"
            className={danger ? 'btn btn-small btn-danger-solid' : 'btn btn-primary btn-compact'}
            disabled={!ready || busy}
          >
            {busy ? 'Please wait…' : confirmLabel}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

export default ActionDialog
