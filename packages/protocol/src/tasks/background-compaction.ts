import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableStruct } from '../shared/schema.js'

export const backgroundCompactionProviderSchema = Schema.Literals(['claude', 'codex', 'opencode'])
export type BackgroundCompactionProvider = Schema.Schema.Type<
  typeof backgroundCompactionProviderSchema
>

export const backgroundCompactionPhaseSchema = Schema.Literals([
  'idle',
  'starting',
  'preparing',
  'ready',
  'failed',
])
export type BackgroundCompactionPhase = Schema.Schema.Type<typeof backgroundCompactionPhaseSchema>

export const backgroundCompactionStateSchema = mutableStruct({
  phase: backgroundCompactionPhaseSchema,
  provider: Schema.optional(backgroundCompactionProviderSchema),
  /** Live session ID when preparation began; a swap requires an exact match. */
  baseSessionId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  /** Attempt ID active when the fork began; ensures stale forks never overwrite newer turns. */
  baseAttemptId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  /** Forked session ID produced by Claude background compaction. */
  forkSessionId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  /** Message index in the live thread at the time the fork split off. */
  forkedAtMessageCount: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
  ),
  startedAt: Schema.optional(isoDateTime(Schema.String)),
  readyAt: Schema.optional(isoDateTime(Schema.String)),
  error: Schema.optional(maxValue(Schema.String, 400)),
})
export type BackgroundCompactionState = Schema.Schema.Type<typeof backgroundCompactionStateSchema>

export const DEFAULT_BACKGROUND_COMPACTION_THRESHOLD = 0.65

export function providerSupportsBackgroundCompaction(
  provider: string | undefined,
): provider is BackgroundCompactionProvider {
  return provider === 'claude' || provider === 'codex' || provider === 'opencode'
}

export type CompactionStartDecision = 'start-fork' | 'start-native' | 'skip'

export interface CompactionStartInput {
  enabled: boolean
  provider: string | undefined
  phase: BackgroundCompactionPhase
  usageRatio: number
  thresholdRatio?: number
  hasSessionId: boolean
  activeAttempt: boolean
}

/** Pure decision: whether to launch background compaction during an active turn. */
export function decideBackgroundCompactionStart(
  input: CompactionStartInput,
): CompactionStartDecision {
  if (!input.enabled || !input.hasSessionId || !input.activeAttempt) return 'skip'
  if (input.phase !== 'idle' && input.phase !== 'failed') return 'skip'
  const threshold = input.thresholdRatio ?? DEFAULT_BACKGROUND_COMPACTION_THRESHOLD
  if (!Number.isFinite(input.usageRatio) || input.usageRatio < threshold) return 'skip'
  if (input.provider === 'claude') return 'start-fork'
  if (input.provider === 'codex' || input.provider === 'opencode') return 'start-native'
  return 'skip'
}

export type TurnBoundarySwapDecision =
  | 'swap-with-delta'
  | 'swap-direct'
  | 'discard-stale'
  | 'keep-current'

export interface TurnBoundarySwapInput {
  phase: BackgroundCompactionPhase
  provider: string | undefined
  sessionMatches: boolean
  attemptMatches: boolean
  hasForkSession: boolean
  manualCompactRequested: boolean
  nextTurnWouldExceedLimit: boolean
  remainingDeltaMessages: number
}

/**
 * Pure turn-boundary decision for switching from the live session to a prepared compaction fork.
 * Stale forks (mismatched session or attempt) are always discarded; newer transcript deltas
 * appended after the fork split are always preserved via `swap-with-delta`.
 */
export function decideTurnBoundaryCompactionSwap(
  input: TurnBoundarySwapInput,
): TurnBoundarySwapDecision {
  if (input.phase !== 'ready') return 'keep-current'
  if (input.provider !== 'claude' || !input.hasForkSession) return 'discard-stale'
  if (!input.sessionMatches || !input.attemptMatches) return 'discard-stale'
  if (!input.manualCompactRequested && !input.nextTurnWouldExceedLimit) return 'keep-current'
  return input.remainingDeltaMessages > 0 ? 'swap-with-delta' : 'swap-direct'
}
