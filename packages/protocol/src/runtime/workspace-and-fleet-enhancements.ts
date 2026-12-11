import { Schema } from 'effect'
import { mutableArray, mutableStruct } from '../shared/schema.js'

/** #5: Mobile cross-path direct endpoint upgrade planner (LAN <-> Tailscale/NetBird while on Relay). */
export const endpointPathKindSchema = Schema.Literals(['lan', 'vpn', 'relay'])
export type EndpointPathKind = Schema.Schema.Type<typeof endpointPathKindSchema>

export const directEndpointCandidateSchema = mutableStruct({
  address: Schema.String,
  kind: endpointPathKindSchema,
  priority: Schema.Number,
})
export type DirectEndpointCandidate = Schema.Schema.Type<typeof directEndpointCandidateSchema>

export function classifyEndpointPath(address: string): EndpointPathKind {
  try {
    const parsed = new URL(address)
    const host = parsed.hostname.toLowerCase()
    if (
      host.endsWith('.ts.net') ||
      host.endsWith('.netbird.cloud') ||
      host.endsWith('.netbird.selfhosted') ||
      /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)
    ) {
      return 'vpn'
    }
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.endsWith('.local') ||
      host.endsWith('.lan') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return 'lan'
    }
    return 'relay'
  } catch {
    return 'relay'
  }
}

/**
 * Plans candidate direct HTTP/HTTPS addresses preserving original protocol (never silently upgrading HTTP).
 * When currently on relay or after a network change, includes cross-path candidates (LAN + Tailscale/NetBird).
 */
export function planCrossPathDirectCandidates(input: {
  savedAddress: string
  advertisedAddresses: readonly string[]
  currentlyOnRelay: boolean
  networkChanged?: boolean
}): DirectEndpointCandidate[] {
  const savedKind = classifyEndpointPath(input.savedAddress)
  const crossPaths = input.currentlyOnRelay || Boolean(input.networkChanged)
  const seen = new Set<string>()
  const result: DirectEndpointCandidate[] = []
  const push = (address: string, priority: number) => {
    const clean = address.trim().replace(/\/+$/, '')
    if (!clean || seen.has(clean)) return
    const kind = classifyEndpointPath(clean)
    if (kind === 'relay') return
    if (!crossPaths && kind !== savedKind) return
    seen.add(clean)
    result.push({ address: clean, kind, priority })
  }
  push(input.savedAddress, 0)
  for (const addr of input.advertisedAddresses) {
    const kind = classifyEndpointPath(addr)
    push(addr, kind === savedKind ? 1 : 2)
  }
  return result.sort((a, b) => a.priority - b.priority)
}

/** #7: Unified one-tap voice dictation pill state machine (preserves existing draft text). */
export const voicePillModeSchema = Schema.Literals(['idle', 'recording', 'transcribing'])
export type VoicePillMode = Schema.Schema.Type<typeof voicePillModeSchema>

export const voicePillStateSchema = mutableStruct({
  mode: voicePillModeSchema,
  level: Schema.Number,
  autoSendOnFinish: Schema.Boolean,
  draftVisible: Schema.Boolean,
})
export type VoicePillState = Schema.Schema.Type<typeof voicePillStateSchema>

export function transitionVoicePill(
  state: VoicePillState,
  event:
    | { type: 'mic-tap'; hasDraftText: boolean }
    | { type: 'send-tap' }
    | { type: 'level'; value: number }
    | { type: 'escape' }
    | { type: 'transcript-ready' },
): VoicePillState {
  switch (event.type) {
    case 'mic-tap':
      if (state.mode === 'idle') {
        return {
          mode: 'recording',
          level: 0,
          autoSendOnFinish: false,
          draftVisible: event.hasDraftText,
        }
      }
      if (state.mode === 'recording') {
        return { ...state, mode: 'transcribing', autoSendOnFinish: false }
      }
      return state
    case 'send-tap':
      if (state.mode === 'recording') {
        return { ...state, mode: 'transcribing', autoSendOnFinish: true }
      }
      return state
    case 'level':
      return { ...state, level: Math.max(0, Math.min(1, event.value)) }
    case 'escape':
    case 'transcript-ready':
      return { mode: 'idle', level: 0, autoSendOnFinish: false, draftVisible: true }
  }
}

