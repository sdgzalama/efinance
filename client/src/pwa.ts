import { useSyncExternalStore } from 'react'

// What makes eFinance a PWA: a website that can be installed like an app. Three parts:
// - public/manifest.webmanifest: the app's name, colours and icons
// - public/sw.js:                opens the app without internet
// - this file:                   starts sw.js and runs "Install app" in the user menu

// Chrome, Edge and Samsung Internet send this event when the app can be installed and isn't yet.
// TypeScript doesn't know it, because Safari and Firefox don't have it.
type InstallEvent = Event & { prompt: () => Promise<unknown> }

let installEvent: InstallEvent | null = null
const listeners = new Set<() => void>() // screens to redraw when installEvent changes

function setInstallEvent(event: InstallEvent | null) {
  installEvent = event
  listeners.forEach((listener) => listener())
}

// Called once by main.tsx, before anything is drawn: the event can arrive very early.
export function startPwa() {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault() // don't pop up by itself; "Install app" in the user menu shows it
    setInstallEvent(event as InstallEvent)
  })
  window.addEventListener('appinstalled', () => setInstallEvent(null))

  // Only in the finished build: during development it would keep showing old code.
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((error: unknown) => {
        console.error('Offline support did not start:', error) // the app itself still works
      })
    })
  }
}

// How this device can install the app:
// 'prompt' = the browser can ask; 'iphone' = only by hand, through Safari's Share button;
// null = already installed, or this browser can't.
type InstallOption = 'prompt' | 'iphone' | null

function getInstallOption(): InstallOption {
  if (installEvent) return 'prompt'
  // iPads call themselves "MacIntel", but no Mac has a touch screen.
  const isApple =
    /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const isInstalled = window.matchMedia('(display-mode: standalone)').matches
  return isApple && !isInstalled ? 'iphone' : null
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// For screens: the option above, redrawing when it changes.
export function useInstallOption(): InstallOption {
  return useSyncExternalStore(subscribe, getInstallOption)
}

// Shows the browser's own "Install eFinance?" question. The event only works once;
// the browser sends a new one if the answer was no.
export function askToInstall() {
  const event = installEvent
  setInstallEvent(null)
  event?.prompt().catch(() => undefined)
}
