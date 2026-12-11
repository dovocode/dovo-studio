import { HttpError } from '../errors.js'
import type { Services } from '../services.js'

/** Withdraw a waiting workflow question/review step without cancelling the entire run. */
export function withdrawWorkflowQuestion(
  s: Services,
  input: { runId: string; nodeId: string; reason?: string; actor?: string },
): { ok: boolean; runId: string; nodeId: string; withdrawnAt: string } {
  const runs = s.jobs.list()
  const run = runs.find((r) => r.id === input.runId)
  if (!run) throw new HttpError(404, 'Automation run not found.')
  if (run.status !== 'waiting' || (run.waitingNodeId && run.waitingNodeId !== input.nodeId)) {
    throw new HttpError(409, 'This workflow step is no longer waiting for a response.')
  }
  const withdrawnAt = new Date().toISOString()
  const updated = {
    ...run,
    waitingNodeId: undefined,
    status: 'running' as const,
    questionMeta: {
      ...(run.questionMeta ?? { kind: 'review' as const }),
      withdrawnAt,
      ...(input.actor ? { withdrawnBy: input.actor } : {}),
    },
    reviewDecisions: [
      ...(run.reviewDecisions ?? []),
      {
        nodeId: input.nodeId,
        attempt: run.attempt ?? 1,
        allow: true,
        ...(input.reason ? { reason: input.reason.slice(0, 4000) } : {}),
        answeredAt: withdrawnAt,
        ...(input.actor ? { answeredBy: input.actor } : {}),
        withdrawn: true,
      },
    ],
  }
  s.db.prepare('UPDATE job_runs SET value = ? WHERE id = ?').run(JSON.stringify(updated), run.id)
  s.activity.add(
    'automation',
    run.automationId,
    'Withdrew workflow question without cancelling run',
    {
      runId: run.id,
      nodeId: input.nodeId,
      reason: input.reason ?? null,
    },
  )
  s.store.bumpRevision()
  return { ok: true, runId: run.id, nodeId: input.nodeId, withdrawnAt }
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
            ...(input.targetRepositoryId ? { repositoryId: input.targetRepositoryId } : {}),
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
