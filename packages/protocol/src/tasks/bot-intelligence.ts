import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct, strictStruct } from '../shared/schema.js'

const id = maxValue(minValue(Schema.String, 1), 200)
const shortText = maxValue(minValue(Schema.String, 1), 500)

// ---------------------------------------------------------------------------
// 1. Zero-Token Pre-Wake Signal Gate
// ---------------------------------------------------------------------------

export interface BotSignalSnapshot {
  repoHeads?: Record<string, string>
  openPrStates?: Record<string, string>
  unreadEventOffsets?: Record<string, number>
  connectorHashes?: Record<string, string>
  dueBotItemIds?: string[]
}

export interface BotSignalDeltaResult {
  changed: boolean
  fingerprint: string
  changes: string[]
  summary: string
}

export function computeBotSignalFingerprint(snapshot: BotSignalSnapshot): string {
  const canonical = {
    repoHeads: Object.entries(snapshot.repoHeads ?? {}).sort(([a], [b]) => a.localeCompare(b)),
    openPrStates: Object.entries(snapshot.openPrStates ?? {}).sort(([a], [b]) =>
      a.localeCompare(b),
    ),
    unreadEventOffsets: Object.entries(snapshot.unreadEventOffsets ?? {}).sort(([a], [b]) =>
      a.localeCompare(b),
    ),
    connectorHashes: Object.entries(snapshot.connectorHashes ?? {}).sort(([a], [b]) =>
      a.localeCompare(b),
    ),
    dueBotItemIds: [...(snapshot.dueBotItemIds ?? [])].sort(),
  }
  return JSON.stringify(canonical)
}

export function evaluateBotSignalDelta(
  previous: BotSignalSnapshot | undefined,
  current: BotSignalSnapshot,
): BotSignalDeltaResult {
  const fingerprint = computeBotSignalFingerprint(current)
  if (!previous) {
    const changes: string[] = []
    if (current.dueBotItemIds?.length)
      changes.push(`${current.dueBotItemIds.length} due Bot item(s)`)
    if (Object.keys(current.openPrStates ?? {}).length)
      changes.push(`${Object.keys(current.openPrStates ?? {}).length} tracked PR state(s)`)
    if (Object.keys(current.repoHeads ?? {}).length)
      changes.push(`${Object.keys(current.repoHeads ?? {}).length} repo head(s)`)
    return {
      changed: true,
      fingerprint,
      changes: changes.length ? changes : ['Initial baseline check'],
      summary: changes.length
        ? `Initial snapshot: ${changes.join(', ')}`
        : 'Initial baseline check',
    }
  }

  const prevFp = computeBotSignalFingerprint(previous)
  if (prevFp === fingerprint) {
    return {
      changed: false,
      fingerprint,
      changes: [],
      summary: 'No signal changes since last check.',
    }
  }

  const changes: string[] = []
  for (const [repo, head] of Object.entries(current.repoHeads ?? {})) {
    if (previous.repoHeads?.[repo] !== head)
      changes.push(`Repo ${repo} moved to ${head.slice(0, 8)}`)
  }
  for (const [pr, state] of Object.entries(current.openPrStates ?? {})) {
    if (previous.openPrStates?.[pr] !== state)
      changes.push(`PR ${pr} changed (${previous.openPrStates?.[pr] ?? 'new'} -> ${state})`)
  }
  for (const [src, offset] of Object.entries(current.unreadEventOffsets ?? {})) {
    if ((previous.unreadEventOffsets?.[src] ?? -1) !== offset)
      changes.push(`Events on ${src} advanced to offset ${offset}`)
  }
  for (const [conn, hash] of Object.entries(current.connectorHashes ?? {})) {
    if (previous.connectorHashes?.[conn] !== hash) changes.push(`Connector ${conn} updated`)
  }
  const prevDue = new Set(previous.dueBotItemIds ?? [])
  const newDue = (current.dueBotItemIds ?? []).filter((item) => !prevDue.has(item))
  if (newDue.length) changes.push(`${newDue.length} newly due Bot item(s)`)

  return {
    changed: true,
    fingerprint,
    changes: changes.length ? changes : ['Watched source state changed'],
    summary: changes.slice(0, 6).join('; ') || 'Watched source state changed',
  }
}

// ---------------------------------------------------------------------------
// 2. Two-Tier Scout / Closer Routing
// ---------------------------------------------------------------------------

export const botTierConfigSchema = mutableStruct({
  botId: id,
  scoutAgentId: Schema.optional(id),
  closerAgentId: Schema.optional(id),
  escalateOnFileChanges: Schema.Boolean,
  escalateOnFailures: Schema.Boolean,
})
export type BotTierConfig = Schema.Schema.Type<typeof botTierConfigSchema>

// ---------------------------------------------------------------------------
// 3. Tiered Autonomy Ladder + Earned Trust Promotion
// ---------------------------------------------------------------------------

export const botAutonomyLevelSchema = Schema.Literals(['shadow', 'suggest', 'draft', 'auto-act'])
export type BotAutonomyLevel = Schema.Schema.Type<typeof botAutonomyLevelSchema>

