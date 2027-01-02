import { randomUUID } from 'node:crypto'
import type { ClearSessionResponse } from '@dovo/protocol'
import { HttpError } from '../../errors.js'
import type { Services } from '../../services.js'

/** Reset the provider session ID in-place while preserving the thread ID, branch,
 * worktree, PR links, drafts, and full historical transcript. */
export function clearTaskSessionInPlace(
  s: Services,
  taskId: string,
  reason?: string,
): ClearSessionResponse {
  const task = s.store.task(taskId)
  if (!task) throw new HttpError(404, 'Thread not found.')
  if (task.status === 'running') {
    throw new HttpError(
      409,
      'Wait for the current turn to finish or stop it before clearing the session.',
    )
  }
  const previousSessionId = task.sessionId
  const clearedAt = new Date().toISOString()
  const markerText = reason?.trim()
    ? `Started a fresh provider session (${reason.trim()}). Earlier messages stay visible here, and your branch and worktree are unchanged.`
    : 'Started a fresh provider session. Earlier messages stay visible here, and your branch and worktree are unchanged.'

  s.store.updateTaskHistory(taskId, (current) => ({
    ...current,
    sessionId: undefined,
    sessionAgentId: undefined,
    updatedAt: clearedAt,
    messages: [
      ...current.messages,
      {
        id: randomUUID(),
        role: 'assistant' as const,
        text: markerText,
        createdAt: clearedAt,
      },
    ],
  }))
  s.sessionGrants.revokeTask(taskId)
  s.captainReceipts.bumpEpoch(taskId)
  s.activity.add('task', taskId, 'Cleared provider session in-place', {
    previousSessionId: previousSessionId ?? null,
    reason: reason?.trim() || null,
  })
  const updated = s.store.task(taskId)
  return {
    ok: true,
    taskId,
    ...(previousSessionId ? { previousSessionId } : {}),
    clearedAt,
    keptMessageCount: updated?.messages.length ?? task.messages.length + 1,
  }
}
