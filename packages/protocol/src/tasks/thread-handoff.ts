import { Schema } from 'effect'
import { taskSchema, taskHarnessSchema, type Task } from '../workspace.js'
import { mutableStruct, withDefault } from '../shared/schema.js'
import type { ProjectTransfer } from '../scm/repositories/project-transfer.js'

export const continueHarnessSchema = mutableStruct({
  id: Schema.String,
  requestId: Schema.String.check(Schema.isPattern(/^[a-f0-9-]{36}$/)),
  harness: taskHarnessSchema,
  stop: Schema.Boolean,
  /** The owner reviewed the queue. Hold every message as a paused draft instead of refusing. */
  keepQueue: Schema.optional(Schema.Literal(true)),
})
export type ContinueHarnessInput = typeof continueHarnessSchema.Type

export const pendingHarnessSchema = mutableStruct({
  id: Schema.String,
  requestId: continueHarnessSchema.fields.requestId,
  expectedBotRevision: Schema.optional(Schema.String),
  expectedPendingId: Schema.optional(Schema.String),
  harness: Schema.NullOr(taskHarnessSchema),
})
export type PendingHarnessInput = typeof pendingHarnessSchema.Type

/** An allowlist: native sessions, tool state, credentials and local paths never enter a handoff. */
export const portableThreadSchema = mutableStruct({
  sourceRuntimeId: Schema.String,
  sourceTaskId: Schema.String,
  title: taskSchema.fields.title,
  createdAt: taskSchema.fields.createdAt,
  messages: taskSchema.fields.messages,
  turns: taskSchema.fields.turns,
  nativeTodos: taskSchema.fields.nativeTodos,
  draft: withDefault(taskSchema.fields.draft, () => ''),
  draftPlan: taskSchema.fields.draftPlan,
  draftAttachments: taskSchema.fields.draftAttachments,
  sideConversationsElsewhere: taskSchema.fields.sideConversationsElsewhere,
  permission: taskHarnessSchema.fields.permission,
  provider: taskHarnessSchema.fields.provider,
  approvalPolicy: taskHarnessSchema.fields.approvalPolicy,
  sandboxMode: taskHarnessSchema.fields.sandboxMode,
})
export type PortableThread = typeof portableThreadSchema.Type

/** Normalizes object key order and omits undefined properties so mixed versions compare identically. */
export function canonicalHandoffValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => canonicalHandoffValue(item))
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(value).sort()) {
      const entry = Reflect.get(value, key)
      if (entry !== undefined) sorted[key] = canonicalHandoffValue(entry)
    }
    return sorted
  }
  return value
}

export function canonicalHandoffJson(value: unknown): string {
  return JSON.stringify(canonicalHandoffValue(value))
}

/**
 * Computes the next retryable harness-handoff payload.
 * Retrying after a lost `stop: true` reply preserves `stop: true` and `requestId` for older runtimes;
 * retrying after a `stop: false` rejection upgrades `stop` to `true` while keeping `requestId`.
 */
export function harnessHandoffRetryPayload(
  previous: ContinueHarnessInput | null,
  next: Omit<ContinueHarnessInput, 'requestId'>,
  newRequestId: () => string,
): ContinueHarnessInput {
  if (
    previous &&
    previous.id === next.id &&
    canonicalHandoffJson(previous.harness) === canonicalHandoffJson(next.harness)
  ) {
    const stop = previous.stop || next.stop
    const keepQueue = previous.keepQueue || next.keepQueue
    return stop === previous.stop && keepQueue === previous.keepQueue
      ? previous
      : { ...previous, stop, ...(keepQueue ? { keepQueue } : {}) }
  }
  return { ...next, requestId: newRequestId() }
}

/**
 * Resolves the transfer job for a machine handoff without letting an older cancelled/failed
 * transfer for the same source task hijack a newer transfer ID.
 */
export function findMachineHandoffJob(
  handoff: NonNullable<Task['machineHandoff']>,
  taskId: string,
  jobs: readonly ProjectTransfer[] | undefined,
): ProjectTransfer | undefined {
  if (!jobs?.length) return undefined
  if (handoff.id) return jobs.find((item) => item.id === handoff.id)
  return jobs.filter((item) => item.sourceTaskId === taskId).at(-1)
}

export type MachineHandoffNoticeStatus = {
  title: string
  detail: string
  canCancel: boolean
  canRetry: boolean
  canOpen: boolean
}

/**
 * What the user can do with a thread that moves to another computer. The runtime owns the
 * outcome: cancellation unlocks the source only after the destination confirms cleanup, and a
 * committed move always wins over a later cancel. Shared across desktop and mobile.
 */
export function machineHandoffStatus(
  handoff: NonNullable<Task['machineHandoff']>,
  job: ProjectTransfer | undefined,
  name: string,
): MachineHandoffNoticeStatus {
  if (handoff.state === 'staged')
    return {
      title: 'This thread is arriving from another computer',
      detail: 'It opens here when the source computer finishes the move.',
      canCancel: false,
      canRetry: false,
      canOpen: false,
    }
  const failed = job?.state === 'failed'
  const cancelled = job?.state === 'cancelled'
  // A moved source is durable, but the destination opens the thread only after activation.
  if (handoff.state === 'moved') {
    if (job?.state === 'completed' || (!job && !!handoff.targetTaskId))
      return {
        title: `This thread continues on ${name}`,
        detail:
          'Open it there and send your next message. This copy is read-only and stays here for recovery.',
        canCancel: false,
        canRetry: false,
        canOpen: true,
      }
    if (!job)
      return {
        title: `This thread continues on ${name}`,
        detail: `This copy is read-only and stays here for recovery. Check ${name} to open the moved thread.`,
        canCancel: false,
        canRetry: false,
        canOpen: false,
      }
    const needsRetry = failed || cancelled
    return {
      title: `Finishing handoff to ${name}…`,
      detail: needsRetry
        ? `${name} has the thread but has not opened it yet. Retry to finish the handoff. This copy stays read-only.`
        : `${name} opens the thread when the handoff finishes. This copy stays read-only.`,
      canCancel: false,
      canRetry: needsRetry,
      canOpen: false,
    }
  }
  const unconfirmed = cancelled || job?.state === 'completed'
  return {
    title: `Moving this thread to ${name}…`,
    detail: failed
      ? `Retry the move, or cancel it. Cancel unlocks this thread only after ${name} confirms that it removed its copy. If ${name} already received the thread, cancel finishes the move instead.`
      : unconfirmed
        ? `The result is not confirmed yet. This thread stays read-only until ${name} is online and confirms it.`
        : 'Messages and edits are paused while the thread moves.',
    canCancel: !!job && job.state !== 'completed',
    canRetry: failed || cancelled,
    canOpen: false,
  }
}

/** Summarizes unsent draft text/attachments kept safe while the composer is replaced by a handoff notice. */
export function preservedDraftSummary(
  task: Pick<Task, 'draft' | 'draftAttachments'> | undefined,
): string | undefined {
  if (!task) return undefined
  const hasDraft = task.draft.trim().length > 0
  const count = task.draftAttachments?.length ?? 0
  if (!hasDraft && !count) return undefined
  const attachmentLabel = `${count} attachment${count === 1 ? '' : 's'}`
  if (hasDraft && count)
    return `Your unsent draft and ${attachmentLabel} stay saved and move with this thread.`
  if (hasDraft) return 'Your unsent draft stays saved and moves with this thread.'
  return `Your ${count === 1 ? 'draft attachment stays' : `${count} draft attachments stay`} saved and move with this thread.`
}
