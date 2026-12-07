import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { GitService } from '../git/git.js'

/** True when `path` belongs to Dovo's internal pre-warmed standby worktree pool. */
export function isStandbyWorktreePath(path: string, worktreesRoot?: string): boolean {
  const candidate = resolve(path)
  if (worktreesRoot) {
    const standbyDir = resolve(join(worktreesRoot, '.standby'))
    if (
      candidate === standbyDir ||
      candidate.startsWith(`${standbyDir}/`) ||
      candidate.startsWith(`${standbyDir}\\`)
    )
      return true
  }
  return /[\\/]\.standby[\\/]standby-[^\\/]+(?:[\\/]|$)/.test(candidate)
}

interface StandbyEntry {
  directory: string
  baseCommit: string
  createdAt: number
}

/**
 * Bounded 1-slot pre-warmed standby worktree pool per active git repository.
 * Pre-creates a detached clean worktree (including CoW caches) in the background so the next
 * thread worktree can claim it via `git worktree move` + `git checkout -B <branch>` in <300ms.
 */
export class StandbyWorktreePool {
  private readonly slots = new Map<string, StandbyEntry>()
  private readonly warming = new Map<string, Promise<void>>()
  private readonly scheduled = new Map<string, ReturnType<typeof setTimeout>>()
  private disposed = false

  constructor(
    private readonly git: GitService,
    private readonly worktreesRoot: () => string,
  ) {}

  size(): number {
    return this.slots.size
  }

  has(commonDir: string): boolean {
    return this.slots.has(commonDir)
  }

  /** Pre-warm a single detached standby worktree for `repoRoot` at `baseCommit`. */
  async warm(commonDir: string, repoRoot: string, baseCommit: string): Promise<void> {
    if (this.disposed || this.slots.has(commonDir)) return
    const inflight = this.warming.get(commonDir)
    if (inflight) return inflight
    const task = (async () => {
      const root = join(this.worktreesRoot(), '.standby')
      await mkdir(root, { recursive: true })
      const directory = join(root, `standby-${randomUUID().slice(0, 8)}`)
      try {
        await this.git.addWorktree(repoRoot, directory, ['--detach', directory, baseCommit])
        this.slots.set(commonDir, { directory, baseCommit, createdAt: Date.now() })
      } catch {
        await rm(directory, { recursive: true, force: true }).catch(() => undefined)
      }
    })().finally(() => {
      this.warming.delete(commonDir)
    })
    this.warming.set(commonDir, task)
    return task
  }

  /**
   * Atomically claim the standby worktree, moving it to `targetDirectory` and creating `branch`
   * at `expectedCommit`. Even when `main` moved ahead since warming, checking out `expectedCommit`
   * inside the clean standby worktree only touches delta files instead of checking out the full tree.
   * Skips claiming when `expectedCommit` uses `.worktreesparse` and differs from `slot.baseCommit`.
   */
  async claim(
    commonDir: string,
    repoRoot: string,
    targetDirectory: string,
    branch: string,
    expectedCommit: string,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const slot = this.slots.get(commonDir)
    if (!slot) return false
    if (slot.baseCommit !== expectedCommit) {
      const sparseEntry = await this.git
        .command(repoRoot, ['ls-tree', expectedCommit, '--', '.worktreesparse'])
        .catch(() => 'skip')
      if (sparseEntry.trim()) return false
    }
    this.slots.delete(commonDir)
    let moved = false
    try {
      signal?.throwIfAborted()
      await mkdir(dirname(targetDirectory), { recursive: true })
      await this.git.checkoutCommand(
        repoRoot,
        ['worktree', 'move', slot.directory, targetDirectory],
        signal,
      )
      moved = true
      this.git.moveClonedWorktreeCaches(slot.directory, targetDirectory)
      if (slot.baseCommit === expectedCommit) {
        // O(1) branch attachment (~20ms): the clean detached standby worktree is already checked
        // out at `expectedCommit`, so avoid re-scanning every tracked file in the index.
        await this.git.checkoutCommand(
          targetDirectory,
          ['branch', '--no-track', branch, expectedCommit],
          signal,
        )
        await this.git.checkoutCommand(
          targetDirectory,
          ['symbolic-ref', 'HEAD', `refs/heads/${branch}`],
          signal,
        )
      } else {
        await this.git.checkoutCommand(
          targetDirectory,
          ['checkout', '--no-track', '-b', branch, expectedCommit],
          signal,
          this.git.parallelCheckoutEnv(),
        )
      }
      return true
    } catch (error) {
      const cleanupPath = moved ? targetDirectory : slot.directory
      await this.git
        .command(repoRoot, ['worktree', 'remove', '--force', cleanupPath])
        .catch(async () => {
          await rename(cleanupPath, `${cleanupPath}.stale`).catch(() => undefined)
          await rm(`${cleanupPath}.stale`, { recursive: true, force: true }).catch(() => undefined)
        })
      if (signal?.aborted) throw error
      return false
    }
  }

  /** Schedule background replenishment after a short delay so it never competes with active turn startup. */
  scheduleWarm(commonDir: string, repoRoot: string, baseCommit: string, delayMs = 1500): void {
    if (this.disposed || this.slots.has(commonDir) || this.warming.has(commonDir)) return
    const existing = this.scheduled.get(commonDir)
    if (existing) clearTimeout(existing)
    const timer = setTimeout(() => {
      this.scheduled.delete(commonDir)
      if (!this.disposed) void this.warm(commonDir, repoRoot, baseCommit).catch(() => undefined)
    }, delayMs)
    timer.unref()
    this.scheduled.set(commonDir, timer)
  }

  /** Remove all unused standby worktrees cleanly on runtime shutdown. */
  async dispose(): Promise<void> {
    this.disposed = true
    for (const timer of this.scheduled.values()) clearTimeout(timer)
    this.scheduled.clear()
    const pending = [...this.warming.values()]
    if (pending.length) await Promise.allSettled(pending)
    const entries = [...this.slots.entries()]
    this.slots.clear()
    await Promise.allSettled(
      entries.map(async ([commonDir, slot]) => {
        await this.git
          .command(dirname(commonDir), ['worktree', 'remove', '--force', slot.directory])
          .catch(() => undefined)
        await rm(slot.directory, { recursive: true, force: true }).catch(() => undefined)
      }),
    )
  }
}
