import { describe, expect, it } from 'vite-plus/test'
import {
  buildRecoveryCapsule,
  createRaceGate,
  evaluatePrecedents,
  evaluateTreatyStatus,
  extractClaims,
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

  it('extracts multiple claims in one sentence, preserves dots in backticks, and ignores negations', () => {
    const reply = [
      'Unit tests pass and typecheck passes.',
      '`pnpm exec vp test src/proof-receipt.test.ts` passed.',
      'No tests passed. Build did not succeed. Did not get `pnpm lint` passed.',
    ].join(' ')

    const extracted = extractClaims(reply)
    expect(extracted.map((c) => c.commandHint)).toEqual([
      'test',
      'typecheck',
      'pnpm exec vp test src/proof-receipt.test.ts',
    ])

    const verified = verifyClaimsAgainstChecks(reply, 'rev-2', [
      {
        revision: 'rev-2',
        command: 'pnpm test',
        status: 'passed',
        verifiedAt: '2026-12-06T12:00:00Z',
      },
      {
        revision: 'rev-2',
        command: 'pnpm typecheck',
        status: 'failed',
        verifiedAt: '2026-12-06T12:00:01Z',
      },
      {
        revision: 'rev-2',
        command: 'PATH=/node/bin pnpm exec vp test src/proof-receipt.test.ts',
        status: 'passed',
        verifiedAt: '2026-12-06T12:00:02Z',
      },
    ])
    expect(verified.claims.map((c) => c.verdict)).toEqual(['backed', 'contradicted', 'backed'])
  })

  it('rejects substring false greens, non-check shell commands, subset commands, and empty revisions', () => {
    const reply = 'Unit tests pass. Lint is clean. `pnpm test` passed.'
    const deceptiveChecks = [
      {
        revision: 'rev-2',
        command: 'cat packages/protocol/latest.ts',
        status: 'passed' as const,
        verifiedAt: '2026-12-06T12:00:00Z',
      },
      {
        revision: 'rev-2',
        command: 'echo pnpm test',
        status: 'passed' as const,
        verifiedAt: '2026-12-06T12:00:01Z',
      },
      {
        revision: 'rev-2',
        command: 'pnpm --filter @dovo/test-utils build',
        status: 'passed' as const,
        verifiedAt: '2026-12-06T12:00:02Z',
      },
      {
        revision: 'rev-2',
        command: 'cat splinter.ts',
        status: 'passed' as const,
        verifiedAt: '2026-12-06T12:00:03Z',
      },
      {
        revision: '   ',
        command: 'pnpm test',
        status: 'passed' as const,
        verifiedAt: '2026-12-06T12:00:04Z',
      },
    ]

    const result = verifyClaimsAgainstChecks(reply, 'rev-2', deceptiveChecks)
    expect(result.counts).toEqual({ backed: 0, contradicted: 0, stale: 0, unbacked: 3 })

    // Subset file run backs generic "tests pass" but NOT an explicit full `pnpm test` claim.
    const subset = verifyClaimsAgainstChecks('`pnpm test` passed.', 'rev-2', [
      {
        revision: 'rev-2',
        command: 'pnpm test src/only-one.test.ts',
        status: 'passed',
        verifiedAt: '2026-12-06T12:00:05Z',
      },
    ])
    expect(subset.claims[0]?.verdict).toBe('unbacked')

    // Whitespace targetRevision is never treated as a valid revision.
    const blankRev = verifyClaimsAgainstChecks('Unit tests pass.', '   ', [
      {
        revision: '   ',
        command: 'pnpm test',
        status: 'passed',
        verifiedAt: '2026-12-06T12:00:05Z',
      },
    ])
    expect(blankRev.claims[0]?.verdict).toBe('unbacked')
  })

  it('requires an executed check rather than a path, dry run or masked failure', () => {
    for (const command of [
      'test -e package.json',
      'node example.js --test',
      'pnpm add test',
      'pnpm run build -- test',
      'pnpm test || true',
      'pnpm test | cat',
      'pytest --collect-only',
      'pnpm test --help',
    ]) {
      const check = {
        command,
        revision: 'tree',
        status: 'passed' as const,
        verifiedAt: '2026-01-01',
      }
      expect(verifyClaimsAgainstChecks('Tests passed.', 'tree', [check]).counts.backed).toBe(0)
    }
    for (const command of [
      'pnpm exec vp test',
      'go test ./...',
      'node --test',
      'npm run test:unit',
      'cargo test',
      'pytest',
    ]) {
      const check = {
        command,
        revision: 'tree',
        status: 'passed' as const,
        verifiedAt: '2026-01-01',
      }
      expect(verifyClaimsAgainstChecks('Tests passed.', 'tree', [check]).counts.backed).toBe(1)
    }
  })

  it('keeps distinct test filters separate when resolving reruns and checking claims', () => {
    for (const [failed, passed] of [
      ['pnpm test "cart  flow"', 'pnpm test "cart flow"'],
      ['pnpm test Cart.ts', 'pnpm test cart.ts'],
    ] as const) {
      const checks = [
        { revision: 'tree', command: failed, status: 'failed', verifiedAt: '2026-01-01' },
        { revision: 'tree', command: passed, status: 'passed', verifiedAt: '2026-01-02' },
      ] as const
      const result = verifyClaimsAgainstChecks(
        `Tests passed. \`${passed}\` passed and \`${failed}\` passed.`,
        'tree',
        checks,
      )
      expect(result.claims.map((claim) => claim.verdict)).toEqual([
        'contradicted',
        'backed',
        'contradicted',
      ])
    }
  })

  it('respects explicit rerun policy (latest vs strict) and reports newest stale revision', () => {
    const reruns = [
      {
        revision: 'rev-2',
        command: 'pnpm test',
        status: 'failed' as const,
        verifiedAt: '2026-12-06T12:00:00Z',
      },
      {
        revision: 'rev-2',
        command: 'pnpm test',
        status: 'passed' as const,
        verifiedAt: '2026-12-06T12:05:00Z',
      },
    ]

    const latest = verifyClaimsAgainstChecks('Unit tests pass.', 'rev-2', reruns)
    expect(latest.claims[0]?.verdict).toBe('backed')
    expect(latest.claims[0]?.matchedCheck?.verifiedAt).toBe('2026-12-06T12:05:00Z')

    const strict = verifyClaimsAgainstChecks('Unit tests pass.', 'rev-2', reruns, {
      rerunPolicy: 'strict',
    })
    expect(strict.claims[0]?.verdict).toBe('contradicted')

    // Distinct failing test command still contradicts even when another test command passed.
    const splitCommands = verifyClaimsAgainstChecks('Unit tests pass.', 'rev-2', [
      {
        revision: 'rev-2',
        command: 'pnpm test:unit',
        status: 'passed',
        verifiedAt: '2026-12-06T12:05:00Z',
      },
      {
        revision: 'rev-2',
        command: 'pnpm test:e2e',
        status: 'failed',
        verifiedAt: '2026-12-06T12:01:00Z',
      },
    ])
    expect(splitCommands.claims[0]?.verdict).toBe('contradicted')

    // Stale reports the newest revision regardless of input order.
    const stale = verifyClaimsAgainstChecks('Unit tests pass.', 'rev-3', [
      {
        revision: 'rev-1',
        command: 'pnpm test',
        status: 'passed',
        verifiedAt: '2026-12-06T11:00:00Z',
      },
      {
        revision: 'rev-2',
        command: 'pnpm test',
        status: 'passed',
        verifiedAt: '2026-12-06T12:00:00Z',
      },
    ])
    expect(stale.claims[0]?.verdict).toBe('stale')
    expect(stale.claims[0]?.matchedCheck?.revision).toBe('rev-2')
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
