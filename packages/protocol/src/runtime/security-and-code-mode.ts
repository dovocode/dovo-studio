import { Schema } from 'effect'
import { mutableArray, mutableStruct } from '../shared/schema.js'

/** #2: Preview proxy own-port block, paired-device enforcement, and sandboxed CSP headers. */
export const previewProxyDecisionSchema = mutableStruct({
  allowed: Schema.Boolean,
  statusCode: Schema.Number,
  reason: Schema.String,
  cspHeader: Schema.optional(Schema.String),
})
export type PreviewProxyDecision = Schema.Schema.Type<typeof previewProxyDecisionSchema>

export const PREVIEW_SANDBOX_CSP =
  "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: ws: wss: http: https:; frame-ancestors 'self';"

export function evaluatePreviewProxyAccess(input: {
  targetPort: number
  runtimePort: number
  additionalBlockedPorts?: readonly number[]
  authenticatedDevice: boolean
  isLocalBrowserWithoutPairHeader?: boolean
}): PreviewProxyDecision {
  if (!Number.isInteger(input.targetPort) || input.targetPort < 1 || input.targetPort > 65535) {
    return { allowed: false, statusCode: 400, reason: 'Invalid preview target port.' }
  }
  const blocked = new Set([input.runtimePort, ...(input.additionalBlockedPorts ?? [])])
  if (blocked.has(input.targetPort)) {
    return {
      allowed: false,
      statusCode: 403,
      reason: 'Preview proxy cannot target the Dovo runtime API port.',
    }
  }
  if (!input.authenticatedDevice || input.isLocalBrowserWithoutPairHeader) {
    return {
      allowed: false,
      statusCode: 403,
      reason: 'Preview proxy is restricted to authenticated paired devices.',
    }
  }
  return {
    allowed: true,
    statusCode: 200,
    reason: 'Allowed for paired device with sandboxed preview headers.',
    cspHeader: PREVIEW_SANDBOX_CSP,
  }
}

/** #2b: Block git option injection (GHSA-4w59-4jrc-cmf3) via remote URLs starting with `-`. */
export function validateGitRemoteUrl(
  remote: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = remote.trim()
  if (!trimmed) return { ok: false, error: 'Git remote cannot be empty.' }
  if (trimmed.startsWith('-')) {
    return {
      ok: false,
      error: `Refusing git remote "${trimmed}" because values starting with "-" can inject git options.`,
    }
  }
  if (/[\0\r\n]/.test(trimmed)) {
    return { ok: false, error: 'Git remote contains control characters.' }
  }
  return { ok: true, value: trimmed }
}

export function buildSafeGitRemoteArgs(
  subcommand: 'fetch' | 'push' | 'ls-remote',
  flags: readonly string[],
  remote: string,
  refspecs: readonly string[] = [],
): string[] {
  const check = validateGitRemoteUrl(remote)
  if (!check.ok) throw new Error(check.error)
  for (const ref of refspecs) {
    if (ref.trim().startsWith('-')) {
      throw new Error(`Refusing git refspec starting with "-": ${ref}`)
    }
  }
  return [subcommand, ...flags, '--', check.value, ...refspecs]
}

/** #2c: Prevent UTF-16/binary/massive tool output from freezing clients. */
export const sanitizedToolOutputSchema = mutableStruct({
  text: Schema.String,
  binary: Schema.Boolean,
  truncated: Schema.Boolean,
  originalBytes: Schema.Number,
  notice: Schema.optional(Schema.String),
})
export type SanitizedToolOutput = Schema.Schema.Type<typeof sanitizedToolOutputSchema>

export function sanitizeToolOutput(
  input: string | Uint8Array,
  maxChars = 64 * 1024,
): SanitizedToolOutput {
  if (typeof input !== 'string') {
    const bytes = input
    const hasUtf16Bom =
      bytes.length >= 2 &&
      ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))
    let nulCount = 0
    const probeLen = Math.min(bytes.length, 2048)
    for (let i = 0; i < probeLen; i++) {
      if (bytes[i] === 0) nulCount++
    }
    if (hasUtf16Bom || nulCount > 0) {
      return {
        text: '',
        binary: true,
        truncated: false,
        originalBytes: bytes.length,
        notice: `Binary or UTF-16 output omitted (${bytes.length} bytes).`,
      }
    }
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
    return sanitizeToolOutput(decoded, maxChars)
  }
  const hasNul = input.includes('\u0000')
  if (hasNul) {
    return {
      text: '',
      binary: true,
      truncated: false,
      originalBytes: input.length,
      notice: `Binary or UTF-16 output omitted (${input.length} characters).`,
    }
  }
  if (input.length > maxChars) {
    const head = Math.floor(maxChars * 0.7)
    const tail = maxChars - head
    return {
      text: `${input.slice(0, head)}\n… [${input.length - maxChars} chars omitted] …\n${input.slice(-tail)}`,
      binary: false,
      truncated: true,
      originalBytes: input.length,
      notice: `Tool output truncated from ${input.length} to ${maxChars} characters.`,
    }
  }
  return {
    text: input,
    binary: false,
    truncated: false,
    originalBytes: input.length,
  }
}

