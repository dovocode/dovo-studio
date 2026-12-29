import { nativeAgentWorking, type Workspace } from '@dovo/protocol'

/** Archived threads are deleted with the project too, so they count in the total only. */
export function projectUsage(repositoryId: string, tasks: Workspace['tasks']) {
  const threads = tasks.filter((task) => task.repositoryId === repositoryId && !task.example)
  return {
    threads: threads.length,
    active: threads.filter((task) => !task.archived && !task.archivedAt).length,
    worktrees: threads.filter((task) => task.execution === 'worktree').length,
    working: threads.filter(
      (task) => task.status === 'running' || task.subagents?.some(nativeAgentWorking),
    ).length,
  }
}

export function projectUsageLabel(usage: ReturnType<typeof projectUsage>) {
  const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`
  if (!usage.threads) return 'No threads'
  return [
    count(usage.threads, 'thread'),
    usage.active < usage.threads ? `${usage.active} active` : '',
    usage.worktrees ? count(usage.worktrees, 'worktree') : '',
    usage.working ? `${usage.working} working now` : '',
  ]
    .filter(Boolean)
    .join(' · ')
}
