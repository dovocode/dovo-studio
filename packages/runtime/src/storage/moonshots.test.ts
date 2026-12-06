import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { verifyClaimsAgainstChecks } from '@dovo/protocol'
import { openDatabase } from './database'
import { MoonshotStore } from './moonshots'

describe('MoonshotStore (Precedents, Treaties, Race Gate) + Lean 4 case parity', () => {
  it('persists precedents, enforces deny-only, and revokes cleanly', () => {
    const db = openDatabase(':memory:')
    try {
      const store = new MoonshotStore(db)
      const rule = store.addPrecedent({
        category: 'migration',
        weekday: 5,
        rationale: 'No migrations on Fridays',
        source: 'voice',
      })
      expect(store.evaluatePrecedentsFor({ category: 'migration', weekday: 5 }).action).toBe('deny')
      expect(store.evaluatePrecedentsFor({ category: 'migration', weekday: 2 }).action).toBe('none')
      expect(store.listPrecedents()[0]?.appliedCount).toBe(1)

      expect(store.revokePrecedent(rule.id)).toBe(true)
      expect(store.evaluatePrecedentsFor({ category: 'migration', weekday: 5 }).action).toBe('none')
    } finally {
      db.close()
    }
  })

  it('persists treaties and race gates with reversible single-winner order', () => {
    const db = openDatabase(':memory:')
    try {
      const store = new MoonshotStore(db)
      const treaty = store.proposeTreaty({
        threadAId: 't-a',
        threadBId: 't-b',
        filePath: 'packages/protocol/src/workspace.ts',
        threadAOwnedPaths: ['proofSummary'],
        threadBOwnedPaths: ['precedents'],
        summary: 'Disjoint ownership',
      })
      expect(store.updateTreatyStatus(treaty.id, 'signed')?.status).toBe('signed')
      expect(store.listTreaties()).toHaveLength(1)

      store.createGate('seat-gate', 'seat-1')
      store.holdOnGate('seat-gate', { requestId: 'ios', deviceId: 'iphone-1', label: 'Claim' })
      store.holdOnGate('seat-gate', { requestId: 'and', deviceId: 'pixel-1', label: 'Claim' })
      const run1 = store.releaseOnGate('seat-gate', 'ios', 'rel-1')
      const run1b = store.releaseOnGate('seat-gate', 'and', 'rel-2')
      expect(run1?.winnerRequestId).toBe('ios')
      expect(run1b?.winnerRequestId).toBe('ios')
      expect(run1b?.requests.filter((r) => r.status === 'won')).toHaveLength(1)

      // Reset & reverse order -> winner flips to android
      store.resetGate('seat-gate')
      store.holdOnGate('seat-gate', { requestId: 'ios', deviceId: 'iphone-1', label: 'Claim' })
      store.holdOnGate('seat-gate', { requestId: 'and', deviceId: 'pixel-1', label: 'Claim' })
      store.releaseOnGate('seat-gate', 'and', 'rel-1')
      const run2 = store.releaseOnGate('seat-gate', 'ios', 'rel-2')
      expect(run2?.winnerRequestId).toBe('and')
    } finally {
      db.close()
    }
  })

  it('matches every Lean 4 generated Claims Court fixture case', () => {
    const fixturePath = resolve(process.cwd(), '../../verification/moonshot-invariants-cases.jsonl')
    const lines = readFileSync(fixturePath, 'utf8').trim().split('\n')
    expect(lines.length).toBe(16)
    for (const line of lines) {
      const row = JSON.parse(line) as {
        hasCheck: boolean
        checkRev: number
        targetRev: number
        checkPassed: boolean
        verdict: string
      }
      const checks = row.hasCheck
        ? [
            {
              revision: `rev-${row.checkRev}`,
              command: 'pnpm test',
              status: row.checkPassed ? ('passed' as const) : ('failed' as const),
              verifiedAt: '2026-12-06T12:00:00Z',
            },
          ]
        : []
      const result = verifyClaimsAgainstChecks('Tests pass.', `rev-${row.targetRev}`, checks)
      expect(result.claims[0]?.verdict).toBe(row.verdict)
    }
  })
})
