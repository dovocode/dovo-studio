import { runtimeResourceKey, type ThreadGroup } from '@dovo/protocol'

type Computer = {
  profile: { id: string; connection: { runtimeId?: string } }
  snapshot?: { runtimeId?: string; threadGroups?: readonly ThreadGroup[] } | null
}

export function threadSectionKey(
  grouping: string,
  key: string,
  customSectionIds?: ReadonlySet<string>,
) {
  return key.startsWith('thread-group:') ||
    key.startsWith('custom-') ||
    customSectionIds?.has(key) ||
    [
      'pinned',
      'captains',
      'other',
      'settled',
      'snoozed',
      'working',
      'waiting',
      'needs-input',
      'active',
    ].includes(key)
    ? key
    : grouping + ':' + key
}

export function groupThreads<T extends { key: string }>(
  computers: readonly Computer[],
  rows: readonly T[],
  collapsed: ReadonlySet<string>,
) {
  const owners = new Map<string, string>()
  const groups = computers.flatMap(({ profile, snapshot }) => {
    const runtimeId = snapshot?.runtimeId ?? profile.connection.runtimeId
    if (runtimeId) owners.set(runtimeId, profile.id)
    return (snapshot?.threadGroups ?? []).map((group) => ({ group, owner: profile.id }))
  })
  if (!groups.length) return { sections: [], ungrouped: rows }
  const remaining = new Map(rows.map((row) => [row.key, row]))
  const sections = groups
    .sort((a, b) => Number(b.group.pinned) - Number(a.group.pinned))
    .flatMap(({ group, owner }) => {
      const tasks = group.members.flatMap(({ taskId, runtimeId }) => {
        const profile = runtimeId ? (owners.get(runtimeId) ?? runtimeId) : owner
        const key = runtimeResourceKey(profile, taskId)
        const row = remaining.get(key)
        if (!row) return []
        remaining.delete(key)
        return [row]
      })
      const key = 'thread-group:' + runtimeResourceKey(owner, group.id)
      if (!tasks.length) return []
      return [
        {
          key,
          name: group.name,
          count: tasks.length,
          members: tasks,
          tasks: collapsed.has(key) ? [] : tasks,
        },
      ]
    })
  return { sections, ungrouped: [...remaining.values()] }
}
