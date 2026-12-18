// Empty during development: Vite forwards /api requests to the local server.
// The Android app and production builds set VITE_API_URL to the API's public address.
const API_URL: string = import.meta.env.VITE_API_URL ?? ''

// The sign-in token is kept in the browser's storage (the phone's storage in the Android app),
// so reloading the page or reopening the app keeps you signed in until the token expires (7 days).
const TOKEN_KEY = 'efinance.token'

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function saveToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token)
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY)
}

// App.tsx registers a function here. It runs when the server says the sign-in is no longer valid
// (expired, or signed out on the server), so the app can return to the login page.
let sessionEnded: (() => void) | null = null

export function whenSessionEnds(callback: () => void) {
  sessionEnded = callback
  return () => {
    if (sessionEnded === callback) sessionEnded = null
  }
}

// Turns anything thrown into a sentence the screen can show.
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// Sends a request to the API and returns its JSON answer.
// If anything goes wrong it throws an Error whose message the screen can show to the user.
async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getToken()
  const headers: Record<string, string> = {}
  if (token) headers.Authorization = `Bearer ${token}` // proves who is asking
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  let response: Response
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new Error("Can't reach the server. Check your internet connection.")
  }

  const data = await response.json().catch(() => null)

  // 401 = not signed in (expired, signed out in another tab, or the token is gone):
  // back to the login page. A 401 from the login itself just means a wrong password.
  if (response.status === 401 && path !== '/api/auth/login') {
    clearToken()
    sessionEnded?.()
  }

  if (!response.ok) {
    // The API sends errors as { "error": "message" }.
    throw new Error(data?.error ?? `Something went wrong (error ${response.status}). Please try again.`)
  }
  return data as T
}

// Read data, e.g. the list of borrowers.
export function apiGet<T>(path: string): Promise<T> {
  return request<T>('GET', path)
}

// Create something new, e.g. a borrower, or sign in.
export function apiPost<T>(path: string, body: unknown): Promise<T> {
  return request<T>('POST', path, body)
}

// Change something that exists, e.g. a borrower's details.
export function apiPut<T>(path: string, body: unknown): Promise<T> {
  return request<T>('PUT', path, body)
}

// Delete something.
export function apiDelete<T>(path: string): Promise<T> {
  return request<T>('DELETE', path)
}
