/**
 * Typed URL provenance and safety validation for Dovo Studio browser navigation.
 * Preserves HTTP for LAN, loopback, and VPN (Tailscale/NetBird) addresses without
 * silently upgrading to HTTPS.
 */
export type UrlSource = 'omnibox' | 'link' | 'bookmark' | 'external' | 'agent' | 'redirect'

export type UrlValidationResult =
  | {
      ok: true
      url: string
      protocol: string
      hostname: string
      isLocalOrLan: boolean
      hasIdnPunycode: boolean
    }
  | {
      ok: false
      reason: string
    }

const MAX_URL_LENGTH_BY_SOURCE: Record<UrlSource, number> = {
  omnibox: 8192,
  bookmark: 8192,
  link: 8192,
  redirect: 8192,
  external: 4096,
  agent: 4096,
}

const ALLOWED_PROTOCOLS_BY_SOURCE: Record<UrlSource, ReadonlySet<string>> = {
  omnibox: new Set(['http:', 'https:', 'about:', 'file:']),
  bookmark: new Set(['http:', 'https:']),
  link: new Set(['http:', 'https:']),
  redirect: new Set(['http:', 'https:']),
  external: new Set(['http:', 'https:']),
  agent: new Set(['http:', 'https:']),
}

const CONTROL_OR_BIDI_PATTERN =
  /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u

const OAUTH_SENSITIVE_PARAM_KEYS = new Set([
  'code',
  'access_token',
  'id_token',
  'refresh_token',
  'token',
  'oauth_token',
  'oauth_verifier',
  'session_state',
  'client_secret',
  'api_key',
  'apikey',
])

function hasLoneSurrogate(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= value.length) return true
      const next = value.charCodeAt(i + 1)
      if (next < 0xdc00 || next > 0xdfff) return true
      i++
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true
    }
  }
  return false
}

/** Return true for loopback, RFC1918 LAN, Tailscale/NetBird CGNAT (100.64.0.0/10), and .local/.lan hosts. */
export function isLocalOrLanHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.lan') ||
    host.endsWith('.internal') ||
    host.endsWith('.ts.net')
  ) {
    return true
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (!ipv4) return false
  const [a, b] = [Number(ipv4[1]), Number(ipv4[2])]
  if (a === 127 || a === 10) return true
  if (a === 192 && b === 168) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  // RFC 6598 CGNAT (Tailscale & NetBird overlay networks: 100.64.0.0/10)
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

/** Validate a URL according to its provenance (`UrlSource`) without mutating HTTP to HTTPS. */
export function validateBrowserUrl(raw: string, source: UrlSource): UrlValidationResult {
  if (typeof raw !== 'string') return { ok: false, reason: 'URL must be a string' }
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false, reason: 'URL must not be empty' }
  const maxLength = MAX_URL_LENGTH_BY_SOURCE[source]
  if (trimmed.length > maxLength) {
    return { ok: false, reason: `URL exceeds ${maxLength}-character limit for ${source}` }
  }
  if (CONTROL_OR_BIDI_PATTERN.test(trimmed)) {
    return { ok: false, reason: 'URL contains forbidden control or bidi override characters' }
  }
  if (hasLoneSurrogate(trimmed)) {
    return { ok: false, reason: 'URL contains a lone UTF-16 surrogate' }
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, reason: 'URL could not be parsed' }
  }
  const allowed = ALLOWED_PROTOCOLS_BY_SOURCE[source]
  if (!allowed.has(parsed.protocol)) {
    return {
      ok: false,
      reason: `Scheme ${parsed.protocol} is not allowed for source "${source}"`,
    }
  }
  if (parsed.protocol === 'about:' && parsed.href !== 'about:blank') {
    return { ok: false, reason: `Only about:blank is permitted for about: URLs` }
  }
  if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.hostname) {
    return { ok: false, reason: 'HTTP(S) URL must include a hostname' }
  }
  // External and agent callers must never smuggle embedded credentials in URLs.
  if ((source === 'external' || source === 'agent') && (parsed.username || parsed.password)) {
    return { ok: false, reason: `Embedded URL credentials are not allowed for "${source}"` }
  }
  const hasIdnPunycode = parsed.hostname
    .split('.')
    .some((label) => label.toLowerCase().startsWith('xn--'))
  return {
    ok: true,
    url: parsed.href,
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    isLocalOrLan: isLocalOrLanHostname(parsed.hostname),
    hasIdnPunycode,
  }
}

/**
 * Strip OAuth/SSO callback tokens, authorization codes, and embedded credentials from a URL
 * before persisting it to browser history, recently-closed tabs, or sync storage.
 */
export function stripOAuthSensitiveParams(raw: string): string {
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return raw
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return parsed.href
  parsed.username = ''
  parsed.password = ''
  const toDelete: string[] = []
  for (const key of parsed.searchParams.keys()) {
    if (OAUTH_SENSITIVE_PARAM_KEYS.has(key.toLowerCase())) {
      toDelete.push(key)
    }
  }
  for (const key of toDelete) parsed.searchParams.delete(key)

  if (parsed.hash.length > 1) {
    const fragment = parsed.hash.slice(1)
    if (fragment.includes('=')) {
      const fragParams = new URLSearchParams(fragment)
      let strippedHash = false
      for (const key of [...fragParams.keys()]) {
        if (OAUTH_SENSITIVE_PARAM_KEYS.has(key.toLowerCase())) {
          fragParams.delete(key)
          strippedHash = true
        }
      }
      if (strippedHash) {
        const nextFrag = fragParams.toString()
        parsed.hash = nextFrag ? `#${nextFrag}` : ''
      }
    }
  }
  return parsed.href
}
