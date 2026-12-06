import { describe, expect, it } from 'vite-plus/test'
import { openDatabase } from './database'
import { FleetDeltaLog } from './fleet-delta'
import { McpActionReceiptStore } from './mcp-action-receipts'
import { RevisionCheckStore } from './revision-checks'

describe('FleetDeltaLog, McpActionReceiptStore, and RevisionCheckStore', () => {
  it('tracks durable fleet cursors and flags resetRequired on cursor overflow', () => {
    const db = openDatabase(':memory:')
    try {
      const log = new FleetDeltaLog(db)
      const c1 = log.record({
        kind: 'approval_added',
        entityId: 'ap-1',
        taskId: 't1',
        summary: 'Run test',
      })
      const c2 = log.record({ kind: 'approval_removed', entityId: 'ap-1', taskId: 't1' })
      const page = log.since(c1, 'rt-1')
      expect(page.resetRequired).toBe(false)
      expect(page.cursor).toBe(c2)
      expect(page.events).toHaveLength(1)
      expect(page.events[0]?.kind).toBe('approval_removed')
      expect(log.since(999, 'rt-1').resetRequired).toBe(true)
    } finally {
      db.close()
    }
  })

  it('persists MCP write receipts and marks interrupted pending actions as outcome_unknown on startup', () => {
    const db = openDatabase(':memory:')
    try {
      const receipts = new McpActionReceiptStore(db)
      receipts.recordPending({
        actionId: 'act-1',
        taskId: 't1',
        server: 'linear',
        tool: 'create_issue',
      })
      receipts.complete('act-1', 'Created LIN-42')
      receipts.recordPending({
        actionId: 'act-2',
        taskId: 't1',
        server: 'linear',
        tool: 'update_issue',
      })

      const reconciled = receipts.reconcilePendingOnStartup()
      expect(reconciled).toBe(1)
      expect(receipts.get('act-1')?.status).toBe('completed')
      expect(receipts.get('act-2')?.status).toBe('outcome_unknown')
      expect(receipts.listForTask('t1')).toHaveLength(2)
    } finally {
      db.close()
    }
  })

  it('computes revision-bound proof summaries and marks older checks stale', () => {
    const db = openDatabase(':memory:')
    try {
      const checks = new RevisionCheckStore(db)
      checks.record('t1', {
        revision: 'abc1234',
        command: 'pnpm test',
        status: 'passed',
        exitCode: 0,
        verifiedAt: '2026-12-06T11:00:00Z',
      })
      const current = checks.proofSummaryFor('t1', 'abc1234', 1)
      expect(current?.status).toBe('passed')
      expect(current?.label).toBe('✓ 1 check · 1 capture · abc1234')

      const stale = checks.proofSummaryFor('t1', 'def5678', 0)
      expect(stale?.status).toBe('stale')
      expect(stale?.label).toBe('Stale proof · def5678')
    } finally {
      db.close()
    }
  })
})