/** #11: Multi-repo extension & skill marketplaces with explicit trust gate. */
export const marketplaceSourceSchema = mutableStruct({
  id: Schema.String,
  name: Schema.String,
  repoUrl: Schema.String,
  trusted: Schema.Boolean,
  builtin: Schema.Boolean,
  lastError: Schema.optional(Schema.String),
  updatedAt: Schema.optional(Schema.String),
})
export type MarketplaceSource = Schema.Schema.Type<typeof marketplaceSourceSchema>

export const marketplaceCatalogItemSchema = mutableStruct({
  id: Schema.String,
  sourceId: Schema.String,
  name: Schema.String,
  description: Schema.String,
  kind: Schema.Literals(['extension', 'skill', 'mcp']),
  runsCode: Schema.Boolean,
  version: Schema.optional(Schema.String),
})
export type MarketplaceCatalogItem = Schema.Schema.Type<typeof marketplaceCatalogItemSchema>

export function canInstallMarketplaceItem(
  item: MarketplaceCatalogItem,
  source: MarketplaceSource | undefined,
): { allowed: boolean; reason: string } {
  if (!source) return { allowed: false, reason: 'Marketplace source not found.' }
  if (item.runsCode && !source.trusted && !source.builtin) {
    return {
      allowed: false,
      reason: `Mark marketplace "${source.name}" as trusted before installing executable packages.`,
    }
  }
  return { allowed: true, reason: 'Allowed' }
}

/** #13: Detached PTY 512 KiB replay ring buffer + bounded 16 KiB session metadata. */
export const PTY_REPLAY_MAX_BYTES = 512 * 1024
export const PTY_META_MAX_BYTES = 16 * 1024

export const ptyReplaySnapshotSchema = mutableStruct({
  sessionId: Schema.String,
  meta: Schema.optional(Schema.String),
  replayBase64: Schema.String,
  bytes: Schema.Number,
  truncated: Schema.Boolean,
})
export type PtyReplaySnapshot = Schema.Schema.Type<typeof ptyReplaySnapshotSchema>

export class PtyReplayRingBuffer {
  private readonly chunks: Uint8Array[] = []
  private totalBytes = 0
  private overflowed = false
  readonly maxBytes: number

  constructor(maxBytes = PTY_REPLAY_MAX_BYTES) {
    this.maxBytes = Math.max(1024, maxBytes)
  }

  append(chunk: Uint8Array): void {
    if (chunk.byteLength === 0) return
    if (chunk.byteLength >= this.maxBytes) {
      this.chunks.length = 0
      this.chunks.push(chunk.slice(chunk.byteLength - this.maxBytes))
      this.totalBytes = this.maxBytes
      this.overflowed = true
      return
    }
    this.chunks.push(chunk)
    this.totalBytes += chunk.byteLength
    while (this.totalBytes > this.maxBytes && this.chunks.length > 0) {
      const excess = this.totalBytes - this.maxBytes
      const first = this.chunks[0]!
      if (first.byteLength <= excess) {
        this.chunks.shift()
        this.totalBytes -= first.byteLength
      } else {
        this.chunks[0] = first.slice(excess)
        this.totalBytes -= excess
      }
      this.overflowed = true
    }
  }

  readAll(): { data: Uint8Array; bytes: number; truncated: boolean } {
    const out = new Uint8Array(this.totalBytes)
    let offset = 0
    for (const chunk of this.chunks) {
      out.set(chunk, offset)
      offset += chunk.byteLength
    }
    return { data: out, bytes: this.totalBytes, truncated: this.overflowed }
  }
}

export function validatePtySessionMeta(meta: string | undefined): string | undefined {
  if (meta === undefined) return undefined
  const bytes = new TextEncoder().encode(meta).byteLength
  if (bytes > PTY_META_MAX_BYTES) {
    throw new Error(`PTY session metadata exceeds ${PTY_META_MAX_BYTES} bytes (${bytes} bytes).`)
  }
  return meta
}

/** #16: Mobile optimistic new-thread + collapsible answered asks & activity projection. */
export const optimisticThreadDraftSchema = mutableStruct({
  localId: Schema.String,
  title: Schema.String,
  draftText: Schema.String,
  boundTaskId: Schema.optional(Schema.String),
  state: Schema.Literals(['optimistic', 'binding', 'bound', 'failed']),
  error: Schema.optional(Schema.String),
})
export type OptimisticThreadDraft = Schema.Schema.Type<typeof optimisticThreadDraftSchema>

