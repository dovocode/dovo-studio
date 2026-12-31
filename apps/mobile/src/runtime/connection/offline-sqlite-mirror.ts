import type { DecisionDeckResolution } from '@dovo/protocol'

export type SqliteParam = string | number | null

export type SqliteMirrorDriver = {
  exec(sql: string): Promise<void>
  run(sql: string, params?: readonly SqliteParam[]): Promise<void>
  getAll<T extends Record<string, unknown>>(
    sql: string,
    params?: readonly SqliteParam[],
  ): Promise<T[]>
  getFirst<T extends Record<string, unknown>>(
    sql: string,
    params?: readonly SqliteParam[],
  ): Promise<T | null>
}

export type ExpoSqliteAsyncLike = {
  execAsync(source: string): Promise<void>
  runAsync(source: string, params?: readonly SqliteParam[]): Promise<unknown>
  getAllAsync<T>(source: string, params?: readonly SqliteParam[]): Promise<T[]>
  getFirstAsync<T>(source: string, params?: readonly SqliteParam[]): Promise<T | null>
}

/** WAL-mode SQLite schema with FTS5 search and deterministic offline outbox. */
export const OFFLINE_MIRROR_SCHEMA_SQL: readonly string[] = [
  'PRAGMA journal_mode = WAL;',
  'PRAGMA synchronous = NORMAL;',
  'PRAGMA busy_timeout = 5000;',
  'PRAGMA temp_store = MEMORY;',
  'PRAGMA cache_size = -16000;',
  'PRAGMA foreign_keys = ON;',
  `CREATE TABLE IF NOT EXISTS mirror_threads (
    runtime_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL,
    summary TEXT NOT NULL,
    messages_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    cached_at TEXT NOT NULL,
    PRIMARY KEY (runtime_id, task_id)
  );`,
  'CREATE INDEX IF NOT EXISTS idx_mirror_threads_runtime_updated ON mirror_threads (runtime_id, updated_at DESC);',
  'CREATE INDEX IF NOT EXISTS idx_mirror_threads_updated ON mirror_threads (updated_at DESC);',
  `CREATE TABLE IF NOT EXISTS mirror_diffs (
    runtime_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    file_path TEXT NOT NULL,
    status TEXT NOT NULL,
    patch TEXT NOT NULL,
    additions INTEGER NOT NULL,
    deletions INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (runtime_id, task_id, file_path)
  );`,
  `CREATE TABLE IF NOT EXISTS mirror_proof_receipts (
    runtime_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    receipt_id TEXT NOT NULL,
    status TEXT NOT NULL,
    summary TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    verified_at TEXT NOT NULL,
    PRIMARY KEY (runtime_id, task_id, receipt_id)
  );`,
  'CREATE INDEX IF NOT EXISTS idx_mirror_proof_receipts_lookup ON mirror_proof_receipts (runtime_id, task_id, verified_at DESC);',
  `CREATE TABLE IF NOT EXISTS mirror_outbox (
    request_id TEXT PRIMARY KEY,
    runtime_id TEXT NOT NULL,
    task_id TEXT,
    kind TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    status TEXT NOT NULL DEFAULT 'pending'
  );`,
  'CREATE INDEX IF NOT EXISTS idx_mirror_outbox_pending ON mirror_outbox (status, created_at);',
  `CREATE VIRTUAL TABLE IF NOT EXISTS mirror_search_fts USING fts5(
    entity_kind UNINDEXED,
    runtime_id UNINDEXED,
    task_id UNINDEXED,
    title,
    body,
    tokenize='unicode61'
  );`,
  'PRAGMA optimize = 0x10002;',
]

export type CachedMirrorMessage = {
  id: string
  role: 'user' | 'assistant' | 'system'
  text: string
  createdAt: string
}

export type CachedMirrorThread = {
  runtimeId: string
  taskId: string
  title: string
  status: string
  summary: string
  messages: CachedMirrorMessage[]
  updatedAt: string
  cachedAt: string
}