export const botAutonomyPolicySchema = mutableStruct({
  botId: id,
  actionKind: shortText,
  level: botAutonomyLevelSchema,
  consecutiveApprovals: Schema.Number,
  totalApprovals: Schema.Number,
  totalRejections: Schema.Number,
  updatedAt: Schema.String,
})
export type BotAutonomyPolicy = Schema.Schema.Type<typeof botAutonomyPolicySchema>

export interface BotTrustPromotionCandidate {
  botId: string
  actionKind: string
  currentLevel: BotAutonomyLevel
  recommendedLevel: BotAutonomyLevel
  consecutiveApprovals: number
  reason: string
}

export function evaluateTrustPromotion(
  policy: BotAutonomyPolicy,
  threshold = 5,
): BotTrustPromotionCandidate | null {
  if (policy.level === 'auto-act') return null
  if (policy.consecutiveApprovals < threshold) return null
  const nextLevel: BotAutonomyLevel =
    policy.level === 'shadow' ? 'suggest' : policy.level === 'suggest' ? 'draft' : 'auto-act'
  return {
    botId: policy.botId,
    actionKind: policy.actionKind,
    currentLevel: policy.level,
    recommendedLevel: nextLevel,
    consecutiveApprovals: policy.consecutiveApprovals,
    reason: `${policy.consecutiveApprovals} consecutive approved "${policy.actionKind}" actions with 0 recent rejections.`,
  }
}

// ---------------------------------------------------------------------------
// 4. Dismiss Feedback Loop & Bot Calibration Scorecard
// ---------------------------------------------------------------------------

export const botDismissReasonSchema = Schema.Literals([
  'too-noisy',
  'low-priority',
  'wrong-scope',
  'already-handled',
  'not-now',
])
export type BotDismissReason = Schema.Schema.Type<typeof botDismissReasonSchema>

export interface BotCalibrationEvent {
  outcome: 'accepted' | 'dismissed'
  reason?: BotDismissReason
  costUsd?: number
  createdAt: string
}

export interface BotCalibrationScorecard {
  botId: string
  accepted: number
  dismissed: number
  acceptanceRate: number
  dismissRate: number
  totalCostUsd: number
  costPerAcceptedUsd: number
  topDismissReasons: Array<{ reason: BotDismissReason; count: number }>
  autoThrottleRecommended: boolean
  recommendation?: string
}

export function computeBotCalibrationScorecard(
  botId: string,
  events: readonly BotCalibrationEvent[],
): BotCalibrationScorecard {
  let accepted = 0
  let dismissed = 0
  let totalCostUsd = 0
  const reasonCounts = new Map<BotDismissReason, number>()

  for (const ev of events) {
    if (ev.outcome === 'accepted') accepted++
    else {
      dismissed++
      if (ev.reason) reasonCounts.set(ev.reason, (reasonCounts.get(ev.reason) ?? 0) + 1)
    }
    totalCostUsd += ev.costUsd ?? 0
  }

  const total = accepted + dismissed
  const acceptanceRate = total ? Math.round((accepted / total) * 1000) / 1000 : 1
  const dismissRate = total ? Math.round((dismissed / total) * 1000) / 1000 : 0
  const topDismissReasons = [...reasonCounts.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count)
  const autoThrottleRecommended = total >= 4 && dismissRate >= 0.5

  return {
    botId,
    accepted,
    dismissed,
    acceptanceRate,
    dismissRate,
    totalCostUsd: Math.round(totalCostUsd * 10_000) / 10_000,
    costPerAcceptedUsd: accepted > 0 ? Math.round((totalCostUsd / accepted) * 10_000) / 10_000 : 0,
    topDismissReasons,
    autoThrottleRecommended,
    ...(autoThrottleRecommended
      ? {
          recommendation: `Dismiss rate is ${Math.round(dismissRate * 100)}% (${dismissed}/${total}). Tighten proactive rules or lower autonomy level.`,
        }
      : {}),
  }
}

export function distillDismissReasonRule(reason: BotDismissReason, context?: string): string {
  const scope = context?.trim() ? ` (${context.trim().slice(0, 80)})` : ''
  switch (reason) {
    case 'too-noisy':
      return `Reduce alert frequency and batch low-severity notices${scope}.`
    case 'low-priority':
      return `Skip low-priority cosmetic/minor alerts unless requested${scope}.`
    case 'wrong-scope':
      return `Stay strictly within assigned repositories and responsibilities${scope}.`
    case 'already-handled':
      return `Verify current PR/issue/thread state before surfacing duplicate alerts${scope}.`
    case 'not-now':
      return `Defer non-urgent suggestions until active work settles${scope}.`
  }
}

// ---------------------------------------------------------------------------
// 5. Working World-State Memory Ledger (TTL + Compact Header)
// ---------------------------------------------------------------------------

export const botWorldStateEntrySchema = mutableStruct({
  key: maxValue(minValue(Schema.String, 1), 120),
  value: maxValue(Schema.String, 2000),
  category: Schema.Literals(['policy', 'world-state', 'cursor']),
  expiresAt: Schema.optional(Schema.String),
  updatedAt: Schema.String,
})
export type BotWorldStateEntry = Schema.Schema.Type<typeof botWorldStateEntrySchema>

