import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const RATES_ENDPOINT = 'https://api.frankfurter.dev/v2/rates'
const RATES_ORIGIN = 'https://api.frankfurter.dev'
const RATE_PROVIDER = 'ecb'
const RATE_SOURCE = 'ECB (api.frankfurter.dev)'
const LOCAL_SOURCE = 'local'

const REQUEST_TIMEOUT_MS = 5_000
const FRESH_TTL_MS = 15 * 60 * 1000
const STALE_FALLBACK_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
const MAX_CACHE_ENTRIES = 128
const MAX_RESPONSE_BYTES = 16_384
const MIN_RATE_YEAR = 1999
const MAX_FUTURE_DATE_SKEW_MS = 48 * 60 * 60 * 1000

const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const ISO_CURRENCY_CODES: ReadonlySet<string> = new Set(Intl.supportedValuesOf('currency'))

export interface CurrencyRateResult {
  rate: number
  date: string
  source: string
  stale: boolean
}

export type CurrencyRateErrorCode =
  | 'invalid-currency'
  | 'unsupported-currency'
  | 'timeout'
  | 'network'
  | 'invalid-response'

export class CurrencyRateError extends Error {
  readonly code: CurrencyRateErrorCode

  constructor(code: CurrencyRateErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'CurrencyRateError'
    this.code = code
  }
}

interface CachedRate {
  readonly rate: number
  readonly date: string
  readonly source: string
  readonly fetchedAt: number
}

export interface CachedCurrencyRateMetadata {
  rate: number
  date: string
  source: string
  fetchedAt: number
  cachedDate: string
  stale: boolean
}

const rateCache = new Map<string, CachedRate>()
const inFlightRequests = new Map<string, Promise<CurrencyRateResult>>()
let cacheEpoch = 0
let cacheFilePath: string | null = null
let cacheHydratedPath: string | null = null

export function configureCurrencyRateCacheFile(filePath: string | null): void {
  cacheFilePath = filePath
  cacheHydratedPath = null
}

function hydrateRateCacheFromDisk(): void {
  if (!cacheFilePath || cacheHydratedPath === cacheFilePath) return
  cacheHydratedPath = cacheFilePath
  try {
    const raw = readFileSync(cacheFilePath, 'utf8')
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
    const entries = (parsed as { entries?: unknown }).entries
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return
    const nowMs = Date.now()
    for (const [key, value] of Object.entries(entries as Record<string, unknown>)) {
      if (!/^[A-Z]{3}:[A-Z]{3}$/.test(key) || !value || typeof value !== 'object') continue
      const record = value as Record<string, unknown>
      if (
        typeof record.rate === 'number' &&
        Number.isFinite(record.rate) &&
        record.rate > 0 &&
        typeof record.date === 'string' &&
        typeof record.source === 'string' &&
        typeof record.fetchedAt === 'number' &&
        Number.isFinite(record.fetchedAt) &&
        nowMs - record.fetchedAt >= 0 &&
        nowMs - record.fetchedAt <= STALE_FALLBACK_MAX_AGE_MS
      ) {
        rateCache.set(key, {
          rate: record.rate,
          date: record.date,
          source: record.source,
          fetchedAt: record.fetchedAt,
        })
      }
    }
  } catch {
    // Missing or unreadable cache file starts empty.
  }
}

function persistRateCacheToDisk(): void {
  if (!cacheFilePath) return
  try {
    mkdirSync(dirname(cacheFilePath), { recursive: true })
    const entries: Record<string, CachedRate> = {}
    for (const [key, entry] of rateCache.entries()) {
      entries[key] = entry
    }
    writeFileSync(
      `${cacheFilePath}.${process.pid}.tmp`,
      JSON.stringify({ version: 1, entries }),
      'utf8',
    )
    renameSync(`${cacheFilePath}.${process.pid}.tmp`, cacheFilePath)
  } catch {
    // Ignore disk write failures; in-memory cache remains active.
  }
}

export function getCachedCurrencyRateMetadata(
  from: string,
  to: string,
  nowMs = Date.now(),
): CachedCurrencyRateMetadata | undefined {
  hydrateRateCacheFromDisk()
  try {
    const key = `${normalizeCurrencyCode(from, 'source')}:${normalizeCurrencyCode(to, 'target')}`
    const cached = rateCache.get(key)
    if (!cached) return undefined
    const ageMs = nowMs - cached.fetchedAt
    if (ageMs < 0 || ageMs > STALE_FALLBACK_MAX_AGE_MS) return undefined
    return {
      rate: cached.rate,
      date: cached.date,
      source: cached.source,
      fetchedAt: cached.fetchedAt,
      cachedDate: formatUtcIsoDate(cached.fetchedAt),
      stale: ageMs >= FRESH_TTL_MS,
    }
  } catch {
    return undefined
  }
}