export type CachedMirrorDiff = {
  runtimeId: string
  taskId: string
  filePath: string
  status: 'added' | 'modified' | 'deleted' | 'renamed'
  patch: string
  additions: number
  deletions: number
  updatedAt: string
}

export type CachedProofReceipt = {
  runtimeId: string
  taskId: string
  receiptId: string
  status: 'verified' | 'unverified' | 'failed'
  summary: string
  payload: Record<string, unknown>
  verifiedAt: string
}

export type OfflineReviewCommentPayload = {
  filePath: string
  line: number
  body: string
}

export type OfflineMessageDraftPayload = {
  text: string
  attachmentCount?: number
}

export type OfflineOutboxKind = 'review_comment' | 'decision_deck_resolution' | 'message_draft'

export type OfflineOutboxPayload =
  | { kind: 'review_comment'; data: OfflineReviewCommentPayload }
  | { kind: 'decision_deck_resolution'; data: DecisionDeckResolution }
  | { kind: 'message_draft'; data: OfflineMessageDraftPayload }

export type OfflineOutboxStatus = 'pending' | 'delivered' | 'failed'

export type OfflineOutboxEntry = {
  requestId: string
  runtimeId: string
  taskId?: string
  kind: OfflineOutboxKind
  payload: OfflineReviewCommentPayload | DecisionDeckResolution | OfflineMessageDraftPayload
  createdAt: string
  attempts: number
  lastError?: string
  status: OfflineOutboxStatus
}

export type EnqueueOutboxInput = {
  requestId: string
  runtimeId: string
  taskId?: string
  createdAt: string
} & OfflineOutboxPayload

export type OfflineSearchHit = {
  entityKind: 'thread' | 'diff' | 'proof_receipt'
  runtimeId: string
  taskId: string
  title: string
  snippet: string
  score: number
}

export type OutboxFlushResult = {
  deliveredIds: string[]
  failedIds: string[]
  remainingPending: number
}

export type OfflineMirrorStats = {
  backend: 'sqlite-wal' | 'memory-fallback'
  threadCount: number
  diffCount: number
  proofReceiptCount: number
  pendingOutboxCount: number
}

export type OfflineMirrorStore = {
  readonly backend: 'sqlite-wal' | 'memory-fallback'
  init(): Promise<void>
  upsertThread(thread: CachedMirrorThread): Promise<void>
  getThread(runtimeId: string, taskId: string): Promise<CachedMirrorThread | null>
  listThreads(runtimeId?: string): Promise<CachedMirrorThread[]>
  upsertDiff(diff: CachedMirrorDiff): Promise<void>
  listDiffs(runtimeId: string, taskId: string): Promise<CachedMirrorDiff[]>
  upsertProofReceipt(receipt: CachedProofReceipt): Promise<void>
  listProofReceipts(runtimeId: string, taskId: string): Promise<CachedProofReceipt[]>
  search(query: string, opts?: { runtimeId?: string; limit?: number }): Promise<OfflineSearchHit[]>
  enqueueOutbox(input: EnqueueOutboxInput): Promise<OfflineOutboxEntry>
  listOutbox(opts?: {
    runtimeId?: string
    status?: OfflineOutboxStatus
  }): Promise<OfflineOutboxEntry[]>
  removeOutbox(requestId: string): Promise<void>
  flushOutbox(
    sender: (entry: OfflineOutboxEntry) => Promise<void>,
    opts?: { runtimeId?: string; maxRetries?: number },
  ): Promise<OutboxFlushResult>
  clearRuntime(runtimeId: string): Promise<void>
  getStats(): Promise<OfflineMirrorStats>
}

