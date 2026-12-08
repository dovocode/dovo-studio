import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableStruct } from '../shared/schema.js'

export const DEFAULT_HIBERNATION_IDLE_MINUTES = 30

export const hibernationSettingsSchema = mutableStruct({
  enabled: Schema.Boolean,
  idleMinutes: Schema.Int.pipe(
    Schema.check(Schema.isGreaterThanOrEqualTo(5)),
    Schema.check(Schema.isLessThanOrEqualTo(480)),
  ),
})
export type HibernationSettings = Schema.Schema.Type<typeof hibernationSettingsSchema>

export const hibernatedSessionStateSchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  providerSessionId: maxValue(minValue(Schema.String, 1), 300),
  hibernatedAt: isoDateTime(Schema.String),
})
export type HibernatedSessionState = Schema.Schema.Type<typeof hibernatedSessionStateSchema>

export interface HibernationEligibilityInput {
  enabled: boolean
  turnDone: boolean
  hasPendingHumanInput: boolean
  hasActiveChildrenOrTerminals: boolean
  hasActiveViewer: boolean
  providerSupportsResume: boolean
  idleMs: number
  thresholdMs: number
}

/** Strict safety predicate deciding whether a resident agent process may hibernate.
 * Mirrors `SessionHibernation.canHibernate` in Lean 4. */
export function evaluateHibernationEligibility(
  input: HibernationEligibilityInput,
): { eligible: true } | { eligible: false; reason: string } {
  if (!input.enabled) return { eligible: false, reason: 'Hibernation is disabled.' }
  if (!input.providerSupportsResume)
    return { eligible: false, reason: 'Provider does not support deterministic --resume.' }
  if (!input.turnDone) return { eligible: false, reason: 'Turn or queue is active.' }
  if (input.hasPendingHumanInput)
    return {
      eligible: false,
      reason: 'Pending approval, question, or secure input blocks hibernation.',
    }
  if (input.hasActiveChildrenOrTerminals)
    return {
      eligible: false,
      reason: 'Active subagents, workers, or open terminals block hibernation.',
    }
  if (input.hasActiveViewer)
    return { eligible: false, reason: 'Thread is currently open on desktop, web, or mobile.' }
  if (input.idleMs < input.thresholdMs)
    return { eligible: false, reason: 'Idle threshold not reached yet.' }
  return { eligible: true }
}
