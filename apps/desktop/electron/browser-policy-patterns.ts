import { isIP } from 'node:net'

const CONTROL_CHARS = /\p{Cc}/u
const MAX_URL_LENGTH = 8192
const MAX_PATTERN_LENGTH = 2048

export type NormalizedUrl = {
  /** Original input string (trimmed). */
  raw: string
  /** Canonical full URL string (fragment removed for matching). */
  canonical: string
  /** Canonical URL without query string or fragment. */
  canonicalWithoutQuery: string
  /** Lowercase protocol including trailing colon (e.g. `https:`, `http:`, `file:`). */
  protocol: string
  /** Lowercase normalized hostname without trailing dots or IPv6 brackets. */
  hostname: string
  /** Explicit port if non-default, otherwise empty string. */
  port: string
  /** Normalized pathname (always starts with `/` for hierarchical URLs). */
  pathname: string
  /** Query string including leading `?`, or empty string. */
  search: string
  /** Whether hostname is an IPv4 or IPv6 literal. */
  isIpLiteral: boolean
  /** For `blob:https://...` URLs, the parsed inner HTTP(S) origin URL if present. */
  innerUrl?: NormalizedUrl
}

export type CompiledUrlPattern = {
  raw: string
  /** Matches any network/file/data/blob URL (not internal `about:blank` or `chrome-extension:`). */
  wildcardAll: boolean
  /** Optional lowercase scheme with trailing colon (e.g. `https:`). */
  scheme?: string
  /** Optional lowercase normalized hostname (without trailing dots or IPv6 brackets). */
  host?: string
  /** When true, matches subdomains of `host` (`*.example.com` or `example.com`). */
  matchSubdomains: boolean
  /** When true, requires a strict subdomain (`*.example.com` does not match `example.com`). */
  subdomainsOnly: boolean
  /** Optional explicit port (empty string if wildcarded). */
  port?: string
  /** Optional normalized pathname prefix (e.g. `/admin`). */
  pathPrefix?: string
  /** When true, `pathPrefix` was written with a trailing `*` (character prefix instead of segment boundary). */
  pathPrefixWildcard: boolean
  /** Optional query prefix (including leading `?`). */
  queryPrefix?: string
  /** When true, `queryPrefix` had a trailing `*`. */
  queryPrefixWildcard: boolean
}

function stripTrailingDots(hostname: string): string {
  let end = hostname.length
  while (end > 0 && hostname.charCodeAt(end - 1) === 46) end--
  return hostname.slice(0, end)
}

function unbracketIpv6(hostname: string): string {
  if (hostname.startsWith('[') && hostname.endsWith(']')) {
    return hostname.slice(1, -1)
  }
  return hostname
}

export function normalizeHostname(input: string): string | undefined {
  const trimmed = input.trim()
  if (!trimmed || CONTROL_CHARS.test(trimmed)) return undefined
  const bracketed =
    trimmed.includes(':') && !trimmed.startsWith('[') && !trimmed.endsWith(']')
      ? `[${trimmed}]`
      : trimmed
  let parsed: URL
  try {
    parsed = new URL(`https://${bracketed}`)
  } catch {
    return undefined
  }
  if (parsed.username || parsed.password || parsed.port || parsed.pathname !== '/') {
    return undefined
  }
  const clean = stripTrailingDots(unbracketIpv6(parsed.hostname.toLowerCase()))
  if (!clean) return undefined
  return clean
}

export function isIpHostname(hostname: string): boolean {
  return isIP(unbracketIpv6(hostname)) !== 0
}

/**
 * Parse and canonicalize a URL for offline policy and reputation matching.
 * Never performs network or DNS lookups; never upgrades `http:` to `https:`.
 */
