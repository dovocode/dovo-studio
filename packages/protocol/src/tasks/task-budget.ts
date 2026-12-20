import type { Task } from '../workspace.js'

/** Agent time and reported tokens across the task's turns. Unknown token counts stay unknown. */
export function taskBudgetUsage(
  task: Pick<Task, 'turns' | 'budget' | 'historyTotals'>,
  now = Date.now(),
) {
  const turns = task.turns ?? []
  const knownTokens =
    task.historyTotals?.tokens !== undefined || turns.some((turn) => turn.tokens !== undefined)
  const tokens = turns.reduce(
    (sum, turn) => sum + (turn.tokens ?? 0),
    task.historyTotals?.tokens ?? 0,
  )
  const milliseconds = turns.reduce((sum, turn) => {
    const start = Date.parse(turn.startedAt)
    const end = turn.finishedAt ? Date.parse(turn.finishedAt) : now
    return sum + (Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : 0)
  }, task.historyTotals?.milliseconds ?? 0)
  const minutes = milliseconds / 60000
  return {
    tokens: knownTokens ? tokens : undefined,
    minutes,
    tokenExceeded: task.budget?.tokens !== undefined && knownTokens && tokens >= task.budget.tokens,
    timeExceeded: task.budget?.minutes !== undefined && minutes >= task.budget.minutes,
  }
}

/** Shared spending budget usage across a parent task and all of its delegated subagents. */
export function taskFamilyBudgetUsage(
  parent: Pick<Task, 'turns' | 'budget' | 'historyTotals'>,
  children: readonly Pick<Task, 'turns' | 'budget' | 'historyTotals'>[],
  now = Date.now(),
) {
  const parentUsage = taskBudgetUsage(parent, now)
  let totalMinutes = parentUsage.minutes
  let knownTokens = parentUsage.tokens !== undefined
  let totalTokens = parentUsage.tokens ?? 0
  for (const child of children) {
    const childUsage = taskBudgetUsage(child, now)
    totalMinutes += childUsage.minutes
    if (childUsage.tokens !== undefined) {
      knownTokens = true
      totalTokens += childUsage.tokens
    }
  }
  return {
    tokens: knownTokens ? totalTokens : undefined,
    minutes: totalMinutes,
    tokenExceeded:
      parent.budget?.tokens !== undefined && knownTokens && totalTokens >= parent.budget.tokens,
    timeExceeded: parent.budget?.minutes !== undefined && totalMinutes >= parent.budget.minutes,
  }
}
