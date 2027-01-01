import type { Services } from '../../services.js'
import { errorMessage } from '../../errors.js'

/**
 * Automatically run an independent second-model code review on completed coding turns when
 * `taskBehavior.autoVerifyAgentId` is configured. Never recurses on reviewer/delegated children
 * and uses a deterministic per-turn `requestId` so restarts cannot launch duplicate reviews.
 */
export async function maybeAutoVerifyTask(s: Services, id: string, turnId: string) {
  const task = s.store.taskSummary(id)
  if (
    task.status !== 'review' ||
    task.replica ||
    task.bot ||
    task.delegation ||
    task.activeRunId ||
    task.queue?.length ||
    !task.files.length
  )
    return
  const agentId = s.store.projectSettings(task.repositoryId).taskBehavior?.autoVerifyAgentId
  if (!agentId) return
  const reviewer = s.store.agentsFor(task.repositoryId).find((agent) => agent.id === agentId)
  if (!reviewer) return
  const requestId = `auto-verify:${turnId}`
  try {
    await s.taskReviews.start(id, requestId, agentId, 'working')
    s.activity.add('task', id, `Automatic second-model verification started (${reviewer.name})`, {
      turnId,
    })
  } catch (error) {
    s.activity.add(
      'task',
      id,
      `Automatic second-model verification skipped: ${errorMessage(error)}`,
      { turnId },
    )
  }
}
