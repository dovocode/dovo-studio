import { describe, expect, it } from 'vite-plus/test'
import {
  evaluateBarrierTargetState,
  evaluateThreadWaitBarrier,
  formatThreadBarrierSummary,
  type ThreadObservedSnapshot,
} from './thread-barriers.js'

describe('thread-barriers protocol evaluator', () => {
  it('evaluates individual target desired states accurately', () => {
    expect(evaluateBarrierTargetState(['done'], { taskId: 'a', status: 'running' }).satisfied).toBe(
      false,
    )
    expect(evaluateBarrierTargetState(['done'], { taskId: 'a', status: 'done' }).satisfied).toBe(
      true,
    )
    expect(evaluateBarrierTargetState(['done'], { taskId: 'a', status: 'review' }).satisfied).toBe(
      false,
    )
    expect(
      evaluateBarrierTargetState(['done-or-review'], { taskId: 'a', status: 'review' }).satisfied,
    ).toBe(true)
    expect(
      evaluateBarrierTargetState(['done-or-review'], { taskId: 'a', status: 'done' }).satisfied,
    ).toBe(true)
    expect(evaluateBarrierTargetState(['review'], { taskId: 'a', status: 'done' }).satisfied).toBe(
      false,
    )
    expect(
      evaluateBarrierTargetState(['review'], { taskId: 'a', status: 'review' }).satisfied,
    ).toBe(true)
    expect(
      evaluateBarrierTargetState(['settled'], { taskId: 'a', status: 'failed' }).satisfied,
    ).toBe(true)
    expect(
      evaluateBarrierTargetState(['waiting'], {
        taskId: 'a',
        status: 'running',
        hasPendingHumanInput: true,
      }).satisfied,
    ).toBe(true)
    expect(
      evaluateBarrierTargetState(['pr-merged'], {
        taskId: 'a',
        status: 'done',
        pullState: 'merged',
      }).satisfied,
    ).toBe(true)
    expect(
      evaluateBarrierTargetState(['checks-passed'], {
        taskId: 'a',
        status: 'review',
        pullChecks: 'passed',
      }).satisfied,
    ).toBe(true)
  })

  it('evaluates all vs any barrier modes and latches satisfied targets', () => {
    const snapshots = new Map<string, ThreadObservedSnapshot>([
      ['t1', { taskId: 't1', status: 'done' }],
      ['t2', { taskId: 't2', status: 'running' }],
    ])

    const allEval1 = evaluateThreadWaitBarrier(
      {
        mode: 'all',
        targets: [
          { taskId: 't1', desiredStates: ['done'], satisfied: false },
          { taskId: 't2', desiredStates: ['done'], satisfied: false },
        ],
      },
      (id) => snapshots.get(id),
      '2026-12-11T19:00:00Z',
    )
    expect(allEval1.ready).toBe(false)
    expect(allEval1.satisfiedCount).toBe(1)
    expect(allEval1.targets[0]?.satisfied).toBe(true)

    const anyEval = evaluateThreadWaitBarrier(
      {
        mode: 'any',
        targets: allEval1.targets,
      },
      (id) => snapshots.get(id),
    )
    expect(anyEval.ready).toBe(true)

    // Even if t1 later starts running again, its latched satisfaction holds while t2 finishes
    snapshots.set('t1', { taskId: 't1', status: 'running' })
    snapshots.set('t2', { taskId: 't2', status: 'done' })
    const allEval2 = evaluateThreadWaitBarrier(
      {
        mode: 'all',
        targets: allEval1.targets,
      },
      (id) => snapshots.get(id),
      '2026-12-11T19:05:00Z',
    )
    expect(allEval2.ready).toBe(true)
    expect(allEval2.satisfiedCount).toBe(2)

    // In live `all-ready-now` mode, t1 running again un-satisfies it until both are ready together.
    const liveEval1 = evaluateThreadWaitBarrier(
      {
        mode: 'all-ready-now',
        targets: allEval1.targets,
      },
      (id) => snapshots.get(id),
      '2026-12-11T19:05:00Z',
    )
    expect(liveEval1.ready).toBe(false)
    expect(liveEval1.satisfiedCount).toBe(1)

    snapshots.set('t1', { taskId: 't1', status: 'done' })
    const liveEval2 = evaluateThreadWaitBarrier(
      {
        mode: 'all-ready-now',
        targets: liveEval1.targets,
      },
      (id) => snapshots.get(id),
      '2026-12-11T19:06:00Z',
    )
    expect(liveEval2.ready).toBe(true)
    expect(liveEval2.satisfiedCount).toBe(2)
  })

  it('formats concise barrier summaries for composer and sidebar chips', () => {
    const summary = formatThreadBarrierSummary(
      [
        { taskId: 't1', title: 'Auth API', desiredStates: ['done'] },
        { taskId: 't2', title: 'UI Polish', desiredStates: ['review'] },
        { taskId: 't3', title: 'E2E', desiredStates: ['checks-passed'] },
      ],
      'all',
    )
    expect(summary).toBe(
      'Wait for all (3): Auth API → Done only, UI Polish → Ready for review +1 more',
    )
    expect(
      formatThreadBarrierSummary(
        [{ taskId: 't1', title: 'Auth API', desiredStates: ['done-or-review'] }],
        'all-ready-now',
      ),
    ).toBe('Wait until all ready together (1): Auth API → Done or ready for review')
  })
})
