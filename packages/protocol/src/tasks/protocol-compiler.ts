import { Schema } from 'effect'
import {
  isoDateTime,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  strictStruct,
} from '../shared/schema.js'

const id = maxValue(minValue(Schema.String, 1), 200)
const shortText = maxValue(minValue(Schema.String, 1), 300)

/** Safe Probe Leases strictly allow read-only HTTP verbs. Mutating verbs are unrepresentable. */
export const safeProbeMethodSchema = Schema.Literals(['GET', 'HEAD', 'OPTIONS'])
export type SafeProbeMethod = Schema.Schema.Type<typeof safeProbeMethodSchema>

export const safeProbeLeaseSchema = mutableStruct({
  id,
  host: maxValue(minValue(Schema.String, 1), 255),
  allowedMethods: maxValue(mutableArray(safeProbeMethodSchema), 3),
  maxRequests: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
  ),
  usedRequests: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  createdAt: isoDateTime(Schema.String),
  expiresAt: isoDateTime(Schema.String),
  revokedAt: Schema.optional(isoDateTime(Schema.String)),
  grantedByDeviceId: Schema.optional(id),
  signature: Schema.optional(maxValue(minValue(Schema.String, 1), 512)),
})
export type SafeProbeLease = Schema.Schema.Type<typeof safeProbeLeaseSchema>

export const wireTraceEventSchema = mutableStruct({
  id,
  host: maxValue(minValue(Schema.String, 1), 255),
  method: maxValue(minValue(Schema.String, 1), 16),
  pathTemplate: maxValue(minValue(Schema.String, 1), 500),
  fromState: maxValue(minValue(Schema.String, 1), 120),
  toState: maxValue(minValue(Schema.String, 1), 120),
  statusCode: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isBetween({ minimum: 100, maximum: 599 })),
  ),
  requestFields: maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 80)), 32),
  responseFields: maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 80)), 32),
  observedAt: isoDateTime(Schema.String),
})
export type WireTraceEvent = Schema.Schema.Type<typeof wireTraceEventSchema>

export const mealyTransitionSchema = mutableStruct({
  fromState: maxValue(minValue(Schema.String, 1), 120),
  inputSymbol: shortText,
  method: maxValue(minValue(Schema.String, 1), 16),
  pathTemplate: maxValue(minValue(Schema.String, 1), 500),
  toState: maxValue(minValue(Schema.String, 1), 120),
  statusCode: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isBetween({ minimum: 100, maximum: 599 })),
  ),
  outputFields: maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 80)), 32),
})
export type MealyTransition = Schema.Schema.Type<typeof mealyTransitionSchema>

export const compiledProtocolServerSchema = mutableStruct({
  id,
  name: shortText,
  host: maxValue(minValue(Schema.String, 1), 255),
  initialState: maxValue(minValue(Schema.String, 1), 120),
  states: maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 120)), 64),
  transitions: maxValue(mutableArray(mealyTransitionSchema), 128),
  generatedMcpTools: maxValue(mutableArray(shortText), 64),
  sqliteExportDdl: maxValue(Schema.String, 16000),
  traceCount: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  createdAt: isoDateTime(Schema.String),
})
export type CompiledProtocolServer = Schema.Schema.Type<typeof compiledProtocolServerSchema>

export const browserObservedRequestSchema = mutableStruct({
  url: maxValue(minValue(Schema.String, 1), 2048),
  method: maxValue(minValue(Schema.String, 1), 16),
  status: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 100, maximum: 599 })),
    ),
  ),
  responseKeys: Schema.optional(
    maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 80)), 32),
  ),
})
export type BrowserObservedRequest = Schema.Schema.Type<typeof browserObservedRequestSchema>

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const SENSITIVE_FIELD_PATTERN =
  /(?:auth|cookie|token|secret|password|passwd|apikey|api_key|session|bearer|private)/i

function normalizePathTemplate(pathname: string): string {
  const parts = pathname
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment)) {
        return ':uuid'
      }
      if (/^\d+$/.test(segment)) return ':id'
      if (/^[0-9a-f]{16,}$/i.test(segment)) return ':hash'
      return segment.slice(0, 48)
    })
  return '/' + parts.join('/')
}

