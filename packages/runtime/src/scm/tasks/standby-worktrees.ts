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
  copyOnWrite: boolean
  createdAt: number
}

/**
 * Bounded multi-slot pre-warmed standby worktree pool per active git repository (default 2 slots).
 * Pre-creates detached clean worktrees (including CoW caches) in the background so new threads,
 * isolated subagents, and Model Race competitors can claim them in ~20-300ms.
 */
export class StandbyWorktreePool {
  private readonly slots = new Map<string, StandbyEntry[]>()
  private readonly warming = new Map<string, Set<Promise<void>>>()
  private readonly scheduled = new Map<string, ReturnType<typeof setTimeout>>()
  private disposed = false

  constructor(
    private readonly git: GitService,
    private readonly worktreesRoot: () => string,
    private readonly maxSlots = 4,
  ) {}

  status(commonDir: string, repositoryId: string) {
    return {
      warming: this.warming.get(commonDir)?.size ?? 0,
      entries: (this.slots.get(commonDir) ?? []).map((entry) => ({
        repositoryId,
        worktreePath: entry.directory,
        baseCommit: entry.baseCommit,
        status: 'ready' as const,
        warmedAt: new Date(entry.createdAt).toISOString(),
      })),
    }
  }

  size(): number {
    let total = 0
    for (const entries of this.slots.values()) total += entries.length
    return total
  }

  has(commonDir: string): boolean {
    const wantCopyOnWrite = this.git.isWorktreeCopyOnWriteEnabled()
    return (
      this.slots.get(commonDir)?.some((entry) => entry.copyOnWrite === wantCopyOnWrite) ?? false
    )
  }

  private countFor(commonDir: string): number {
    const wantCopyOnWrite = this.git.isWorktreeCopyOnWriteEnabled()
    const ready =
      this.slots.get(commonDir)?.filter((entry) => entry.copyOnWrite === wantCopyOnWrite).length ??
      0
    return ready + (this.warming.get(commonDir)?.size ?? 0)
  }

  private discardSlot(repoRoot: string, directory: string): void {
    void this.git
      .command(repoRoot, ['worktree', 'remove', '--force', directory])
      .catch(async () => {
        await rename(directory, `${directory}.stale`).catch(() => undefined)
        await rm(`${directory}.stale`, { recursive: true, force: true }).catch(() => undefined)
      })
  }

  /** Pre-warm a detached standby worktree for `repoRoot` at `baseCommit` up to `maxSlots`. */
  async warm(commonDir: string, repoRoot: string, baseCommit: string): Promise<void> {
    if (this.disposed) return
    const inflight = this.warming.get(commonDir)
    if (this.countFor(commonDir) >= this.maxSlots) {
      if (inflight?.size) await Promise.allSettled([...inflight])
      return
    }
    const set = inflight ?? new Set<Promise<void>>()
    this.warming.set(commonDir, set)
    const copyOnWrite = this.git.isWorktreeCopyOnWriteEnabled()
    const task = (async () => {
      const root = join(this.worktreesRoot(), '.standby')
      await mkdir(root, { recursive: true })
      const directory = join(root, `standby-${randomUUID().slice(0, 8)}`)
      try {
        await this.git.addWorktree(repoRoot, directory, ['--detach', directory, baseCommit])
        if (this.disposed) {
          await this.git
            .command(repoRoot, ['worktree', 'remove', '--force', directory])
            .catch(() => undefined)
          await rm(directory, { recursive: true, force: true }).catch(() => undefined)
          return
        }
        const entries = this.slots.get(commonDir) ?? []
        entries.push({ directory, baseCommit, copyOnWrite, createdAt: Date.now() })
        this.slots.set(commonDir, entries)
      } catch {
        await rm(directory, { recursive: true, force: true }).catch(() => undefined)
      }
    })().finally(() => {
      set.delete(task)
      if (!set.size && this.warming.get(commonDir) === set) this.warming.delete(commonDir)
    })
    set.add(task)
    return task
  }

  /** Ensure up to `targetSlots` (clamped to `maxSlots`) standby worktrees are warm for `commonDir`. */
  async ensureTarget(
    commonDir: string,
    repoRoot: string,
    baseCommit: string,
    targetSlots = this.maxSlots,
  ): Promise<void> {
    const goal = Math.min(Math.max(1, targetSlots), this.maxSlots)
    const missing = goal - this.countFor(commonDir)
    if (missing <= 0 || this.disposed) return
    await Promise.allSettled(
      Array.from({ length: missing }, () => this.warm(commonDir, repoRoot, baseCommit)),
    )
  }

