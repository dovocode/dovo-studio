import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'
import type { TaskMetadata } from './task-summary.js'

export const threadParentLinkKindSchema = Schema.Literals([
  'groupedParent',
  'sideThread',
  'delegation',
  'spawnParent',
  'parentWatch',
])
export type ThreadParentLinkKind = Schema.Schema.Type<typeof threadParentLinkKindSchema>

export const promoteSubthreadRequestSchema = mutableStruct({
  taskIds: maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 200)), 50),
})
export type PromoteSubthreadRequest = Schema.Schema.Type<typeof promoteSubthreadRequestSchema>

export const previousThreadParentSchema = mutableStruct({
  parentTaskId: maxValue(minValue(Schema.String, 1), 200),
  parentRuntimeId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
})
export type PreviousThreadParent = Schema.Schema.Type<typeof previousThreadParentSchema>

export const promoteSubthreadResultSchema = mutableStruct({
  ok: Schema.Literal(true),
  promotedTaskIds: mutableArray(Schema.String),
  removedLinksByTaskId: Schema.Record(Schema.String, mutableArray(threadParentLinkKindSchema)),
  previousParentsByTaskId: Schema.Record(Schema.String, previousThreadParentSchema),
})
export type PromoteSubthreadResult = Schema.Schema.Type<typeof promoteSubthreadResultSchema>

export type SubthreadPromotionTaskView = Pick<
  TaskMetadata,
  | 'id'
  | 'status'
  | 'bot'
  | 'replica'
  | 'groupedParent'
  | 'sideThread'
  | 'delegation'
  | 'spawnParent'
  | 'forkedFrom'
>

export interface SubthreadPromotionInput {
  isBot: boolean
  isReplica: boolean
  isRunning: boolean
  hasGroupedParent: boolean
  hasSideThread: boolean
  hasDelegation: boolean
  hasSpawnParent: boolean
  hasParentWatch: boolean
  hasParentRoutedQuestion: boolean
  forkedFromMatchesSideParent: boolean
}

export type SubthreadPromotionBlockReason =
  | 'bot-thread'
  | 'replica-thread'
  | 'running-subthread'
  | 'pending-parent-question'

export type SubthreadPromotionDecision =
  | {
      allowed: false
      reason: SubthreadPromotionBlockReason
    }
  | {
      allowed: true
      alreadyTopLevel: boolean
      linksToRemove: ThreadParentLinkKind[]
      clearForkedFrom: boolean
      detachParentWatches: boolean
      clearCoordinationDepth: boolean
    }

/** Pure predicate checking whether a task currently carries a removable subthread parent link. */
export function taskHasParentLink(
  task: Pick<
    TaskMetadata,
    'bot' | 'replica' | 'groupedParent' | 'sideThread' | 'delegation' | 'spawnParent'
  >,
  hasParentWatch = false,
): boolean {
  if (task.bot || task.replica) return false
  return Boolean(
    task.groupedParent ||
    task.sideThread ||
    task.delegation ||
    (task.spawnParent && !task.spawnParent.steering) ||
    hasParentWatch,
  )
}

/** Return the primary removable parent reference for display or undo metadata. */
export function removableThreadParent(
  task: Pick<TaskMetadata, 'groupedParent' | 'sideThread' | 'delegation' | 'spawnParent'>,
): PreviousThreadParent | undefined {
  if (task.sideThread) {
    return { parentTaskId: task.sideThread.parentTaskId }
  }
  if (task.delegation) {
    return { parentTaskId: task.delegation.parentTaskId }
  }
  if (task.groupedParent) {
    return {
      parentTaskId: task.groupedParent.threadId,
      ...(task.groupedParent.runtimeId ? { parentRuntimeId: task.groupedParent.runtimeId } : {}),
    }
  }
  if (task.spawnParent && !task.spawnParent.steering) {
    return {
      parentTaskId: task.spawnParent.threadId,
      parentRuntimeId: task.spawnParent.runtimeId,
    }
  }
  return undefined
}

