// The "service worker": a small script the browser keeps running beside the app. Every time the
// app asks for a file, it passes through here first. Its one job: open the app without internet.
//
// What it keeps on the phone: the page itself and the files in assets/ (code, styles, pictures).
// What it never touches: /api, so no borrower, loan or sign-in is ever saved by this script.
//
// New versions need nothing here: with internet, the page always comes from the server, and
// when it has changed, the saved copy is replaced.

const CACHE = 'efinance-app-v1'
const HOME = self.registration.scope // the app's address, e.g. https://example.com/
const ASSETS = `${HOME}assets/`
const SLOW_MS = 4000 // with a very weak signal, stop waiting and open the saved copy

// First visit: save the app straight away.
self.addEventListener('install', (event) => {
  self.skipWaiting() // start now instead of waiting until every tab is closed
  event.waitUntil(fetch(HOME, { cache: 'no-cache' }).then(saveApp))
})

// Starting up: remove what an older version of this script saved, and take over open tabs.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      const old = names.filter((name) => name.startsWith('efinance-') && name !== CACHE)
      await Promise.all(old.map((name) => caches.delete(name)))
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const address = request.url.split(/[?#]/)[0]

  if (request.mode === 'navigate' && (address === HOME || address === `${HOME}index.html`)) {
    const network = fetch(request, { cache: 'no-cache' }) // no-cache: ask the server if it changed
    const copy = network.then((response) => response.clone())
    event.waitUntil(copy.then(saveApp).catch(() => {})) // offline: keep the copy we have
    event.respondWith(openPage(network))
  } else if (address.startsWith(ASSETS)) {
    event.respondWith(openAsset(request))
  }
  // Anything else (the API above all) goes to the internet as if this script didn't exist.
})

// The page: from the server if it answers well and in time, otherwise the saved copy.
async function openPage(network) {
  const cache = await caches.open(CACHE)
  const saved = await cache.match(HOME)
  if (!saved) return network
  const answer = network.then((response) => (response.ok ? response : saved))
  const tooSlow = new Promise((resolve) => setTimeout(resolve, SLOW_MS, saved))
  return Promise.race([answer, tooSlow]).catch(() => saved)
}

// Code, styles and pictures: the saved copy first. That is safe because Vite puts a code in each
// file name (index-CPIHn7Qk.js): a changed file gets a new name, so a saved one is never outdated.
async function openAsset(request) {
  const cache = await caches.open(CACHE)
  const saved = await cache.match(request, { ignoreVary: true })
  if (saved) return saved

  const response = await fetch(request)
  // Some servers answer a missing file with a web page; never save that as code or a picture.
  const isPage = (response.headers.get('Content-Type') ?? '').includes('text/html')
  if (response.status === 200 && !isPage) {
    await cache.put(request, response.clone()).catch(() => {}) // phone full: carry on unsaved
  }
  return response
}

// Saves the page with the code and style files it names, and removes the previous version's files.
async function saveApp(response) {
  if (!response.ok) return
  const html = await response.text()
  const files = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
    .map(([, link]) => new URL(link, HOME).href)
    .filter((address) => address.startsWith(ASSETS))
  if (files.length === 0) return // not our page, e.g. a hotel Wi-Fi's sign-in page

  const cache = await caches.open(CACHE)
  const saved = await cache.match(HOME)
  if (saved && (await saved.text()) === html) return // same version as before

  // Files first, page last: if the connection drops halfway, the old version still works.
  await cache.addAll(files)
  await cache.put(HOME, new Response(html, { headers: response.headers }))
  for (const request of await cache.keys()) {
    if (request.url !== HOME && !files.includes(request.url)) await cache.delete(request)
  }
}
