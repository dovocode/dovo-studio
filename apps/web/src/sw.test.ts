import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vite-plus/test'

const origin = 'https://studio.test'
const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')

function worker(build = 'release-2') {
  const handlers = new Map<string, (event: unknown) => void>()
  const put = vi.fn<(key: string, response: Response) => Promise<void>>(async () => {})
  const match = vi.fn<(key: string) => Promise<Response | undefined>>(async () => undefined)
  const caches = {
    open: vi.fn<(name: string) => Promise<{ put: typeof put; match: typeof match }>>(async () => ({
      put,
      match,
    })),
    keys: async () => [
      'dovo-studio-shell-v1',
      'another-app',
      'dovo-studio-shell-v2',
      'dovo-studio-shell-build-release-1',
      'dovo-studio-shell-build-release-2',
    ],
    delete: vi.fn<(key: string) => Promise<boolean>>(async () => true),
  }
  const self = {
    location: new URL('/sw.js?v=' + build, origin),
    addEventListener: (name: string, callback: (event: unknown) => void) =>
      handlers.set(name, callback),
    skipWaiting: vi.fn<() => Promise<void>>(async () => {}),
    clients: { claim: vi.fn<() => Promise<void>>(async () => {}) },
  }
  const response = (headers: HeadersInit = {}) =>
    Object.defineProperty(new Response('asset', { headers }), 'type', { value: 'basic' })
  const fetch = vi.fn<(url: string | Request, options?: RequestInit) => Promise<Response>>(
    async () => response(),
  )
  runInNewContext(source, { self, caches, fetch, Response, URL, URLSearchParams, Request })
  function dispatch(type: string, fields: Record<string, unknown> = {}) {
    const waitUntil = vi.fn<(_: Promise<unknown>) => void>()
    const respondWith = vi.fn<(_: Promise<Response>) => void>()
    handlers.get(type)!({ ...fields, waitUntil, respondWith })
    return {
      response: respondWith.mock.calls[0]?.[0],
      work: waitUntil.mock.calls.map(([promise]) => promise),
    }
  }
  const request = (path: string, init: RequestInit = {}) =>
    dispatch('fetch', {
      request: {
        method: 'GET',
        url: new URL(path, origin).href,
        credentials: 'same-origin',
        ...init,
        headers: new Headers(init.headers),
      },
    })
  return { dispatch, request, caches, fetch, put, match, self, response }
}

it('waits for activation, deletes only older Studio shell caches and precaches anonymously', async () => {
  const w = worker()
  const message = w.dispatch('message', { data: { type: 'SKIP_WAITING' } })
  expect(message.work).toHaveLength(1)
  await Promise.all(message.work)
  expect(w.self.skipWaiting).toHaveBeenCalledOnce()
  await Promise.all(w.dispatch('activate').work)
  expect(w.caches.delete.mock.calls).toEqual([
    ['dovo-studio-shell-v1'],
    ['dovo-studio-shell-v2'],
    ['dovo-studio-shell-build-release-1'],
  ])
  expect(w.self.clients.claim).toHaveBeenCalledOnce()
  await Promise.all(w.dispatch('install').work)
  expect(w.put).toHaveBeenCalledTimes(3)
  expect(w.caches.open).toHaveBeenCalledWith('dovo-studio-shell-build-release-2')
  const next = worker('release-3')
  await Promise.all(next.dispatch('install').work)
  expect(next.caches.open).toHaveBeenCalledWith('dovo-studio-shell-build-release-3')
  expect(next.put).toHaveBeenCalledWith('/', expect.any(Response))
  expect(next.fetch).toHaveBeenCalledWith('/', expect.objectContaining({ cache: 'reload' }))
  for (const [, options] of w.fetch.mock.calls) expect(options?.credentials).toBe('omit')
})

const asset = '/assets/main-1234abcd.js'
it('bypasses writes, runtime traffic, private routes and requests with credentials', () => {
  const w = worker()
  for (const path of [
    'http://192.168.1.2/icon.png',
    'https://runtime.test' + asset,
    '/api/file.png',
    '/api',
    '/ws/socket',
    '/health',
    '/account/export.js',
    '/assets/private',
    asset + '?token=fake',
  ]) {
    expect(w.request(path).response).toBeUndefined()
    expect(w.request(path, { mode: 'navigate' }).response).toBeUndefined()
  }
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    expect(w.request(asset, { method }).response).toBeUndefined()
  }
  expect(w.request(asset, { headers: { Authorization: 'Bearer test' } }).response).toBeUndefined()
  expect(w.request(asset, { cache: 'no-store' }).response).toBeUndefined()
  expect(w.request(asset, { headers: { Range: 'bytes=0-10' } }).response).toBeUndefined()
  expect(w.request(asset, { credentials: 'include' }).response).toBeUndefined()
  expect(w.fetch).not.toHaveBeenCalled()
  expect(w.caches.open).not.toHaveBeenCalled()
})

it('keeps cache writes alive for public assets only, even when a cached copy is served', async () => {
  const w = worker()
  const cached = w.response()
  w.match.mockResolvedValue(cached)
  const event = w.request(asset)
  expect(await event.response).toBe(cached)
  expect(event.work).toHaveLength(1)
  await Promise.all(event.work)
  expect(w.put).toHaveBeenCalledOnce()
  expect(w.fetch).toHaveBeenCalledWith(
    origin + asset,
    expect.objectContaining({ credentials: 'omit', redirect: 'error' }),
  )
  const privateHeaders: HeadersInit[] = [
    { 'Cache-Control': 'private, max-age=60' },
    { 'Cache-Control': 'no-store' },
    { Vary: 'Cookie' },
  ]
  for (const headers of privateHeaders) {
    w.fetch.mockResolvedValueOnce(w.response(headers))
    await Promise.all(w.request(asset).work)
  }
  expect(w.put).toHaveBeenCalledOnce()
})

it('returns the original request on a cache miss and never caches the signed-in response', async () => {
  const w = worker()
  const request = new Request(origin + asset, { credentials: 'same-origin' })
  const signedIn = w.response()
  w.fetch.mockImplementation(async (input) =>
    input === request ? signedIn : new Response('Sign in', { status: 401 }),
  )
  const event = w.dispatch('fetch', { request })
  expect(await event.response).toBe(signedIn)
  await Promise.all(event.work)
  expect(w.fetch).toHaveBeenCalledWith(request)
  expect(w.put).not.toHaveBeenCalled()
})

it('never saves a deep-link navigation as the shell and falls back to the public root offline', async () => {
  const w = worker()
  const request = () => w.request('/?settings=appearance', { mode: 'navigate' })
  const online = request()
  expect(await online.response).toBeInstanceOf(Response)
  await Promise.all(online.work)
  expect(w.put).not.toHaveBeenCalled()
  w.fetch.mockRejectedValueOnce(new Error('offline'))
  const shell = w.response()
  w.match.mockResolvedValueOnce(shell)
  expect(await request().response).toBe(shell)
  expect(w.match).toHaveBeenCalledWith('/')
})

it('declares the actual PNG dimensions in the install manifest', () => {
  const png = readFileSync(new URL('../public/icon.png', import.meta.url))
  const manifest = JSON.parse(
    readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'),
  )
  expect(manifest.icons).toContainEqual(
    expect.objectContaining({
      src: '/icon.png',
      sizes: `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`,
    }),
  )
})
