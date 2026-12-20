import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'

/** States a watched thread can reach to satisfy a wait barrier target. */
export const threadDesiredStateSchema = Schema.Literals([
  'done',
  'done-or-review',
  'review',
  'settled',
  'failed',
  'waiting',
  'pr-merged',
  'checks-passed',
])
export type ThreadDesiredState = typeof threadDesiredStateSchema.Type

export const THREAD_DESIRED_STATE_LABELS: Record<ThreadDesiredState, string> = {
  done: 'Done only',
  'done-or-review': 'Done or ready for review',
  review: 'Ready for review',
  settled: 'Settled (any end)',
  failed: 'Failed',
  waiting: 'Needs input',
  'pr-merged': 'PR merged',
  'checks-passed': 'Checks passed',
}

export const threadBarrierModeSchema = Schema.Literals(['all', 'any', 'all-ready-now'])
export type ThreadBarrierMode = typeof threadBarrierModeSchema.Type

export const threadBarrierTargetInputSchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  runtimeId: Schema.optional(maxValue(Schema.String, 200)),
  title: Schema.optional(maxValue(Schema.String, 240)),
  desiredStates: maxValue(mutableArray(threadDesiredStateSchema), 8),
})
export type ThreadBarrierTargetInput = typeof threadBarrierTargetInputSchema.Type

export const threadBarrierTargetStatusSchema = mutableStruct({
  taskId: Schema.String,
  runtimeId: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  desiredStates: mutableArray(threadDesiredStateSchema),
  satisfied: Schema.Boolean,
  observedState: Schema.optional(Schema.String),
  satisfiedAt: Schema.optional(Schema.String),
})
export type ThreadBarrierTargetStatus = typeof threadBarrierTargetStatusSchema.Type

export const threadBarrierActionSchema = Schema.Union([
  mutableStruct({
    kind: Schema.Literal('send'),
    taskId: maxValue(minValue(Schema.String, 1), 200),
    prompt: maxValue(minValue(Schema.String, 1), 64_000),
  }),
  mutableStruct({
    kind: Schema.Literal('new-thread'),
    repositoryId: Schema.optional(maxValue(Schema.String, 200)),
    title: Schema.optional(maxValue(Schema.String, 240)),
    prompt: maxValue(minValue(Schema.String, 1), 64_000),
  }),
])
export type ThreadBarrierAction = typeof threadBarrierActionSchema.Type

