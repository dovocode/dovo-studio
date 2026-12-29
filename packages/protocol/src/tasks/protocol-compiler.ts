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

export const conservedEscrowAccountSchema = mutableStruct({
  id,
  resourceName: shortText,
  totalQuota: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  localQuota: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  allocated: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  quarantinedAllocated: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  revision: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  updatedAt: isoDateTime(Schema.String),
})
export type ConservedEscrowAccount = Schema.Schema.Type<typeof conservedEscrowAccountSchema>

export const conservedEscrowAllocationSchema = mutableStruct({
  id,
  accountId: id,
  amount: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  purpose: shortText,
  state: Schema.Literals(['committed_local', 'quarantined', 'reconciled', 'rolled_back']),
  createdAt: isoDateTime(Schema.String),
  reconciledAt: Schema.optional(isoDateTime(Schema.String)),
})
export type ConservedEscrowAllocation = Schema.Schema.Type<typeof conservedEscrowAllocationSchema>

export const commonsSponsorPledgeSchema = mutableStruct({
  sponsorId: id,
  sponsorName: shortText,
  maxCapCents: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
})
export type CommonsSponsorPledge = Schema.Schema.Type<typeof commonsSponsorPledgeSchema>

export const commonsSponsorShareSchema = mutableStruct({
  sponsorId: id,
  sponsorName: shortText,
  maxCapCents: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  shareCents: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
})
export type CommonsSponsorShare = Schema.Schema.Type<typeof commonsSponsorShareSchema>

export const commonsFundingPoolSchema = mutableStruct({
  id,
  title: shortText,
  upstreamTarget: shortText,
  targetCents: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  status: Schema.Literals(['open', 'settled', 'cancelled']),
  pledges: maxValue(mutableArray(commonsSponsorPledgeSchema), 64),
  shares: maxValue(mutableArray(commonsSponsorShareSchema), 64),
  draftTaskSummary: Schema.optional(maxValue(Schema.String, 2000)),
  createdAt: isoDateTime(Schema.String),
  settledAt: Schema.optional(isoDateTime(Schema.String)),
})
export type CommonsFundingPool = Schema.Schema.Type<typeof commonsFundingPoolSchema>

export const escrowSettlementRailSchema = Schema.Literals([
  'manual_sepa',
  'stripe_link',
  'escrow_voucher',
  'lightning',
  'internal_ledger',
])
export type EscrowSettlementRail = Schema.Schema.Type<typeof escrowSettlementRailSchema>

export const escrowSettlementStatusSchema = Schema.Literals(['prepared', 'settled', 'refunded'])
export type EscrowSettlementStatus = Schema.Schema.Type<typeof escrowSettlementStatusSchema>

export const escrowSettlementReceiptSchema = mutableStruct({
  id,
  requestId: id,
  accountId: id,
  allocationId: id,
  channelId: id,
  milestoneKey: maxValue(minValue(Schema.String, 1), 120),
  amountCents: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  currency: maxValue(minValue(Schema.String, 3), 8),
  rail: escrowSettlementRailSchema,
  invoiceRef: shortText,
  status: escrowSettlementStatusSchema,
  oracleGateId: Schema.optional(id),
  witnessId: Schema.optional(id),
  externalReference: Schema.optional(shortText),
  refundReason: Schema.optional(shortText),
  proofHash: maxValue(minValue(Schema.String, 16), 128),
  createdAt: isoDateTime(Schema.String),
  settledAt: Schema.optional(isoDateTime(Schema.String)),
  refundedAt: Schema.optional(isoDateTime(Schema.String)),
})
export type EscrowSettlementReceipt = Schema.Schema.Type<typeof escrowSettlementReceiptSchema>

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

/** Fail-closed settlement release gate mirroring Lean 4 ProofCarryingProtocols. */
export function evaluateSettlementReleaseGate(input: {
  milestoneApproved: boolean
  oraclePassed: boolean
  amountCents: number
  remainingLocalQuota: number
}): { allowed: boolean; reason: string } {
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
    return { allowed: false, reason: 'Settlement amount must be a positive integer.' }
  }
  if (!input.milestoneApproved) {
    return { allowed: false, reason: 'Settlement requires an approved milestone state.' }
  }
  if (!input.oraclePassed) {
    return { allowed: false, reason: 'Settlement requires a passing Blinded Oracle Gate verdict.' }
  }
  if (input.amountCents > input.remainingLocalQuota) {
    return { allowed: false, reason: 'Settlement amount exceeds remaining conserved escrow quota.' }
  }
  return {
    allowed: true,
    reason: 'Settlement satisfies milestone approval, oracle, and escrow gates.',
  }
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

