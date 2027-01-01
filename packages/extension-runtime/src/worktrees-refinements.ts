import type { WorktreeList } from '@dovo/protocol'

export type WorktreeItem = WorktreeList['worktrees'][number]
export type WorktreeSortMode = 'status' | 'size' | 'path'

export function isRemovableWorktree(item: Pick<WorktreeItem, 'state' | 'dirty'>): boolean {
  return item.state !== 'active' && !item.dirty
}

export function filterAndSortWorktrees(
  items: readonly WorktreeItem[],
  options: { query: string; orphanedOnly: boolean; sort: WorktreeSortMode },
): WorktreeItem[] {
  const needle = options.query.trim().toLowerCase()
  const filtered = items.filter((item) => {
    if (options.orphanedOnly && item.state !== 'missing') return false
    if (needle) {
      const hay =
        `${item.branch} ${item.repositoryName} ${item.path} ${item.taskTitle ?? ''}`.toLowerCase()
      if (!hay.includes(needle)) return false
    }
    return true
  })
  const copy = [...filtered]
  if (options.sort === 'size') {
    copy.sort((a, b) => (b.sizeBytes ?? -1) - (a.sizeBytes ?? -1) || a.path.localeCompare(b.path))
    return copy
  }
  if (options.sort === 'path') {
    copy.sort((a, b) => a.path.localeCompare(b.path))
    return copy
  }
  const stateRank = (item: WorktreeItem) => {
    if (isRemovableWorktree(item)) return item.state === 'missing' ? 0 : 1
    if (item.dirty) return 2
    return 3
  }
  copy.sort((a, b) => stateRank(a) - stateRank(b) || a.path.localeCompare(b.path))
  return copy
}

export function totalReclaimableBytes(items: readonly Pick<WorktreeItem, 'sizeBytes'>[]): number {
  let total = 0
  for (const item of items) {
    if (
      typeof item.sizeBytes === 'number' &&
      Number.isFinite(item.sizeBytes) &&
      item.sizeBytes > 0
    ) {
      total += item.sizeBytes
    }
  }
  return total
}

export function reconcileSelectedWorktrees(
  selected: readonly string[],
  removablePaths: readonly string[],
): string[] {
  const allowed = new Set(removablePaths)
  return selected.filter((path) => allowed.has(path))
}
