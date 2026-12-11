import { describe, expect, it } from 'vite-plus/test'
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { CarriedTurnReconnectTracker, StagedUploadCoordinator } from '@dovo/client-runtime'
import { Approvals } from '../agents/execution/approvals.js'
import { CompetitiveRuntimeStore } from '../runtime-competitive.js'
import { assertSafeGitRef, sweepStaleCheckpointLocks } from '../scm/git/hardened-git.js'

/** #59 (t3code #53503): Deterministic tear/chaos simulation suite covering mid-turn restarts,
 * stale checkpoint index locks, concurrent staged-upload races, and MCP approval withdrawals. */
describe('deterministic tear & chaos simulation', () => {
  it('recovers carried turns seamlessly across simulated runtime restart and reconnect', () => {
    const db = new Database(':memory:')
    try {
      const store1 = new CompetitiveRuntimeStore(db)
      const tracker = new CarriedTurnReconnectTracker()

      const ev1 = store1.appendStreamEvent('task-1', { delta: 'step 1' })
      tracker.recordEvent('task-1', ev1)
      store1.recordCarriedTurn({
        taskId: 'task-1',
        runId: 'run-1',
        status: 'working',
        lastEventId: ev1,
      })

      // Simulated server crash/restart: fresh store instance over same SQLite DB finishes the turn.
      const store2 = new CompetitiveRuntimeStore(db)
      store2.recordCarriedTurn({
        taskId: 'task-1',
        runId: 'run-1',
        status: 'completed',
        lastEventId: 2,
        storedAnswer: 'Final answer after restart',
      })

      const replayed = store2.replayStreamEventsSince(
        'task-1',
        tracker.getLastSeenEventId('task-1'),
      )
      const reconciliation = tracker.reconcileAfterReconnect(
        'task-1',
        store2.getCarriedTurn('task-1') ?? null,
        replayed.length,
      )
      expect(reconciliation).toEqual({
        action: 'apply_stored_answer',
        storedAnswer: 'Final answer after restart',
      })
    } finally {
      db.close()
    }
  })

  it('auto-dismisses pending MCP approvals cleanly when upstream disconnects mid-turn', async () => {
    const approvals = new Approvals()
    const controller = new AbortController()
    const pending = approvals.request(
      'task-mcp',
      'mcp:linear:create_issue',
      '{"title":"Bug"}',
      controller.signal,
    )
    expect(approvals.list()).toHaveLength(1)

    const withdrawn = approvals.withdrawMatching((a) => a.title.startsWith('mcp:linear:'))
    expect(withdrawn).toBe(1)
    expect(await pending).toBe('deny')
    expect(approvals.list()).toHaveLength(0)
  })

  it('sweeps only stale Dovo checkpoint locks while leaving live locks untouched and rejects unsafe refs', async () => {
    const gitDir = await mkdtemp(join(tmpdir(), 'dovo-tear-git-'))
    try {
      const stale = join(gitDir, 'dovo-checkpoint-dead.lock')
      const fresh = join(gitDir, 'dovo-checkpoint-live.lock')
      const gitNative = join(gitDir, 'index.lock')
      await writeFile(stale, 'old')
      await writeFile(fresh, 'new')
      await writeFile(gitNative, 'git')
      const past = new Date(Date.now() - 15 * 60 * 1000)
      await utimes(stale, past, past)

      const removed = await sweepStaleCheckpointLocks(gitDir, 5 * 60 * 1000)
      expect(removed).toEqual(['dovo-checkpoint-dead.lock'])
      expect(() => assertSafeGitRef('--delete')).toThrow()
      expect(assertSafeGitRef('dovo/tear-safe')).toBe('dovo/tear-safe')
    } finally {
      await rm(gitDir, { recursive: true, force: true })
    }
  })

  it('handles out-of-order staged attachment failures and retries before send settlement', () => {
    const coord = new StagedUploadCoordinator()
    const now = '2026-12-11T17:40:00.000Z'
    coord.upsert({
      id: 'a1',
      clientAttachmentId: 'c1',
      draftId: 'd-tear',
      name: 'a.png',
      mimeType: 'image/png',
      sizeBytes: 500,
      state: 'uploading',
      createdAt: now,
      updatedAt: now,
    })
    coord.upsert({
      id: 'a2',
      clientAttachmentId: 'c2',
      draftId: 'd-tear',
      name: 'b.png',
      mimeType: 'image/png',
      sizeBytes: 500,
      state: 'failed',
      error: 'network reset',
      createdAt: now,
      updatedAt: now,
    })
    expect(coord.requestSendWhileUploading('d-tear', 'Send both').failedIds).toEqual(['c2'])

    coord.upsert({
      id: 'a1',
      clientAttachmentId: 'c1',
      draftId: 'd-tear',
      name: 'a.png',
      mimeType: 'image/png',
      sizeBytes: 500,
      state: 'ready',
      createdAt: now,
      updatedAt: now,
    })
    coord.upsert({
      id: 'a2',
      clientAttachmentId: 'c2',
      draftId: 'd-tear',
      name: 'b.png',
      mimeType: 'image/png',
      sizeBytes: 500,
      state: 'ready',
      createdAt: now,
      updatedAt: now,
    })
    expect(coord.requestSendWhileUploading('d-tear', 'Send both').dispatchNow).toBe(true)
  })
})
