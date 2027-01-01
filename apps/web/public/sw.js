const build = new URLSearchParams(self.location.search).get('v') || 'dev'
const CACHE_NAME = 'dovo-studio-shell-build-' + encodeURIComponent(build)
const SHELL_URLS = ['/', '/manifest.webmanifest', '/icon.png']
// Match the fingerprinted build assets served by serve.mjs.
const BUILD_ASSET = /^\/assets\/[^/]+-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/i

function cached(url) {
  return caches
    .open(CACHE_NAME)
    .then((cache) => cache.match(url))
    .catch(() => undefined)
}

// Fetch a public copy without forwarding the caller's cookies, headers or query.
function refresh(event, url) {
  event.waitUntil(
    fetch(url, {
      credentials: 'omit',
      redirect: 'error',
      cache: url === '/' ? 'reload' : 'default',
    })
      .then((response) => {
        if (
          response.status !== 200 ||
          response.type !== 'basic' ||
          response.redirected ||
          /\b(private|no-store|no-cache)\b/i.test(response.headers.get('Cache-Control') ?? '') ||
          /\*|cookie|authorization/i.test(response.headers.get('Vary') ?? '')
        )
          return
        return caches.open(CACHE_NAME).then((cache) => cache.put(url, response))
      })
      .catch(() => undefined),
  )
}

self.addEventListener('install', (event) => {
  for (const url of SHELL_URLS) refresh(event, url)
})

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) => /^dovo-studio-shell-(?:v\d+|build-.+)$/.test(key) && key !== CACHE_NAME,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (
    request.method !== 'GET' ||
    request.cache === 'no-store' ||
    request.headers.has('Authorization') ||
    request.headers.has('Range')
  )
    return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  if (request.mode === 'navigate') {
    // A deep link may contain private state. Only the anonymous root can be an offline fallback.
    if (url.pathname === '/') {
      event.respondWith(fetch(request).catch(async () => (await cached('/')) ?? Response.error()))
    }
    return
  }

  if (request.credentials === 'include' || url.search || url.pathname === '/') return
  if (!SHELL_URLS.includes(url.pathname) && !BUILD_ASSET.test(url.pathname)) return

  refresh(event, url.href)
  event.respondWith(cached(url.href).then((hit) => hit ?? fetch(request)))
})