export function normalizeUrlForPolicy(input: string): NormalizedUrl | undefined {
  if (typeof input !== 'string') return undefined
  const trimmed = input.trim()
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || CONTROL_CHARS.test(trimmed)) return undefined
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return undefined
  }
  const protocol = parsed.protocol.toLowerCase()
  const rawHost = unbracketIpv6(parsed.hostname.toLowerCase())
  const hostname = stripTrailingDots(rawHost)
  const ipLiteral = hostname ? isIpHostname(hostname) : false

  // Rebuild canonical string without fragment and with trailing-dot-free host.
  const hostForUrl = hostname
    ? ipLiteral && hostname.includes(':')
      ? `[${hostname}]`
      : hostname
    : ''
  const port = parsed.port
  const pathname = parsed.pathname || '/'
  const search = parsed.search

  let canonicalWithoutQuery: string
  if (
    protocol === 'http:' ||
    protocol === 'https:' ||
    protocol === 'ftp:' ||
    protocol === 'ws:' ||
    protocol === 'wss:'
  ) {
    if (!hostname) return undefined
    const authority = port ? `${hostForUrl}:${port}` : hostForUrl
    canonicalWithoutQuery = `${protocol}//${authority}${pathname}`
  } else if (protocol === 'file:' || protocol === 'chrome-extension:') {
    canonicalWithoutQuery = `${protocol}//${hostForUrl}${pathname}`
  } else {
    // Opaque schemes such as about:blank, data:, blob:
    const withoutFragment = parsed.href.split('#')[0] ?? parsed.href
    const queryIndex = withoutFragment.indexOf('?')
    canonicalWithoutQuery = queryIndex >= 0 ? withoutFragment.slice(0, queryIndex) : withoutFragment
  }

  const canonical =
    protocol === 'http:' ||
    protocol === 'https:' ||
    protocol === 'ftp:' ||
    protocol === 'ws:' ||
    protocol === 'wss:' ||
    protocol === 'file:' ||
    protocol === 'chrome-extension:'
      ? `${canonicalWithoutQuery}${search}`
      : (parsed.href.split('#')[0] ?? parsed.href)

  let innerUrl: NormalizedUrl | undefined
  if (protocol === 'blob:') {
    const innerRaw = trimmed.slice('blob:'.length)
    if (innerRaw && !innerRaw.toLowerCase().startsWith('blob:')) {
      innerUrl = normalizeUrlForPolicy(innerRaw)
    }
  }

  return {
    raw: trimmed,
    canonical,
    canonicalWithoutQuery,
    protocol,
    hostname,
    port,
    pathname,
    search,
    isIpLiteral: ipLiteral,
    ...(innerUrl ? { innerUrl } : {}),
  }
}

/** Enumerate a hostname and its parent domain labels (e.g. `a.b.example.com` -> `['a.b.example.com', 'b.example.com', 'example.com']`). */
export function hostAndParentDomains(hostname: string): string[] {
  const clean = stripTrailingDots(unbracketIpv6(hostname.toLowerCase()))
  if (!clean) return []
  if (isIpHostname(clean)) return [clean]
  const labels = clean.split('.').filter(Boolean)
  if (labels.length === 0) return []
  const result: string[] = []
  for (let i = 0; i < labels.length; i++) {
    const candidate = labels.slice(i).join('.')
    if (candidate) result.push(candidate)
  }
  return result
}

const OPAQUE_SCHEMES = new Set(['about:', 'data:', 'blob:'])

