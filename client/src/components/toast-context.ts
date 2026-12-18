import { createContext, useContext } from 'react'

export type ToastKind = 'success' | 'error' | 'info'

// What a screen can do with notifications: green success, red error, blue info.
export type ToastApi = {
  success: (text: string) => void
  error: (text: string) => void
  info: (text: string) => void
}

// Shared between <ToastProvider> (which shows the notification) and useToast() (which screens call).
export const ToastContext = createContext<ToastApi | null>(null)

// Use in any screen:  const toast = useToast();  toast.error('...');  toast.success('...');  toast.info('...')
export function useToast(): ToastApi {
  const api = useContext(ToastContext)
  if (!api) {
    throw new Error('useToast() only works inside <ToastProvider>.')
  }
  return api
}