/**
 * Pure decision function for promoting a subthread to a normal top-level thread and removing its
 * parent link(s). Formalized in `verification/SubthreadPromotion.lean` and
 * `verification/tla/SubthreadPromotion.tla`.
 */
export function evaluateSubthreadPromotion(
  input: SubthreadPromotionInput,
): SubthreadPromotionDecision {
  if (input.isBot) {
    return { allowed: false, reason: 'bot-thread' }
  }
  if (input.isReplica) {
    return { allowed: false, reason: 'replica-thread' }
  }

  const linksToRemove: ThreadParentLinkKind[] = []
  if (input.hasGroupedParent) linksToRemove.push('groupedParent')
  if (input.hasSideThread) linksToRemove.push('sideThread')
  if (input.hasDelegation) linksToRemove.push('delegation')
  if (input.hasSpawnParent) linksToRemove.push('spawnParent')
  if (input.hasParentWatch) linksToRemove.push('parentWatch')

  if (linksToRemove.length === 0) {
    return {
      allowed: true,
      alreadyTopLevel: true,
      linksToRemove: [],
      clearForkedFrom: false,
      detachParentWatches: false,
      clearCoordinationDepth: false,
    }
  }

  // Never detach an active execution subthread (sideThread or delegation) mid-turn, or orphan a
  // question that is currently routed to the parent thread.
  if (input.isRunning && (input.hasSideThread || input.hasDelegation)) {
    return { allowed: false, reason: 'running-subthread' }
  }
  if (input.hasParentRoutedQuestion) {
    return { allowed: false, reason: 'pending-parent-question' }
  }

  return {
    allowed: true,
    alreadyTopLevel: false,
    linksToRemove,
    clearForkedFrom: input.hasSideThread && input.forkedFromMatchesSideParent,
    detachParentWatches: input.hasParentWatch || input.hasDelegation || input.hasSpawnParent,
    clearCoordinationDepth: input.hasDelegation || input.hasSpawnParent,
  }
}

export function buildSubthreadPromotionInput(
  task: SubthreadPromotionTaskView,
  options: {
    hasParentWatch?: boolean
    hasParentRoutedQuestion?: boolean
  } = {},
): SubthreadPromotionInput {
  return {
    isBot: Boolean(task.bot),
    isReplica: Boolean(task.replica),
    isRunning: task.status === 'running',
    hasGroupedParent: Boolean(task.groupedParent),
    hasSideThread: Boolean(task.sideThread),
    hasDelegation: Boolean(task.delegation),
    hasSpawnParent: Boolean(task.spawnParent && !task.spawnParent.steering),
    hasParentWatch: Boolean(options.hasParentWatch),
    hasParentRoutedQuestion: Boolean(options.hasParentRoutedQuestion),
    forkedFromMatchesSideParent: Boolean(
      task.sideThread && task.forkedFrom?.taskId === task.sideThread.parentTaskId,
    ),
  }
}

/** Pure immutable task update that strips subthread parent links while preserving history and permissions. */
export function applySubthreadPromotionToTask<
  T extends Pick<
    TaskMetadata,
    | 'groupedParent'
    | 'sideThread'
    | 'delegation'
    | 'spawnParent'
    | 'coordinationDepth'
    | 'forkedFrom'
    | 'updatedAt'
  >,
>(task: T, decision: Extract<SubthreadPromotionDecision, { allowed: true }>, now: string): T {
  if (decision.alreadyTopLevel) return task
  return {
    ...task,
    groupedParent: undefined,
    sideThread: undefined,
    delegation: undefined,
    ...(task.spawnParent && !task.spawnParent.steering ? { spawnParent: undefined } : {}),
    ...(decision.clearCoordinationDepth ? { coordinationDepth: undefined } : {}),
    ...(decision.clearForkedFrom ? { forkedFrom: undefined } : {}),
    updatedAt: now,
  }
}
