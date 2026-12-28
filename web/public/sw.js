/* TransparentDOT service worker: app-shell caching so the dashboard opens fast and
 * keeps its UI available offline.
 *
 * Deliberately NOT cached here:
 *  - data/* (parquet + meta.json): DuckDB reads parquet with HTTP Range requests
 *    and freshness is validated via data/meta.json; stale local copies would lie.
 *  - cross-origin requests (jsDelivr DuckDB bundles): the browser HTTP cache
 *    already handles them and opaque responses are unreliable to validate.
 */
const CACHE = 'tdot-shell-v2'
// Only caches this worker OWNS may be evicted. The stats module keeps its own
// verified cache, `tdot-stats-scope-v1` (useStats.ts), which this worker never
// reads or writes. The previous delete-everything-else rule wiped it on every
// activation, so a user who had cached verified scope files lost them on the
// next deploy and re-downloaded them — and the worker was making that decision
// without knowing what the cache contained.
const OWNED_CACHE_PREFIX = 'tdot-shell-'
const SHELL = ['./', './manifest.webmanifest']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => k.startsWith(OWNED_CACHE_PREFIX) && k !== CACHE)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.includes('/data/')) return

  // Page navigations: network-first. While online, never fall back to the prerendered
  // './' cached at install: after a deploy it references chunk hashes Cloudflare has
  // already removed, producing 404s and broken hydration. Only a genuinely offline
  // client gets the cached shell.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone()
            caches.open(CACHE).then((cache) => cache.put(request, copy))
          }
          return response
        })
        .catch(() => {
          if (self.navigator.onLine === false) {
            return caches.match(request).then((cached) => cached || caches.match('./'))
          }
          return Promise.reject(new Error('offline shell fallback skipped while online'))
        })
    )
    return
  }

  // Hashed build assets and icons: cache-first (immutable content).
  if (url.pathname.includes('/_nuxt/') || url.pathname.includes('/icons/')) {
    event.respondWith(
      caches.match(request).then((cached) => cached || fetch(request).then((response) => {
        const copy = response.clone()
        caches.open(CACHE).then((cache) => cache.put(request, copy))
        return response
      }))
    )
  }
})