export function createExpoSqliteDriver(db: ExpoSqliteAsyncLike): SqliteMirrorDriver {
  return {
    async exec(sql) {
      await db.execAsync(sql)
    },
    async run(sql, params = []) {
      await db.runAsync(sql, params)
    },
    async getAll<T extends Record<string, unknown>>(
      sql: string,
      params: readonly SqliteParam[] = [],
    ) {
      return db.getAllAsync<T>(sql, params)
    },
    async getFirst<T extends Record<string, unknown>>(
      sql: string,
      params: readonly SqliteParam[] = [],
    ) {
      return db.getFirstAsync<T>(sql, params)
    },
  }
}

function sanitizeFtsQuery(raw: string): string {
  const tokens = raw
    .trim()
    .toLowerCase()
    .split(/[^a-z0-9_./-]+/i)
    .map((token) => token.trim())
    .filter((token) => token.length > 0)
  return tokens.map((token) => `"${token.replace(/"/g, '')}"*`).join(' AND ')
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_./-]+/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
}

function buildSnippet(text: string, query: string, maxLen = 140): string {
  const compact = text.replace(/\s+/g, ' ').trim()
  if (compact.length <= maxLen) return compact
  const lower = compact.toLowerCase()
  const firstToken = tokenize(query)[0]
  const matchIdx = firstToken ? lower.indexOf(firstToken) : -1
  if (matchIdx < 0) return `${compact.slice(0, maxLen - 3)}...`
  const start = Math.max(0, matchIdx - 32)
  const slice = compact.slice(start, start + maxLen)
  return `${start > 0 ? '...' : ''}${slice}${start + maxLen < compact.length ? '...' : ''}`
}

function safeParseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function parseOutboxRow(row: Record<string, unknown>): OfflineOutboxEntry {
  return {
    requestId: String(row.request_id),
    runtimeId: String(row.runtime_id),
    ...(row.task_id ? { taskId: String(row.task_id) } : {}),
    kind: String(row.kind) as OfflineOutboxKind,
    payload: safeParseJson(String(row.payload_json), {} as OfflineOutboxEntry['payload']),
    createdAt: String(row.created_at),
    attempts: Number(row.attempts ?? 0),
    ...(row.last_error ? { lastError: String(row.last_error) } : {}),
    status: String(row.status ?? 'pending') as OfflineOutboxStatus,
  }
}