export const threadWaitBarrierSchema = mutableStruct({
  id: Schema.String,
  status: Schema.Literals(['waiting', 'dispatching', 'triggered', 'cancelled', 'failed']),
  mode: threadBarrierModeSchema,
  targets: mutableArray(threadBarrierTargetStatusSchema),
  action: threadBarrierActionSchema,
  createdByTaskId: Schema.optional(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  triggeredAt: Schema.optional(Schema.String),
  resultTaskId: Schema.optional(Schema.String),
  resultMessageId: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
})
export type ThreadWaitBarrier = typeof threadWaitBarrierSchema.Type

export const createThreadWaitBarrierRequestSchema = mutableStruct({
  mode: Schema.optional(threadBarrierModeSchema),
  targets: maxValue(mutableArray(threadBarrierTargetInputSchema), 32),
  action: threadBarrierActionSchema,
  createdByTaskId: Schema.optional(maxValue(Schema.String, 200)),
})
export type CreateThreadWaitBarrierRequest = typeof createThreadWaitBarrierRequestSchema.Type

export const threadWaitBarrierListResponseSchema = mutableStruct({
  barriers: mutableArray(threadWaitBarrierSchema),
})
export type ThreadWaitBarrierListResponse = typeof threadWaitBarrierListResponseSchema.Type

export const threadWaitBarrierSingleResponseSchema = mutableStruct({
  barrier: threadWaitBarrierSchema,
})
export type ThreadWaitBarrierSingleResponse = typeof threadWaitBarrierSingleResponseSchema.Type

/** Input schema for the `thread_wait_barrier` MCP tool exposed on `dovo_task`. */
export const threadWaitBarrierToolInputSchema = mutableStruct({
  action: Schema.Literals(['create', 'list', 'get', 'cancel', 'trigger_now']),
  barrierId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  mode: Schema.optional(threadBarrierModeSchema),
  targets: Schema.optional(maxValue(mutableArray(threadBarrierTargetInputSchema), 32)),
  prompt: Schema.optional(maxValue(minValue(Schema.String, 1), 64_000)),
  destination: Schema.optional(Schema.Literals(['current_thread', 'new_thread', 'target_thread'])),
  destinationTaskId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  repositoryId: Schema.optional(maxValue(Schema.String, 200)),
  title: Schema.optional(maxValue(Schema.String, 240)),
  status: Schema.optional(
    Schema.Literals(['waiting', 'dispatching', 'triggered', 'cancelled', 'failed']),
  ),
})
export type ThreadWaitBarrierToolInput = typeof threadWaitBarrierToolInputSchema.Type

export interface ThreadObservedSnapshot {
  taskId: string
  status: 'draft' | 'running' | 'review' | 'done' | 'failed' | 'cancelled'
  hasPendingHumanInput?: boolean
  pullState?: string
  pullChecks?: string
  hasCompletedTurn?: boolean
}

/** Check whether one observed thread snapshot satisfies any of the target's desired states. */
export function evaluateBarrierTargetState(
  desiredStates: readonly ThreadDesiredState[],
  snapshot: ThreadObservedSnapshot | undefined,
): { satisfied: boolean; observedState: string } {
  if (!snapshot) return { satisfied: false, observedState: 'unknown' }
  const states: readonly ThreadDesiredState[] = desiredStates.length > 0 ? desiredStates : ['done']

  const observed = snapshot.hasPendingHumanInput
    ? 'waiting'
    : snapshot.pullState?.toLowerCase() === 'merged'
      ? 'pr-merged'
      : snapshot.pullChecks?.toLowerCase() === 'passed'
        ? `${snapshot.status} · checks-passed`
        : snapshot.status

  for (const desired of states) {
    if (desired === 'done' && snapshot.status === 'done') {
      return { satisfied: true, observedState: 'done' }
    }
    if (
      desired === 'done-or-review' &&
      (snapshot.status === 'done' || snapshot.status === 'review')
    ) {
      return { satisfied: true, observedState: snapshot.status }
    }
    if (desired === 'review' && snapshot.status === 'review') {
      return { satisfied: true, observedState: 'review' }
    }
    if (
      desired === 'settled' &&
      (snapshot.status === 'done' ||
        snapshot.status === 'review' ||
        snapshot.status === 'failed' ||
        snapshot.status === 'cancelled')
    ) {
      return { satisfied: true, observedState: snapshot.status }
    }
    if (desired === 'failed' && snapshot.status === 'failed') {
      return { satisfied: true, observedState: 'failed' }
    }
    if (desired === 'waiting' && Boolean(snapshot.hasPendingHumanInput)) {
      return { satisfied: true, observedState: 'waiting' }
    }
    if (desired === 'pr-merged' && snapshot.pullState?.toLowerCase() === 'merged') {
      return { satisfied: true, observedState: 'pr-merged' }
    }
    if (desired === 'checks-passed' && snapshot.pullChecks?.toLowerCase() === 'passed') {
      return { satisfied: true, observedState: 'checks-passed' }
    }
  }
  return { satisfied: false, observedState: observed }
}

/** Evaluate whether a barrier's targets collectively satisfy its `all` or `any` mode. */
export function evaluateThreadWaitBarrier(
  barrier: Pick<ThreadWaitBarrier, 'mode' | 'targets'>,
  lookup: (taskId: string, runtimeId?: string) => ThreadObservedSnapshot | undefined,
  nowIso = new Date().toISOString(),
): {
  ready: boolean
  targets: ThreadBarrierTargetStatus[]
  satisfiedCount: number
} {
  const latchSatisfied = barrier.mode !== 'all-ready-now'
  const nextTargets: ThreadBarrierTargetStatus[] = barrier.targets.map((target) => {
    const check = evaluateBarrierTargetState(
      target.desiredStates,
      lookup(target.taskId, target.runtimeId),
    )
    if (latchSatisfied && target.satisfied) {
      // In latched modes (`all` / `any`), keep the satisfied state once reached so a later follow-up doesn't un-trigger a completed target.
      return {
        ...target,
        observedState: check.observedState,
      }
    }
    return {
      ...target,
      satisfied: check.satisfied,
      observedState: check.observedState,
      ...(check.satisfied
        ? { satisfiedAt: target.satisfiedAt ?? nowIso }
        : { satisfiedAt: undefined }),
    }
  })

  const satisfiedCount = nextTargets.filter((t) => t.satisfied).length
  const ready =
    nextTargets.length > 0 &&
    (barrier.mode === 'any' ? satisfiedCount >= 1 : satisfiedCount === nextTargets.length)

  return { ready, targets: nextTargets, satisfiedCount }
}

/** Concise human-readable summary of a wait barrier for composer chips and sidebar banners. */
export function formatThreadBarrierSummary(
  targets: readonly Pick<ThreadBarrierTargetInput, 'taskId' | 'title' | 'desiredStates'>[],
  mode: ThreadBarrierMode = 'all',
): string {
  if (targets.length === 0) return ''
  const lead =
    mode === 'any'
      ? 'Wait for any'
      : mode === 'all-ready-now'
        ? 'Wait until all ready together'
        : 'Wait for all'
  const parts = targets.slice(0, 2).map((t) => {
    const label = t.title?.trim() || t.taskId.slice(0, 8)
    const state =
      t.desiredStates.length > 0
        ? t.desiredStates.map((s) => THREAD_DESIRED_STATE_LABELS[s]).join(' / ')
        : 'Done'
    return `${label} → ${state}`
  })
  const extra = targets.length > 2 ? ` +${targets.length - 2} more` : ''
  return `${lead} (${targets.length}): ${parts.join(', ')}${extra}`
}
