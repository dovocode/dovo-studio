import {
  modelDisplayName,
  reasoningShortLabel,
  resolveTaskAgent,
  type Agent,
  type NestedThread,
  type Task,
} from '@dovo/protocol'

export type ChildRun = { model: string; effort: string }

const noRun: ChildRun = { model: '', effort: '' }

/** The model and effort a thread runs with. A turn's own record wins over the saved choice. */
export function taskRun(task: Task | undefined, agents: readonly Agent[]): ChildRun {
  if (!task) return noRun
  const agent = resolveTaskAgent(task, agents)
  const turn = task.turns?.at(-1)
  return {
    model: turn?.executedModel ?? turn?.model ?? agent?.model ?? '',
    effort: turn?.reasoning ?? agent?.reasoning ?? '',
  }
}

/** Facts reported by the owning computer win over what this computer can derive. */
export function childRun(
  child: Pick<
    NestedThread,
    'executedModel' | 'requestedModel' | 'requestedEffort' | 'reportedEffort'
  >,
  own: ChildRun,
): ChildRun {
  return {
    model: child.executedModel || child.requestedModel || own.model,
    effort: child.reportedEffort || child.requestedEffort || own.effort,
  }
}

export const runLabel = ({ model, effort }: ChildRun) =>
  [model && modelDisplayName(model), effort && reasoningShortLabel(effort)]
    .filter(Boolean)
    .join(' · ')

/** Requests in this child that only a person can answer. */
export const childEscalations = (
  child: Pick<NestedThread, 'online' | 'paused' | 'approvals' | 'questions' | 'otherInputs'>,
) =>
  child.online && !child.paused
    ? (child.approvals ?? 0) + (child.questions ?? 0) + (child.otherInputs ?? 0)
    : 0
