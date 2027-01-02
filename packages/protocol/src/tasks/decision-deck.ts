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
const shortText = maxValue(minValue(Schema.String, 1), 400)

export const decisionDeckItemKindSchema = Schema.Literals([
  'approval',
  'question',
  'bot_takeover',
  'captcha',
  'merge_conflict',
  'promotion',
  'budget_pause',
  'egress_prompt',
  'lesson_proposal',
  'operation_approval',
])
export type DecisionDeckItemKind = Schema.Schema.Type<typeof decisionDeckItemKindSchema>

export const decisionDeckUrgencySchema = Schema.Literals(['critical', 'high', 'normal'])
export type DecisionDeckUrgency = Schema.Schema.Type<typeof decisionDeckUrgencySchema>

export const decisionDeckActionChoiceSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 64),
  label: maxValue(minValue(Schema.String, 1), 120),
  hotkey: Schema.optional(maxValue(Schema.String, 8)),
  style: Schema.Literals(['primary', 'secondary', 'destructive']),
})
export type DecisionDeckActionChoice = Schema.Schema.Type<typeof decisionDeckActionChoiceSchema>

export const decisionDeckItemSchema = mutableStruct({
  id,
  kind: decisionDeckItemKindSchema,
  runtimeId: id,
  runtimeName: shortText,
  taskId: Schema.optional(id),
  botId: Schema.optional(id),
  title: shortText,
  summary: maxValue(Schema.String, 2000),
  urgency: decisionDeckUrgencySchema,
  createdAt: isoDateTime(Schema.String),
  expiresAt: Schema.optional(isoDateTime(Schema.String)),
  previewCode: Schema.optional(maxValue(Schema.String, 4000)),
  screenshotUrl: Schema.optional(maxValue(Schema.String, 2000)),
  operationId: Schema.optional(id),
  digest: Schema.optional(maxValue(Schema.String, 128)),
  actionChoices: maxValue(mutableArray(decisionDeckActionChoiceSchema), 6),
})
export type DecisionDeckItem = Schema.Schema.Type<typeof decisionDeckItemSchema>

export const taskDecisionDeckPauseSchema = mutableStruct({
  itemId: id,
  title: shortText,
  summary: maxValue(Schema.String, 2000),
  createdAt: isoDateTime(Schema.String),
})
export type TaskDecisionDeckPause = Schema.Schema.Type<typeof taskDecisionDeckPauseSchema>

export const decisionDeckResolutionSchema = mutableStruct({
  itemId: id,
  requestId: id,
  decision: Schema.Literals(['approve', 'deny', 'snooze', 'answer', 'takeover', 'pause_all']),
  note: Schema.optional(maxValue(Schema.String, 2000)),
  resolvedAt: isoDateTime(Schema.String),
  deviceId: Schema.optional(id),
})
export type DecisionDeckResolution = Schema.Schema.Type<typeof decisionDeckResolutionSchema>

export const autopilotBudgetSchema = mutableStruct({
  maxSpendUsd: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
  maxDurationMinutes: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(1)),
    ),
  ),
  maxRepeatedErrorCount: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 2, maximum: 20 })),
    ),
  ),
  active: Schema.Boolean,
})
export type AutopilotBudget = Schema.Schema.Type<typeof autopilotBudgetSchema>

export const morningExecutiveBriefSchema = mutableStruct({
  id,
  generatedAt: isoDateTime(Schema.String),
  periodHours: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  ),
  shippedPrs: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  verifiedTurns: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  blockedCount: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  totalSpendUsd: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  savedByLocalLlmUsd: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  loopBreakerPauses: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  highlights: maxValue(mutableArray(shortText), 20),
})
export type MorningExecutiveBrief = Schema.Schema.Type<typeof morningExecutiveBriefSchema>

const URGENCY_RANK: Record<DecisionDeckUrgency, number> = { critical: 0, high: 1, normal: 2 }

/** Deterministic fleet Decision Deck ordering: highest urgency first, then oldest first. */
export function sortDecisionDeckItems(items: readonly DecisionDeckItem[]): DecisionDeckItem[] {
  return [...items].sort((a, b) => {
    const rankDiff = URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency]
    if (rankDiff !== 0) return rankDiff
    const timeDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt)
    return Number.isFinite(timeDiff) && timeDiff !== 0 ? timeDiff : a.id.localeCompare(b.id)
  })
}

/** Returns true when the latest error signature has repeated consecutively at least `threshold` times. */
export function shouldTriggerRunawayLoopBreaker(
  recentErrorSignatures: readonly string[],
  threshold = 3,
): boolean {
  if (threshold < 2 || recentErrorSignatures.length < threshold) return false
  const tail = recentErrorSignatures.slice(-threshold)
  const latest = tail[tail.length - 1]?.trim()
  if (!latest) return false
  return tail.every((sig) => sig.trim() === latest)
}

export const decisionDeckToolInputSchema = strictStruct({
  action: Schema.Literals(['list', 'resolve', 'morning_brief', 'budget_status', 'set_budget']),
  itemId: Schema.optional(id),
  requestId: Schema.optional(id),
  decision: Schema.optional(
    Schema.Literals(['approve', 'deny', 'snooze', 'answer', 'takeover', 'pause_all']),
  ),
  note: Schema.optional(shortText),
  expectedDigest: Schema.optional(maxValue(Schema.String, 128)),
  maxSpendUsd: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
  maxRepeatedErrorCount: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 2, maximum: 20 })),
    ),
  ),
  periodHours: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 168 })),
    ),
  ),
})
export type DecisionDeckToolInput = Schema.Schema.Type<typeof decisionDeckToolInputSchema>
