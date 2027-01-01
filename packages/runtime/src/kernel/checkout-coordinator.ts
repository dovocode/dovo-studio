import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import type Database from 'better-sqlite3'
import { HttpError } from '../errors.js'
import type { RuntimeCommit } from '../storage/runtime-commit.js'

export type GitResourceLockKind = 'index' | 'config' | 'ref' | 'worktree'

export type CheckoutWriterKind = 'foreground' | 'background_native' | 'transfer'

export interface CheckoutWriterRecord {
  writerId: string
  checkoutDir: string
  taskId: string
  kind: CheckoutWriterKind
  label?: string
  startedAt: string
}

export interface PostTurnChangedFile {
  id: string
  taskId: string
  checkoutDir: string
  path: string
  writerId: string
  writerLabel?: string
  afterTurnId?: string
  recordedAt: string
}

export interface RepoCheckpointEntry {
  repoId: string
  root: string
  preSignature: string
  postSignature: string
  treeSha: string
  headSha: string
  changedPaths: readonly string[]
}

export interface CheckpointManifestRecord {
  id: string
  taskId: string
  turnId?: string
  label: 'turn' | 'post_turn'
  verified: boolean
  repos: RepoCheckpointEntry[]
  createdAt: string
}

export interface LayoutLeaseRecord {
  leaseId: string
  checkoutDir: string
  ownerId: string
  expiresAt: number
}

type WriterRow = {
  writer_id: string
  checkout_dir: string
  task_id: string
  kind: string
  label: string | null
  started_at: string
}

type PostTurnRow = {
  id: string
  task_id: string
  checkout_dir: string
  path: string
  writer_id: string
  writer_label: string | null
  after_turn_id: string | null
  recorded_at: string
}

type ManifestRow = {
  id: string
  task_id: string
  turn_id: string | null
  label: string
  verified: number
  repos_json: string
  created_at: string
}

/**
 * Domain primitive owning canonical Git resource queues (`index`, `config`, `ref`, `worktree`),
 * pre+post-verified multi-repo checkpoint manifests, pinned Git layout leases, and
 * background native agent checkout writer ownership + "Changed after this turn" tracking.
 */
export class CheckoutCoordinator {
  private readonly resourceQueues = new Map<string, Promise<unknown>>()
  private readonly layoutLeases = new Map<string, LayoutLeaseRecord>()