/** SQLite WAL + FTS5 implementation backed by any async SQLite driver (such as expo-sqlite). */
export function createSqlOfflineMirror(driver: SqliteMirrorDriver): OfflineMirrorStore {
  let txChain: Promise<void> = Promise.resolve()
  const withTransaction = async <T>(fn: () => Promise<T>): Promise<T> => {
    const previous = txChain
    let release!: () => void
    txChain = new Promise<void>((resolve) => {
      release = resolve
    })
    await previous
    try {
      await driver.exec('BEGIN IMMEDIATE;')
      try {
        const result = await fn()
        await driver.exec('COMMIT;')
        return result
      } catch (error) {
        try {
          await driver.exec('ROLLBACK;')
        } catch {
          // Ignore rollback failure when the transaction is already closed.
        }
        throw error
      }
    } finally {
      release()
    }
  }
  return {
    backend: 'sqlite-wal',

    async init() {
      for (const statement of OFFLINE_MIRROR_SCHEMA_SQL) {
        await driver.exec(statement)
      }
    },

    async upsertThread(thread) {
      await withTransaction(async () => {
        await driver.run(
          `INSERT INTO mirror_threads
            (runtime_id, task_id, title, status, summary, messages_json, updated_at, cached_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(runtime_id, task_id) DO UPDATE SET
            title = excluded.title,
            status = excluded.status,
            summary = excluded.summary,
            messages_json = excluded.messages_json,
            updated_at = excluded.updated_at,
            cached_at = excluded.cached_at`,
          [
            thread.runtimeId,
            thread.taskId,
            thread.title,
            thread.status,
            thread.summary,
            JSON.stringify(thread.messages),
            thread.updatedAt,
            thread.cachedAt,
          ],
        )
        await driver.run(
          `DELETE FROM mirror_search_fts WHERE entity_kind = 'thread' AND runtime_id = ? AND task_id = ?`,
          [thread.runtimeId, thread.taskId],
        )
        const body = [thread.summary, ...thread.messages.map((m) => m.text)].join('\n')
        await driver.run(
          `INSERT INTO mirror_search_fts (entity_kind, runtime_id, task_id, title, body) VALUES (?, ?, ?, ?, ?)`,
          ['thread', thread.runtimeId, thread.taskId, thread.title, body],
        )
      })
    },

    async getThread(runtimeId, taskId) {
      const row = await driver.getFirst(
        `SELECT * FROM mirror_threads WHERE runtime_id = ? AND task_id = ?`,
        [runtimeId, taskId],
      )
      if (!row) return null
      return {
        runtimeId: String(row.runtime_id),
        taskId: String(row.task_id),
        title: String(row.title),
        status: String(row.status),
        summary: String(row.summary),
        messages: safeParseJson<CachedMirrorMessage[]>(String(row.messages_json), []),
        updatedAt: String(row.updated_at),
        cachedAt: String(row.cached_at),
      }
    },

    async listThreads(runtimeId) {
      const rows = runtimeId
        ? await driver.getAll(
            `SELECT * FROM mirror_threads WHERE runtime_id = ? ORDER BY updated_at DESC`,
            [runtimeId],
          )
        : await driver.getAll(`SELECT * FROM mirror_threads ORDER BY updated_at DESC`)
      return rows.map((row) => ({
        runtimeId: String(row.runtime_id),
        taskId: String(row.task_id),
        title: String(row.title),
        status: String(row.status),
        summary: String(row.summary),
        messages: safeParseJson<CachedMirrorMessage[]>(String(row.messages_json), []),
        updatedAt: String(row.updated_at),
        cachedAt: String(row.cached_at),
      }))
    },

    async upsertDiff(diff) {
      await withTransaction(async () => {
        await driver.run(
          `INSERT INTO mirror_diffs
            (runtime_id, task_id, file_path, status, patch, additions, deletions, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(runtime_id, task_id, file_path) DO UPDATE SET
            status = excluded.status,
            patch = excluded.patch,
            additions = excluded.additions,
            deletions = excluded.deletions,
            updated_at = excluded.updated_at`,
          [
            diff.runtimeId,
            diff.taskId,
            diff.filePath,
            diff.status,
            diff.patch,
            diff.additions,
            diff.deletions,
            diff.updatedAt,
          ],
        )
        await driver.run(
          `DELETE FROM mirror_search_fts WHERE entity_kind = 'diff' AND runtime_id = ? AND task_id = ? AND title = ?`,
          [diff.runtimeId, diff.taskId, diff.filePath],
        )
        await driver.run(
          `INSERT INTO mirror_search_fts (entity_kind, runtime_id, task_id, title, body) VALUES (?, ?, ?, ?, ?)`,
          ['diff', diff.runtimeId, diff.taskId, diff.filePath, diff.patch],
        )
      })
    },

    async listDiffs(runtimeId, taskId) {
      const rows = await driver.getAll(
        `SELECT * FROM mirror_diffs WHERE runtime_id = ? AND task_id = ? ORDER BY file_path ASC`,
        [runtimeId, taskId],
      )
      return rows.map((row) => ({
        runtimeId: String(row.runtime_id),
        taskId: String(row.task_id),
        filePath: String(row.file_path),
        status: String(row.status) as CachedMirrorDiff['status'],
        patch: String(row.patch),
        additions: Number(row.additions ?? 0),
        deletions: Number(row.deletions ?? 0),
        updatedAt: String(row.updated_at),
      }))
    },

    async upsertProofReceipt(receipt) {
      await withTransaction(async () => {
        await driver.run(
          `INSERT INTO mirror_proof_receipts
            (runtime_id, task_id, receipt_id, status, summary, payload_json, verified_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(runtime_id, task_id, receipt_id) DO UPDATE SET
            status = excluded.status,
            summary = excluded.summary,
            payload_json = excluded.payload_json,
            verified_at = excluded.verified_at`,
          [
            receipt.runtimeId,
            receipt.taskId,
            receipt.receiptId,
            receipt.status,
            receipt.summary,
            JSON.stringify(receipt.payload),
            receipt.verifiedAt,
          ],
        )
        await driver.run(
          `DELETE FROM mirror_search_fts WHERE entity_kind = 'proof_receipt' AND runtime_id = ? AND task_id = ? AND title = ?`,
          [receipt.runtimeId, receipt.taskId, receipt.receiptId],
        )
        await driver.run(
          `INSERT INTO mirror_search_fts (entity_kind, runtime_id, task_id, title, body) VALUES (?, ?, ?, ?, ?)`,
          ['proof_receipt', receipt.runtimeId, receipt.taskId, receipt.receiptId, receipt.summary],
        )
      })
    },

    async listProofReceipts(runtimeId, taskId) {
      const rows = await driver.getAll(
        `SELECT * FROM mirror_proof_receipts WHERE runtime_id = ? AND task_id = ? ORDER BY verified_at DESC`,
        [runtimeId, taskId],
      )
      return rows.map((row) => ({
        runtimeId: String(row.runtime_id),
        taskId: String(row.task_id),
        receiptId: String(row.receipt_id),
        status: String(row.status) as CachedProofReceipt['status'],
        summary: String(row.summary),
        payload: safeParseJson<Record<string, unknown>>(String(row.payload_json), {}),
        verifiedAt: String(row.verified_at),
      }))
    },

    async search(query, opts) {
      const fts = sanitizeFtsQuery(query)
      if (!fts) return []
      const limit = Math.max(1, Math.min(100, opts?.limit ?? 25))
      const rows = opts?.runtimeId
        ? await driver.getAll(
            `SELECT entity_kind, runtime_id, task_id, title, body, bm25(mirror_search_fts) AS rank
             FROM mirror_search_fts
             WHERE mirror_search_fts MATCH ? AND runtime_id = ?
             ORDER BY rank ASC
             LIMIT ?`,
            [fts, opts.runtimeId, limit],
          )
        : await driver.getAll(
            `SELECT entity_kind, runtime_id, task_id, title, body, bm25(mirror_search_fts) AS rank
             FROM mirror_search_fts
             WHERE mirror_search_fts MATCH ?
             ORDER BY rank ASC
             LIMIT ?`,
            [fts, limit],
          )
      return rows.map((row) => ({
        entityKind: String(row.entity_kind) as OfflineSearchHit['entityKind'],
        runtimeId: String(row.runtime_id),
        taskId: String(row.task_id),
        title: String(row.title),
        snippet: buildSnippet(String(row.body ?? ''), query),
        score: Number.isFinite(Number(row.rank)) ? -Number(row.rank) : 1,
      }))
    },

    async enqueueOutbox(input) {
      const existing = await driver.getFirst(`SELECT * FROM mirror_outbox WHERE request_id = ?`, [
        input.requestId,
      ])
      if (existing) return parseOutboxRow(existing)
      await driver.run(
        `INSERT INTO mirror_outbox
          (request_id, runtime_id, task_id, kind, payload_json, created_at, attempts, last_error, status)
         VALUES (?, ?, ?, ?, ?, ?, 0, NULL, 'pending')`,
        [
          input.requestId,
          input.runtimeId,
          input.taskId ?? null,
          input.kind,
          JSON.stringify(input.data),
          input.createdAt,
        ],
      )
      return {
        requestId: input.requestId,
        runtimeId: input.runtimeId,
        ...(input.taskId ? { taskId: input.taskId } : {}),
        kind: input.kind,
        payload: input.data,
        createdAt: input.createdAt,
        attempts: 0,
        status: 'pending',
      }
    },

    async listOutbox(opts) {
      const clauses: string[] = []
      const params: SqliteParam[] = []
      if (opts?.runtimeId) {
        clauses.push('runtime_id = ?')
        params.push(opts.runtimeId)
      }
      if (opts?.status) {
        clauses.push('status = ?')
        params.push(opts.status)
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
      const rows = await driver.getAll(
        `SELECT * FROM mirror_outbox ${where} ORDER BY created_at ASC, request_id ASC`,
        params,
      )
      return rows.map(parseOutboxRow)
    },

    async removeOutbox(requestId) {
      await driver.run(`DELETE FROM mirror_outbox WHERE request_id = ?`, [requestId])
    },

    async flushOutbox(sender, opts) {
      const maxRetries = Math.max(1, opts?.maxRetries ?? 5)
      const pending = await this.listOutbox({
        ...(opts?.runtimeId ? { runtimeId: opts.runtimeId } : {}),
        status: 'pending',
      })
      const deliveredIds: string[] = []
      const failedIds: string[] = []

      for (const entry of pending) {
        try {
          await sender(entry)
          await driver.run(
            `UPDATE mirror_outbox SET status = 'delivered', last_error = NULL WHERE request_id = ?`,
            [entry.requestId],
          )
          deliveredIds.push(entry.requestId)
        } catch (error) {
          const nextAttempts = entry.attempts + 1
          const nextStatus: OfflineOutboxStatus = nextAttempts >= maxRetries ? 'failed' : 'pending'
          const message = error instanceof Error ? error.message : String(error)
          await driver.run(
            `UPDATE mirror_outbox SET attempts = ?, last_error = ?, status = ? WHERE request_id = ?`,
            [nextAttempts, message, nextStatus, entry.requestId],
          )
          failedIds.push(entry.requestId)
        }
      }

      const remaining = await this.listOutbox({
        ...(opts?.runtimeId ? { runtimeId: opts.runtimeId } : {}),
        status: 'pending',
      })
      return {
        deliveredIds,
        failedIds,
        remainingPending: remaining.length,
      }
    },

    async clearRuntime(runtimeId) {
      await withTransaction(async () => {
        await driver.run(`DELETE FROM mirror_threads WHERE runtime_id = ?`, [runtimeId])
        await driver.run(`DELETE FROM mirror_diffs WHERE runtime_id = ?`, [runtimeId])
        await driver.run(`DELETE FROM mirror_proof_receipts WHERE runtime_id = ?`, [runtimeId])
        await driver.run(`DELETE FROM mirror_search_fts WHERE runtime_id = ?`, [runtimeId])
      })
    },

    async getStats() {
      const [threads, diffs, receipts, outbox] = await Promise.all([
        driver.getFirst<{ count: number }>(`SELECT COUNT(*) AS count FROM mirror_threads`),
        driver.getFirst<{ count: number }>(`SELECT COUNT(*) AS count FROM mirror_diffs`),
        driver.getFirst<{ count: number }>(`SELECT COUNT(*) AS count FROM mirror_proof_receipts`),
        driver.getFirst<{ count: number }>(
          `SELECT COUNT(*) AS count FROM mirror_outbox WHERE status = 'pending'`,
        ),
      ])
      return {
        backend: 'sqlite-wal',
        threadCount: Number(threads?.count ?? 0),
        diffCount: Number(diffs?.count ?? 0),
        proofReceiptCount: Number(receipts?.count ?? 0),
        pendingOutboxCount: Number(outbox?.count ?? 0),
      }
    },
  }
}

/** Deterministic in-memory mirror adapter for Vitest and environments without native SQLite. */
export function createInMemoryOfflineMirror(): OfflineMirrorStore {
  const threads = new Map<string, CachedMirrorThread>()
  const diffs = new Map<string, CachedMirrorDiff>()
  const receipts = new Map<string, CachedProofReceipt>()
  const outbox = new Map<string, { seq: number; entry: OfflineOutboxEntry }>()
  let nextSeq = 1

  const threadKey = (runtimeId: string, taskId: string) => `${runtimeId}\0${taskId}`
  const diffKey = (runtimeId: string, taskId: string, filePath: string) =>
    `${runtimeId}\0${taskId}\0${filePath}`
  const receiptKey = (runtimeId: string, taskId: string, receiptId: string) =>
    `${runtimeId}\0${taskId}\0${receiptId}`

  return {
    backend: 'memory-fallback',

    async init() {
      // Schema is represented in memory; no SQLite PRAGMA needed.
    },

    async upsertThread(thread) {
      threads.set(threadKey(thread.runtimeId, thread.taskId), {
        ...thread,
        messages: thread.messages.map((m) => ({ ...m })),
      })
    },

    async getThread(runtimeId, taskId) {
      const found = threads.get(threadKey(runtimeId, taskId))
      return found ? { ...found, messages: found.messages.map((m) => ({ ...m })) } : null
    },

    async listThreads(runtimeId) {
      const all = [...threads.values()]
        .filter((item) => !runtimeId || item.runtimeId === runtimeId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      return all.map((item) => ({ ...item, messages: item.messages.map((m) => ({ ...m })) }))
    },

    async upsertDiff(diff) {
      diffs.set(diffKey(diff.runtimeId, diff.taskId, diff.filePath), { ...diff })
    },

    async listDiffs(runtimeId, taskId) {
      return [...diffs.values()]
        .filter((item) => item.runtimeId === runtimeId && item.taskId === taskId)
        .sort((a, b) => a.filePath.localeCompare(b.filePath))
        .map((item) => ({ ...item }))
    },

    async upsertProofReceipt(receipt) {
      receipts.set(receiptKey(receipt.runtimeId, receipt.taskId, receipt.receiptId), {
        ...receipt,
        payload: { ...receipt.payload },
      })
    },

    async listProofReceipts(runtimeId, taskId) {
      return [...receipts.values()]
        .filter((item) => item.runtimeId === runtimeId && item.taskId === taskId)
        .sort((a, b) => b.verifiedAt.localeCompare(a.verifiedAt))
        .map((item) => ({ ...item, payload: { ...item.payload } }))
    },

    async search(query, opts) {
      const queryTokens = tokenize(query)
      if (queryTokens.length === 0) return []
      const limit = Math.max(1, Math.min(100, opts?.limit ?? 25))
      const hits: OfflineSearchHit[] = []

      const scoreText = (title: string, body: string): number => {
        const titleLower = title.toLowerCase()
        const bodyLower = body.toLowerCase()
        let score = 0
        for (const token of queryTokens) {
          const inTitle = titleLower.includes(token)
          const inBody = bodyLower.includes(token)
          if (!inTitle && !inBody) return 0
          score += inTitle ? 3 : 1
        }
        return score
      }

      for (const thread of threads.values()) {
        if (opts?.runtimeId && thread.runtimeId !== opts.runtimeId) continue
        const body = [thread.summary, ...thread.messages.map((m) => m.text)].join('\n')
        const score = scoreText(thread.title, body)
        if (score > 0) {
          hits.push({
            entityKind: 'thread',
            runtimeId: thread.runtimeId,
            taskId: thread.taskId,
            title: thread.title,
            snippet: buildSnippet(body || thread.title, query),
            score,
          })
        }
      }

      for (const diff of diffs.values()) {
        if (opts?.runtimeId && diff.runtimeId !== opts.runtimeId) continue
        const score = scoreText(diff.filePath, diff.patch)
        if (score > 0) {
          hits.push({
            entityKind: 'diff',
            runtimeId: diff.runtimeId,
            taskId: diff.taskId,
            title: diff.filePath,
            snippet: buildSnippet(diff.patch || diff.filePath, query),
            score,
          })
        }
      }

      for (const receipt of receipts.values()) {
        if (opts?.runtimeId && receipt.runtimeId !== opts.runtimeId) continue
        const score = scoreText(receipt.receiptId, receipt.summary)
        if (score > 0) {
          hits.push({
            entityKind: 'proof_receipt',
            runtimeId: receipt.runtimeId,
            taskId: receipt.taskId,
            title: receipt.receiptId,
            snippet: buildSnippet(receipt.summary, query),
            score,
          })
        }
      }

      return hits
        .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
        .slice(0, limit)
    },

    async enqueueOutbox(input) {
      const existing = outbox.get(input.requestId)
      if (existing) return { ...existing.entry }
      const entry: OfflineOutboxEntry = {
        requestId: input.requestId,
        runtimeId: input.runtimeId,
        ...(input.taskId ? { taskId: input.taskId } : {}),
        kind: input.kind,
        payload: input.data,
        createdAt: input.createdAt,
        attempts: 0,
        status: 'pending',
      }
      outbox.set(input.requestId, { seq: nextSeq++, entry })
      return { ...entry }
    },

    async listOutbox(opts) {
      return [...outbox.values()]
        .filter(({ entry }) => {
          if (opts?.runtimeId && entry.runtimeId !== opts.runtimeId) return false
          if (opts?.status && entry.status !== opts.status) return false
          return true
        })
        .sort((a, b) => a.entry.createdAt.localeCompare(b.entry.createdAt) || a.seq - b.seq)
        .map(({ entry }) => ({ ...entry }))
    },

    async removeOutbox(requestId) {
      outbox.delete(requestId)
    },

    async flushOutbox(sender, opts) {
      const maxRetries = Math.max(1, opts?.maxRetries ?? 5)
      const pending = await this.listOutbox({
        ...(opts?.runtimeId ? { runtimeId: opts.runtimeId } : {}),
        status: 'pending',
      })
      const deliveredIds: string[] = []
      const failedIds: string[] = []

      for (const entry of pending) {
        const record = outbox.get(entry.requestId)
        if (!record) continue
        try {
          await sender(entry)
          record.entry = {
            ...record.entry,
            status: 'delivered',
            lastError: undefined,
          }
          deliveredIds.push(entry.requestId)
        } catch (error) {
          const nextAttempts = record.entry.attempts + 1
          const nextStatus: OfflineOutboxStatus = nextAttempts >= maxRetries ? 'failed' : 'pending'
          record.entry = {
            ...record.entry,
            attempts: nextAttempts,
            lastError: error instanceof Error ? error.message : String(error),
            status: nextStatus,
          }
          failedIds.push(entry.requestId)
        }
      }

      const remaining = await this.listOutbox({
        ...(opts?.runtimeId ? { runtimeId: opts.runtimeId } : {}),
        status: 'pending',
      })
      return {
        deliveredIds,
        failedIds,
        remainingPending: remaining.length,
      }
    },

    async clearRuntime(runtimeId) {
      for (const [key, value] of threads) {
        if (value.runtimeId === runtimeId) threads.delete(key)
      }
      for (const [key, value] of diffs) {
        if (value.runtimeId === runtimeId) diffs.delete(key)
      }
      for (const [key, value] of receipts) {
        if (value.runtimeId === runtimeId) receipts.delete(key)
      }
      // Outbox entries are preserved until explicitly cancelled or delivered so user drafts are never lost.
    },

    async getStats() {
      let pendingOutboxCount = 0
      for (const { entry } of outbox.values()) {
        if (entry.status === 'pending') pendingOutboxCount += 1
      }
      return {
        backend: 'memory-fallback',
        threadCount: threads.size,
        diffCount: diffs.size,
        proofReceiptCount: receipts.size,
        pendingOutboxCount,
      }
    },
  }
}

/** Open the SQLite WAL offline mirror when a native driver is provided, or fall back cleanly in memory. */
export async function openOfflineSqliteMirror(
  driver?: SqliteMirrorDriver | null,
): Promise<OfflineMirrorStore> {
  const store = driver ? createSqlOfflineMirror(driver) : createInMemoryOfflineMirror()
  await store.init()
  return store
}
