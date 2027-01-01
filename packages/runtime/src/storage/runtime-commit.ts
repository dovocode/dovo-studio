import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type Database from 'better-sqlite3'

export interface OutboxEvent {
  seq: number
  topic: string
  scope: string
  payload: unknown
  createdAt: string
  ackedAt: string | null
}

export interface CommitContext {
  /** Append a durable internal event atomically within the current core SQLite transaction. */
  emit(topic: string, scope: string, payload: unknown): number
  /** Schedule post-commit side effects (telemetry writes, subscriber wakeups) that run ONLY if SQLite commits. */
  afterCommit(effect: () => void): void
  /** Mark a projection topic dirty so SnapshotProjector refreshes dependent sections. */
  touch(topic: string): void
}

export interface RecoveryBlobEntry {
  kind: string
  relativePath: string
  sizeBytes: number
  exists: boolean
}

export interface RecoveryManifest {
  createdAt: string
  schemaVersion: number
  entries: RecoveryBlobEntry[]
  missingCount: number
}

export type OutboxListener = (event: OutboxEvent) => void

/**
 * Single synchronous core SQLite transaction coordinator with a durable internal outbox
 * and strict post-commit telemetry/wakeup dispatch.
 *
 * Guarantees:
 * - Core state mutations and internal outbox records commit atomically in one SQLite tx.
 * - Rolled-back transactions never write to `telemetry.sqlite` and never fire listeners.
 * - Monotonic global and per-topic revisions drive dependency-aware SnapshotProjector updates.
 */
export class RuntimeCommit {
  private _revision = 0
  private readonly topicRevisions = new Map<string, number>()
  private readonly listeners = new Map<string, Set<OutboxListener>>()
  private readonly insertOutbox: Database.Statement<[string, string, string, string]>
  private readonly selectPendingOutbox: Database.Statement<[number]>
  private readonly selectPendingOutboxByTopic: Database.Statement<[string, number]>
  private readonly ackOutboxStmt: Database.Statement<[string, number]>
  private readonly pruneAckedStmt: Database.Statement<[number]>

