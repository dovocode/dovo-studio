import type { TaskSummary, UsageRecord } from '@dovo/protocol'

type Bucket = { id: string; name: string; tokens: number; costUsd: number; turns: number }
export function usageWrapped(
  records: readonly UsageRecord[],
  tasks: readonly TaskSummary[],
  repositories: readonly { id: string; name: string }[],
  periodDays: number,
) {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const names = new Map(repositories.map((r) => [r.id, r.name]))
  const projects = new Map<string, Bucket>(),
    bots = new Map<string, Bucket>(),
    models = new Map<string, Bucket>(),
    days = new Map<string, Bucket>()
  let totalTokens = 0,
    totalCostUsd = 0
  for (const { taskId, turn } of records) {
    const task = byId.get(taskId)
    const tokens =
      turn.tokens ?? Object.values(turn.tokenUsage ?? {}).reduce((sum, n) => sum + n, 0)
    const costUsd = turn.estimatedCostUsd ?? 0
    totalTokens += tokens
    totalCostUsd += costUsd
    const add = (map: Map<string, Bucket>, id: string, name = id) => {
      const old = map.get(id)
      map.set(id, {
        id,
        name,
        tokens: tokens + (old?.tokens ?? 0),
        costUsd: costUsd + (old?.costUsd ?? 0),
        turns: 1 + (old?.turns ?? 0),
      })
    }
    add(
      projects,
      task?.repositoryId ?? 'external',
      names.get(task?.repositoryId ?? '') ?? (task ? 'No project' : 'External'),
    )
    if (task?.bot) add(bots, task.id, task.title)
    add(models, turn.executedModel || turn.model || 'Unknown')
    add(days, new Date(turn.startedAt).toISOString().slice(0, 10))
  }
  const top = (map: Map<string, Bucket>) =>
    [...map.values()].sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens)
  let longestStreakDays = 0,
    streak = 0,
    previous = 0
  for (const day of [...days.keys()].sort()) {
    const at = Date.parse(day)
    streak = at - previous === 86400000 ? streak + 1 : 1
    longestStreakDays = Math.max(longestStreakDays, streak)
    previous = at
  }
  return {
    periodDays,
    totalTokens,
    totalCostUsd,
    totalTurns: records.length,
    topProjects: top(projects),
    topBots: top(bots),
    topModels: top(models),
    busiestDay: [...days.values()].sort((a, b) => b.turns - a.turns)[0]?.id ?? null,
    longestStreakDays,
  }
}
