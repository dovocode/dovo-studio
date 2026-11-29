import { realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { TerminalInfo } from '@dovo/protocol'

export type LiveShells = {
  terminals: { list(): readonly Pick<TerminalInfo, 'title' | 'exited' | 'directory'>[] }
}

const canonical = (path: string) => realpath(path).catch(() => resolve(path))

/** Settled and snoozed shells still own their working directory. */
export async function liveShellTitles(s: LiveShells, path: string) {
  const target = await canonical(path)
  const titles: string[] = []
  for (const shell of s.terminals.list()) {
    if (shell.exited || !shell.directory) continue
    const offset = relative(target, await canonical(shell.directory))
    if (offset === '' || (!isAbsolute(offset) && offset !== '..' && !offset.startsWith(`..${sep}`)))
      titles.push(shell.title)
  }
  return titles
}