function stateLabelForPath(method: string, pathTemplate: string): string {
  const slug = pathTemplate
    .replace(/^\/+/, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase()
    .slice(0, 48)
  return `${method.toLowerCase()}_${slug || 'root'}`
}

/** Convert passive browser network logs into redacted, path-normalized wire trace inputs for one host. */
export function normalizeBrowserNetworkToWireTraces(
  entries: readonly BrowserObservedRequest[],
  host: string,
): Array<{
  host: string
  method: string
  pathTemplate: string
  fromState: string
  toState: string
  statusCode: number
  requestFields: string[]
  responseFields: string[]
}> {
  const targetHost = host.trim().toLowerCase()
  if (!targetHost) return []
  const result: Array<{
    host: string
    method: string
    pathTemplate: string
    fromState: string
    toState: string
    statusCode: number
    requestFields: string[]
    responseFields: string[]
  }> = []
  let currentState = 'init'
  for (const entry of entries) {
    let parsed: URL
    try {
      parsed = new URL(entry.url)
    } catch {
      continue
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue
    if (parsed.host.toLowerCase() !== targetHost) continue
    const method = entry.method.trim().toUpperCase()
    if (!method) continue
    const pathTemplate = normalizePathTemplate(parsed.pathname)
    const statusCode =
      typeof entry.status === 'number' && entry.status >= 100 && entry.status <= 599
        ? Math.trunc(entry.status)
        : 200
    const nextState =
      statusCode >= 400 ? `${currentState}_err` : stateLabelForPath(method, pathTemplate)
    const responseFields = (entry.responseKeys ?? [])
      .map((key) => key.trim())
      .filter((key) => key.length > 0 && key.length <= 80 && !SENSITIVE_FIELD_PATTERN.test(key))
      .slice(0, 32)
    result.push({
      host: targetHost,
      method,
      pathTemplate,
      fromState: currentState,
      toState: nextState,
      statusCode,
      requestFields: [],
      responseFields,
    })
    if (statusCode < 400) currentState = nextState
  }
  return result
}

/** Fail-closed Safe Probe Lease check: rejects expired, revoked, over-budget, host mismatch, or mutating verbs. */
export function evaluateSafeProbeLease(
  lease: SafeProbeLease | undefined,
  request: { host: string; method: string },
  nowMs: number,
): { allowed: boolean; reason: string } {
  if (!lease) return { allowed: false, reason: 'No active safe probe lease exists for this host.' }
  if (lease.revokedAt) return { allowed: false, reason: 'Safe probe lease has been revoked.' }
  const expiresMs = Date.parse(lease.expiresAt)
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    return { allowed: false, reason: 'Safe probe lease has expired.' }
  }
  const normHost = request.host.trim().toLowerCase()
  if (normHost !== lease.host.trim().toLowerCase()) {
    return { allowed: false, reason: 'Probe host does not match the leased host.' }
  }
  const method = request.method.trim().toUpperCase()
  if (!SAFE_METHODS.has(method) || !lease.allowedMethods.includes(method as SafeProbeMethod)) {
    return { allowed: false, reason: `HTTP method ${method} is blocked by the safe probe lease.` }
  }
  if (lease.usedRequests >= lease.maxRequests) {
    return { allowed: false, reason: 'Safe probe lease request budget is exhausted.' }
  }
  return { allowed: true, reason: 'Safe probe request permitted within lease bounds.' }
}

export const protocolCompilerToolInputSchema = strictStruct({
  action: Schema.Literals([
    'list_servers',
    'capture_trace',
    'capture_from_browser',
    'active_probe',
    'compile_server',
    'lift_to_meshware',
    'issue_probe_lease',
    'revoke_probe_lease',
    'export_sqlite_schema',
  ]),
  serverId: Schema.optional(id),
  leaseId: Schema.optional(id),
  host: Schema.optional(maxValue(minValue(Schema.String, 1), 255)),
  baseUrl: Schema.optional(maxValue(minValue(Schema.String, 1), 2048)),
  name: Schema.optional(shortText),
  method: Schema.optional(maxValue(minValue(Schema.String, 1), 16)),
  pathTemplate: Schema.optional(maxValue(minValue(Schema.String, 1), 500)),
  fromState: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
  toState: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
  statusCode: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 100, maximum: 599 })),
    ),
  ),
  maxRequests: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
    ),
  ),
  durationMinutes: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 240 })),
    ),
  ),
})
export type ProtocolCompilerToolInput = Schema.Schema.Type<typeof protocolCompilerToolInputSchema>
