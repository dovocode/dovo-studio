import type { Task, TaskBehavior } from '../workspace.js'

export interface ThreadCostGuardrailEvaluation {
  totalCostUsd: number
  budgetUsd: number | undefined
  exceeded: boolean
  shouldStepDown: boolean
  stepDownAgentId: string | undefined
}

/** Compute cumulative estimated turn cost for a thread and check guardrail/step-down thresholds. */
export function evaluateThreadCostGuardrail(
  task: Pick<Task, 'turns' | 'agentId'>,
  behavior: Pick<TaskBehavior, 'threadCostBudgetUsd' | 'stepDownAgentId'> | undefined,
): ThreadCostGuardrailEvaluation {
  let totalCostUsd = 0
  for (const turn of task.turns ?? []) {
    if (typeof turn.estimatedCostUsd === 'number' && Number.isFinite(turn.estimatedCostUsd)) {
      totalCostUsd += Math.max(0, turn.estimatedCostUsd)
    }
  }
  const budgetUsd = behavior?.threadCostBudgetUsd
  const exceeded = budgetUsd !== undefined && totalCostUsd >= budgetUsd
  const stepDownAgentId = behavior?.stepDownAgentId
  const shouldStepDown = Boolean(exceeded && stepDownAgentId && stepDownAgentId !== task.agentId)
  return {
    totalCostUsd: Math.round(totalCostUsd * 10_000) / 10_000,
    budgetUsd,
    exceeded,
    shouldStepDown,
    stepDownAgentId,
  }
}
