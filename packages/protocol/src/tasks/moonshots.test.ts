import { describe, expect, it } from 'vite-plus/test'
import {
  buildRecoveryCapsule,
  createRaceGate,
  evaluatePrecedents,
  evaluateTreatyStatus,
  holdRaceRequest,
  parseVoicePrecedent,
  rankQuantumCandidates,
  releaseRaceRequest,
  verifyClaimsAgainstChecks,
  type PrecedentRule,
  type ThreadTreaty,
} from './moonshots.js'

describe('Claims Court', () => {
  it('verifies backed, contradicted, stale, and unbacked claims without false greens', () => {
    const reply = 'Unit tests pass. Typecheck passes. Lint is clean. The migration is reversible.'
    const checks = [
      {
        revision: 'rev-2',
        command: 'pnpm test',
        status: 'passed' as const,
        verifiedAt: '2026-12-06T12:00:00Z',
      },
      {
        revision: 'rev-1',
        command: 'pnpm typecheck',
        status: 'passed' as const,
        verifiedAt: '2026-12-06T11:50:00Z',
      },
      {
        revision: 'rev-2',
        command: 'pnpm migrate:down',
        status: 'failed' as const,
        verifiedAt: '2026-12-06T12:00:01Z',
      },
    ]
    const result = verifyClaimsAgainstChecks(reply, 'rev-2', checks)
    expect(result.counts).toEqual({ backed: 1, contradicted: 1, stale: 1, unbacked: 1 })
    expect(result.claims.map((c) => c.verdict)).toEqual([
      'backed',
      'stale',
      'unbacked',
      'contradicted',
    ])

    // Bumping revision turns the previously backed claim stale.
    const afterCommit = verifyClaimsAgainstChecks(reply, 'rev-3', checks)
    expect(afterCommit.counts.backed).toBe(0)
    expect(afterCommit.counts.stale).toBe(3)
  })
})

describe('Precedents', () => {
  it('captures voice rationale, blocks Friday migrations, allows Thursday, and is reversible', () => {
    const parsed = parseVoicePrecedent('Deny. We do not run migrations on Fridays.')
    expect(parsed).toEqual({
      category: 'migration',
      weekday: 5,
      rationale: 'We do not run migrations on Fridays.',
    })
    const rule: PrecedentRule = {
      id: 'p1',
      category: parsed!.category,
      weekday: parsed!.weekday,
      rationale: parsed!.rationale,
      source: 'voice',
      createdAt: '2026-12-06T12:00:00Z',
      appliedCount: 0,
    }
    expect(evaluatePrecedents([rule], { category: 'migration', weekday: 5 }).action).toBe('deny')
    expect(evaluatePrecedents([rule], { category: 'migration', weekday: 4 }).action).toBe('none')
    expect(
      evaluatePrecedents([{ ...rule, revokedAt: '2026-12-06T12:05:00Z' }], {
        category: 'migration',
        weekday: 5,
      }).action,
    ).toBe('none')
  })
})

describe('Treaties', () => {
  it('marks disjoint edits as held and overlapping edits as violated', () => {
    const treaty: ThreadTreaty = {
      id: 'tr-1',
      threadAId: 'a',
      threadBId: 'b',
      filePath: 'packages/protocol/src/workspace.ts',
      threadAOwnedPaths: ['proofSummary'],
      threadBOwnedPaths: ['precedents'],
      summary: 'A owns proofSummary, B owns precedents',
      status: 'signed',
      createdAt: '2026-12-06T12:00:00Z',
      updatedAt: '2026-12-06T12:00:00Z',
    }
    expect(evaluateTreatyStatus(treaty, ['proofSummary'], ['precedents'])).toBe('held')
    expect(evaluateTreatyStatus(treaty, ['proofSummary', 'precedents'], ['precedents'])).toBe(
      'violated',
    )
  })
})

describe('On-Command Real-Phone Race Gate', () => {
  it('enforces single winner, flips winner when order reverses, and is idempotent on release retry', () => {
    let gate = createRaceGate('g1', 'seat-42')
    gate = holdRaceRequest(gate, { requestId: 'req-ios', deviceId: 'iphone', label: 'Claim seat' })
    gate = holdRaceRequest(gate, { requestId: 'req-and', deviceId: 'android', label: 'Claim seat' })

    const iosFirst = releaseRaceRequest(
      releaseRaceRequest(gate, 'req-ios', 'rel-1'),
      'req-and',
      'rel-2',
    )
    expect(iosFirst.winnerRequestId).toBe('req-ios')
    expect(iosFirst.requests.filter((r) => r.status === 'won')).toHaveLength(1)
    // Duplicate releaseId is a no-op:
    expect(releaseRaceRequest(iosFirst, 'req-ios', 'rel-1')).toEqual(iosFirst)

    // Reversing release order flips winner cleanly:
    const androidFirst = releaseRaceRequest(
      releaseRaceRequest(gate, 'req-and', 'rel-1'),
      'req-ios',
      'rel-2',
    )
    expect(androidFirst.winnerRequestId).toBe('req-and')
    expect(androidFirst.requests.filter((r) => r.status === 'won')).toHaveLength(1)
  })
})

describe('Quantum Worktrees & Recovery Capsule', () => {
  it('ranks passing candidates by p95 and gates one-tap recovery on passed proof', () => {
    const ranked = rankQuantumCandidates([
      {
        id: 'fast-fail',
        label: 'Broken',
        passed: false,
        p95Ms: 5,
        memoryMb: 20,
        pixelDiffRatio: 0,
      },
      { id: 'slow-ok', label: 'Slow', passed: true, p95Ms: 80, memoryMb: 40, pixelDiffRatio: 0 },
      { id: 'fast-ok', label: 'Fast', passed: true, p95Ms: 25, memoryMb: 35, pixelDiffRatio: 0 },
    ])
    expect(ranked[0]?.id).toBe('fast-ok')
    expect(
      buildRecoveryCapsule({
        culpritCommit: 'abc1234',
        failedCheck: 'pnpm test',
        patchSummary: 'Revert bad timeout',
        proofState: 'passed',
      }).canOneTapApply,
    ).toBe(true)
    expect(
      buildRecoveryCapsule({
        culpritCommit: 'abc1234',
        failedCheck: 'pnpm test',
        patchSummary: 'Revert bad timeout',
        proofState: 'stale',
      }).canOneTapApply,
    ).toBe(false)
  })
})
