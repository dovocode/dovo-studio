import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { clearCurrencyRateCache, convertCurrency, CurrencyRateError } from './launcher-rates.js'

const FIXED_NOW = new Date('2026-12-14T12:00:00.000Z')

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  const headers = new Headers(init?.headers)
  if (!headers.has('content-type')) {
    headers.set('content-type', 'application/json; charset=utf-8')
  }
  return new Response(JSON.stringify(body), {
    status: 200,
    ...init,
    headers,
  })
}

async function catchRateError(promise: Promise<unknown>): Promise<CurrencyRateError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  )
  if (!(error instanceof CurrencyRateError)) {
    throw new Error(`Expected CurrencyRateError, received ${String(error)}`)
  }
  return error
}

describe('launcher-rates', () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(FIXED_NOW)
    clearCurrencyRateCache()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    clearCurrencyRateCache()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('fetches live ECB rates from the fixed Frankfurter v2 HTTPS endpoint with sanitized request options', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse([{ date: '2026-12-11', base: 'EUR', quote: 'USD', rate: 1.082 }]),
    )

    const result = await convertCurrency(' eur ', 'usd')

    expect(result).toEqual({
      rate: 1.082,
      date: '2026-12-11',
      source: 'ECB (api.frankfurter.dev)',
      stale: false,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const [requestUrl, requestInit] = fetchMock.mock.calls[0]!
    expect(requestUrl).toBeInstanceOf(URL)
    expect((requestUrl as URL).href).toBe(
      'https://api.frankfurter.dev/v2/rates?base=EUR&quotes=USD&providers=ecb',
    )
    expect(requestInit).toMatchObject({
      method: 'GET',
      headers: { Accept: 'application/json' },
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
    })
    expect(requestInit?.signal).toBeInstanceOf(AbortSignal)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('returns an immediate local identity rate for identical valid ISO currency codes without network calls', async () => {
    const result = await convertCurrency('eur', 'EUR')

    expect(result).toEqual({
      rate: 1,
      date: '2026-12-14',
      source: 'local',
      stale: false,
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('validates currency codes strictly before making any network request', async () => {
    const invalidPairs: Array<[unknown, unknown]> = [
      ['', 'USD'],
      ['EU', 'USD'],
      ['EURO', 'USD'],
      ['123', 'USD'],
      ['USD&providers=other', 'EUR'],
      ['../EUR', 'USD'],
      ['FOO', 'USD'],
      ['EUR', 'XXX'],
      ['FOO', 'FOO'],
      [null, 'USD'],
      ['EUR', undefined],
    ]

    for (const [from, to] of invalidPairs) {
      const error = await catchRateError(convertCurrency(from as string, to as string))
      expect(error.code).toBe('invalid-currency')
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('maps 404, 422, and empty rate arrays to unsupported-currency without serving stale cache', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse([{ date: '2026-12-11', base: 'EUR', quote: 'AED', rate: 3.97 }]),
    )
    await convertCurrency('EUR', 'AED')
    vi.advanceTimersByTime(15 * 60 * 1000)

    fetchMock.mockResolvedValueOnce(new Response('Not found', { status: 404 }))
    expect((await catchRateError(convertCurrency('EUR', 'AED'))).code).toBe('unsupported-currency')

    fetchMock.mockResolvedValueOnce(new Response('Unprocessable', { status: 422 }))
    expect((await catchRateError(convertCurrency('EUR', 'SAR'))).code).toBe('unsupported-currency')

    fetchMock.mockResolvedValueOnce(jsonResponse([]))
    expect((await catchRateError(convertCurrency('EUR', 'TWD'))).code).toBe('unsupported-currency')
  })

  it('rejects malformed payloads, mismatched codes, invalid rates, invalid dates, and non-JSON responses', async () => {
    const badResponses: Response[] = [
      new Response('<html>captive portal</html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
      new Response('{not-json', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
      jsonResponse({ date: '2026-12-11', base: 'EUR', quote: 'USD', rate: 1.082 }),
      jsonResponse([{ date: '2026-12-11', base: 'GBP', quote: 'USD', rate: 1.25 }]),
      jsonResponse([
        { date: '2026-12-11', base: 'EUR', quote: 'USD', rate: 1.082 },
        { date: '2026-12-11', base: 'EUR', quote: 'USD', rate: 1.083 },
      ]),
      jsonResponse([{ date: '2026-12-11', base: 'EUR', quote: 'USD', rate: 0 }]),
      jsonResponse([{ date: '2026-12-11', base: 'EUR', quote: 'USD', rate: -1.08 }]),
      jsonResponse([{ date: '2026-12-11', base: 'EUR', quote: 'USD', rate: '1.082' }]),
      jsonResponse([{ date: '2026-02-30', base: 'EUR', quote: 'USD', rate: 1.082 }]),
      jsonResponse([{ date: '2026-13-01', base: 'EUR', quote: 'USD', rate: 1.082 }]),
      jsonResponse([{ date: '1998-12-31', base: 'EUR', quote: 'USD', rate: 1.082 }]),
      jsonResponse([{ date: '2026-12-20', base: 'EUR', quote: 'USD', rate: 1.082 }]),
      jsonResponse([{ date: 'not-a-date', base: 'EUR', quote: 'USD', rate: 1.082 }]),
    ]

    for (const response of badResponses) {
      fetchMock.mockResolvedValueOnce(response)
      expect((await catchRateError(convertCurrency('EUR', 'USD'))).code).toBe('invalid-response')
    }
  })

  it('accepts a rate date slightly ahead of UTC within timezone skew tolerance', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse([{ date: '2026-12-15', base: 'EUR', quote: 'USD', rate: 1.085 }]),
    )

    const result = await convertCurrency('EUR', 'USD')
    expect(result.date).toBe('2026-12-15')
    expect(result.rate).toBe(1.085)
  })

  it('rejects responses that exceed the 16 KB byte limit via header or streamed body', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response('[]', {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'content-length': '20000',
        },
      }),
    )
    expect((await catchRateError(convertCurrency('EUR', 'USD'))).code).toBe('invalid-response')

    const oversizedPayload = ' '.repeat(17_000)
    fetchMock.mockResolvedValueOnce(
      new Response(oversizedPayload, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    expect((await catchRateError(convertCurrency('EUR', 'USD'))).code).toBe('invalid-response')
  })

  it('aborts and fails with timeout when the request exceeds 5 seconds', async () => {
    fetchMock.mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'))
          })
        }),
    )

    const pending = catchRateError(convertCurrency('EUR', 'USD'))
    await vi.advanceTimersByTimeAsync(5_000)
    const error = await pending
    expect(error.code).toBe('timeout')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('caches fresh rates for 15 minutes, isolates caller mutations, and deduplicates concurrent requests', async () => {
    let resolveFetch!: (response: Response) => void
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve
        }),
    )

    const firstPromise = convertCurrency('EUR', 'USD')
    const secondPromise = convertCurrency('eur', 'usd')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    resolveFetch(jsonResponse([{ date: '2026-12-11', base: 'EUR', quote: 'USD', rate: 1.082 }]))

    const [first, second] = await Promise.all([firstPromise, secondPromise])
    expect(first).toEqual({
      rate: 1.082,
      date: '2026-12-11',
      source: 'ECB (api.frankfurter.dev)',
      stale: false,
    })
    expect(second).toEqual(first)
    expect(second).not.toBe(first)

    // Mutating the returned object does not corrupt the cache.
    first.rate = 999
    vi.advanceTimersByTime(14 * 60 * 1000)

    const cached = await convertCurrency('EUR', 'USD')
    expect(cached.rate).toBe(1.082)
    expect(cached.stale).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('refreshes after TTL and falls back to stale cache on transient errors until stale max age expires', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse([{ date: '2026-12-11', base: 'EUR', quote: 'USD', rate: 1.082 }]),
    )
    const initial = await convertCurrency('EUR', 'USD')
    expect(initial.stale).toBe(false)

    // After 15 minutes, transient network failure serves stale cached rate.
    vi.advanceTimersByTime(15 * 60 * 1000)
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
    const staleNetwork = await convertCurrency('EUR', 'USD')
    expect(staleNetwork).toEqual({
      rate: 1.082,
      date: '2026-12-11',
      source: 'ECB (api.frankfurter.dev)',
      stale: true,
    })

    // HTTP 503 also falls back to stale cached rate.
    fetchMock.mockResolvedValueOnce(new Response('Service Unavailable', { status: 503 }))
    const stale503 = await convertCurrency('EUR', 'USD')
    expect(stale503.stale).toBe(true)
    expect(stale503.rate).toBe(1.082)

    // Timeout also falls back to stale cached rate.
    fetchMock.mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'))
          })
        }),
    )
    const staleTimeoutPromise = convertCurrency('EUR', 'USD')
    await vi.advanceTimersByTimeAsync(5_000)
    const staleTimeout = await staleTimeoutPromise
    expect(staleTimeout.stale).toBe(true)
    expect(staleTimeout.rate).toBe(1.082)

    // Captive-portal / invalid JSON refresh also falls back to stale cached rate.
    fetchMock.mockResolvedValueOnce(
      new Response('<html>portal</html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    )
    const staleInvalid = await convertCurrency('EUR', 'USD')
    expect(staleInvalid.stale).toBe(true)
    expect(staleInvalid.rate).toBe(1.082)

    // Once the upstream recovers, returns fresh data with stale: false.
    fetchMock.mockResolvedValueOnce(
      jsonResponse([{ date: '2026-12-14', base: 'EUR', quote: 'USD', rate: 1.09 }]),
    )
    const refreshed = await convertCurrency('EUR', 'USD')
    expect(refreshed).toEqual({
      rate: 1.09,
      date: '2026-12-14',
      source: 'ECB (api.frankfurter.dev)',
      stale: false,
    })

    // After > 7 days without a successful refresh, stale cache is evicted and the error propagates.
    vi.advanceTimersByTime(7 * 24 * 60 * 60 * 1000 + 1)
    fetchMock.mockRejectedValueOnce(new TypeError('offline'))
    expect((await catchRateError(convertCurrency('EUR', 'USD'))).code).toBe('network')
  })

  it('does not serve stale cache when the clock jumps backwards or when clearCurrencyRateCache is called mid-flight', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse([{ date: '2026-12-11', base: 'EUR', quote: 'USD', rate: 1.082 }]),
    )
    await convertCurrency('EUR', 'USD')

    // System clock jumps backwards by 1 minute -> must re-fetch rather than trusting future timestamp.
    vi.setSystemTime(new Date(FIXED_NOW.getTime() - 60_000))
    fetchMock.mockResolvedValueOnce(
      jsonResponse([{ date: '2026-12-11', base: 'EUR', quote: 'USD', rate: 1.084 }]),
    )
    const refetched = await convertCurrency('EUR', 'USD')
    expect(refetched.rate).toBe(1.084)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    // Clearing cache while a request is in flight prevents stale repopulation.
    clearCurrencyRateCache()
    let resolveInFlight!: (response: Response) => void
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveInFlight = resolve
        }),
    )
    const pending = convertCurrency('EUR', 'GBP')
    clearCurrencyRateCache()
    resolveInFlight(jsonResponse([{ date: '2026-12-11', base: 'EUR', quote: 'GBP', rate: 0.85 }]))
    expect((await pending).rate).toBe(0.85)

    // Subsequent request must hit fetch again because cache was cleared before resolution.
    fetchMock.mockResolvedValueOnce(
      jsonResponse([{ date: '2026-12-11', base: 'EUR', quote: 'GBP', rate: 0.86 }]),
    )
    const next = await convertCurrency('EUR', 'GBP')
    expect(next.rate).toBe(0.86)
  })

  it('evicts the least-recently-used pair when the cache exceeds 128 entries', async () => {
    const codes = Intl.supportedValuesOf('currency')
      .filter((code) => code !== 'EUR')
      .slice(0, 129)
    expect(codes).toHaveLength(129)

    fetchMock.mockImplementation(async (input) => {
      const url = input as URL
      const base = url.searchParams.get('base') ?? 'EUR'
      const quote = url.searchParams.get('quotes') ?? 'USD'
      return jsonResponse([{ date: '2026-12-11', base, quote, rate: 1.25 }])
    })

    for (const quote of codes) {
      await convertCurrency('EUR', quote)
    }
    expect(fetchMock).toHaveBeenCalledTimes(129)

    // The 129th entry is cached; the 1st entry was evicted.
    await convertCurrency('EUR', codes[128]!)
    expect(fetchMock).toHaveBeenCalledTimes(129)

    await convertCurrency('EUR', codes[0]!)
    expect(fetchMock).toHaveBeenCalledTimes(130)
  })
})
