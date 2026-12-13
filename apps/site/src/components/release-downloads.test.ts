import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import {
  createNightlyDiscovery,
  discoverLatestNightly,
  newestNightly,
  NIGHTLY_FETCH_TIMEOUT_MS,
  NIGHTLY_RELEASES_API,
  type NightlyState,
} from './nightly-discovery'
import { ReleaseDownloads } from './release-downloads'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const release = (tag: string, publishedAt: string, extra: Record<string, unknown> = {}) => ({
  tag_name: tag,
  html_url: `https://github.com/dovocode/dovo-studio/releases/tag/${tag}`,
  published_at: publishedAt,
  draft: false,
  prerelease: true,
  ...extra,
})

it('does not fetch nightly releases on initial Stable render', () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch')
  const html = renderToStaticMarkup(createElement(ReleaseDownloads))
  expect(fetchSpy).not.toHaveBeenCalled()
  expect(html).toContain('Stable')
  expect(html).toContain('Nightly')
  expect(html).toContain('https://github.com/dovocode/dovo-studio/releases/latest')
})

it('filters published nightlies and picks the newest overall and Windows builds', async () => {
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    expect(input).toBe(NIGHTLY_RELEASES_API)
    expect(init?.headers).toEqual({ Accept: 'application/vnd.github+json' })
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    return new Response(
      JSON.stringify([
        release('v0.0.9-nightly.1', '2026-10-01T00:00:00Z', {
          assets: [{ name: 'nightly-mac.yml' }, { name: 'nightly.yml' }],
        }),
        release('v0.0.9-nightly.2', '2026-10-02T00:00:00Z', {
          assets: [{ name: 'nightly-mac.yml' }],
        }),
        release('v0.0.9-nightly.3', '2026-10-03T00:00:00Z', { draft: true }),
        release('v0.0.9-nightly.4', '2026-10-04T00:00:00Z', { html_url: 'https://example.com' }),
        release('v0.0.9', '2026-10-05T00:00:00Z', { prerelease: false }),
        null,
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  })

  const result = await discoverLatestNightly({ fetchImpl: fetchMock })
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(result).toEqual({
    latest: {
      name: '0.0.9-nightly.2',
      url: 'https://github.com/dovocode/dovo-studio/releases/tag/v0.0.9-nightly.2',
      publishedAt: '2026-10-02T00:00:00Z',
      hasWindows: false,
    },
    windows: {
      name: '0.0.9-nightly.1',
      url: 'https://github.com/dovocode/dovo-studio/releases/tag/v0.0.9-nightly.1',
      publishedAt: '2026-10-01T00:00:00Z',
      hasWindows: true,
    },
  })
  expect(newestNightly([])).toBeNull()
})

it('times out and aborts a hung GitHub releases fetch', async () => {
  vi.useFakeTimers()
  let observedSignal: AbortSignal | undefined
  const fetchMock = vi.fn<typeof fetch>(async (_input, init) => {
    observedSignal = init?.signal ?? undefined
    return await new Promise<Response>(() => {})
  })

  const pending = discoverLatestNightly({
    fetchImpl: fetchMock,
    timeoutMs: NIGHTLY_FETCH_TIMEOUT_MS,
  })
  await Promise.all([
    expect(pending).rejects.toThrow(`timed out after ${NIGHTLY_FETCH_TIMEOUT_MS}ms`),
    vi.advanceTimersByTimeAsync(NIGHTLY_FETCH_TIMEOUT_MS),
  ])
  expect(observedSignal?.aborted).toBe(true)
})

it('times out when response body parsing stalls', async () => {
  vi.useFakeTimers()
  let observedSignal: AbortSignal | undefined
  const fetchMock = vi.fn<typeof fetch>(async (_input, init) => {
    observedSignal = init?.signal ?? undefined
    return {
      ok: true,
      status: 200,
      json: () => new Promise<unknown>(() => {}),
    } as Response
  })

  const pending = discoverLatestNightly({ fetchImpl: fetchMock, timeoutMs: 250 })
  await Promise.all([
    expect(pending).rejects.toThrow('timed out after 250ms'),
    vi.advanceTimersByTimeAsync(250),
  ])
  expect(observedSignal?.aborted).toBe(true)
})

it('cancels cleanly when caller aborts before completion or before start', async () => {
  const alreadyAborted = new AbortController()
  alreadyAborted.abort()
  const neverCalled = vi.fn<typeof fetch>()
  await expect(
    discoverLatestNightly({ signal: alreadyAborted.signal, fetchImpl: neverCalled }),
  ).rejects.toThrow('Aborted')
  expect(neverCalled).not.toHaveBeenCalled()

  let innerSignal: AbortSignal | undefined
  const controller = new AbortController()
  const fetchMock = vi.fn<typeof fetch>(async (_input, init) => {
    innerSignal = init?.signal ?? undefined
    return await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(new DOMException('Aborted', 'AbortError')),
      )
    })
  })
  const pending = discoverLatestNightly({
    signal: controller.signal,
    fetchImpl: fetchMock,
    timeoutMs: 60_000,
  })
  controller.abort()
  await expect(pending).rejects.toThrow('Aborted')
  expect(innerSignal?.aborted).toBe(true)
})