export function projectCollapsibleAskCards<T extends { id: string; answered: boolean }>(
  asks: readonly T[],
  expandedAnsweredIds: ReadonlySet<string>,
): { open: T[]; collapsedAnswered: T[]; expandedAnswered: T[] } {
  const open: T[] = []
  const collapsedAnswered: T[] = []
  const expandedAnswered: T[] = []
  for (const ask of asks) {
    if (!ask.answered) open.push(ask)
    else if (expandedAnsweredIds.has(ask.id)) expandedAnswered.push(ask)
    else collapsedAnswered.push(ask)
  }
  return { open, collapsedAnswered, expandedAnswered }
}

/** #17: Smooth 300ms ease-out cursor glide + dead-air clip cutter for agent recordings. */
export const cursorPointSchema = mutableStruct({
  x: Schema.Number,
  y: Schema.Number,
  tMs: Schema.Number,
  click: Schema.optional(Schema.Boolean),
})
export type CursorPoint = Schema.Schema.Type<typeof cursorPointSchema>

export function computeCursorGlideFrames(input: {
  from: { x: number; y: number }
  to: { x: number; y: number }
  startMs: number
  durationMs?: number
  fps?: number
}): CursorPoint[] {
  const duration = Math.max(50, input.durationMs ?? 300)
  const fps = Math.max(10, input.fps ?? 30)
  const steps = Math.max(2, Math.round((duration / 1000) * fps))
  const frames: CursorPoint[] = []
  for (let i = 0; i <= steps; i++) {
    const u = i / steps
    const eased = 1 - Math.pow(1 - u, 3) // cubic ease-out
    frames.push({
      x: Math.round((input.from.x + (input.to.x - input.from.x) * eased) * 10) / 10,
      y: Math.round((input.from.y + (input.to.y - input.from.y) * eased) * 10) / 10,
      tMs: Math.round(input.startMs + duration * u),
      click: i === steps,
    })
  }
  return frames
}

export const clipSegmentSchema = mutableStruct({
  startMs: Schema.Number,
  endMs: Schema.Number,
})
export type ClipSegment = Schema.Schema.Type<typeof clipSegmentSchema>

export function computeDeadAirCuts(input: {
  eventTimestampsMs: readonly number[]
  totalDurationMs: number
  maxIdleGapMs?: number
  padMs?: number
}): ClipSegment[] {
  if (input.totalDurationMs <= 0) return []
  const maxGap = Math.max(500, input.maxIdleGapMs ?? 2000)
  const pad = Math.max(100, input.padMs ?? 400)
  const sorted = [...input.eventTimestampsMs]
    .filter((t) => t >= 0 && t <= input.totalDurationMs)
    .sort((a, b) => a - b)
  if (sorted.length === 0) return [{ startMs: 0, endMs: Math.min(input.totalDurationMs, maxGap) }]
  const segments: ClipSegment[] = []
  let segStart = Math.max(0, sorted[0]! - pad)
  let segEnd = Math.min(input.totalDurationMs, sorted[0]! + pad)
  for (let i = 1; i < sorted.length; i++) {
    const t = sorted[i]!
    if (t - segEnd <= maxGap) {
      segEnd = Math.min(input.totalDurationMs, t + pad)
    } else {
      segments.push({ startMs: segStart, endMs: segEnd })
      segStart = Math.max(0, t - pad)
      segEnd = Math.min(input.totalDurationMs, t + pad)
    }
  }
  segments.push({ startMs: segStart, endMs: segEnd })
  return segments
}

/** #18: Shared-prefix thread & Bot conversation forking. */
export const threadForkRequestSchema = mutableStruct({
  sourceTaskId: Schema.String,
  upToMessageId: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  systemOverride: Schema.optional(Schema.String),
})
export type ThreadForkRequest = Schema.Schema.Type<typeof threadForkRequestSchema>

export const threadForkResultSchema = mutableStruct({
  taskId: Schema.String,
  sourceTaskId: Schema.String,
  sharedPrefixCount: Schema.Number,
  title: Schema.String,
})
export type ThreadForkResult = Schema.Schema.Type<typeof threadForkResultSchema>

/** #19: First-class local model auto-discovery descriptors. */
export const localModelServerSchema = mutableStruct({
  provider: Schema.Literals(['ollama', 'lmstudio', 'llamacpp', 'vllm']),
  baseUrl: Schema.String,
  reachable: Schema.Boolean,
  models: mutableArray(
    mutableStruct({
      id: Schema.String,
      contextWindow: Schema.optional(Schema.Number),
      supportsTools: Schema.Boolean,
    }),
  ),
})
export type LocalModelServer = Schema.Schema.Type<typeof localModelServerSchema>

