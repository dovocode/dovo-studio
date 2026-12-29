import {
  permissionPolicyWithinCeiling,
  resolveTaskAgent,
  type MovedWatchResult,
} from '@dovo/protocol'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'

/** Accept a watch result only for the thread that moved here from the sending thread. */
export function receiveMovedWatchResult(s: Services, input: MovedWatchResult) {
  const { targetTaskId: id } = input
  const { tasks, agents } = s.store.get()
  const task = tasks.find((item) => item.id === id)
  if (!task || task.origin !== `handoff:${input.sourceRuntimeId}:${input.sourceTaskId}`)
    throw new HttpError(404, 'The moved thread is no longer on this computer.')
  if (task.machineHandoff)
    throw new HttpError(409, 'The moved thread is not open on this computer. It may have moved on.')
  if (task.archived || task.archivedAt)
    throw new HttpError(409, 'The moved thread is archived on this computer.')
  const agent = resolveTaskAgent(task, agents)
  // The same limit pauses a watch when its parent loses access without a move.
  if (!agent || !permissionPolicyWithinCeiling(agent, input.permissions))
    throw new HttpError(
      403,
      'The moved thread now has less access than its watch had. Open the result on its own computer.',
    )
  s.store.transaction(() => {
    const added = s.tasks.queue.addSubagentResult(id, input.messageId, input.text, input.childId)
    // A moved thread starts nothing until its owner sends the first message here.
    if (added && !task.sessionId)
      s.store.updateTask(id, (current) => ({ ...current, queuePaused: true }))
  })
  s.tasks.resumeSubagentInbox()
  return { ok: true as const }
}