export function pruneExpiredBotWorldState(
  entries: readonly BotWorldStateEntry[],
  nowMs = Date.now(),
): { active: BotWorldStateEntry[]; expiredKeys: string[] } {
  const active: BotWorldStateEntry[] = []
  const expiredKeys: string[] = []
  for (const entry of entries) {
    if (entry.expiresAt && Date.parse(entry.expiresAt) <= nowMs) {
      expiredKeys.push(entry.key)
    } else {
      active.push(entry)
    }
  }
  return { active, expiredKeys }
}

export function formatBotWorldStateHeader(
  entries: readonly BotWorldStateEntry[],
  maxChars = 1000,
): string {
  if (!entries.length) return ''
  const lines = entries.map((e) => `- [${e.category}] ${e.key}: ${e.value.slice(0, 180)}`)
  return lines.join('\n').slice(0, maxChars)
}

// ---------------------------------------------------------------------------
// 6. Typed Bot-to-Bot Work Handoffs & Room Blackboard
// ---------------------------------------------------------------------------

export const botTypedHandoffSchema = mutableStruct({
  id: id,
  fromBotId: id,
  toBotId: id,
  subjectKey: Schema.optional(shortText),
  worktreeTaskId: Schema.optional(id),
  failingVerifyCommand: Schema.optional(shortText),
  blastRadius: Schema.Literals(['low', 'medium', 'high']),
  summary: maxValue(minValue(Schema.String, 1), 2000),
  hopCount: Schema.Number,
  status: Schema.Literals(['queued', 'accepted', 'completed', 'rejected']),
  createdAt: Schema.String,
})
export type BotTypedHandoff = Schema.Schema.Type<typeof botTypedHandoffSchema>

// ---------------------------------------------------------------------------
// 7. Smart Bot-Started Thread Helpers
// ---------------------------------------------------------------------------

export function classifyBotWorkerOutcome(task: {
  status: string
  error?: string
  files?: readonly unknown[]
  pendingApprovalCount?: number
}): 'actionable' | 'quiet' {
  if (task.status === 'failed' || Boolean(task.error)) return 'actionable'
  if ((task.files?.length ?? 0) > 0) return 'actionable'
  if ((task.pendingApprovalCount ?? 0) > 0) return 'actionable'
  if (task.status === 'review') return 'actionable'
  return 'quiet'
}

export function shouldBubbleBotThreadToInbox(task: {
  status: string
  error?: string
  files?: readonly unknown[]
  pendingApprovals?: readonly unknown[]
  pendingQuestions?: readonly unknown[]
}): boolean {
  if (task.status === 'failed' || Boolean(task.error)) return true
  if ((task.pendingApprovals?.length ?? 0) > 0 || (task.pendingQuestions?.length ?? 0) > 0)
    return true
  if (task.status === 'review' && (task.files?.length ?? 0) > 0) return true
  return false
}

export function inferBotTargetRepositoryId(
  signalText: string,
  repositories: readonly { id: string; name: string; path?: string }[],
  fallbackRepoId: string,
): string {
  const lower = signalText.toLowerCase()
  for (const repo of repositories) {
    if (repo.name && repo.name.length >= 2 && lower.includes(repo.name.toLowerCase())) {
      return repo.id
    }
  }
  return fallbackRepoId
}

// ---------------------------------------------------------------------------
// Unified Compact MCP Tool Schema (`bot_intelligence` — deferred via `code`)
// ---------------------------------------------------------------------------

export const botIntelligenceToolInputSchema = strictStruct({
  action: Schema.Literals([
    'signal_gate',
    'scorecard',
    'record_feedback',
    'autonomy_list',
    'autonomy_set',
    'world_state_list',
    'world_state_set',
    'world_state_sweep',
    'typed_handoff',
    'room_blackboard_get',
    'room_blackboard_set',
    'simulate_24h',
    'adopt_thread',
    'rollup_quiet_runs',
  ]),
  botId: Schema.optional(id),
  taskId: Schema.optional(id),
  toBotId: Schema.optional(id),
  roomId: Schema.optional(id),
  actionKind: Schema.optional(shortText),
  level: Schema.optional(botAutonomyLevelSchema),
  outcome: Schema.optional(Schema.Literals(['accepted', 'dismissed'])),
  reason: Schema.optional(botDismissReasonSchema),
  key: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
  value: Schema.optional(maxValue(Schema.String, 2000)),
  category: Schema.optional(Schema.Literals(['policy', 'world-state', 'cursor'])),
  expiresAt: Schema.optional(Schema.String),
  summary: Schema.optional(maxValue(Schema.String, 2000)),
  failingVerifyCommand: Schema.optional(shortText),
  blastRadius: Schema.optional(Schema.Literals(['low', 'medium', 'high'])),
  parentTaskId: Schema.optional(id),
  repositoryId: Schema.optional(id),
  keys: Schema.optional(mutableArray(shortText).pipe(Schema.check(Schema.isMaxLength(20)))),
})
export type BotIntelligenceToolInput = Schema.Schema.Type<typeof botIntelligenceToolInputSchema>
