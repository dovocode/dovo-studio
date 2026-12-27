import { describe, expect, it } from 'vite-plus/test'
import {
  initialWaitSelection,
  resolveSelectedWaitTargets,
  type WaitForCandidateThread,
} from './wait-for-threads-dialog'

describe('WaitForThreadsDialog target reconciliation (078-b5)', () => {
  const candidates: WaitForCandidateThread[] = [
    { taskId: 'normal-1', runtimeId: 'rt-1', title: 'Normal thread', status: 'running' },
    { taskId: 'normal-2', runtimeId: 'rt-1', title: 'Second thread', status: 'done' },
  ]

  it('drops archived or replica initialTargets that are not in visible candidates', () => {
    const initial = initialWaitSelection(
      [
        { taskId: 'normal-1', title: 'Normal thread', desiredStates: ['done'] },
        { taskId: 'replica-hidden', title: 'Replica thread', desiredStates: ['done'] },
      ],
      candidates,
    )
    expect(initial).toEqual({ 'normal-1': 'done' })
    expect('replica-hidden' in initial).toBe(false)
  })

  it('never emits non-candidate task IDs in resolved targets even if present in state', () => {
    const resolved = resolveSelectedWaitTargets(
      { 'normal-1': 'review', 'archived-hidden': 'done' },
      candidates,
    )
    expect(resolved).toEqual([
      {
        taskId: 'normal-1',
        runtimeId: 'rt-1',
        title: 'Normal thread',
        desiredStates: ['review'],
      },
    ])
  })
})
