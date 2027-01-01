import Database from 'better-sqlite3'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vite-plus/test'
import { RuntimeCommit } from '../storage/runtime-commit.js'
import { RuntimeScope } from './runtime-scope.js'
import { SnapshotProjector } from '../http/support/snapshot-projector.js'
import { openDatabase } from '../storage/database.js'
import { openTelemetryDatabase, telemetryDatabasePath } from '../storage/telemetry-db.js'
import { RuntimeBackups, restoreRuntimeBackup } from '../storage/backups.js'

describe('Core Kernel Phase 1: RuntimeCommit, RuntimeScope, SnapshotProjector, and Backup Restore', () => {
  it('commits core state and outbox atomically and never emits telemetry or listeners on rollback', () => {
    const db = new Database(':memory:')
    db.exec('CREATE TABLE items (id TEXT PRIMARY KEY, name TEXT NOT NULL)')
    const commit = new RuntimeCommit(db)

    const telemetryWrites: string[] = []
    const receivedEvents: Array<{ topic: string; scope: string; payload: unknown }> = []
    commit.subscribe('item.created', (ev) => {
      receivedEvents.push({ topic: ev.topic, scope: ev.scope, payload: ev.payload })
    })

    // 1. Rolled-back transaction must leave zero DB rows, zero outbox rows, zero telemetry writes, zero listeners.
    expect(() =>
      commit.commit('items', (ctx) => {
        db.prepare('INSERT INTO items (id, name) VALUES (?, ?)').run('i1', 'bad')
        ctx.emit('item.created', 'i1', { id: 'i1' })
        ctx.afterCommit(() => telemetryWrites.push('should-not-run'))
        throw new Error('simulated crash mid-tx')
      }),
    ).toThrow('simulated crash mid-tx')

    expect(db.prepare('SELECT * FROM items').all()).toEqual([])
    expect(commit.pendingOutbox()).toEqual([])
    expect(telemetryWrites).toEqual([])
    expect(receivedEvents).toEqual([])
    expect(commit.revision).toBe(0)

    // 2. Successful transaction commits item + outbox atomically, then runs telemetry + listeners.
    const seq = commit.commit('items', (ctx) => {
      db.prepare('INSERT INTO items (id, name) VALUES (?, ?)').run('i2', 'good')
      const outboxSeq = ctx.emit('item.created', 'i2', { id: 'i2' })
      ctx.afterCommit(() => telemetryWrites.push('wrote-telemetry-i2'))
      return outboxSeq
    })

    expect(db.prepare('SELECT * FROM items').all()).toEqual([{ id: 'i2', name: 'good' }])
    expect(commit.pendingOutbox('item.created')).toHaveLength(1)
    expect(telemetryWrites).toEqual(['wrote-telemetry-i2'])
    expect(receivedEvents).toEqual([{ topic: 'item.created', scope: 'i2', payload: { id: 'i2' } }])
    expect(commit.revision).toBe(1)
    expect(commit.topicRevision('item.created')).toBe(1)

    expect(commit.ackOutbox(seq)).toBe(true)
    expect(commit.pendingOutbox()).toEqual([])
    db.close()
  })

  it('verifies external blob manifests accurately', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-manifest-'))
    try {
      const db = new Database(':memory:')
      const commit = new RuntimeCommit(db)
      writeFileSync(join(dir, 'blob-a.bin'), 'hello world')
      const manifest = commit.verifyExternalBlobs(dir, [
        { kind: 'attachment', relativePath: 'blob-a.bin' },
        { kind: 'attachment', relativePath: 'missing.bin' },
      ])
      expect(manifest.missingCount).toBe(1)
      expect(manifest.entries[0]).toMatchObject({ exists: true, sizeBytes: 11 })
      expect(manifest.entries[1]).toMatchObject({ exists: false, sizeBytes: 0 })
      db.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('clears companion telemetry.sqlite remote-mcp-events-epoch and preserves newer operation journal rows across restoreRuntimeBackup', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-restore-p1-'))
    try {
      const dbPath = join(dir, 'runtime.sqlite')
      const coreDb = openDatabase(dbPath)
      const telDb = openTelemetryDatabase(coreDb)
      coreDb.exec(`CREATE TABLE IF NOT EXISTS operation_journal (
        id TEXT PRIMARY KEY,
        action_key TEXT NOT NULL,
        idempotency_key TEXT,
        task_id TEXT,
        state TEXT NOT NULL,
        payload TEXT NOT NULL,
        digest TEXT,
        receipt_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`)
      coreDb
        .prepare("INSERT OR REPLACE INTO documents (id, value) VALUES ('runtime-identity', ?)")
        .run(JSON.stringify('rt-phase1-test'))
      coreDb.prepare("INSERT OR REPLACE INTO documents (id, value) VALUES ('marker', ?)").run('v1')
      // Create backup BEFORE newer operation and BEFORE companion telemetry epoch.
      const backups = new RuntimeBackups(dbPath)
      const snap = await backups.create()

      // Mutate core DB with a newer operation and write remote-mcp-events-epoch into companion telemetry.sqlite.
      coreDb
        .prepare(
          `INSERT INTO operation_journal (id, action_key, idempotency_key, task_id, state, payload, digest, receipt_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'op-newer-1',
          'git_context.push',
          'idem-1',
          'task-1',
          'unknown',
          '{}',
          'sha256:abc',
          null,
          '2027-01-01T12:00:00.000Z',
          '2027-01-01T12:05:00.000Z',
        )
      telDb
        .prepare(
          "INSERT OR REPLACE INTO documents (id, value) VALUES ('remote-mcp-events-epoch', ?)",
        )
        .run('stale-epoch-123')
      coreDb.close()

      await restoreRuntimeBackup(dbPath, snap.path)

      // Companion telemetry.sqlite epoch MUST be cleared!
      const telAfter = new Database(telemetryDatabasePath(dbPath))
      const epochRow = telAfter
        .prepare("SELECT value FROM documents WHERE id = 'remote-mcp-events-epoch'")
        .get()
      expect(epochRow).toBeUndefined()
      telAfter.close()

      // Newer operation_journal row MUST be preserved across backup restore!
      const coreAfter = openDatabase(dbPath)
      const opRow = coreAfter
        .prepare('SELECT id, state FROM operation_journal WHERE id = ?')
        .get('op-newer-1') as { id: string; state: string } | undefined
      expect(opRow).toEqual({ id: 'op-newer-1', state: 'unknown' })
      coreAfter.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('enforces RuntimeScope activation gating, error isolation, idle lease eviction, and StopAdmission -> Drain -> Dispose order', async () => {
    const scope = new RuntimeScope()
    const order: string[] = []
    let scheduledTicks = 0

    scope.enterVerify()
    expect(scope.phase).toBe('verify')

    scope.whenActive('failing-hook', () => {
      order.push('hook-fail')
      throw new Error('non-fatal hook error')
    })
    scope.whenActive('good-hook', () => {
      order.push('hook-good')
    })
    scope.scheduler.registerInterval('tick', 50, () => {
      scheduledTicks += 1
    })

    vi.useFakeTimers()
    const fixedNow = 1_767_225_600_000
    vi.setSystemTime(fixedNow)
    try {
      // Nothing runs before activate()!
      await vi.advanceTimersByTimeAsync(80)
      expect(order).toEqual([])
      expect(scheduledTicks).toBe(0)

      // Activate: isolated error does not prevent sibling hook or scheduler from starting.
      const errors = await scope.activate()
      expect(scope.phase).toBe('active')
      expect(errors).toHaveLength(1)
      expect(order).toEqual(['hook-fail', 'hook-good'])
      await vi.advanceTimersByTimeAsync(120)
      expect(scheduledTicks).toBeGreaterThanOrEqual(1)

      // Lease eviction for idle vs busy resources
      let idleReleased = false
      let busyReleased = false
      scope.leases.register({
        id: 'warm-idle',
        kind: 'warm-process',
        idleTtlMs: 100,
        lastActivityAt: fixedNow - 500,
        release: () => {
          idleReleased = true
        },
      })
      scope.leases.register({
        id: 'warm-busy',
        kind: 'warm-process',
        idleTtlMs: 100,
        lastActivityAt: fixedNow - 500,
        isBusy: () => true,
        release: () => {
          busyReleased = true
        },
      })
      const evicted = await scope.leases.evictIdle(fixedNow)
      expect(evicted).toEqual(['warm-idle'])
      expect(idleReleased).toBe(true)
      expect(busyReleased).toBe(false)

      // Ordered shutdown: StopAdmission -> Drain -> Dispose (LIFO, SQLite last)
      scope.onStopAdmission('http-stop', () => {
        order.push('stop-admission')
      })
      scope.onDrain('worker-drain', async () => {
        await Promise.resolve()
        order.push('drain-workers')
      })
      scope.onDispose('sqlite-close', () => {
        order.push('dispose-sqlite-last')
      })
      scope.onDispose('secondary-close', () => {
        order.push('dispose-secondary-first')
      })

      const shutdownResult = await scope.shutdown()
      expect(shutdownResult.errors).toEqual([])
      expect(scope.phase).toBe('disposed')
      expect(busyReleased).toBe(true)
      expect(order.slice(2)).toEqual([
        'stop-admission',
        'drain-workers',
        'dispose-secondary-first',
        'dispose-sqlite-last',
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('memoizes unchanged sections and explicitly deletes cleared optional keys in SnapshotProjector', () => {
    const projector = new SnapshotProjector()
    let widgetRev = 1
    let widgets = [{ id: 'w1' }]
    let widgetReads = 0
    let signalRev = 1
    let signals = [{ id: 's1' }]
    let signalReads = 0

    projector.defineSection({
      key: 'agentWidgets',
      revision: () => widgetRev,
      read: () => {
        widgetReads += 1
        return [...widgets]
      },
      omitWhenEmpty: true,
    })
    projector.defineSection({
      key: 'mdxSignals',
      revision: () => signalRev,
      read: () => {
        signalReads += 1
        return [...signals]
      },
      omitWhenEmpty: true,
    })
    projector.defineCapability('browserTakeoverExplicitHandbackSupported', () => true)

    const snap1 = projector.applyTo({ revision: 1 } as Record<string, unknown>)
    expect(snap1).toEqual({
      revision: 1,
      agentWidgets: [{ id: 'w1' }],
      mdxSignals: [{ id: 's1' }],
      browserTakeoverExplicitHandbackSupported: true,
    })
    expect(widgetReads).toBe(1)
    expect(signalReads).toBe(1)

    // Reproject with only widgets cleared -> signals not re-read, agentWidgets explicitly deleted!
    widgets = []
    widgetRev = 2
    const snap2 = projector.applyTo(snap1)
    expect(signalReads).toBe(1)
    expect(widgetReads).toBe(2)
    expect('agentWidgets' in snap2).toBe(false)
    expect(snap2.mdxSignals).toEqual([{ id: 's1' }])
  })
})
