import { readdir, stat } from 'node:fs/promises'
import { HttpError } from '../../errors.js'
import { join } from 'node:path'
import { rankPaths } from '@dovo/protocol'
import type { GitService } from '../git/git.js'
import { ProjectBrowser, type ProjectContentSearchOptions } from './project-browser.js'

async function rootIdentity(cwd: string) {
  const root = await stat(cwd, { bigint: true })
  return [root.dev, root.ino, root.birthtimeNs].join(':')
}

async function currentRootRead<T>(cwd: string, read: (identity: string) => Promise<T>) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const identity = await rootIdentity(cwd)
    const result = await read(identity)
    if (identity === (await rootIdentity(cwd))) return result
  }
  throw new HttpError(409, 'This checkout changed during search. Try again.')
}

const TTL = 30_000
const MAX_FILES = 200_000
const MAX_PROBE_DIRECTORIES = 1_000
type FileListing = { files: string[]; truncated?: boolean }

/** Tracked and untracked (not ignored) files of a checkout, cached briefly per folder, for
 * @-mention suggestions in the composer. */
export class ProjectFiles {
  private cache = new Map<string, { files: Promise<FileListing>; expires: number }>()
  constructor(private git: GitService) {}
  private async folderFiles(cwd: string) {
    const files: string[] = []
    const pending = ['']
    let truncated = false
    let uncertain = false
    let probeRemaining = MAX_PROBE_DIRECTORIES
    const containsFile = async (root: string): Promise<boolean | undefined> => {
      if (!probeRemaining) return undefined
      const directories = [root]
      let incomplete = false
      while (directories.length) {
        const directory = directories.pop()!
        probeRemaining--
        for (const entry of await readdir(join(cwd, directory), { withFileTypes: true })) {
          if (entry.name === '.git' || entry.name === 'node_modules') continue
          if (entry.isFile()) return true
          if (entry.isDirectory()) {
            if (directories.length < probeRemaining) directories.push(`${directory}/${entry.name}`)
            else incomplete = true
          }
        }
      }
      return incomplete ? undefined : false
    }
    while (pending.length) {
      const directory = pending.pop()!
      for (const entry of await readdir(join(cwd, directory), { withFileTypes: true })) {
        if (entry.name === '.git' || entry.name === 'node_modules') continue
        const path = directory ? `${directory}/${entry.name}` : entry.name
        if (entry.isDirectory()) {
          if (path.split('/').length < 50 && pending.length < MAX_FILES) pending.push(path)
          else if (!truncated) {
            const found = await containsFile(path)
            if (found) truncated = true
            else if (found === undefined) uncertain = true
          }
        } else if (entry.isFile()) {
          if (files.length === MAX_FILES) return { files: files.sort(), truncated: true }
          files.push(path)
        }
      }
    }
    return {
      files: files.sort(),
      ...(truncated ? { truncated: true } : uncertain ? {} : { truncated: false }),
    }
  }
  private list(cwd: string, plain = false, fresh = false) {
    return currentRootRead(cwd, (identity) => this.listRoot(cwd, identity, plain, fresh))
  }
  private listRoot(cwd: string, identity: string, plain: boolean, fresh: boolean) {
    const now = Date.now()
    for (const [key, entry] of this.cache) {
      if (entry.expires > now) break
      this.cache.delete(key)
    }
    const key = `${plain ? 'folder' : 'git'}:${identity}:${cwd}`
    const cached = this.cache.get(key)
    if (cached && !fresh) return cached.files
    const files = plain
      ? this.folderFiles(cwd)
      : // Stream the listing: long paths in a large index exceed any fixed output buffer.
        this.git
          .nulRecords(
            cwd,
            ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
            MAX_FILES,
          )
          .then(({ records, truncated }) => ({ files: records, truncated }))
    this.cache.delete(key)
    while (this.cache.size >= 64) {
      const oldest = this.cache.keys().next().value
      if (oldest === undefined) break
      this.cache.delete(oldest)
    }
    this.cache.set(key, { files, expires: now + TTL })
    files.catch(() => {
      if (this.cache.get(key)?.files === files) this.cache.delete(key)
    })
    return files
  }
  /** Ranked suggestions. `truncated` is set when matches beyond the file cap were not searched. */
  async search(cwd: string, query: string, limit = 8, plain = false) {
    const listing = await this.list(cwd, plain)
    return {
      files: rankPaths(listing.files, query, limit),
      ...(listing.truncated ? { truncated: true } : {}),
    }
  }
  async all(cwd: string, plain = false, fresh = false) {
    return this.list(cwd, plain, fresh)
  }
  directory(
    cwd: string,
    directory = '',
    cursor?: string,
    plain = false,
    signal?: AbortSignal,
    pageSize?: number,
  ) {
    return new ProjectBrowser(this.git).directory(cwd, directory, cursor, plain, signal, pageSize)
  }
  contentSearch(
    cwd: string,
    query: string,
    plain = false,
    signal?: AbortSignal,
    options?: ProjectContentSearchOptions,
  ) {
    return currentRootRead(cwd, () =>
      new ProjectBrowser(this.git).search(cwd, query, plain, signal, options),
    )
  }
  async pathSearch(cwd: string, query: string, plain = false) {
    const listing = await this.list(cwd, plain)
    const files = rankPaths(listing.files, query, 201)
    return {
      files: files.slice(0, 200),
      truncated: listing.truncated !== false || files.length > 200,
    }
  }
}