  /**
   * Atomically claim a standby worktree, moving it to `targetDirectory` and creating `branch`
   * at `expectedCommit`. Prefers an exact-commit slot for ~20ms O(1) branch attachment, and waits
   * briefly (up to 300ms) for an almost-finished in-flight warm before falling back.
   */
  async claim(
    commonDir: string,
    repoRoot: string,
    targetDirectory: string,
    branch: string,
    expectedCommit: string,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const wantCopyOnWrite = this.git.isWorktreeCopyOnWriteEnabled()
    const takeMatchingEntries = () => {
      const list = this.slots.get(commonDir)
      if (!list?.length) return undefined
      const matching: StandbyEntry[] = []
      for (const entry of list) {
        if (entry.copyOnWrite === wantCopyOnWrite) matching.push(entry)
        else this.discardSlot(repoRoot, entry.directory)
      }
      if (!matching.length) {
        this.slots.delete(commonDir)
        return undefined
      }
      this.slots.set(commonDir, matching)
      return matching
    }
    let entries = takeMatchingEntries()
    if (!entries?.length) {
      const inflight = this.warming.get(commonDir)
      if (inflight?.size && !signal?.aborted) {
        let timer: ReturnType<typeof setTimeout> | undefined
        let wake: (() => void) | undefined
        const wait = new Promise<void>((resolve) => {
          wake = resolve
          timer = setTimeout(resolve, 1000)
          timer.unref()
        })
        const onAbort = () => {
          if (timer) clearTimeout(timer)
          wake?.()
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        try {
          await Promise.race([Promise.any([...inflight]).catch(() => undefined), wait])
        } finally {
          if (timer) clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
        }
        signal?.throwIfAborted()
        entries = takeMatchingEntries()
      }
    }
    if (!entries?.length) return false
    const exactIndex = entries.findIndex((entry) => entry.baseCommit === expectedCommit)
    let slotIndex = exactIndex >= 0 ? exactIndex : 0
    let slot = entries[slotIndex]!
    if (slot.baseCommit !== expectedCommit) {
      const sparseEntry = await this.git
        .command(repoRoot, ['ls-tree', expectedCommit, '--', '.worktreesparse'])
        .catch(() => 'skip')
      if (sparseEntry.trim()) return false
      entries = takeMatchingEntries()
      if (!entries?.length) return false
      const nextExact = entries.findIndex((entry) => entry.baseCommit === expectedCommit)
      slotIndex = nextExact >= 0 ? nextExact : 0
      slot = entries[slotIndex]!
    }
    entries.splice(slotIndex, 1)
    if (!entries.length) this.slots.delete(commonDir)
    let moved = false
    let branchCreated = false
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
        branchCreated = true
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
        branchCreated = true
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
      if (branchCreated) {
        await this.git.command(repoRoot, ['branch', '-D', branch]).catch(() => undefined)
      }
      if (signal?.aborted) throw error
      return false
    }
  }

  /** Schedule background replenishment up to `maxSlots` after a short delay so it never competes with active turn startup. */
  scheduleWarm(commonDir: string, repoRoot: string, baseCommit: string, delayMs = 1500): void {
    if (this.disposed || this.countFor(commonDir) >= this.maxSlots) return
    const existing = this.scheduled.get(commonDir)
    if (existing) clearTimeout(existing)
    const timer = setTimeout(() => {
      this.scheduled.delete(commonDir)
      if (!this.disposed)
        void this.ensureTarget(commonDir, repoRoot, baseCommit, this.maxSlots).catch(
          () => undefined,
        )
    }, delayMs)
    timer.unref()
    this.scheduled.set(commonDir, timer)
  }

  /** Remove all unused standby worktrees cleanly on runtime shutdown. */
  async dispose(): Promise<void> {
    this.disposed = true
    for (const timer of this.scheduled.values()) clearTimeout(timer)
    this.scheduled.clear()
    const pending: Promise<void>[] = []
    for (const set of this.warming.values()) pending.push(...set)
    if (pending.length) await Promise.allSettled(pending)
    const entries: Array<[string, StandbyEntry]> = []
    for (const [commonDir, list] of this.slots.entries()) {
      for (const slot of list) entries.push([commonDir, slot])
    }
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
