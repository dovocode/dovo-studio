import { lstat, readdir, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { HttpError } from '../../errors.js'
const manifest = z.object({
  branch: z.string(),
  entries: z.array(z.tuple([z.string(), z.string()])),
})
export type CleanupManifest = z.infer<typeof manifest>
export function decodeCleanup(value: string) {
  return manifest.parse(JSON.parse(value))
}

async function identity(path: string) {
  const entry = await lstat(path, { bigint: true })
  if (entry.ino === 0n || entry.isSymbolicLink() || !(entry.isDirectory() || entry.isFile()))
    throw new HttpError(409, 'Worktree identity unavailable. Inspect the remaining files manually.')
  const key = [entry.dev, entry.ino, entry.birthtimeNs]
  return {
    value: (entry.isDirectory() ? key : [...key, entry.mtimeNs, entry.size]).join(':'),
    directory: entry.isDirectory(),
  }
}
/** Snapshot file identities before Git removes its registration. Only paths still enumerated below the original root can be retried. */
export async function inspectCleanup(
  root: string,
  branch: string,
  previous?: CleanupManifest,
): Promise<CleanupManifest> {
  const expected = new Map(previous?.entries)
  const entries: CleanupManifest['entries'] = []
  async function visit(name: string) {
    const path = name ? join(root, name) : root
    const entry = await identity(path)
    if (previous && expected.get(name) !== entry.value)
      throw new HttpError(409, 'The checkout or its files changed. Cleanup stopped.')
    if (entries.length >= 100000)
      throw new HttpError(409, 'The worktree exceeds the cleanup inspection limit.')
    entries.push([name, entry.value])
    if (entry.directory) for (const child of await readdir(path)) await visit(join(name, child))
  }
  await visit('')
  return { entries, branch }
}
export async function finishCleanup(root: string, previous: CleanupManifest) {
  const current = await inspectCleanup(root, previous.branch, previous)
  const rootId = current.entries[0]![1]
  for (const [name, value] of current.entries.reverse()) {
    const path = name ? join(root, name) : root
    const item = await identity(path)
    if (item.value !== value || (await identity(root)).value !== rootId)
      throw new HttpError(409, 'Worktree replaced during cleanup.')
    if (item.directory) await rmdir(path)
    else await unlink(path)
  }
}