/** Pure conservation check mirroring Lean 4 ConservedEscrow: never exceeds local or total quota. */
export function evaluateEscrowAllocation(
  account: Pick<ConservedEscrowAccount, 'totalQuota' | 'localQuota' | 'allocated'>,
  amount: number,
): { allowed: boolean; remainingAfter: number; reason: string } {
  if (!Number.isInteger(amount) || amount <= 0) {
    return {
      allowed: false,
      remainingAfter: Math.max(0, account.localQuota - account.allocated),
      reason: 'Allocation amount must be a positive integer.',
    }
  }
  if (account.localQuota > account.totalQuota) {
    return {
      allowed: false,
      remainingAfter: 0,
      reason: 'Local escrow quota exceeds conserved total quota.',
    }
  }
  if (account.allocated + amount > account.localQuota) {
    return {
      allowed: false,
      remainingAfter: Math.max(0, account.localQuota - account.allocated),
      reason: 'Allocation exceeds conserved local escrow quota.',
    }
  }
  return {
    allowed: true,
    remainingAfter: account.localQuota - (account.allocated + amount),
    reason: 'Allocation stays within conserved local escrow quota.',
  }
}

/** Deterministic water-filling capped equal-share settlement mirroring Lean 4 ConservedEscrow. */
export function computeCappedEqualShares(
  targetCents: number,
  pledges: readonly CommonsSponsorPledge[],
): {
  funded: boolean
  totalAllocatedCents: number
  shortfallCents: number
  shares: CommonsSponsorShare[]
} {
  const target = Math.max(0, Math.trunc(targetCents))
  const sorted = [...pledges].sort((a, b) =>
    a.maxCapCents !== b.maxCapCents
      ? a.maxCapCents - b.maxCapCents
      : a.sponsorId.localeCompare(b.sponsorId),
  )
  const shareMap = new Map<string, number>()
  let remaining = target
  for (let i = 0; i < sorted.length; i++) {
    const sponsor = sorted[i]!
    const leftCount = sorted.length - i
    const fair = Math.floor(remaining / leftCount)
    const pay = Math.min(sponsor.maxCapCents, fair)
    shareMap.set(sponsor.sponsorId, pay)
    remaining -= pay
  }
  // Distribute integer rounding pennies deterministically among sponsors with cap headroom.
  if (remaining > 0) {
    for (const sponsor of sorted) {
      if (remaining <= 0) break
      const current = shareMap.get(sponsor.sponsorId) ?? 0
      const headroom = sponsor.maxCapCents - current
      if (headroom > 0) {
        const extra = Math.min(headroom, remaining)
        shareMap.set(sponsor.sponsorId, current + extra)
        remaining -= extra
      }
    }
  }
  const shares: CommonsSponsorShare[] = pledges.map((pledge) => ({
    sponsorId: pledge.sponsorId,
    sponsorName: pledge.sponsorName,
    maxCapCents: pledge.maxCapCents,
    shareCents: shareMap.get(pledge.sponsorId) ?? 0,
  }))
  const totalAllocatedCents = shares.reduce((sum, s) => sum + s.shareCents, 0)
  const shortfallCents = Math.max(0, target - totalAllocatedCents)
  return {
    funded: target > 0 && shortfallCents === 0,
    totalAllocatedCents,
    shortfallCents,
    shares,
  }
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
    'escrow_status',
    'escrow_init',
    'escrow_allocate',
    'escrow_reconcile',
    'prepare_settlement',
    'execute_settlement',
    'confirm_settlement',
    'refund_settlement',
    'list_settlements',
    'commons_pledge',
    'commons_settle',
  ]),
  serverId: Schema.optional(id),
  leaseId: Schema.optional(id),
  accountId: Schema.optional(id),
  poolId: Schema.optional(id),
  receiptId: Schema.optional(id),
  requestId: Schema.optional(id),
  channelId: Schema.optional(id),
  oracleGateId: Schema.optional(id),
  witnessId: Schema.optional(id),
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
  amount: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(1)),
    ),
  ),
  totalQuota: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(1)),
    ),
  ),
  localQuota: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
  ),
  purpose: Schema.optional(shortText),
  currency: Schema.optional(maxValue(minValue(Schema.String, 3), 8)),
  rail: Schema.optional(escrowSettlementRailSchema),
  invoiceRef: Schema.optional(shortText),
  sponsorId: Schema.optional(id),
  sponsorName: Schema.optional(shortText),
  targetCents: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(1)),
    ),
  ),
  maxCapCents: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(1)),
    ),
  ),
})
export type ProtocolCompilerToolInput = Schema.Schema.Type<typeof protocolCompilerToolInputSchema>