/** #3: Cache-preserving deferred MCP tool search (keeps static `tools[]` immutable). */
export const toolLoadingModeSchema = Schema.Literals(['eager', 'deferred', 'search'])
export type ToolLoadingMode = Schema.Schema.Type<typeof toolLoadingModeSchema>

export const deferredToolEntrySchema = mutableStruct({
  name: Schema.String,
  server: Schema.String,
  description: Schema.String,
  loading: toolLoadingModeSchema,
  inputSummary: Schema.optional(Schema.String),
})
export type DeferredToolEntry = Schema.Schema.Type<typeof deferredToolEntrySchema>

export const deferredToolSearchResultSchema = mutableStruct({
  query: Schema.String,
  loadedTools: mutableArray(deferredToolEntrySchema),
  preservedStaticTools: Schema.Boolean,
})
export type DeferredToolSearchResult = Schema.Schema.Type<typeof deferredToolSearchResultSchema>

export function searchDeferredTools(
  catalog: readonly DeferredToolEntry[],
  query: string,
  limit = 12,
): DeferredToolSearchResult {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)
  const deferred = catalog.filter((t) => t.loading === 'deferred')
  const scored = deferred
    .map((tool) => {
      const hay = `${tool.server} ${tool.name} ${tool.description}`.toLowerCase()
      const score =
        terms.length === 0
          ? 1
          : terms.reduce(
              (acc, term) =>
                acc + (tool.name.toLowerCase().includes(term) ? 3 : hay.includes(term) ? 1 : 0),
              0,
            )
      return { tool, score }
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name))
    .slice(0, limit)
    .map((item) => item.tool)
  return {
    query,
    loadedTools: scored,
    preservedStaticTools: true,
  }
}

/** #8: Code Mode self-correcting argument validation + hard timeout + truncated flag. */
export const codeModeCommandResultSchema = mutableStruct({
  exitCode: Schema.Number,
  stdout: Schema.String,
  stderr: Schema.String,
  truncated: Schema.Boolean,
  timedOut: Schema.Boolean,
  timeoutMs: Schema.Number,
})
export type CodeModeCommandResult = Schema.Schema.Type<typeof codeModeCommandResultSchema>

export function formatCodeModeValidationError(input: {
  toolName: string
  issues: readonly string[]
  expectedShape: string
  providedArgs: unknown
}): string {
  const providedText =
    typeof input.providedArgs === 'string'
      ? input.providedArgs
      : JSON.stringify(input.providedArgs ?? {}, null, 2)
  return [
    `Invalid arguments for tool "${input.toolName}":`,
    ...input.issues.map((issue) => `- ${issue}`),
    '',
    `Expected input: ${input.expectedShape}`,
    '',
    'Arguments provided:',
    providedText,
  ].join('\n')
}

/** #15: File-backed credential placeholder substitution for Bearer and Basic HTTP auth headers. */
export const headerPlaceholderRewriteSchema = mutableStruct({
  authorization: Schema.String,
  rewritten: Schema.Boolean,
  nonLoggable: Schema.Boolean,
})
export type HeaderPlaceholderRewrite = Schema.Schema.Type<typeof headerPlaceholderRewriteSchema>

function encodeBase64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value)
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!
    const b = i + 1 < bytes.length ? bytes[i + 1]! : 0
    const c = i + 2 < bytes.length ? bytes[i + 2]! : 0
    const triple = (a << 16) | (b << 8) | c
    out += chars[(triple >> 18) & 63]
    out += chars[(triple >> 12) & 63]
    out += i + 1 < bytes.length ? chars[(triple >> 6) & 63] : '='
    out += i + 2 < bytes.length ? chars[triple & 63] : '='
  }
  return out
}

