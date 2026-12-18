import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ToastContext, type ToastApi, type ToastKind } from './toast-context'

// How long a notification stays before hiding itself.
const AUTO_HIDE_MS = 6000

type Toast = { id: number; kind: ToastKind; text: string }

// Wraps the whole app. Shows one notification at a time at the bottom of the screen;
// a new one replaces the old one.
function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null)
  const nextId = useRef(1)

  // The functions screens get from useToast(). useMemo keeps them the same between redraws.
  const api = useMemo<ToastApi>(() => {
    const show = (kind: ToastKind, text: string) => setToast({ id: nextId.current++, kind, text })
    return {
      success: (text) => show('success', text),
      error: (text) => show('error', text),
      info: (text) => show('info', text),
    }
  }, [])

  // Hide automatically after a few seconds. A new notification restarts the timer.
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), AUTO_HIDE_MS)
    return () => clearTimeout(timer)
  }, [toast])

  return (
    <ToastContext.Provider value={api}>
      {children}

      {toast && (
        <div
          key={toast.id}
          className={`toast toast-${toast.kind}`}
          // Screen readers read errors out immediately, success messages politely.
          role={toast.kind === 'error' ? 'alert' : 'status'}
        >
          {toast.kind === 'error' && <ErrorIcon />}
          {toast.kind === 'success' && <SuccessIcon />}
          {toast.kind === 'info' && <InfoIcon />}
          <span className="toast-text">{toast.text}</span>
          <button type="button" className="toast-close" aria-label="Close" onClick={() => setToast(null)}>
            <CloseIcon />
          </button>
        </div>
      )}
    </ToastContext.Provider>
  )
}

// Icons as inline SVG (Material Design icons), so they work offline in the Android app.
function ErrorIcon() {
  return (
    <svg className="toast-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M11 15h2v2h-2zm0-8h2v6h-2zm.99-5C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8z" />
    </svg>
  )
}

function InfoIcon() {
  return (
    <svg className="toast-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M11 7h2v2h-2zm0 4h2v6h-2zm1-9C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z" />
    </svg>
  )
}

function SuccessIcon() {
  return (
    <svg className="toast-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M16.59 7.58L10 14.17l-3.59-3.58L5 12l5 5 8-8zM12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8z" />
    </svg>
  )
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
    </svg>
  )
}

export default ToastProvider
