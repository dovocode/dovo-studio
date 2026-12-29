import { describe, expect, it } from 'vite-plus/test'
import {
  formatSettlementSummary,
  formatWitnessDraft,
  summarizeDarkCodeBadge,
} from './counterfactual-witness'

describe('counterfactual witness helpers', () => {
  it('formats distinguishing witness and compiled Vitest invariant for the thread draft', () => {
    const draft = formatWitnessDraft({
      id: 'w-1',
      leftCandidateId: 'clamp-zero',
      rightCandidateId: 'keep-negative',
      inputJson: '-1',
      leftOutputJson: '{"ok":true,"value":0}',
      rightOutputJson: '{"ok":true,"value":-1}',
      chosenCandidateId: 'clamp-zero',
      compiledTestCode: 'expect(0).toBe(0)',
      createdAt: '2026-12-29T10:00:00.000Z',
    })
    expect(draft).toContain('clamp-zero vs keep-negative')
    expect(draft).toContain('Compiled invariant test:')
    expect(draft).toContain('expect(0).toBe(0)')
  })

  it('summarizes uncovered dark branches honestly', () => {
    expect(
      summarizeDarkCodeBadge({
        id: 'd-1',
        scope: 'billing',
        totalBranches: 10,
        coveredBranches: 6,
        uncoveredBranches: 4,
        coveragePct: 60,
        honestStatus: 'partial',
        entries: [],
        createdAt: '2026-12-29T10:00:00.000Z',
      }),
    ).toBe('6/10 branches covered (4 dark)')
  })

  it('formats conserved escrow settlement receipts with currency and status', () => {
    expect(
      formatSettlementSummary({
        id: 'settle-1',
        requestId: 'req-1',
        accountId: 'escrow-1',
        allocationId: 'alloc-1',
        channelId: 'mesh-1',
        milestoneKey: 'milestone-1',
        amountCents: 125_000,
        currency: 'EUR',
        rail: 'manual_sepa',
        invoiceRef: 'INV-2026-01',
        status: 'settled',
        proofHash: 'a'.repeat(64),
        createdAt: '2026-12-29T10:00:00.000Z',
        settledAt: '2026-12-29T10:05:00.000Z',
      }),
    ).toBe('INV-2026-01: 1250.00 EUR (settled)')
  })
})