  constructor(
    private readonly db: Database.Database,
    private readonly commit: RuntimeCommit,
    private readonly onChange?: () => void,
  ) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS checkout_writers (
        writer_id TEXT PRIMARY KEY,
        checkout_dir TEXT NOT NULL,
        task_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        label TEXT,
        started_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS checkout_writers_dir_idx
        ON checkout_writers (checkout_dir);

      CREATE TABLE IF NOT EXISTS checkout_post_turn_changes (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        checkout_dir TEXT NOT NULL,
        path TEXT NOT NULL,
        writer_id TEXT NOT NULL,
        writer_label TEXT,
        after_turn_id TEXT,
        recorded_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS checkout_post_turn_task_idx
        ON checkout_post_turn_changes (task_id, recorded_at);

      CREATE TABLE IF NOT EXISTS checkout_checkpoint_manifests (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        turn_id TEXT,
        label TEXT NOT NULL,
        verified INTEGER NOT NULL,
        repos_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS checkout_manifests_task_idx
        ON checkout_checkpoint_manifests (task_id, created_at);
    `)
  }

  get revision(): number {
    return this.commit.topicRevision('checkout-coordinator')
  }

  /** Serialize operations on a canonical Git resource (`index` by gitDir, `config`/`ref` by commonDir, `worktree` by path). */
  async withResourceLock<T>(
    kind: GitResourceLockKind,
    canonicalKey: string,
    fn: () => Promise<T> | T,
  ): Promise<T> {
    const queueKey = `${kind}:${resolve(canonicalKey)}`
    const previous = this.resourceQueues.get(queueKey) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((res) => {
      release = res
    })
    const tail = previous.then(() => current)
    this.resourceQueues.set(queueKey, tail)
    try {
      await previous
      return await fn()
    } finally {
      release()
      if (this.resourceQueues.get(queueKey) === tail) {
        this.resourceQueues.delete(queueKey)
      }
    }
  }

  /** Register an active writer owning a checkout (including background native agents working after turn end). */
  registerWriter(input: {
    writerId?: string
    checkoutDir: string
    taskId: string
    kind: CheckoutWriterKind
    label?: string
  }): CheckoutWriterRecord {
    const writerId = input.writerId ?? `writer_${randomUUID()}`
    const checkoutDir = resolve(input.checkoutDir)
    const nowIso = new Date().toISOString()
    return this.commit.commit('checkout-coordinator', (ctx) => {
      this.db
        .prepare(
          `INSERT INTO checkout_writers (writer_id, checkout_dir, task_id, kind, label, started_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(writer_id) DO UPDATE SET
             checkout_dir = excluded.checkout_dir,
             task_id = excluded.task_id,
             kind = excluded.kind,
             label = excluded.label,
             started_at = excluded.started_at`,
        )
        .run(writerId, checkoutDir, input.taskId, input.kind, input.label ?? null, nowIso)
      ctx.emit('checkout.writer_registered', checkoutDir, {
        writerId,
        taskId: input.taskId,
        kind: input.kind,
      })
      ctx.afterCommit(() => this.onChange?.())
      return {
        writerId,
        checkoutDir,
        taskId: input.taskId,
        kind: input.kind,
        label: input.label,
        startedAt: nowIso,
      }
    })
  }

  releaseWriter(writerId: string): boolean {
    return this.commit.commit('checkout-coordinator', (ctx) => {
      const existing = this.db
        .prepare('SELECT checkout_dir FROM checkout_writers WHERE writer_id = ?')
        .get(writerId) as { checkout_dir: string } | undefined
      const info = this.db.prepare('DELETE FROM checkout_writers WHERE writer_id = ?').run(writerId)
      if (info.changes > 0 && existing) {
        ctx.emit('checkout.writer_released', existing.checkout_dir, { writerId })
        ctx.afterCommit(() => this.onChange?.())
      }
      return info.changes > 0
    })
  }

  listActiveWriters(checkoutDir?: string): CheckoutWriterRecord[] {
    const rows = (
      checkoutDir
        ? this.db
            .prepare(
              'SELECT * FROM checkout_writers WHERE checkout_dir = ? ORDER BY started_at ASC',
            )
            .all(resolve(checkoutDir))
        : this.db.prepare('SELECT * FROM checkout_writers ORDER BY started_at ASC').all()
    ) as WriterRow[]
    return rows.map((row) => ({
      writerId: row.writer_id,
      checkoutDir: row.checkout_dir,
      taskId: row.task_id,
      kind: row.kind as CheckoutWriterKind,
      label: row.label ?? undefined,
      startedAt: row.started_at,
    }))
  }

  /**
   * Block conflicting destructive checkout operations (branch switches, transfers, standby recycling)
   * while any active writer (such as a background native agent) owns the checkout.
   */
  assertCheckoutIdleForMutation(
    checkoutDir: string,
    mutationKind: 'branch_switch' | 'project_transfer' | 'worktree_recycle',
    excludeWriterId?: string,
  ): void {
    const active = this.listActiveWriters(checkoutDir).filter(
      (writer) => writer.writerId !== excludeWriterId,
    )
    if (active.length === 0) return
    const summary = active
      .map((w) => `${w.label ?? w.kind} (${w.writerId}, task ${w.taskId})`)
      .join(', ')
    throw new HttpError(
      409,
      `[RESOURCE_BUSY] Cannot perform ${mutationKind} on ${resolve(checkoutDir)} while active checkout writer(s) are running: ${summary}.`,
    )
  }

  /**
   * Record edits produced by a background native agent after the foreground turn ended so review UIs
   * present them in a separate "Changed after this turn" section instead of crediting the next turn.
   */
  recordPostTurnChanges(input: {
    taskId: string
    checkoutDir: string
    writerId: string
    writerLabel?: string
    afterTurnId?: string
    files: readonly string[]
  }): PostTurnChangedFile[] {
    const checkoutDir = resolve(input.checkoutDir)
    const nowIso = new Date().toISOString()
    return this.commit.commit('checkout-coordinator', (ctx) => {
      const inserted: PostTurnChangedFile[] = []
      const stmt = this.db.prepare(
        `INSERT INTO checkout_post_turn_changes
           (id, task_id, checkout_dir, path, writer_id, writer_label, after_turn_id, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      for (const filePath of input.files) {
        const clean = filePath.trim()
        if (!clean) continue
        const id = `ptc_${randomUUID()}`
        stmt.run(
          id,
          input.taskId,
          checkoutDir,
          clean,
          input.writerId,
          input.writerLabel ?? null,
          input.afterTurnId ?? null,
          nowIso,
        )
        inserted.push({
          id,
          taskId: input.taskId,
          checkoutDir,
          path: clean,
          writerId: input.writerId,
          writerLabel: input.writerLabel,
          afterTurnId: input.afterTurnId,
          recordedAt: nowIso,
        })
      }
      if (inserted.length > 0) {
        ctx.emit('checkout.post_turn_changes', input.taskId, {
          taskId: input.taskId,
          writerId: input.writerId,
          count: inserted.length,
        })
        ctx.afterCommit(() => this.onChange?.())
      }
      return inserted
    })
  }

  listPostTurnChanges(taskId: string): PostTurnChangedFile[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM checkout_post_turn_changes WHERE task_id = ? ORDER BY recorded_at ASC',
      )
      .all(taskId) as PostTurnRow[]
    return rows.map((row) => ({
      id: row.id,
      taskId: row.task_id,
      checkoutDir: row.checkout_dir,
      path: row.path,
      writerId: row.writer_id,
      writerLabel: row.writer_label ?? undefined,
      afterTurnId: row.after_turn_id ?? undefined,
      recordedAt: row.recorded_at,
    }))
  }

  clearPostTurnChanges(taskId: string): number {
    return this.commit.commit('checkout-coordinator', (ctx) => {
      const info = this.db
        .prepare('DELETE FROM checkout_post_turn_changes WHERE task_id = ?')
        .run(taskId)
      if (info.changes > 0) {
        ctx.emit('checkout.post_turn_cleared', taskId, { taskId })
        ctx.afterCommit(() => this.onChange?.())
      }
      return info.changes
    })
  }

  /**
   * Capture a multi-repo checkpoint manifest with pre+post tree signature verification.
   * Rejects drifted captures when `requireVerified` is true so raced checkpoints never pollute caches.
   */
  captureCheckpointManifest(input: {
    taskId: string
    turnId?: string
    label?: 'turn' | 'post_turn'
    repos: readonly RepoCheckpointEntry[]
    requireVerified?: boolean
  }): CheckpointManifestRecord {
    const verified =
      input.repos.length > 0 &&
      input.repos.every(
        (repo) => repo.preSignature.length > 0 && repo.preSignature === repo.postSignature,
      )
    if (!verified && input.requireVerified !== false) {
      throw new HttpError(
        409,
        '[STALE_REVISION] Working tree changed during checkpoint capture; refusing to store an unverified checkpoint manifest.',
      )
    }
    const id = `ckpt_${randomUUID()}`
    const nowIso = new Date().toISOString()
    const label = input.label ?? 'turn'
    return this.commit.commit('checkout-coordinator', (ctx) => {
      this.db
        .prepare(
          `INSERT INTO checkout_checkpoint_manifests
             (id, task_id, turn_id, label, verified, repos_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.taskId,
          input.turnId ?? null,
          label,
          verified ? 1 : 0,
          JSON.stringify(input.repos),
          nowIso,
        )
      ctx.emit('checkout.checkpoint_captured', input.taskId, {
        id,
        label,
        verified,
        repoCount: input.repos.length,
      })
      ctx.afterCommit(() => this.onChange?.())
      return {
        id,
        taskId: input.taskId,
        turnId: input.turnId,
        label,
        verified,
        repos: [...input.repos],
        createdAt: nowIso,
      }
    })
  }

  listCheckpointManifests(taskId: string): CheckpointManifestRecord[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM checkout_checkpoint_manifests WHERE task_id = ? ORDER BY created_at DESC',
      )
      .all(taskId) as ManifestRow[]
    return rows.map((row) => ({
      id: row.id,
      taskId: row.task_id,
      turnId: row.turn_id ?? undefined,
      label: row.label as 'turn' | 'post_turn',
      verified: row.verified === 1,
      repos: JSON.parse(row.repos_json) as RepoCheckpointEntry[],
      createdAt: row.created_at,
    }))
  }

  /** Pin a checkout layout so background maintenance never recycles or prunes it while leased. */
  acquireLayoutLease(
    checkoutDir: string,
    ownerId: string,
    ttlMs = 300_000,
    nowMs = Date.now(),
  ): LayoutLeaseRecord {
    const dir = resolve(checkoutDir)
    const lease: LayoutLeaseRecord = {
      leaseId: `layout_${randomUUID()}`,
      checkoutDir: dir,
      ownerId,
      expiresAt: nowMs + Math.max(1000, ttlMs),
    }
    this.layoutLeases.set(lease.leaseId, lease)
    return lease
  }

  releaseLayoutLease(leaseId: string): boolean {
    return this.layoutLeases.delete(leaseId)
  }

  isLayoutPinned(checkoutDir: string, nowMs = Date.now()): boolean {
    const dir = resolve(checkoutDir)
    for (const [id, lease] of this.layoutLeases.entries()) {
      if (lease.expiresAt <= nowMs) {
        this.layoutLeases.delete(id)
        continue
      }
      if (lease.checkoutDir === dir) return true
    }
    return false
  }
}
