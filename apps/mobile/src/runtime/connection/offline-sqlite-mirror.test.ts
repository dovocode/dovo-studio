import { describe, expect, it } from 'vite-plus/test'
import {
  OFFLINE_MIRROR_SCHEMA_SQL,
  createExpoSqliteDriver,
  createSqlOfflineMirror,
  openOfflineSqliteMirror,
  type OfflineOutboxEntry,
} from './offline-sqlite-mirror'

describe('offline-sqlite-mirror', () => {
  it('defines WAL mode, FTS5 search, and outbox tables in schema SQL', () => {
    const joined = OFFLINE_MIRROR_SCHEMA_SQL.join('\n')
    expect(joined).toContain('PRAGMA journal_mode = WAL;')
    expect(joined).toContain('mirror_threads')
    expect(joined).toContain('mirror_diffs')
    expect(joined).toContain('mirror_proof_receipts')
    expect(joined).toContain('mirror_outbox')
    expect(joined).toContain('USING fts5')
  })

  it('caches threads, diffs, and proof receipts and searches them offline', async () => {
    const mirror = await openOfflineSqliteMirror()
    expect(mirror.backend).toBe('memory-fallback')

    await mirror.upsertThread({
      runtimeId: 'rt-1',
      taskId: 'task-1',
      title: 'Fix offline SQLite mirror',
      status: 'running',
      summary: 'Adds WAL mode cache for airplane reviews',
      messages: [
        {
          id: 'm1',
          role: 'assistant',
          text: 'Implemented deterministic FIFO outbox replay.',
          createdAt: '2026-12-29T09:00:00.000Z',
        },
      ],
      updatedAt: '2026-12-29T09:01:00.000Z',
      cachedAt: '2026-12-29T09:01:05.000Z',
    })

    await mirror.upsertDiff({
      runtimeId: 'rt-1',
      taskId: 'task-1',
      filePath: 'apps/mobile/src/runtime/connection/offline-sqlite-mirror.ts',
      status: 'added',
      patch: '+PRAGMA journal_mode = WAL;\n+CREATE VIRTUAL TABLE mirror_search_fts',
      additions: 120,
      deletions: 0,
      updatedAt: '2026-12-29T09:01:00.000Z',
    })

    await mirror.upsertProofReceipt({
      runtimeId: 'rt-1',
      taskId: 'task-1',
      receiptId: 'proof-1',
      status: 'verified',
      summary: 'vp test run passed for offline mirror suite',
      payload: { exitCode: 0 },
      verifiedAt: '2026-12-29T09:02:00.000Z',
    })

    const thread = await mirror.getThread('rt-1', 'task-1')
    expect(thread?.title).toBe('Fix offline SQLite mirror')

    const hits = await mirror.search('WAL')
    expect(hits.length).toBe(2)
    expect(hits.map((h) => h.entityKind).sort()).toEqual(['diff', 'thread'])

    const proofHits = await mirror.search('vp test run')
    expect(proofHits[0]?.entityKind).toBe('proof_receipt')

    const stats = await mirror.getStats()
    expect(stats).toEqual({
      backend: 'memory-fallback',
      threadCount: 1,
      diffCount: 1,
      proofReceiptCount: 1,
      pendingOutboxCount: 0,
    })
  })

  it('deduplicates outbox entries by requestId and flushes in deterministic FIFO order', async () => {
    const mirror = await openOfflineSqliteMirror()

    await mirror.enqueueOutbox({
      requestId: 'req-1',
      runtimeId: 'rt-1',
      taskId: 'task-1',
      kind: 'review_comment',
      createdAt: '2026-12-29T09:00:00.000Z',
      data: { filePath: 'src/app.ts', line: 42, body: 'Extract helper here' },
    })
    // Duplicate enqueue with identical requestId must be idempotent.
    await mirror.enqueueOutbox({
      requestId: 'req-1',
      runtimeId: 'rt-1',
      taskId: 'task-1',
      kind: 'review_comment',
      createdAt: '2026-12-29T09:00:05.000Z',
      data: { filePath: 'src/app.ts', line: 99, body: 'Duplicate ignored' },
    })
    await mirror.enqueueOutbox({
      requestId: 'req-2',
      runtimeId: 'rt-1',
      taskId: 'task-1',
      kind: 'decision_deck_resolution',
      createdAt: '2026-12-29T09:01:00.000Z',
      data: {
        itemId: 'deck-9',
        requestId: 'req-2',
        decision: 'approve',
        resolvedAt: '2026-12-29T09:01:00.000Z',
      },
    })
    await mirror.enqueueOutbox({
      requestId: 'req-3',
      runtimeId: 'rt-1',
      taskId: 'task-1',
      kind: 'message_draft',
      createdAt: '2026-12-29T09:02:00.000Z',
      data: { text: 'Ship once checks pass', attachmentCount: 1 },
    })

    const sent: string[] = []
    let failSecondOnce = true
    const firstFlush = await mirror.flushOutbox(async (entry: OfflineOutboxEntry) => {
      sent.push(entry.requestId)
      if (entry.requestId === 'req-2' && failSecondOnce) {
        failSecondOnce = false
        throw new Error('LAN unreachable')
      }
    })

    expect(sent).toEqual(['req-1', 'req-2', 'req-3'])
    expect(firstFlush).toEqual({
      deliveredIds: ['req-1', 'req-3'],
      failedIds: ['req-2'],
      remainingPending: 1,
    })

    // Clearing runtime read cache must NOT erase pending user outbox items.
    await mirror.clearRuntime('rt-1')
    const pendingAfterClear = await mirror.listOutbox({ status: 'pending' })
    expect(pendingAfterClear).toHaveLength(1)
    expect(pendingAfterClear[0]?.requestId).toBe('req-2')
    expect(pendingAfterClear[0]?.attempts).toBe(1)

    const secondFlush = await mirror.flushOutbox(async (entry) => {
      sent.push(entry.requestId)
    })
    expect(secondFlush).toEqual({
      deliveredIds: ['req-2'],
      failedIds: [],
      remainingPending: 0,
    })
  })

  it('executes WAL initialization SQL through the Expo SQLite adapter', async () => {
    const executed: string[] = []
    const driver = createExpoSqliteDriver({
      async execAsync(source) {
        executed.push(source)
      },
      async runAsync() {
        return {}
      },
      async getAllAsync() {
        return []
      },
      async getFirstAsync() {
        return null
      },
    })
    const mirror = createSqlOfflineMirror(driver)
    await mirror.init()
    expect(mirror.backend).toBe('sqlite-wal')
    expect(executed[0]).toBe('PRAGMA journal_mode = WAL;')
    expect(executed.length).toBe(OFFLINE_MIRROR_SCHEMA_SQL.length)
  })

  it('wraps multi-statement SQLite mirror upserts and runtime clears in serialized transactions', async () => {
    const log: string[] = []
    const driver = createExpoSqliteDriver({
      async execAsync(source) {
        log.push(`exec:${source}`)
      },
      async runAsync(source) {
        log.push(`run:${source.trim().split(/\s+/)[0]}`)
        return {}
      },
      async getAllAsync() {
        return []
      },
      async getFirstAsync() {
        return null
      },
    })
    const mirror = createSqlOfflineMirror(driver)
    await mirror.upsertThread({
      runtimeId: 'rt-1',
      taskId: 'task-1',
      title: 'Atomic write',
      status: 'done',
      summary: 'Keeps table and FTS consistent',
      messages: [],
      updatedAt: '2026-12-30T00:00:00.000Z',
      cachedAt: '2026-12-30T00:00:00.000Z',
    })
    expect(log).toEqual([
      'exec:BEGIN IMMEDIATE;',
      'run:INSERT',
      'run:DELETE',
      'run:INSERT',
      'exec:COMMIT;',
    ])
  })
})
