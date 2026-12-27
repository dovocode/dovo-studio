import { runtimeResourceKey, type ThreadGroupColor } from '@dovo/protocol'
import { taskCollectionKey, type TaskEntry, type TaskSource } from './task-collection'

export type ThreadGroupSection = {
  id: string
  name: string
  color?: ThreadGroupColor
  pinned: boolean
  tasks: TaskEntry[]
}

export const THREAD_GROUP_COLOR_CLASSES: Record<ThreadGroupColor, string> = {
  default: 'bg-ink-tertiary',
  blue: 'bg-ink-accent',
  green: 'bg-status-success',
  amber: 'bg-status-warning',
  rose: 'bg-status-error',
  purple: 'bg-purple-500',
  teal: 'bg-teal-500',
}

/**
 * Partitions already-filtered sidebar entries into runtime-defined thread groups and ungrouped
 * entries. Older runtimes without `snapshot.threadGroups` produce no groups and return all
 * entries unchanged.
 */
export function partitionThreadGroups(
  sources: readonly TaskSource[],
  entries: readonly TaskEntry[],
): { sections: ThreadGroupSection[]; ungrouped: TaskEntry[] } {
  const owners = new Map<string, string | null>()
  const rawGroups = sources.flatMap((source) => {
    const identity = source.snapshot?.runtimeId ?? source.connection?.runtimeId
    if (identity) owners.set(identity, source.runtimeId)
    return (source.snapshot?.threadGroups ?? []).map((group) => ({
      group,
      owner: source.runtimeId,
    }))
  })
  if (!rawGroups.length) {
    return { sections: [], ungrouped: [...entries] }
  }

  const remaining = new Map(entries.map((entry) => [entry.key, entry]))
  const orderedGroups = [...rawGroups].sort(
    (a, b) => Number(Boolean(b.group.pinned)) - Number(Boolean(a.group.pinned)),
  )

  const sections: ThreadGroupSection[] = []
  for (const { group, owner } of orderedGroups) {
    const tasks: TaskEntry[] = []
    for (const member of group.members) {
      const targetRuntimeId = member.runtimeId
        ? owners.has(member.runtimeId)
          ? owners.get(member.runtimeId)!
          : member.runtimeId
        : owner
      const key = taskCollectionKey(targetRuntimeId, member.taskId)
      const entry = remaining.get(key)
      if (!entry) continue
      remaining.delete(key)
      tasks.push(entry)
    }
    if (!tasks.length) continue
    sections.push({
      id: `thread-group:${runtimeResourceKey(owner ?? 'local', group.id)}`,
      name: group.name,
      ...(group.color ? { color: group.color } : {}),
      pinned: Boolean(group.pinned),
      tasks,
    })
  }

  return { sections, ungrouped: [...remaining.values()] }
}