function formatUtcIsoDate(timestampMs: number): string {
  return new Date(timestampMs).toISOString().slice(0, 10)
}

function normalizeCurrencyCode(raw: string, label: 'source' | 'target'): string {
  if (typeof raw !== 'string') {
    throw new CurrencyRateError('invalid-currency', `Invalid ${label} currency code.`)
  }
  const normalized = raw.trim().toUpperCase()
  if (!CURRENCY_CODE_PATTERN.test(normalized) || !ISO_CURRENCY_CODES.has(normalized)) {
    throw new CurrencyRateError('invalid-currency', `Invalid ${label} currency code.`)
  }
  return normalized
}

function isValidRateDate(value: unknown, nowMs: number): value is string {
  if (typeof value !== 'string') return false
  const match = ISO_DATE_PATTERN.exec(value)
  if (!match) return false

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year < MIN_RATE_YEAR || month < 1 || month > 12 || day < 1 || day > 31) {
    return false
  }

  const utcMs = Date.UTC(year, month - 1, day)
  const parsed = new Date(utcMs)
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return false
  }

  return utcMs <= nowMs + MAX_FUTURE_DATE_SKEW_MS
}

function buildRatesUrl(from: string, to: string): URL {
  const url = new URL(RATES_ENDPOINT)
  url.searchParams.set('base', from)
  url.searchParams.set('quotes', to)
  url.searchParams.set('providers', RATE_PROVIDER)
  if (url.protocol !== 'https:' || url.origin !== RATES_ORIGIN) {
    throw new CurrencyRateError('invalid-response', 'Unexpected exchange-rate endpoint origin.')
  }
  return url
}

function parseRateResponse(
  payload: unknown,
  from: string,
  to: string,
  nowMs: number,
): { rate: number; date: string } {
  if (!Array.isArray(payload)) {
    throw new CurrencyRateError('invalid-response', 'Exchange-rate service returned invalid data.')
  }
  if (payload.length === 0) {
    throw new CurrencyRateError(
      'unsupported-currency',
      `ECB exchange rate is unavailable for ${from} to ${to}.`,
    )
  }

  const matches: Array<{ rate: number; date: string }> = []
  for (const item of payload) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new CurrencyRateError('invalid-response', 'Exchange-rate entry is malformed.')
    }
    const record = item as Record<string, unknown>
    if (record.base !== from || record.quote !== to) {
      continue
    }
    if (typeof record.rate !== 'number' || !Number.isFinite(record.rate) || record.rate <= 0) {
      throw new CurrencyRateError('invalid-response', 'Exchange-rate value is invalid.')
    }
    if (!isValidRateDate(record.date, nowMs)) {
      throw new CurrencyRateError('invalid-response', 'Exchange-rate date is invalid.')
    }
    matches.push({ rate: record.rate, date: record.date })
  }

  if (matches.length !== 1) {
    throw new CurrencyRateError(
      'invalid-response',
      `Exchange-rate response did not contain a unique ${from} to ${to} rate.`,
    )
  }

  return matches[0]!
}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  } catch {
    // Ignore stream cancellation failures during error cleanup.
  }
}

async function readResponseTextBounded(response: Response, maxBytes: number): Promise<string> {
  const declaredLength = response.headers.get('content-length')
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength)
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      await cancelBody(response)
      throw new CurrencyRateError('invalid-response', 'Exchange-rate response exceeded size limit.')
    }
  }

  if (!response.body) {
    const text = await response.text()
    if (new TextEncoder().encode(text).byteLength > maxBytes) {
      throw new CurrencyRateError('invalid-response', 'Exchange-rate response exceeded size limit.')
    }
    return text
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new CurrencyRateError(
          'invalid-response',
          'Exchange-rate response exceeded size limit.',
        )
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const combined = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(combined)
  } catch (error) {
    throw new CurrencyRateError('invalid-response', 'Exchange-rate response was not valid UTF-8.', {
      cause: error,
    })
  }
}

