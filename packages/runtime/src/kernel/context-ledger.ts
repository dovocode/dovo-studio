import { createHash, randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import { HttpError } from '../errors.js'
import type { CommitContext, RuntimeCommit } from '../storage/runtime-commit.js'

export type ContextEpochStatus = 'staged' | 'active' | 'superseded'

export interface ContextEpoch {
  epochId: string
  taskId: string
  nativeSessionId: string
  provider: string
  conversationRevision: number
  coversThroughMessageId: string
  status: ContextEpochStatus
  summaryText?: string
  createdAt: string
  activatedAt?: string
}

export interface PinnedKnowledgeRef {
  taskId: string
  refKey: string
  kind: 'brief_ruling' | 'rule' | 'attachment' | 'custom'
  revision: string
  priority: number
  content: string
  pinnedAt: string
}

export interface ContextPacket {
  taskId: string
  provider: string
  nativeSessionId: string
  conversationRevision: number
  activeEpochId?: string
  includedRefs: PinnedKnowledgeRef[]
  alreadyDeliveredRefKeys: string[]
  omittedRefKeys: string[]
  renderedText: string
  byteLength: number
}

type EpochRow = {
  epoch_id: string
  task_id: string
  native_session_id: string
  provider: string
  conversation_revision: number
  covers_through_message_id: string
  status: string
  summary_text: string | null
  created_at: string
  activated_at: string | null
}

type RefRow = {
  task_id: string
  ref_key: string
  kind: string
  revision: string
  priority: number
  content: string
  pinned_at: string
}

function rowToEpoch(row: EpochRow): ContextEpoch {
  return {
    epochId: row.epoch_id,
    taskId: row.task_id,
    nativeSessionId: row.native_session_id,
    provider: row.provider,
    conversationRevision: row.conversation_revision,
    coversThroughMessageId: row.covers_through_message_id,
    status: row.status as ContextEpochStatus,
    summaryText: row.summary_text ?? undefined,
    createdAt: row.created_at,
    activatedAt: row.activated_at ?? undefined,
  }
}

function rowToRef(row: RefRow): PinnedKnowledgeRef {
  return {
    taskId: row.task_id,
    refKey: row.ref_key,
    kind: row.kind as PinnedKnowledgeRef['kind'],
    revision: row.revision,
    priority: row.priority,
    content: row.content,
    pinnedAt: row.pinned_at,
  }
}

function deliveryHash(refKey: string, revision: string): string {
  return createHash('sha256').update(`${refKey}@${revision}`).digest('hex')
}

/**
 * Durable `ContextLedger` owning conversation epochs, pinned `KnowledgeRef` items
 * (such as Brief rulings), budget-aware packet packing, and acceptance-committed
 * delivery receipts.
 *
 * Guarantees:
 * - Switching provider or `nativeSessionId` mid-thread automatically re-delivers all
 *   pinned Brief rulings because receipts are scoped to `(task_id, provider, native_session_id)`.
 * - Compaction/fork epochs stay `staged` and NEVER become `active` until delta replay
 *   through `coversThroughMessageId` is verified.
 * - Receipts only commit inside `recordDeliveryOnAcceptance`, never prematurely before
 *   provider acceptance and never for omitted/truncated refs.
 */
export class ContextLedger {
  constructor(
    private readonly db: Database.Database,
    private readonly commit: RuntimeCommit,
  ) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS context_epochs (
        epoch_id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        native_session_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        conversation_revision INTEGER NOT NULL,
        covers_through_message_id TEXT NOT NULL,
        status TEXT NOT NULL,
        summary_text TEXT,
        created_at TEXT NOT NULL,
        activated_at TEXT
      );
      CREATE INDEX IF NOT EXISTS context_epochs_task_idx
        ON context_epochs (task_id, status, created_at);

      CREATE TABLE IF NOT EXISTS context_pinned_refs (
        task_id TEXT NOT NULL,
        ref_key TEXT NOT NULL,
        kind TEXT NOT NULL,
        revision TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 100,
        content TEXT NOT NULL,
        pinned_at TEXT NOT NULL,
        PRIMARY KEY (task_id, ref_key)
      );

      CREATE TABLE IF NOT EXISTS context_delivery_receipts (
        task_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        native_session_id TEXT NOT NULL,
        ref_key TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        conversation_revision INTEGER NOT NULL,
        delivered_at TEXT NOT NULL,
        PRIMARY KEY (task_id, provider, native_session_id, ref_key)
      );
    `)
  }

  pinRef(input: {
    taskId: string
    refKey: string
    kind: PinnedKnowledgeRef['kind']
    revision: string
    content: string
    priority?: number
  }): PinnedKnowledgeRef {
    const nowIso = new Date().toISOString()
    const priority = input.priority ?? (input.kind === 'brief_ruling' ? 10 : 100)
    return this.commit.commit('context-ledger', (ctx) => {
      this.db
        .prepare(
          `INSERT INTO context_pinned_refs (task_id, ref_key, kind, revision, priority, content, pinned_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(task_id, ref_key) DO UPDATE SET
             kind = excluded.kind,
             revision = excluded.revision,
             priority = excluded.priority,
             content = excluded.content,
             pinned_at = excluded.pinned_at`,
        )
        .run(
          input.taskId,
          input.refKey,
          input.kind,
          input.revision,
          priority,
          input.content,
          nowIso,
        )
      ctx.emit('context.ref_pinned', input.taskId, {
        refKey: input.refKey,
        revision: input.revision,
      })
      const row = this.db
        .prepare('SELECT * FROM context_pinned_refs WHERE task_id = ? AND ref_key = ?')
        .get(input.taskId, input.refKey) as RefRow
      return rowToRef(row)
    })
  }

  listPinnedRefs(taskId: string): PinnedKnowledgeRef[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM context_pinned_refs WHERE task_id = ? ORDER BY priority ASC, ref_key ASC',
      )
      .all(taskId) as RefRow[]
    return rows.map(rowToRef)
  }

  activeEpoch(taskId: string): ContextEpoch | undefined {
    const row = this.db
      .prepare(
        "SELECT * FROM context_epochs WHERE task_id = ? AND status = 'active' ORDER BY activated_at DESC LIMIT 1",
      )
      .get(taskId) as EpochRow | undefined
    return row ? rowToEpoch(row) : undefined
  }

  /** Stage a compaction or fork epoch. It remains `staged` until delta replay is verified. */
  stageEpoch(input: {
    epochId?: string
    taskId: string
    nativeSessionId: string
    provider: string
    conversationRevision: number
    coversThroughMessageId: string
    summaryText?: string
  }): ContextEpoch {
    const epochId = input.epochId ?? `epoch_${randomUUID()}`
    const nowIso = new Date().toISOString()
    return this.commit.commit('context-ledger', (ctx) => {
      this.db
        .prepare(
          `INSERT INTO context_epochs
             (epoch_id, task_id, native_session_id, provider, conversation_revision, covers_through_message_id, status, summary_text, created_at, activated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'staged', ?, ?, NULL)`,
        )
        .run(
          epochId,
          input.taskId,
          input.nativeSessionId,
          input.provider,
          input.conversationRevision,
          input.coversThroughMessageId,
          input.summaryText ?? null,
          nowIso,
        )
      ctx.emit('context.epoch_staged', input.taskId, {
        epochId,
        coversThroughMessageId: input.coversThroughMessageId,
      })
      const row = this.db
        .prepare('SELECT * FROM context_epochs WHERE epoch_id = ?')
        .get(epochId) as EpochRow
      return rowToEpoch(row)
    })
  }

  /** Activate a staged compaction/fork epoch ONLY after verifying delta replay reached `coversThroughMessageId`. */
  activateEpochAfterReplay(
    taskId: string,
    epochId: string,
    verifiedThroughMessageId: string,
  ): ContextEpoch {
    return this.commit.commit('context-ledger', (ctx) => {
      const row = this.db
        .prepare('SELECT * FROM context_epochs WHERE epoch_id = ? AND task_id = ?')
        .get(epochId, taskId) as EpochRow | undefined
      if (!row) throw new HttpError(404, `Context epoch ${epochId} not found for task ${taskId}.`)
      const epoch = rowToEpoch(row)
      if (epoch.status !== 'staged') {
        throw new HttpError(
          409,
          `Context epoch ${epochId} is "${epoch.status}", expected "staged".`,
        )
      }
      if (verifiedThroughMessageId !== epoch.coversThroughMessageId) {
        throw new HttpError(
          409,
          `Delta replay verified through "${verifiedThroughMessageId}", but epoch ${epochId} requires "${epoch.coversThroughMessageId}".`,
        )
      }
      const nowIso = new Date().toISOString()
      this.db
        .prepare(
          "UPDATE context_epochs SET status = 'superseded' WHERE task_id = ? AND status = 'active'",
        )
        .run(taskId)
      this.db
        .prepare("UPDATE context_epochs SET status = 'active', activated_at = ? WHERE epoch_id = ?")
        .run(nowIso, epochId)
      ctx.emit('context.epoch_activated', taskId, {
        epochId,
        coversThroughMessageId: epoch.coversThroughMessageId,
      })
      const active = this.db
        .prepare('SELECT * FROM context_epochs WHERE epoch_id = ?')
        .get(epochId) as EpochRow
      return rowToEpoch(active)
    })
  }

  /**
   * Pack all undelivered pinned refs for `(taskId, provider, nativeSessionId)` within `maxBytes`.
   * Higher-priority refs (e.g. `brief_ruling`) pack first; any refs exceeding budget are listed
   * in `omittedRefKeys` and NOT credited as delivered.
   */
  packContextPacket(
    taskId: string,
    opts: {
      provider: string
      nativeSessionId: string
      conversationRevision: number
      maxBytes?: number
    },
  ): ContextPacket {
    const maxBytes = Math.max(256, opts.maxBytes ?? 32 * 1024)
    const refs = this.listPinnedRefs(taskId)
    const active = this.activeEpoch(taskId)
    const existingReceipts = new Map<string, string>()
    const receiptRows = this.db
      .prepare(
        `SELECT ref_key, content_hash FROM context_delivery_receipts
         WHERE task_id = ? AND provider = ? AND native_session_id = ?`,
      )
      .all(taskId, opts.provider, opts.nativeSessionId) as Array<{
      ref_key: string
      content_hash: string
    }>
    for (const r of receiptRows) existingReceipts.set(r.ref_key, r.content_hash)

    const alreadyDeliveredRefKeys: string[] = []
    const includedRefs: PinnedKnowledgeRef[] = []
    const omittedRefKeys: string[] = []
    const chunks: string[] = []
    let usedBytes = 0

    if (active?.summaryText) {
      const header = `[Context Epoch ${active.epochId}]\n${active.summaryText}\n`
      const b = Buffer.byteLength(header, 'utf8')
      if (b <= maxBytes) {
        chunks.push(header)
        usedBytes += b
      }
    }

    for (const ref of refs) {
      const hash = deliveryHash(ref.refKey, ref.revision)
      if (existingReceipts.get(ref.refKey) === hash) {
        alreadyDeliveredRefKeys.push(ref.refKey)
        continue
      }
      const block = `### [${ref.kind}] ${ref.refKey} (${ref.revision})\n${ref.content}\n`
      const blockBytes = Buffer.byteLength(block, 'utf8')
      if (usedBytes + blockBytes > maxBytes) {
        omittedRefKeys.push(ref.refKey)
        continue
      }
      chunks.push(block)
      usedBytes += blockBytes
      includedRefs.push(ref)
    }

    const renderedText = chunks.join('\n')
    return {
      taskId,
      provider: opts.provider,
      nativeSessionId: opts.nativeSessionId,
      conversationRevision: opts.conversationRevision,
      activeEpochId: active?.epochId,
      includedRefs,
      alreadyDeliveredRefKeys,
      omittedRefKeys,
      renderedText,
      byteLength: Buffer.byteLength(renderedText, 'utf8'),
    }
  }

  /**
   * Commit delivery receipts for ONLY the refs actually included and accepted by the provider.
   * Designed to be called inside `AttemptStore.acceptProvider`'s atomic transaction (`ctx`),
   * or standalone via `RuntimeCommit`.
   */
  recordDeliveryOnAcceptance(
    input: {
      taskId: string
      provider: string
      nativeSessionId: string
      conversationRevision: number
      deliveredRefs: ReadonlyArray<{ refKey: string; revision: string }>
    },
    existingCtx?: CommitContext,
  ): number {
    const nowIso = new Date().toISOString()
    const apply = (ctx: CommitContext) => {
      const stmt = this.db.prepare(
        `INSERT INTO context_delivery_receipts
           (task_id, provider, native_session_id, ref_key, content_hash, conversation_revision, delivered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(task_id, provider, native_session_id, ref_key) DO UPDATE SET
           content_hash = excluded.content_hash,
           conversation_revision = excluded.conversation_revision,
           delivered_at = excluded.delivered_at`,
      )
      for (const ref of input.deliveredRefs) {
        stmt.run(
          input.taskId,
          input.provider,
          input.nativeSessionId,
          ref.refKey,
          deliveryHash(ref.refKey, ref.revision),
          input.conversationRevision,
          nowIso,
        )
      }
      ctx.emit('context.delivered', input.taskId, {
        provider: input.provider,
        nativeSessionId: input.nativeSessionId,
        count: input.deliveredRefs.length,
      })
      return input.deliveredRefs.length
    }
    return existingCtx ? apply(existingCtx) : this.commit.commit('context-ledger', apply)
  }
}
