import { Schema } from 'effect'
import {
  decode,
  parseStudioReference,
  settleThreadToolInputSchema,
  taskFamilyIds,
} from '@dovo/protocol'
import { HttpError } from '../../errors.js'
import type { Services } from '../../services.js'
import type { RunPolicy } from '../../auth/run-credentials.js'
import { stopSettledThreadServers } from '../../previews/settle-cleanup.js'
import { routedStudioTool } from '../../studio/peers.js'

const toolPayloadSchema = Schema.Struct({
  taskId: Schema.String,
  parentRunId: Schema.optional(Schema.String),
  command: settleThreadToolInputSchema,
})

function assertSettleableTarget(
  target: ReturnType<Services['store']['taskSummary']>,
  action: 'settle' | 'unsettle',
) {
  if (target.bot) {
    throw new HttpError(
      403,
      action === 'settle'
        ? 'Bots cannot be settled; pause the Bot in its settings.'
        : 'Bots cannot be reopened via settle.',
    )
  }
  if (target.replica) {
    throw new HttpError(409, 'Target this thread on its owning computer.')
  }
  if (target.archivedAt) {
    throw new HttpError(
      409,
      'This thread is archived. Restore it with unarchive before settling or reopening.',
    )
  }
}

function assertNoPendingFamilyInputs(s: Services, id: string) {
  const family = taskFamilyIds(s.store.get().tasks, id)
  const pendingApproval = s.approvals.list().find((item) => family.has(item.taskId))
  if (pendingApproval) {
    throw new HttpError(
      409,
      `Resolve approval "${pendingApproval.title}" before settling this thread.`,
    )
  }
  const pendingSecret = s.secureInputs.list().find((item) => family.has(item.taskId))
  if (pendingSecret) {
    throw new HttpError(409, 'Complete or cancel pending secure input before settling this thread.')
  }
}

/** Settle a thread (reversible; keeps the thread in the Settled section instead of archiving). */
export function settleThread(s: Services, id: string) {
  const target = s.store.taskSummary(id)
  assertSettleableTarget(target, 'settle')
  if (target.archived) {
    return {
      ok: true as const,
      id: target.id,
      settled: true as const,
      settledAt: target.settledAt,
      alreadySettled: true as const,
    }
  }
  s.tasks.requireNoDeletionReservation(target.id)
  let alreadySettled = false
  s.store.transaction(() => {
    const current = s.store.taskSummary(target.id)
    assertSettleableTarget(current, 'settle')
    if (current.archived) {
      alreadySettled = true
      return
    }
    assertNoPendingFamilyInputs(s, current.id)
    s.store.patch({
      collection: 'tasks',
      id: current.id,
      changes: {
        archived: { before: current.archived ?? null, after: true },
        snoozedUntil: { before: current.snoozedUntil ?? null, after: null },
      },
    })
  })
  if (!alreadySettled && s.preferences.get().autoStopServersOnSettle) {
    void stopSettledThreadServers(s, target.id).catch(() => {})
  }
  const updated = s.store.taskSummary(target.id)
  return {
    ok: true as const,
    id: updated.id,
    settled: true as const,
    settledAt: updated.settledAt,
    ...(alreadySettled ? { alreadySettled: true as const } : {}),
  }
}

/** Reopen a settled thread back to the open thread list. */
export function unsettleThread(s: Services, id: string) {
  const target = s.store.taskSummary(id)
  assertSettleableTarget(target, 'unsettle')
  if (!target.archived) {
    return {
      ok: true as const,
      id: target.id,
      settled: false as const,
      alreadyUnsettled: true as const,
    }
  }
  s.store.patch({
    collection: 'tasks',
    id: target.id,
    changes: {
      archived: { before: target.archived ?? null, after: false },
    },
  })
  return {
    ok: true as const,
    id: target.id,
    settled: false as const,
    reopened: true as const,
  }
}

/** Schedule (or cancel) settling the calling thread once its active turn finishes cleanly. */
export function scheduleSelfSettle(
  s: Services,
  taskId: string,
  runId: string | undefined,
  settle: boolean,
) {
  const target = s.store.taskSummary(taskId)
  assertSettleableTarget(target, settle ? 'settle' : 'unsettle')
  if (s.tasks.setSettleAfterTurn(target.id, runId, settle)) {
    return {
      ok: true as const,
      id: target.id,
      self: true as const,
      scheduled: settle,
      settled: Boolean(target.archived && !target.archivedAt),
      note: settle
        ? 'This thread will settle automatically once the current turn finishes cleanly.'
        : 'Cancelled automatic settle at the end of this turn.',
    }
  }
  if (!target.activeRunId && target.status !== 'running') {
    return settle ? settleThread(s, target.id) : unsettleThread(s, target.id)
  }
  throw new HttpError(
    409,
    'This thread run is no longer active; cannot schedule settle after turn.',
  )
}

/** Execute the `settle_thread` MCP tool from an active agent run. */
export async function runSettleThreadTool(
  s: Services,
  run: RunPolicy & { signal?: AbortSignal },
  raw: unknown,
  authorize: () => void,
) {
  const payload = decode(toolPayloadSchema, raw)
  if (run.readOnly) {
    throw new HttpError(
      403,
      `[READ_ONLY] settle_thread.${payload.command.action} requires write access.`,
    )
  }
  const { action, id, runtimeId } = payload.command
  const reference = id ? parseStudioReference(id) : undefined
  if (reference?.kind && reference.kind !== 'thread') {
    throw new HttpError(400, 'The Studio reference kind does not match settle_thread.')
  }
  const effectiveRuntimeId = runtimeId ?? reference?.runtimeId
  const effectiveId = reference ? reference.id : id
  const isLocalRuntime =
    !effectiveRuntimeId || effectiveRuntimeId === 'local' || effectiveRuntimeId === s.runtimeId
  const runtimeConflict =
    Boolean(runtimeId && reference?.runtimeId) &&
    runtimeId !== reference?.runtimeId &&
    !(
      (runtimeId === 'local' || runtimeId === s.runtimeId) &&
      (reference?.runtimeId === 'local' || reference?.runtimeId === s.runtimeId)
    )
  const isSelf = !runtimeConflict && isLocalRuntime && (!effectiveId || effectiveId === run.taskId)
  if (isSelf) {
    return scheduleSelfSettle(s, run.taskId, run.runId, action === 'settle')
  }
  if (!effectiveId) {
    throw new HttpError(400, 'Specify id when settling a thread on another computer.')
  }
  return routedStudioTool(
    s,
    run.taskId,
    'threads',
    { action, id: id ?? effectiveId },
    runtimeId,
    authorize,
    run,
    run.signal,
  )
}