function decodeBase64Utf8(encoded: string): string {
  const clean = encoded.replace(/\s+/g, '')
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 !== 0) {
    throw new Error('Malformed Basic authorization header.')
  }
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const out: number[] = []
  for (let i = 0; i < clean.length; i += 4) {
    const v0 = chars.indexOf(clean[i]!)
    const v1 = chars.indexOf(clean[i + 1]!)
    const v2 = clean[i + 2] === '=' ? -1 : chars.indexOf(clean[i + 2]!)
    const v3 = clean[i + 3] === '=' ? -1 : chars.indexOf(clean[i + 3]!)
    if (v0 < 0 || v1 < 0 || (clean[i + 2] !== '=' && v2 < 0) || (clean[i + 3] !== '=' && v3 < 0)) {
      throw new Error('Malformed Basic authorization header.')
    }
    const triple = (v0 << 18) | (v1 << 12) | ((v2 < 0 ? 0 : v2) << 6) | (v3 < 0 ? 0 : v3)
    out.push((triple >> 16) & 0xff)
    if (v2 >= 0) out.push((triple >> 8) & 0xff)
    if (v3 >= 0) out.push(triple & 0xff)
  }
  return new TextDecoder().decode(new Uint8Array(out))
}

export function substituteHeaderCredentialPlaceholders(
  authorizationHeader: string,
  placeholders: Readonly<Record<string, string>>,
): HeaderPlaceholderRewrite {
  const trimmed = authorizationHeader.trim()
  if (/^Bearer\s+/i.test(trimmed)) {
    const token = trimmed.replace(/^Bearer\s+/i, '')
    if (Object.hasOwn(placeholders, token)) {
      const replacement = placeholders[token]!
      if (/[\r\n]/.test(replacement))
        throw new Error('Credential replacement cannot contain newlines.')
      return {
        authorization: `Bearer ${replacement}`,
        rewritten: true,
        nonLoggable: true,
      }
    }
    return { authorization: trimmed, rewritten: false, nonLoggable: false }
  }
  if (/^Basic\s+/i.test(trimmed)) {
    const encoded = trimmed.replace(/^Basic\s+/i, '')
    const decoded = decodeBase64Utf8(encoded)
    const sep = decoded.indexOf(':')
    if (sep < 0) throw new Error('Malformed Basic authorization payload.')
    const user = decoded.slice(0, sep)
    const pass = decoded.slice(sep + 1)
    let rewritten = false
    const nextUser = Object.hasOwn(placeholders, user)
      ? ((rewritten = true), placeholders[user]!)
      : user
    const nextPass = Object.hasOwn(placeholders, pass)
      ? ((rewritten = true), placeholders[pass]!)
      : pass
    if (/[\r\n:]/.test(nextUser) || /[\r\n]/.test(nextPass)) {
      throw new Error('Credential replacement contains invalid Basic auth characters.')
    }
    return {
      authorization: rewritten ? `Basic ${encodeBase64Utf8(`${nextUser}:${nextPass}`)}` : trimmed,
      rewritten,
      nonLoggable: rewritten,
    }
  }
  return { authorization: trimmed, rewritten: false, nonLoggable: false }
}

/** #25: WebSocket HTTPS_PROXY & dynamic stdio/TCP device bridge configuration. */
export const proxyBridgeConfigSchema = mutableStruct({
  httpsProxyUrl: Schema.optional(Schema.String),
  noProxyHosts: Schema.optional(mutableArray(Schema.String)),
  bridgeMode: Schema.Literals(['disabled', 'stdio', 'tcp']),
  tcpHost: Schema.optional(Schema.String),
  tcpPort: Schema.optional(Schema.Number),
})
export type ProxyBridgeConfig = Schema.Schema.Type<typeof proxyBridgeConfigSchema>

export function shouldBypassProxy(host: string, noProxyHosts: readonly string[] = []): boolean {
  const lower = host.trim().toLowerCase()
  if (!lower) return true
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower.endsWith('.local') ||
    lower.endsWith('.lan')
  ) {
    return true
  }
  return noProxyHosts.some((rule) => {
    const clean = rule.trim().toLowerCase()
    if (!clean) return false
    if (clean === '*') return true
    if (clean.startsWith('.')) return lower.endsWith(clean) || lower === clean.slice(1)
    return lower === clean || lower.endsWith(`.${clean}`)
  })
}
