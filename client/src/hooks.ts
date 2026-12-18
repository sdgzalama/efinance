import { useCallback, useEffect, useState, type RefObject } from 'react'
import { apiGet, errorMessage } from './api'
import type { AccountOptions } from './types'

// Hooks: small reusable pieces of screen logic. Any screen can call them.

type Answer<T> = { path: string; version: number; data: T | null; error: string | null }

// Loads data from the API, e.g.  const { data } = useApi<{ borrowers: Borrower[] }>('/api/borrowers')
// - data:    the latest answer. While a new one loads it still holds the previous answer,
//            so screens can keep showing it (faded) instead of jumping to a blank page.
// - error:   the error message if the latest request failed.
// - loading: true while a request is on its way.
// - reload:  asks again (e.g. the refresh button).
// Pass null as the path to wait (e.g. until the branch is known).
export function useApi<T>(path: string | null) {
  const [answer, setAnswer] = useState<Answer<T> | null>(null)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    if (path === null) return
    let active = true // false once this request is outdated, so a late answer is ignored
    apiGet<T>(path).then(
      (data) => {
        if (active) setAnswer({ path, version, data, error: null })
      },
      (error: unknown) => {
        if (active) setAnswer({ path, version, data: null, error: errorMessage(error) })
      },
    )
    return () => {
      active = false
    }
  }, [path, version])

  const reload = useCallback(() => setVersion((current) => current + 1), [])
  const answered = answer !== null && answer.path === path && answer.version === version

  return {
    data: answer?.data ?? null,
    error: answered ? answer.error : null,
    loading: path !== null && !answered,
    reload,
  }
}

// For forms that ask where money comes from or goes to. Gives the choices of a branch, and which
// one is picked: the first (Cash in Hand) until another is chosen. Show it with MoneyAccountField.
export function useMoneyAccount(branchId: number) {
  const { data } = useApi<AccountOptions>(`/api/accounts/options?branchId=${branchId}`)
  const [chosen, setId] = useState('')
  const accounts = data?.money ?? []
  const id = chosen || String(accounts[0]?.id ?? '')
  return { options: data, accounts, id, setId, account: accounts.find((item) => String(item.id) === id) }
}

export type MoneyChoice = ReturnType<typeof useMoneyAccount>

// Returns the value only after it has stopped changing for `delay` milliseconds.
// Used for search boxes, so the server is asked once you pause typing, not on every key.
export function useDebounced<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return settled
}

// The current width of an element in pixels, updated when the screen size changes or the phone rotates.
// Charts use it to draw at the real size, so text stays sharp and readable.
export function useElementWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return width
}