it('rejects HTTP error responses and malformed payloads', async () => {
  const rateLimited = vi.fn<typeof fetch>(
    async () => new Response(JSON.stringify({ message: 'rate limit' }), { status: 403 }),
  )
  await expect(discoverLatestNightly({ fetchImpl: rateLimited })).rejects.toThrow('403')

  const malformed = vi.fn<typeof fetch>(
    async () => new Response(JSON.stringify({ not: 'an array' }), { status: 200 }),
  )
  await expect(discoverLatestNightly({ fetchImpl: malformed })).rejects.toThrow(
    'Invalid release response',
  )
})

it('defers discovery until Nightly is selected, caches success, aborts on return to Stable, and retries after timeout', async () => {
  vi.useFakeTimers()
  const states: NightlyState[] = []
  let attempt = 0
  let firstSignal: AbortSignal | undefined
  let secondSignal: AbortSignal | undefined
  const fetchMock = vi.fn<typeof fetch>(async (_input, init) => {
    attempt++
    if (attempt === 1) {
      firstSignal = init?.signal ?? undefined
      return await new Promise<Response>(() => {})
    }
    if (attempt === 2) {
      secondSignal = init?.signal ?? undefined
      return await new Promise<Response>(() => {})
    }
    return new Response(JSON.stringify([release('v0.0.9-nightly.5', '2026-10-05T00:00:00Z')]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  })

  const controller = createNightlyDiscovery({
    onChange: (state) => states.push(state),
    fetchImpl: fetchMock,
    timeoutMs: 500,
  })

  // Staying on Stable triggers no network request.
  controller.setChannel('stable')
  expect(fetchMock).not.toHaveBeenCalled()
  expect(controller.getState()).toEqual({ nightly: null, status: 'idle' })

  // Switching to Nightly starts discovery; returning to Stable aborts it cleanly.
  controller.setChannel('nightly')
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(controller.getState().status).toBe('loading')
  controller.setChannel('stable')
  expect(firstSignal?.aborted).toBe(true)
  expect(controller.getState().status).toBe('idle')

  // Switching to Nightly again times out after 500ms and marks unavailable.
  controller.setChannel('nightly')
  expect(fetchMock).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(500)
  expect(secondSignal?.aborted).toBe(true)
  expect(controller.getState()).toEqual({ nightly: null, status: 'unavailable' })

  // Returning to Stable and selecting Nightly retries and caches the successful release.
  controller.setChannel('stable')
  controller.setChannel('nightly')
  await vi.waitFor(() => expect(controller.getState().status).toBe('ready'))
  expect(fetchMock).toHaveBeenCalledTimes(3)
  expect(controller.getState().nightly?.latest.name).toBe('0.0.9-nightly.5')

  // Subsequent Stable -> Nightly toggles reuse the cached result without re-fetching.
  controller.setChannel('stable')
  controller.setChannel('nightly')
  expect(fetchMock).toHaveBeenCalledTimes(3)
  expect(controller.getState().status).toBe('ready')
  controller.dispose()
})