/** #23: Redacted diagnostics bundle + browser-to-phone pairing handoff. */
export const redactedDiagnosticsBundleSchema = mutableStruct({
  generatedAt: Schema.String,
  runtimeVersion: Schema.String,
  platform: Schema.String,
  summary: Schema.String,
  redactedEntries: mutableArray(Schema.String),
  secretsRedactedCount: Schema.Number,
})
export type RedactedDiagnosticsBundle = Schema.Schema.Type<typeof redactedDiagnosticsBundleSchema>

export function redactDiagnosticText(raw: string): { text: string; redactedCount: number } {
  let count = 0
  const patterns: RegExp[] = [
    /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
    /\b(?:sk|ghp|gho|xoxb|xoxp|xapp|AIza)[A-Za-z0-9_-]{12,}\b/g,
    /([?&](?:token|secret|key|auth|password)=)[^&\s]+/gi,
    /((?:token|secret|password|api_key|apiKey)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi,
  ]
  let text = raw
  for (const rx of patterns) {
    text = text.replace(rx, (match, prefix) => {
      count++
      return typeof prefix === 'string' && prefix.length < match.length
        ? `${prefix}[REDACTED]`
        : '[REDACTED]'
    })
  }
  return { text, redactedCount: count }
}

export const browserPhonePairingHandoffSchema = mutableStruct({
  code: Schema.String,
  address: Schema.String,
  expiresAt: Schema.String,
  qrPayload: Schema.String,
})
export type BrowserPhonePairingHandoff = Schema.Schema.Type<typeof browserPhonePairingHandoffSchema>

/** #24: Speculative transport pre-warm policy + custom request headers helper spec. */
export const customHeadersHelperConfigSchema = mutableStruct({
  command: Schema.String,
  args: Schema.optional(mutableArray(Schema.String)),
  timeoutMs: Schema.optional(Schema.Number),
  cacheTtlSeconds: Schema.optional(Schema.Number),
})
export type CustomHeadersHelperConfig = Schema.Schema.Type<typeof customHeadersHelperConfigSchema>

export function shouldStartSpeculativePrewarm(input: {
  alreadyConnected: boolean
  turnAlreadyStarted: boolean
  offline: boolean
}): boolean {
  return !input.alreadyConnected && !input.turnAlreadyStarted && !input.offline
}

/** #27: Feishu / Lark Bot connector schema, normalizer & outbox. */
export const larkConnectorConfigSchema = mutableStruct({
  enabled: Schema.Boolean,
  appId: Schema.String,
  appSecretEnv: Schema.String,
  domain: Schema.Literals(['feishu', 'lark']),
  whoCanAsk: Schema.Literals(['owner-only', 'allowlist', 'workspace']),
  allowedOpenIds: mutableArray(Schema.String),
})
export type LarkConnectorConfig = Schema.Schema.Type<typeof larkConnectorConfigSchema>

export function normalizeLarkMessageText(raw: string): string {
  return raw
    .replace(/<at\b[^>]*>.*?<\/at>/gi, '')
    .replace(/@_user_\d+\b/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** #28: Per-model skill catalog layout, WebFetch allow-list auto-skip, and harness lock reason. */
export const skillCatalogLayoutSchema = Schema.Literals(['flat', 'grouped-by-plugin', 'compact'])
export type SkillCatalogLayout = Schema.Schema.Type<typeof skillCatalogLayoutSchema>

export const webFetchPolicySchema = mutableStruct({
  allowRulesSkipAsk: Schema.Boolean,
  allowedHosts: mutableArray(Schema.String),
})
export type WebFetchPolicy = Schema.Schema.Type<typeof webFetchPolicySchema>

export function shouldSkipWebFetchApproval(url: string, policy: WebFetchPolicy): boolean {
  if (!policy.allowRulesSkipAsk) return false
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase()
    return policy.allowedHosts.some((entry) => {
      const rule = entry.trim().toLowerCase()
      if (!rule) return false
      if (rule.startsWith('*.')) return host === rule.slice(2) || host.endsWith(rule.slice(1))
      return host === rule
    })
  } catch {
    return false
  }
}

export const harnessLockReasonSchema = mutableStruct({
  locked: Schema.Boolean,
  reason: Schema.String,
  canUnlock: Schema.Boolean,
})
export type HarnessLockReason = Schema.Schema.Type<typeof harnessLockReasonSchema>
