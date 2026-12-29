import { createContext } from 'react'
import { checkpointFiles, localMarkdownLine, localMarkdownPath, type Task } from '@dovo/protocol'

export type ChangedFileLink = {
  path: string
  /** Set when only an earlier turn changed the file, for example after a commit. */
  turnId?: string
  line?: number
}

/** Opens a link in the thread's Diff tab. Returns nothing for a file the thread did not change. */
export const ChangedFileContext = createContext<
  ((url: string) => (() => void) | undefined) | undefined
>(undefined)

const slashes = (path: string) => path.replace(/\\/g, '/')

/** An absolute link counts only inside the thread's checkout, because another project can have a
 * file with the same name. Snapshots do not carry a Dovo worktree's folder, only that it has one.
 * Those folders end in an eight character ID. */
function checkoutPath(path: string, file: string, task: Task, projectPath?: string) {
  if (path === file) return true
  if (!path.endsWith(`/${file}`)) return false
  const root = path.slice(0, -file.length - 1)
  return (
    [projectPath, task.existingWorktreePath].some(
      (checkout) => checkout && slashes(checkout).replace(/\/+$/, '') === root,
    ) ||
    (task.execution === 'worktree' && !task.existingWorktreePath && /-[0-9a-f]{8}$/.test(root))
  )
}

export function changedFileLink(
  url: string,
  task: Task,
  projectPath?: string,
): ChangedFileLink | undefined {
  const local = localMarkdownPath(url)
  if (local === undefined) return undefined
  let path: string
  try {
    path = slashes(decodeURIComponent(local.replace(/^file:\/\//i, ''))).replace(/^\.\//, '')
  } catch {
    return undefined
  }
  const line = localMarkdownLine(url)
  const match = (files: readonly { path: string }[]) =>
    files.find((file) => checkoutPath(path, file.path, task, projectPath))?.path
  const working = match(task.files)
  if (working) return { path: working, ...(line ? { line } : {}) }
  for (const turn of [...(task.turns ?? [])].reverse()) {
    if (!turn.checkpoint || turn.checkpoint.undone) continue
    const saved = match(checkpointFiles(turn.checkpoint))
    if (saved) return { path: saved, turnId: turn.id }
  }
  return undefined
}