function parseSchemeAndRest(pattern: string): { scheme?: string; rest: string } | undefined {
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):(\/\/)?(.*)$/.exec(pattern)
  if (!schemeMatch) return { rest: pattern }
  const scheme = `${schemeMatch[1]!.toLowerCase()}:`
  const hasSlashes = Boolean(schemeMatch[2])
  const rest = schemeMatch[3] ?? ''
  if (hasSlashes) return { scheme, rest }
  if (/^\d{1,5}(?:[/?#].*)?$/.test(rest)) {
    // Host with explicit port (e.g. `localhost:3000`, `box.ts.net:8080/api`).
    return { rest: pattern }
  }
  if (OPAQUE_SCHEMES.has(scheme)) {
    return { scheme, rest }
  }
  return undefined
}

/**
 * Compile an enterprise policy URL pattern into a safe, non-backtracking matcher.
 *
 * Supported formats:
 * - `*` — matches all standard/file/data/blob URLs (does not match internal `about:blank` or `chrome-extension:`).
 * - `<scheme>://*` or `<scheme>:*` — matches all URLs of that scheme (e.g. `http://*`, `file://*`, `data:*`, `chrome-extension://*`).
 * - `about:blank` — matches exact `about:blank`.
 * - `example.com` — matches `example.com` and any subdomain (`a.example.com`) on HTTP/HTTPS, any port/path.
 * - `*.example.com` — matches subdomains of `example.com` only (`a.example.com`), not apex `example.com`.
 * - `.example.com` — matches exact `example.com` only (no subdomains), matching Chromium URLFilter semantics.
 * - `https://example.com:8443/admin` — scheme + host (+ subdomains) + port + path prefix (`/admin` matches `/admin` and `/admin/...`, not `/administrator`).
 * - `https://example.com/file*` — trailing `*` matches character prefix.
 * - IPv4 (`10.0.0.5:8080`) and IPv6 (`[::1]:8080`) literals match exact host (never subdomain-expanded).
 */
export function compileUrlPattern(input: string): CompiledUrlPattern | undefined {
  if (typeof input !== 'string') return undefined
  const raw = input.trim()
  if (!raw || raw.length > MAX_PATTERN_LENGTH || CONTROL_CHARS.test(raw)) return undefined

  if (raw === '*') {
    return {
      raw,
      wildcardAll: true,
      matchSubdomains: false,
      subdomainsOnly: false,
      pathPrefixWildcard: false,
      queryPrefixWildcard: false,
    }
  }

  const parsedScheme = parseSchemeAndRest(raw)
  if (!parsedScheme) return undefined
  const { scheme, rest } = parsedScheme

  if (scheme && (rest === '*' || rest === '/*' || rest === '')) {
    if (!rest) return undefined
    return {
      raw,
      wildcardAll: false,
      scheme,
      matchSubdomains: false,
      subdomainsOnly: false,
      pathPrefixWildcard: false,
      queryPrefixWildcard: false,
    }
  }

  if (scheme === 'about:' || scheme === 'data:' || scheme === 'blob:') {
    const cleanRest = rest.split('#')[0] ?? rest
    if (!cleanRest) return undefined
    const hasWildcard = cleanRest.endsWith('*')
    const prefix = hasWildcard ? cleanRest.slice(0, -1) : cleanRest
    return {
      raw,
      wildcardAll: false,
      scheme,
      matchSubdomains: false,
      subdomainsOnly: false,
      pathPrefix: prefix,
      pathPrefixWildcard: hasWildcard,
      queryPrefixWildcard: false,
    }
  }

  if (scheme === 'file:') {
    const cleanRest = (rest.split('#')[0] ?? rest).split('?')[0] ?? ''
    if (!cleanRest) return undefined
    const hasWildcard = cleanRest.endsWith('*')
    const rawPath = hasWildcard ? cleanRest.slice(0, -1) : cleanRest
    const pathPrefix = rawPath.startsWith('/') ? rawPath : `/${rawPath}`
    return {
      raw,
      wildcardAll: false,
      scheme: 'file:',
      matchSubdomains: false,
      subdomainsOnly: false,
      pathPrefix,
      pathPrefixWildcard: hasWildcard,
      queryPrefixWildcard: false,
    }
  }

  // Split authority from path/query/fragment.
  const withoutFragment = rest.split('#')[0] ?? rest
  let authorityPart = withoutFragment
  let pathAndQuery = ''
  const slashIndex = withoutFragment.indexOf('/')
  const queryIndex = withoutFragment.indexOf('?')
  const splitIndex =
    slashIndex >= 0 && queryIndex >= 0
      ? Math.min(slashIndex, queryIndex)
      : Math.max(slashIndex, queryIndex)
  if (splitIndex >= 0) {
    authorityPart = withoutFragment.slice(0, splitIndex)
    pathAndQuery = withoutFragment.slice(splitIndex)
  }

  if (!authorityPart || authorityPart.includes('@')) return undefined

  let subdomainsOnly = false
  let exactHostOnly = false
  let hostAndPort = authorityPart
  if (hostAndPort.startsWith('*.')) {
    subdomainsOnly = true
    hostAndPort = hostAndPort.slice(2)
  } else if (hostAndPort.startsWith('.')) {
    exactHostOnly = true
    hostAndPort = hostAndPort.slice(1)
  }

  // Extract host and optional port, preserving IPv6 brackets.
  let hostPart = hostAndPort
  let portPart: string | undefined
  if (hostAndPort.startsWith('[')) {
    const closeBracket = hostAndPort.indexOf(']')
    if (closeBracket < 0) return undefined
    hostPart = hostAndPort.slice(0, closeBracket + 1)
    const remainder = hostAndPort.slice(closeBracket + 1)
    if (remainder) {
      if (!remainder.startsWith(':')) return undefined
      portPart = remainder.slice(1)
    }
  } else {
    const colonIndex = hostAndPort.lastIndexOf(':')
    if (colonIndex >= 0) {
      hostPart = hostAndPort.slice(0, colonIndex)
      portPart = hostAndPort.slice(colonIndex + 1)
    }
  }

  if (portPart !== undefined) {
    if (portPart === '*') {
      portPart = undefined
    } else if (!/^\d{1,5}$/.test(portPart)) {
      return undefined
    } else {
      const portNum = Number(portPart)
      if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return undefined
      // Normalize default ports when scheme is explicit so `https://example.com:443` matches `https://example.com`.
      if ((scheme === 'http:' && portNum === 80) || (scheme === 'https:' && portNum === 443)) {
        portPart = ''
      } else {
        portPart = String(portNum)
      }
    }
  }

  if (!hostPart || hostPart.includes('*')) return undefined
  const normalizedHost = normalizeHostname(hostPart)
  if (!normalizedHost) return undefined
  const ipLiteral = isIpHostname(normalizedHost)
  if (ipLiteral && subdomainsOnly) return undefined

  let pathPrefix: string | undefined
  let pathPrefixWildcard = false
  let queryPrefix: string | undefined
  let queryPrefixWildcard = false

  if (pathAndQuery) {
    const qIdx = pathAndQuery.indexOf('?')
    const rawPath = qIdx >= 0 ? pathAndQuery.slice(0, qIdx) : pathAndQuery
    const rawQuery = qIdx >= 0 ? pathAndQuery.slice(qIdx) : ''
    if (rawPath && rawPath !== '/' && rawPath !== '/*') {
      if (rawPath.endsWith('*')) {
        pathPrefixWildcard = true
        const stripped = rawPath.slice(0, -1)
        pathPrefix = stripped.startsWith('/') ? stripped : `/${stripped}`
      } else {
        // Normalize dot segments through URL without mutating host.
        try {
          const normalizedPathUrl = new URL(
            `https://example.invalid${rawPath.startsWith('/') ? rawPath : `/${rawPath}`}`,
          )
          pathPrefix = normalizedPathUrl.pathname
        } catch {
          return undefined
        }
      }
    }
    if (rawQuery && rawQuery !== '?*') {
      if (rawQuery.endsWith('*')) {
        queryPrefixWildcard = true
        queryPrefix = rawQuery.slice(0, -1)
      } else {
        queryPrefix = rawQuery
      }
    }
  }

  return {
    raw,
    wildcardAll: false,
    ...(scheme ? { scheme } : {}),
    host: normalizedHost,
    matchSubdomains: !ipLiteral && !exactHostOnly,
    subdomainsOnly,
    ...(portPart !== undefined ? { port: portPart } : {}),
    ...(pathPrefix !== undefined ? { pathPrefix } : {}),
    pathPrefixWildcard,
    ...(queryPrefix !== undefined ? { queryPrefix } : {}),
    queryPrefixWildcard,
  }
}

function matchesPath(pathname: string, prefix: string, wildcard: boolean): boolean {
  if (wildcard) return pathname.startsWith(prefix)
  if (prefix === '/') return true
  if (prefix.endsWith('/')) return pathname.startsWith(prefix)
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

function matchesQuery(search: string, prefix: string, wildcard: boolean): boolean {
  if (wildcard) return search.startsWith(prefix)
  return search === prefix
}

function matchesDirectUrl(pattern: CompiledUrlPattern, url: NormalizedUrl): boolean {
  if (pattern.wildcardAll) {
    // Keep internal tab plumbing (`about:blank`) and installed extension UI exempt from bare `*`.
    if (url.canonical === 'about:blank' || url.protocol === 'chrome-extension:') return false
    return true
  }

  if (pattern.scheme) {
    if (url.protocol !== pattern.scheme) return false
  } else if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    // Host-only patterns apply to web HTTP(S) URLs (including inner origin of blob:https://...).
    return false
  }

  if (pattern.scheme === 'about:' || pattern.scheme === 'data:' || pattern.scheme === 'blob:') {
    if (pattern.pathPrefix === undefined) return true
    const rest = url.canonical.slice(pattern.scheme.length)
    return pattern.pathPrefixWildcard
      ? rest.startsWith(pattern.pathPrefix)
      : rest === pattern.pathPrefix
  }

  if (pattern.scheme === 'file:') {
    if (pattern.pathPrefix === undefined) return true
    return matchesPath(url.pathname, pattern.pathPrefix, pattern.pathPrefixWildcard)
  }

  if (pattern.host) {
    if (pattern.subdomainsOnly) {
      if (!url.hostname.endsWith(`.${pattern.host}`)) return false
    } else if (pattern.matchSubdomains) {
      if (url.hostname !== pattern.host && !url.hostname.endsWith(`.${pattern.host}`)) {
        return false
      }
    } else if (url.hostname !== pattern.host) {
      return false
    }
  }

  if (pattern.port !== undefined && url.port !== pattern.port) {
    return false
  }

  if (pattern.pathPrefix !== undefined) {
    if (!matchesPath(url.pathname, pattern.pathPrefix, pattern.pathPrefixWildcard)) {
      return false
    }
  }

  if (pattern.queryPrefix !== undefined) {
    if (!matchesQuery(url.search, pattern.queryPrefix, pattern.queryPrefixWildcard)) {
      return false
    }
  }

  return true
}

/**
 * Evaluate whether a compiled pattern matches a normalized URL.
 * For `blob:https://...` URLs, also evaluates against the inner origin URL when the pattern
 * does not explicitly target the `blob:` scheme, preventing trivial blob-URL bypasses.
 */
export function matchesUrlPattern(pattern: CompiledUrlPattern, url: NormalizedUrl): boolean {
  if (matchesDirectUrl(pattern, url)) return true
  if (url.innerUrl && pattern.scheme !== 'blob:') {
    return matchesDirectUrl(pattern, url.innerUrl)
  }
  return false
}

export function findMatchingPattern(
  patterns: readonly CompiledUrlPattern[],
  url: NormalizedUrl,
): CompiledUrlPattern | undefined {
  for (const pattern of patterns) {
    if (matchesUrlPattern(pattern, url)) return pattern
  }
  return undefined
}
