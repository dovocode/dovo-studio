import type { SelectiveCompactionDirection, Task } from '@dovo/protocol'
import { HttpError } from '../../errors.js'
import type { Services } from '../../services.js'

type CompactionServices = Pick<Services, 'store' | 'dailyErgonomics'> &
  Partial<Pick<Services, 'competitive'>>

const markerId = (compactionId: string) => `compact:${compactionId}`

/** The latest compacted exchanges, shortened so the next session still knows what happened. */
function compactionHighlights(messages: Task['messages']) {
  return messages
    .slice(-8)
    .map((message) => ({ ...message, text: message.text.replace(/\s+/g, ' ').trim() }))
    .filter((message) => message.text)
    .map((message) => `- ${message.role}: ${message.text.slice(0, 180)}`)
    .join('\n')
}

/** Replaces one side of a thread with a restorable summary. The provider session still holds the
 * replaced turns, so it is cleared and the next turn starts from the shorter history. */
export function compactTaskMessages(
  s: CompactionServices,
  input: {
    taskId: string
    direction: SelectiveCompactionDirection
    anchorMessageId: string
    summaryText?: string
    instructions?: string
    stoppedRunningProcesses?: readonly string[]
  },
) {
  const task = s.store.task(input.taskId)
  if (task.status === 'running')
    throw new HttpError(409, 'Cannot compact thread history while the thread is running.')
  const index = task.messages.findIndex((message) => message.id === input.anchorMessageId)
  if (index === -1)
    throw new HttpError(404, `Message "${input.anchorMessageId}" not found in thread.`)
  const olderSide = input.direction === 'up_to_here'
  const replaced = olderSide ? task.messages.slice(0, index + 1) : task.messages.slice(index)
  const kept = olderSide ? task.messages.slice(index + 1) : task.messages.slice(0, index)
  const focus = input.instructions?.trim()
  const summaryText =
    input.summaryText?.trim() ||
    [
      `Compacted ${replaced.length} messages (${input.direction.replaceAll('_', ' ')})${focus ? ` · Focus: ${focus}` : ''}`,
      compactionHighlights(replaced),
    ]
      .filter(Boolean)
      .join('\n')
  return s.store.transaction(() => {
    const snapshot = s.dailyErgonomics.saveSelectiveCompactionSnapshot({
      taskId: task.id,
      direction: input.direction,
      anchorMessageId: input.anchorMessageId,
      originalMessages: replaced,
      summaryText,
      stoppedRunningProcesses: input.stoppedRunningProcesses,
    })
    const marker = {
      id: markerId(snapshot.compactionId),
      role: 'assistant' as const,
      text: summaryText,
      createdAt: new Date().toISOString(),
    }
    const messages = olderSide ? [marker, ...kept] : [...kept, marker]
    s.store.updateTaskHistory(task.id, (current) => ({
      ...current,
      sessionId: undefined,
      contextUsage: undefined,
      // An unread marker would count as pending input and block /compact and /goal.
      consumedMessageIds: current.consumedMessageIds && [...current.consumedMessageIds, marker.id],
      messages,
    }))
    return { snapshot, originalMessageIds: task.messages.map((message) => message.id), messages }
  })
}

/** Puts compacted messages back in place of their summary. The snapshot stays restorable until
 * the history write commits, and the session is cleared so the agent reads the restored turns. */
export function restoreSelectiveCompactionSnapshotIntoTask(
  s: CompactionServices,
  compactionId: string,
  expectedTaskId?: string,
) {
  const taskId = s.dailyErgonomics.peekSelectiveCompactionTaskId(compactionId)
  if (!taskId || (expectedTaskId && taskId !== expectedTaskId)) return undefined
  const task = s.store.task(taskId)
  if (task.status === 'running')
    throw new HttpError(409, 'Cannot restore compacted history while the thread is running.')
  const position = task.messages.findIndex(
    (message) => message.id === markerId(compactionId) || message.id === `compact-${compactionId}`,
  )
  if (position === -1)
    throw new HttpError(
      409,
      'This summary is not in the current thread history. Restore the newer compaction that contains it first.',
    )
  return s.store.transaction(() => {
    const restored = s.dailyErgonomics.restoreSelectiveCompactionSnapshot(compactionId, taskId)
    if (!restored) return undefined
    const otherMessages = task.messages.filter((_, index) => index !== position)
    const otherIds = new Set(otherMessages.map((message) => message.id))
    const originals = (restored.originalMessages as Task['messages']).filter(
      (message) => !otherIds.has(message.id),
    )
    s.store.updateTaskHistory(taskId, (current) => ({
      ...current,
      sessionId: undefined,
      contextUsage: undefined,
      messages: [
        ...otherMessages.slice(0, position),
        ...originals,
        ...otherMessages.slice(position),
      ],
    }))
    s.competitive?.markSelectiveCompactionRestored(taskId, compactionId)
    return restored
  })
}
