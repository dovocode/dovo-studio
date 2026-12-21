import { asSecret, reveal, validateBrowserUrl, type Secret } from '@dovo/protocol'

export const INTERNAL_DEEP_LINK_SCHEME = 'dovo-internal:'
export const DEFAULT_DEEP_LINK_TTL_MS = 60_000

const encoder = new TextEncoder()

export type SignedDeepLinkPayload = {
  action: 'open-tab' | 'focus-tab' | 'return-from-auth'
  targetUrl?: string
  tabId?: string
  issuedAt: number
  expiresAt: number
  nonce: string
}

export type VerifyDeepLinkResult =
  | { ok: true; payload: SignedDeepLinkPayload }
  | { ok: false; reason: string }

function toHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) out += bytes[i]!.toString(16).padStart(2, '0')
  return out
}

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength)
  globalThis.crypto.getRandomValues(bytes)
  return toHex(bytes)
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

function canonicalSigningInput(params: URLSearchParams): string {
  const pairs: Array<[string, string]> = []
  for (const [key, value] of params.entries()) {
    if (key === 'sig') continue
    pairs.push([key, value])
  }
  pairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')
}

async function computeHmacHex(key: Secret<string>, data: string): Promise<string> {
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(reveal(key)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await globalThis.crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(data))
  return toHex(new Uint8Array(sig))
}

/**
 * Create an HMAC-SHA256 signed internal deep link bound to a short TTL and random nonce.
 * Uses Web Crypto so it runs natively across Expo/React Native, web, and Node without `node:crypto`.
 */
export async function signInternalDeepLink(
  input: {
    action: SignedDeepLinkPayload['action']
    targetUrl?: string
    tabId?: string
    now?: number
    ttlMs?: number
    nonce?: string
  },
  signingKey: Secret<string>,
): Promise<string> {
  const issuedAt = input.now ?? Date.now()
  const ttlMs = Math.max(1_000, Math.min(300_000, input.ttlMs ?? DEFAULT_DEEP_LINK_TTL_MS))
  const expiresAt = issuedAt + ttlMs
  const nonce = input.nonce ?? randomHex(16)
  if (input.targetUrl !== undefined) {
    const validated = validateBrowserUrl(input.targetUrl, 'external')
    if (!validated.ok) throw new Error(`Cannot sign unsafe target URL: ${validated.reason}`)
  }
  const url = new URL(`${INTERNAL_DEEP_LINK_SCHEME}//browser/${input.action}`)
  if (input.targetUrl) url.searchParams.set('url', input.targetUrl)
  if (input.tabId) url.searchParams.set('tabId', input.tabId)
  url.searchParams.set('iat', String(issuedAt))
  url.searchParams.set('exp', String(expiresAt))
  url.searchParams.set('nonce', nonce)
  const sig = await computeHmacHex(
    signingKey,
    `${url.pathname}?${canonicalSigningInput(url.searchParams)}`,
  )
  url.searchParams.set('sig', sig)
  return url.toString()
}

/**
 * Verify an HMAC-signed internal deep link with constant-time comparison, expiry check,
 * optional one-time nonce replay protection, and URL provenance validation.
 */
export async function verifyInternalDeepLink(
  rawUrl: string,
  signingKey: Secret<string>,
  options?: { now?: number; seenNonces?: Set<string> },
): Promise<VerifyDeepLinkResult> {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > 4096) {
    return { ok: false, reason: 'Deep link is empty or exceeds size limit' }
  }
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return { ok: false, reason: 'Deep link could not be parsed' }
  }
  if (parsed.protocol !== INTERNAL_DEEP_LINK_SCHEME || parsed.hostname !== 'browser') {
    return { ok: false, reason: 'Deep link scheme or host is not an internal browser route' }
  }
  const action = parsed.pathname.replace(/^\/+/, '') as SignedDeepLinkPayload['action']
  if (action !== 'open-tab' && action !== 'focus-tab' && action !== 'return-from-auth') {
    return { ok: false, reason: `Unsupported internal deep-link action: ${action}` }
  }
  const sig = parsed.searchParams.get('sig') ?? ''
  const nonce = parsed.searchParams.get('nonce') ?? ''
  const iat = Number(parsed.searchParams.get('iat'))
  const exp = Number(parsed.searchParams.get('exp'))
  if (!/^[a-f0-9]{64}$/.test(sig)) {
    return { ok: false, reason: 'Missing or malformed HMAC signature' }
  }
  if (!/^[a-f0-9]{16,64}$/.test(nonce)) {
    return { ok: false, reason: 'Missing or malformed nonce' }
  }
  if (!Number.isSafeInteger(iat) || !Number.isSafeInteger(exp) || exp <= iat) {
    return { ok: false, reason: 'Invalid deep-link timestamps' }
  }
  const expectedSig = await computeHmacHex(
    signingKey,
    `${parsed.pathname}?${canonicalSigningInput(parsed.searchParams)}`,
  )
  if (!constantTimeHexEqual(sig, expectedSig)) {
    return { ok: false, reason: 'HMAC signature mismatch' }
  }
  const now = options?.now ?? Date.now()
  if (now > exp) {
    return { ok: false, reason: 'Deep link has expired' }
  }
  if (iat > now + 5_000) {
    return { ok: false, reason: 'Deep link issued-at timestamp is in the future' }
  }
  if (options?.seenNonces) {
    if (options.seenNonces.has(nonce)) {
      return { ok: false, reason: 'Deep link nonce was already consumed (replay rejected)' }
    }
    options.seenNonces.add(nonce)
  }
  const targetUrl = parsed.searchParams.get('url') ?? undefined
  if (targetUrl !== undefined) {
    const validated = validateBrowserUrl(targetUrl, 'external')
    if (!validated.ok) {
      return { ok: false, reason: `Unsafe target URL: ${validated.reason}` }
    }
  }
  const tabId = parsed.searchParams.get('tabId') ?? undefined
  return {
    ok: true,
    payload: {
      action,
      ...(targetUrl ? { targetUrl } : {}),
      ...(tabId ? { tabId } : {}),
      issuedAt: iat,
      expiresAt: exp,
      nonce,
    },
  }
}

let sessionSigningKey: Secret<string> | undefined
const sessionSeenNonces = new Set<string>()

/** Return the per-process HMAC signing key used for internal mobile browser deep links. */
export function getSessionDeepLinkSigningKey(): Secret<string> {
  if (!sessionSigningKey) {
    sessionSigningKey = asSecret(randomHex(32))
  }
  return sessionSigningKey
}

/** True when `rawUrl` targets the signed internal browser deep-link scheme. */
export function isInternalDeepLink(rawUrl: string): boolean {
  return rawUrl.trim().toLowerCase().startsWith(`${INTERNAL_DEEP_LINK_SCHEME}//`)
}

/**
 * Verify an incoming `dovo-internal://` deep link against the current session key
 * with one-time nonce replay protection.
 */
export async function verifySessionInternalDeepLink(
  rawUrl: string,
  options?: { now?: number },
): Promise<VerifyDeepLinkResult> {
  return verifyInternalDeepLink(rawUrl, getSessionDeepLinkSigningKey(), {
    now: options?.now,
    seenNonces: sessionSeenNonces,
  })
}
