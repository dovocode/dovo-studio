import { decode, taskCheckpointToolInputSchema } from '@dovo/protocol'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'

/** Update or clear the lightweight milestone status checkpoint on the calling thread only.
 * Read-only runs may report progress checkpoints on themselves; no cross-thread writes allowed. */
export function runTaskCheckpointTool(s: Services, taskId: string, raw: unknown, turnId?: string) {
  const input =
    raw && typeof raw === 'object' && 'command' in raw
      ? decode(taskCheckpointToolInputSchema, (raw as { command: unknown }).command)
      : decode(taskCheckpointToolInputSchema, raw)
  const existing = s.store.taskSummary(taskId)
  if (existing.replica || existing.archivedAt) {
    throw new HttpError(403, 'Cannot update checkpoint on an archived or replica thread.')
  }

  if (input.action === 'clear') {
    s.store.updateTask(taskId, (task) => ({ ...task, statusCheckpoint: undefined }))
    return { cleared: true }
  }

  if (!input.status || !input.summary?.trim()) {
    throw new HttpError(400, 'Provide both status and summary when setting a task checkpoint.')
  }
  const checkpoint = {
    status: input.status,
    summary: input.summary.trim().slice(0, 280),
    updatedAt: new Date().toISOString(),
    updatedBy: 'agent' as const,
    ...(turnId ? { turnId } : {}),
  }
  s.store.updateTask(taskId, (task) => ({ ...task, statusCheckpoint: checkpoint }))
  s.activity.add('task', taskId, `Checkpoint (${checkpoint.status}): ${checkpoint.summary}`)
  return { checkpoint }
}
