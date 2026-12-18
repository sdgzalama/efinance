import { useEffect, useId, useRef, type ReactNode } from 'react'

type Props = {
  title: string
  onClose: () => void // called by Esc / the phone's back gesture; the screen then removes the dialog
  children: ReactNode
}

// A pop-up box over the screen (e.g. "Approve loan"), with the page behind it dimmed.
// It uses the browser's own <dialog>: while it is open the keyboard stays inside it and
// screen readers know it is a dialog. Show it by rendering it; hide it by not rendering it.
function Dialog({ title, onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => dialog?.close()
  }, [])

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault() // the screen decides when it closes (not while saving)
        onClose()
      }}
    >
      <h2 id={titleId} className="dialog-title">
        {title}
      </h2>
      {children}
    </dialog>
  )
}

export default Dialog
