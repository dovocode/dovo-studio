import { describe, expect, it } from 'vite-plus/test'
import { openDatabase } from './database'
import { RevisionCheckStore } from './revision-checks'

describe('RevisionCheckStore', () => {
  it('summarizes all checks past 20 rows on a revision and across revisions', () => {
    const db = openDatabase(':memory:')
    try {
      const store = new RevisionCheckStore(db)

      // Oldest check (#0) fails, followed by 24 distinct passing checks (#1..#24) on rev-1.
      store.record('t1', {
        revision: 'rev-1',
        command: 'pnpm check-0',
        status: 'failed',
        exitCode: 1,
        verifiedAt: '2026-12-06T10:00:00.000Z',
      })
      for (let i = 1; i <= 24; i += 1) {
        store.record('t1', {
          revision: 'rev-1',
          command: `pnpm check-${i}`,
          status: 'passed',
          exitCode: 0,
          verifiedAt: `2026-12-06T10:00:${String(i).padStart(2, '0')}.000Z`,
        })
      }

      // Default listForTask stays bounded at 20, while proofSummaryFor inspects all 25 rows.
      expect(store.listForTask('t1')).toHaveLength(20)
      expect(store.listForTask('t1', null)).toHaveLength(25)

      const summary = store.proofSummaryFor('t1', 'rev-1')
      expect(summary).toMatchObject({
        status: 'failed',
        checksPassed: 24,
        checksFailed: 1,
        revision: 'rev-1',
        label: '✗ 1 check failed · rev-1',
      })

      // Recording 25 newer checks on rev-2 must not make rev-1 look stale.
      for (let i = 0; i < 25; i += 1) {
        store.record('t1', {
          revision: 'rev-2',
          command: `pnpm suite-${i}`,
          status: 'passed',
          exitCode: 0,
          verifiedAt: `2026-12-06T11:00:${String(i).padStart(2, '0')}.000Z`,
        })
      }
      expect(store.proofSummaryFor('t1', 'rev-1')).toMatchObject({
        status: 'failed',
        checksPassed: 24,
        checksFailed: 1,
      })
      expect(store.proofSummaryFor('t1', 'rev-2')).toMatchObject({
        status: 'passed',
        checksPassed: 25,
        checksFailed: 0,
        label: '✓ 25 checks · rev-2',
      })
      expect(store.proofSummaryFor('t1', 'rev-3')).toMatchObject({
        status: 'stale',
        checksPassed: 0,
        checksFailed: 0,
        label: 'Stale proof · rev-3',
      })
    } finally {
      db.close()
    }
  })

  it('handles explicit rerun behavior (latest vs strict), deduplicates reruns, and preserves audit history', () => {
    const db = openDatabase(':memory:')
    try {
      const store = new RevisionCheckStore(db)
      store.record('t1', {
        revision: 'rev-1',
        command: 'pnpm test',
        status: 'failed',
        exitCode: 1,
        verifiedAt: '2026-12-06T10:00:00.000Z',
      })
      store.record('t1', {
        revision: 'rev-1',
        command: 'pnpm   test',
        status: 'passed',
        exitCode: 0,
        verifiedAt: '2026-12-06T10:05:00.000Z',
      })
      store.record('t1', {
        revision: 'rev-1',
        command: 'pnpm test',
        status: 'passed',
        exitCode: 0,
        verifiedAt: '2026-12-06T10:06:00.000Z',
      })

      // Full history is preserved.
      expect(store.listForRevision('t1', 'rev-1')).toHaveLength(3)
      expect(store.listForRevision('t1', 'rev-1', { rerunPolicy: 'latest' })).toHaveLength(1)
      expect(store.listForRevision('t1', 'rev-1', { rerunPolicy: 'latest' })[0]?.status).toBe(
        'passed',
      )
      expect(store.listForRevision('t1', 'rev-1', { rerunPolicy: 'strict' })[0]?.status).toBe(
        'failed',
      )

      // Default latest policy lets the passing rerun clear the earlier failure without inflating count.
      expect(store.proofSummaryFor('t1', 'rev-1')).toMatchObject({
        status: 'passed',
        checksPassed: 1,
        checksFailed: 0,
        label: '✓ 1 check · rev-1',
      })

      // Explicit strict policy keeps the revision failed if any run failed.
      expect(store.proofSummaryFor('t1', 'rev-1', 0, { rerunPolicy: 'strict' })).toMatchObject({
        status: 'failed',
        checksPassed: 0,
        checksFailed: 1,
        label: '✗ 1 check failed · rev-1',
      })

      // A later failing rerun overrides the earlier pass under both policies.
      store.record('t1', {
        revision: 'rev-1',
        command: 'pnpm test',
        status: 'failed',
        exitCode: 1,
        verifiedAt: '2026-12-06T10:07:00.000Z',
      })
      expect(store.proofSummaryFor('t1', 'rev-1')).toMatchObject({
        status: 'failed',
        checksPassed: 0,
        checksFailed: 1,
      })
    } finally {
      db.close()
    }
  })

  it('orders same-timestamp reruns deterministically by insertion order and rejects empty revision/command', () => {
    const db = openDatabase(':memory:')
    try {
      const store = new RevisionCheckStore(db)
      store.record('t1', {
        revision: 'rev-1',
        command: 'pnpm test',
        status: 'failed',
        verifiedAt: '2026-12-06T10:00:00.000Z',
      })
      store.record('t1', {
        revision: 'rev-1',
        command: 'pnpm test',
        status: 'passed',
        verifiedAt: '2026-12-06T10:00:00.000Z',
      })

      expect(store.proofSummaryFor('t1', 'rev-1')).toMatchObject({
        status: 'passed',
        checksPassed: 1,
        checksFailed: 0,
      })

      expect(() =>
        store.record('t1', {
          revision: '   ',
          command: 'pnpm test',
          status: 'passed',
          verifiedAt: '2026-12-06T10:00:00.000Z',
        }),
      ).toThrow(/revision/i)
      expect(() =>
        store.record('t1', {
          revision: 'rev-1',
          command: '   ',
          status: 'passed',
          verifiedAt: '2026-12-06T10:00:00.000Z',
        }),
      ).toThrow(/command/i)
    } finally {
      db.close()
    }
  })
})
