// Keeps installed and built base worktrees, so repeated proofs on one commit skip that work.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const KEPT_BASES = 2
const SQLITE_BUSY = 5

/** The operating system releases a SQLite lock when its process ends, also after a crash. The
 * lock file must stay: a new file at the same path would be a different lock. */
function lock(path) {
  const database = new DatabaseSync(path, { timeout: 0 })
  try {
    database.exec('BEGIN EXCLUSIVE')
    return () => database.close()
  } catch (error) {
    database.close()
    if (error?.errcode === SQLITE_BUSY) return undefined
    throw error
  }
}

const git = (cwd, ...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

const recordPath = (directory) => `${directory}.json`

/** What was installed and built, or undefined if the preparation did not finish. */
function readRecord(directory) {
  try {
    const record = JSON.parse(readFileSync(recordPath(directory), 'utf8'))
    // Native modules are built for one Node version.
    if (record.node === process.version && Array.isArray(record.built)) return record
  } catch {
    // A missing or unreadable record means the base must be prepared again.
  }
  return undefined
}

function removeBase(directory, root) {
  rmSync(recordPath(directory), { force: true })
  try {
    git(root, 'worktree', 'remove', '--force', '--force', directory)
  } catch {
    // The folder or its registration may already be gone.
  }
  rmSync(directory, { recursive: true, force: true })
}

/**
 * Claims the kept base of a commit for this process. Returns undefined while another proof uses
 * it, because two proofs must not write to the same files.
 */
export function claimBase(parent, repository, commit) {
  const directory = join(parent, `base-${repository}-${commit.slice(0, 16)}`)
  const release = lock(`${directory}.lock`)
  if (!release) return undefined
  return {
    directory,
    release,
    prepared: () => readRecord(directory) !== undefined,
    built: () => readRecord(directory)?.built ?? [],
    markPrepared: (built) =>
      writeFileSync(recordPath(directory), JSON.stringify({ node: process.version, built })),
    markUnprepared: () => rmSync(recordPath(directory), { force: true }),
    discard: (root) => removeBase(directory, root),
    /** Restores the exact base sources. Ignored files, such as dependencies and builds, stay. */
    reset() {
      const record = readRecord(directory)
      if (!record || !existsSync(directory)) return false
      try {
        if (git(directory, 'rev-parse', 'HEAD') !== commit) return false
        git(directory, 'reset', '--hard', '--quiet')
        git(directory, 'clean', '-ffdq')
        if (git(directory, 'status', '--porcelain')) return false
      } catch {
        return false
      }
      // Pruning removes the base that was used longest ago.
      writeFileSync(recordPath(directory), JSON.stringify(record))
      return true
    },
  }
}

/** Removes older kept bases of this repository, except those another proof is using. */
export function pruneBases(parent, repository, current, root) {
  const lastUsed = (directory) =>
    statSync(recordPath(directory), { throwIfNoEntry: false })?.mtimeMs ?? 0
  const older = readdirSync(parent, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(`base-${repository}-`))
    .map((entry) => join(parent, entry.name))
    .filter((directory) => directory !== current)
    .sort((a, b) => lastUsed(b) - lastUsed(a))
  for (const directory of older.slice(KEPT_BASES - 1)) {
    const release = lock(`${directory}.lock`)
    if (!release) continue
    try {
      removeBase(directory, root)
    } finally {
      release()
    }
  }
}
