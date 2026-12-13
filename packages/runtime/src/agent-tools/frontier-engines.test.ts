import { describe, expect, it } from 'vite-plus/test'
import {
  evaluateFormalGuardrails,
  prepareThreadTeleport,
  runQuantumBenchmarks,
} from './frontier-engines'

describe('Frontier Engines (#4, #11, #19)', () => {
  it('blocks formal guardrails until exact-revision Lean/TLA/Bend checks pass (#4)', () => {
    const blocked = evaluateFormalGuardrails(
      ['packages/protocol/src/tasks/moonshots.ts', 'packages/runtime/src/storage/moonshots.ts'],
      'rev-10',
      [],
    )
    expect(blocked.blocked).toBe(true)
    expect(blocked.required.map((r) => r.verifier)).toEqual(['lean4', 'tla2', 'bend2'])

    const cleared = evaluateFormalGuardrails(
      ['packages/protocol/src/tasks/moonshots.ts'],
      'rev-10',
      [
        {
          revision: 'rev-10',
          command: 'lean4 check',
          status: 'passed',
          verifiedAt: '2026-12-06T12:00:00Z',
        },
        {
          revision: 'rev-10',
          command: 'bend2 check',
          status: 'passed',
          verifiedAt: '2026-12-06T12:00:01Z',
        },
      ],
    )
    expect(cleared.blocked).toBe(false)
  })

  it('runs parallel Quantum Worktree benchmarks and ranks passing candidates first (#11)', async () => {
    const ranked = await runQuantumBenchmarks([
      { id: 'fail-fast', label: 'Broken', cwd: process.cwd(), benchmarkCommand: 'exit 1' },
      { id: 'pass-fast', label: 'Fast OK', cwd: process.cwd(), benchmarkCommand: 'true' },
    ])
    expect(ranked[0]?.id).toBe('pass-fast')
    expect(ranked[0]?.passed).toBe(true)
    expect(ranked[1]?.passed).toBe(false)
    expect(ranked[0]?.samples).toBe(1)
    expect(ranked[0]?.p95Ms).toBeUndefined()
    expect(ranked[0]?.pixelDiffRatio).toBeUndefined()
    expect(ranked[0]?.memoryMb).toBeUndefined()
    const [repeated] = await runQuantumBenchmarks(
      [{ id: 'repeat', label: 'Repeated', cwd: process.cwd(), benchmarkCommand: 'true' }],
      10000,
      20,
    )
    expect(repeated?.samples).toBe(20)
    expect(repeated?.p95Ms).toBeGreaterThan(0)
  })

  it('builds a single-executor atomic thread teleportation plan (#19)', () => {
    const plan = prepareThreadTeleport({
      taskId: 't-1',
      sourceRuntimeId: 'linux-box',
      targetRuntimeId: 'mac-studio',
      missingBlockCount: 3,
    })
    expect(plan.steps).toEqual([
      'pause_queue',
      'sync_delta_blocks',
      'flip_ownership_fence',
      'resume_queue',
    ])
    expect(plan.singleExecutorGuarded).toBe(true)
  })
})