async function fetchLiveRate(from: string, to: string): Promise<{ rate: number; date: string }> {
  const url = buildRatesUrl(from, to)
  const controller = new AbortController()
  let timedOut = false
  const timeoutError = new CurrencyRateError(
    'timeout',
    `Exchange-rate request timed out after ${REQUEST_TIMEOUT_MS} ms.`,
  )
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(timeoutError)
  }, REQUEST_TIMEOUT_MS)
  timer.unref?.()

  try {
    let response: Response
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        signal: controller.signal,
      })
    } catch (error) {
      if (timedOut) throw timeoutError
      throw new CurrencyRateError('network', 'Could not reach the exchange-rate service.', {
        cause: error,
      })
    }

    if (response.status === 404 || response.status === 422) {
      await cancelBody(response)
      throw new CurrencyRateError(
        'unsupported-currency',
        `ECB exchange rate is unavailable for ${from} to ${to}.`,
      )
    }

    if (!response.ok) {
      await cancelBody(response)
      throw new CurrencyRateError(
        'network',
        `Exchange-rate service returned HTTP ${response.status}.`,
      )
    }

    const contentType = response.headers.get('content-type')
    if (contentType !== null && !contentType.toLowerCase().includes('application/json')) {
      await cancelBody(response)
      throw new CurrencyRateError(
        'invalid-response',
        'Exchange-rate service returned a non-JSON response.',
      )
    }

    let text: string
    try {
      text = await readResponseTextBounded(response, MAX_RESPONSE_BYTES)
    } catch (error) {
      if (timedOut) throw timeoutError
      if (error instanceof CurrencyRateError) throw error
      throw new CurrencyRateError('network', 'Failed to read exchange-rate response.', {
        cause: error,
      })
    }

    let payload: unknown
    try {
      payload = JSON.parse(text)
    } catch (error) {
      throw new CurrencyRateError(
        'invalid-response',
        'Exchange-rate response was not valid JSON.',
        {
          cause: error,
        },
      )
    }

    return parseRateResponse(payload, from, to, Date.now())
  } finally {
    clearTimeout(timer)
  }
}

function rememberRate(key: string, entry: CachedRate): void {
  rateCache.delete(key)
  rateCache.set(key, entry)
  if (rateCache.size > MAX_CACHE_ENTRIES) {
    const oldest = rateCache.keys().next().value
    if (oldest !== undefined) {
      rateCache.delete(oldest)
    }
  }
  persistRateCacheToDisk()
}

function cloneResult(result: CurrencyRateResult): CurrencyRateResult {
  return {
    rate: result.rate,
    date: result.date,
    source: result.source,
    stale: result.stale,
  }
}

export function clearCurrencyRateCache(): void {
  cacheEpoch += 1
  rateCache.clear()
  inFlightRequests.clear()
  cacheHydratedPath = null
  if (cacheFilePath) {
    try {
      rmSync(cacheFilePath, { force: true })
    } catch {
      // Ignore cleanup errors.
    }
  }
}

export async function convertCurrency(from: string, to: string): Promise<CurrencyRateResult> {
  hydrateRateCacheFromDisk()
  const normalizedFrom = normalizeCurrencyCode(from, 'source')
  const normalizedTo = normalizeCurrencyCode(to, 'target')

  if (normalizedFrom === normalizedTo) {
    return {
      rate: 1,
      date: formatUtcIsoDate(Date.now()),
      source: LOCAL_SOURCE,
      stale: false,
    }
  }

  const key = `${normalizedFrom}:${normalizedTo}`
  const nowMs = Date.now()
  const cached = rateCache.get(key)
  if (cached) {
    const ageMs = nowMs - cached.fetchedAt
    if (ageMs >= 0 && ageMs < FRESH_TTL_MS) {
      rememberRate(key, cached)
      return {
        rate: cached.rate,
        date: cached.date,
        source: cached.source,
        stale: false,
      }
    }
  }

  const existing = inFlightRequests.get(key)
  if (existing) {
    return cloneResult(await existing)
  }

  const epoch = cacheEpoch
  const request = (async (): Promise<CurrencyRateResult> => {
    try {
      const live = await fetchLiveRate(normalizedFrom, normalizedTo)
      const entry: CachedRate = {
        rate: live.rate,
        date: live.date,
        source: RATE_SOURCE,
        fetchedAt: Date.now(),
      }
      if (epoch === cacheEpoch) {
        rememberRate(key, entry)
      }
      return {
        rate: entry.rate,
        date: entry.date,
        source: entry.source,
        stale: false,
      }
    } catch (error) {
      const isUnsupported =
        error instanceof CurrencyRateError && error.code === 'unsupported-currency'
      if (isUnsupported) {
        if (epoch === cacheEpoch) {
          rateCache.delete(key)
          persistRateCacheToDisk()
        }
        throw error
      }

      const fallback = epoch === cacheEpoch ? rateCache.get(key) : undefined
      if (fallback) {
        const ageMs = Date.now() - fallback.fetchedAt
        if (ageMs >= 0 && ageMs <= STALE_FALLBACK_MAX_AGE_MS) {
          return {
            rate: fallback.rate,
            date: fallback.date,
            source: fallback.source,
            stale: true,
          }
        }
        rateCache.delete(key)
        persistRateCacheToDisk()
      }

      throw error
    }
  })()

  inFlightRequests.set(key, request)
  try {
    return cloneResult(await request)
  } finally {
    if (inFlightRequests.get(key) === request) {
      inFlightRequests.delete(key)
    }
  }
}