  constructor(private readonly db: Database.Database) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS runtime_outbox (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        topic TEXT NOT NULL,
        scope TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL,
        acked_at TEXT
      );
      CREATE INDEX IF NOT EXISTS runtime_outbox_pending_idx
        ON runtime_outbox (acked_at, topic, seq);
    `)
    this.insertOutbox = this.db.prepare(
      'INSERT INTO runtime_outbox (topic, scope, payload, created_at) VALUES (?, ?, ?, ?)',
    )
    this.selectPendingOutbox = this.db.prepare(
      'SELECT seq, topic, scope, payload, created_at, acked_at FROM runtime_outbox WHERE acked_at IS NULL ORDER BY seq ASC LIMIT ?',
    )
    this.selectPendingOutboxByTopic = this.db.prepare(
      'SELECT seq, topic, scope, payload, created_at, acked_at FROM runtime_outbox WHERE acked_at IS NULL AND topic = ? ORDER BY seq ASC LIMIT ?',
    )
    this.ackOutboxStmt = this.db.prepare(
      'UPDATE runtime_outbox SET acked_at = ? WHERE seq = ? AND acked_at IS NULL',
    )
    this.pruneAckedStmt = this.db.prepare(
      `DELETE FROM runtime_outbox
       WHERE acked_at IS NOT NULL
         AND seq NOT IN (SELECT seq FROM runtime_outbox WHERE acked_at IS NOT NULL ORDER BY seq DESC LIMIT ?)`,
    )
  }

  get revision(): number {
    return this._revision
  }

  topicRevision(topic: string): number {
    return this.topicRevisions.get(topic) ?? 0
  }

  /** Record a commit made by an existing core store (e.g., WorkspaceStore) and bump its topic revision. */
  recordExternalCommit(topic: string, scope = '*', payload?: unknown): void {
    this._revision += 1
    this.topicRevisions.set(topic, (this.topicRevisions.get(topic) ?? 0) + 1)
    if (payload !== undefined) {
      const synthetic: OutboxEvent = {
        seq: 0,
        topic,
        scope,
        payload,
        createdAt: new Date().toISOString(),
        ackedAt: null,
      }
      this.dispatchEvent(synthetic)
    }
  }

  /** Execute `mutate` inside a single synchronous core SQLite transaction.
   * Outbox rows commit atomically with the mutation; `afterCommit` effects and subscribers
   * execute strictly after SQLite commits, never on rollback. */
  commit<T>(label: string, mutate: (ctx: CommitContext) => T): T {
    const emitted: OutboxEvent[] = []
    const effects: Array<() => void> = []
    const touched = new Set<string>([label])
    const nowIso = new Date().toISOString()

    const ctx: CommitContext = {
      emit: (topic, scope, payload) => {
        touched.add(topic)
        const info = this.insertOutbox.run(topic, scope, JSON.stringify(payload), nowIso)
        const seq = Number(info.lastInsertRowid)
        emitted.push({ seq, topic, scope, payload, createdAt: nowIso, ackedAt: null })
        return seq
      },
      afterCommit: (effect) => {
        effects.push(effect)
      },
      touch: (topic) => {
        touched.add(topic)
      },
    }

    const result = this.db.transaction(() => mutate(ctx))()

    // Only reached after core SQLite commit succeeded!
    this._revision += 1
    for (const topic of touched) {
      this.topicRevisions.set(topic, (this.topicRevisions.get(topic) ?? 0) + 1)
    }

    for (const effect of effects) {
      try {
        effect()
      } catch (error) {
        console.error(`[runtime-commit] post-commit effect failed (${label}):`, error)
      }
    }

    for (const event of emitted) {
      this.dispatchEvent(event)
    }

    return result
  }

  subscribe(topic: string, listener: OutboxListener): () => void {
    let bucket = this.listeners.get(topic)
    if (!bucket) {
      bucket = new Set()
      this.listeners.set(topic, bucket)
    }
    bucket.add(listener)
    return () => {
      bucket.delete(listener)
      if (bucket.size === 0) this.listeners.delete(topic)
    }
  }

  pendingOutbox(topic?: string, limit = 200): OutboxEvent[] {
    const rows = (
      topic
        ? this.selectPendingOutboxByTopic.all(topic, limit)
        : this.selectPendingOutbox.all(limit)
    ) as Array<{
      seq: number
      topic: string
      scope: string
      payload: string
      created_at: string
      acked_at: string | null
    }>
    return rows.map((row) => ({
      seq: row.seq,
      topic: row.topic,
      scope: row.scope,
      payload: safeJsonParse(row.payload),
      createdAt: row.created_at,
      ackedAt: row.acked_at,
    }))
  }

  ackOutbox(seq: number): boolean {
    const info = this.ackOutboxStmt.run(new Date().toISOString(), seq)
    return info.changes > 0
  }

  pruneAckedOutbox(keepLatest = 500): number {
    return this.pruneAckedStmt.run(Math.max(0, keepLatest)).changes
  }

  /** Build a manifest verifying external blob directories referenced by this runtime DB. */
  verifyExternalBlobs(
    baseDir: string,
    expectedPaths: ReadonlyArray<{ kind: string; relativePath: string }>,
  ): RecoveryManifest {
    const entries: RecoveryBlobEntry[] = []
    let missingCount = 0
    for (const item of expectedPaths) {
      const full = join(baseDir, item.relativePath)
      if (!existsSync(full)) {
        missingCount += 1
        entries.push({
          kind: item.kind,
          relativePath: item.relativePath,
          sizeBytes: 0,
          exists: false,
        })
        continue
      }
      try {
        const st = statSync(full)
        entries.push({
          kind: item.kind,
          relativePath: item.relativePath,
          sizeBytes: st.size,
          exists: st.isFile(),
        })
        if (!st.isFile()) missingCount += 1
      } catch {
        missingCount += 1
        entries.push({
          kind: item.kind,
          relativePath: item.relativePath,
          sizeBytes: 0,
          exists: false,
        })
      }
    }
    return {
      createdAt: new Date().toISOString(),
      schemaVersion: 1,
      entries,
      missingCount,
    }
  }

  private dispatchEvent(event: OutboxEvent): void {
    const targets = [...(this.listeners.get(event.topic) ?? []), ...(this.listeners.get('*') ?? [])]
    for (const listener of targets) {
      try {
        listener(event)
      } catch (error) {
        console.error(`[runtime-commit] listener error for topic "${event.topic}":`, error)
      }
    }
  }
}

function safeJsonParse(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}
