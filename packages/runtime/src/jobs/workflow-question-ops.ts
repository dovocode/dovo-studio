import { HttpError } from '../errors.js'
import type { Services } from '../services.js'

/** Withdraw a waiting workflow question/review step without cancelling the entire run. */
export function withdrawWorkflowQuestion(
  s: Services,
  input: { runId: string; nodeId: string; reason?: string; actor?: string },
): { ok: boolean; runId: string; nodeId: string; withdrawnAt: string } {
  const { automationId, withdrawnAt } = s.jobs.withdrawQuestion(input)
  s.activity.add('automation', automationId, 'Withdrew workflow question without cancelling run', {
    runId: input.runId,
    nodeId: input.nodeId,
    reason: input.reason ?? null,
  })
  s.store.bumpRevision()
  return { ok: true, runId: input.runId, nodeId: input.nodeId, withdrawnAt }
}

/** Move a scheduled automation/routine to target another Bot or repository thread without
 * recreating triggers, schedules, or run history. */
export function moveAutomationTarget(
  s: Services,
  input: {
    automationId: string
    targetBotId?: string
    targetRepositoryId?: string
    freshSessionEachRun?: boolean
  },
): { ok: boolean; automationId: string; updatedNodes: number } {
  const workspace = s.store.get()
  const automation = workspace.automations.find((a) => a.id === input.automationId)
  if (!automation) throw new HttpError(404, 'Automation or routine not found.')

  if (input.targetBotId) {
    const bot = workspace.tasks.find((t) => t.id === input.targetBotId && t.bot)
    if (!bot) throw new HttpError(404, 'Target Bot thread not found.')
  }
  if (input.targetRepositoryId) {
    const repo = workspace.repositories.find((r) => r.id === input.targetRepositoryId)
    if (!repo) throw new HttpError(404, 'Target repository not found.')
  }

  let updatedNodes = 0
  s.store.update((current) => ({
    ...current,
    automations: current.automations.map((item) => {
      if (item.id !== input.automationId) return item
      const nextNodes = item.nodes.map((node) => {
        if (node.data.kind !== 'task') return node
        updatedNodes += 1
        return {
          ...node,
          data: {
            ...node.data,
            ...(input.targetBotId ? { botId: input.targetBotId } : {}),
            ...(input.targetRepositoryId
              ? { repositoryId: input.targetRepositoryId, botId: undefined }
              : {}),
          },
        }
      })
      return {
        ...item,
        nodes: nextNodes,
        ...(input.freshSessionEachRun !== undefined
          ? {
              policy: {
                ...item.policy,
                sessionReuse: input.freshSessionEachRun
                  ? ('fresh' as const)
                  : ('reuse-until-compact' as const),
              },
            }
          : {}),
      }
    }),
  }))

  s.activity.add('automation', input.automationId, 'Moved routine target thread', {
    targetBotId: input.targetBotId ?? null,
    targetRepositoryId: input.targetRepositoryId ?? null,
    updatedNodes,
  })
  return { ok: true, automationId: input.automationId, updatedNodes }
}
