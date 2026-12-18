export type GitPorcelainEntry = {
  xy: string
  indexStatus: string
  worktreeStatus: string
  path: string
  originalPath?: string
  untracked: boolean
  conflicted: boolean
  deleted: boolean
}

/**
 * Parse `git status --porcelain=v1 -z -uall` output safely.
 * Handles spaces, non-ASCII filenames, untracked subdirectories, and renames/copies
 * without C-quoting or splitting on `" -> "`.
 */
export function parseGitPorcelainZ(stdout: string): GitPorcelainEntry[] {
  const tokens = stdout.split('\0')
  const entries: GitPorcelainEntry[] = []
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (!token || token.length < 4) continue
    const xy = token.slice(0, 2)
    const indexStatus = xy[0] ?? ' '
    const worktreeStatus = xy[1] ?? ' '
    const path = token.slice(3)
    if (!path) continue
    const isRenameOrCopy =
      indexStatus === 'R' || indexStatus === 'C' || worktreeStatus === 'R' || worktreeStatus === 'C'
    const originalPath = isRenameOrCopy ? tokens[++i] || undefined : undefined
    const untracked = xy === '??'
    const conflicted = xy.includes('U') || xy === 'AA' || xy === 'DD'
    const deleted = !untracked && (indexStatus === 'D' || worktreeStatus === 'D')
    entries.push({
      xy,
      indexStatus,
      worktreeStatus,
      path,
      ...(originalPath ? { originalPath } : {}),
      untracked,
      conflicted,
      deleted,
    })
  }
  return entries
}
