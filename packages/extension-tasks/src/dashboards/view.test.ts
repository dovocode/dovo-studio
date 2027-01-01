import { describe, expect, it } from 'vite-plus/test'
import type { Task } from '@dovo/protocol'
import { dashboardActiveThreads, pipelineStatusDot, taskStatusSignal } from './view'

function makeTask(id: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    title: `Thread ${id}`,
    repositoryId: 'repo-1',
    agentId: 'agent-1',
    execution: 'main',
    status: 'done',
    draft: '',
    example: false,
    messages: [],
    files: [],
    createdAt: '2026-12-20T00:00:00Z',
    updatedAt: '2026-12-20T00:00:00Z',
    ...overrides,
  }
}

describe('pipelineStatusDot (078-b2)', () => {
  it('maps GitHub timed_out, action_required, and Azure partiallySucceeded to accurate colors', () => {
    expect(pipelineStatusDot('timed_out')).toBe('bg-status-error')
    expect(pipelineStatusDot('action_required')).toBe('bg-status-warning')
    expect(pipelineStatusDot('partiallySucceeded')).toBe('bg-status-warning')
    expect(pipelineStatusDot('success')).toBe('bg-status-success')
    expect(pipelineStatusDot('failure')).toBe('bg-status-error')
    expect(pipelineStatusDot('cancelled')).toBe('bg-ink-tertiary')
  })

  it('keeps the warning color for pipelines that need attention, not ones that are running', () => {
    for (const status of ['in_progress', 'queued', 'pending'])
      expect(pipelineStatusDot(status)).toBe('bg-status-info')
    expect(pipelineStatusDot('waiting')).toBe('bg-status-warning')
  })
})

describe('taskStatusSignal', () => {
  it('names every state the dot shows, with pending input first', () => {
    const running = makeTask('t', { status: 'review', activeRunId: 'run' })
    expect(taskStatusSignal(running, true)).toEqual({
      dot: 'bg-status-warning',
      label: 'Needs input',
    })
    expect(taskStatusSignal(running, false).label).toBe('Working')
    expect(taskStatusSignal(makeTask('t', { status: 'failed' }), false)).toEqual({
      dot: 'bg-status-error',
      label: 'Failed',
    })
    expect(taskStatusSignal(makeTask('t', { status: 'cancelled' }), false).label).toBe('Stopped')
  })
})

describe('dashboardActiveThreads (078-b3, 078-b4)', () => {
  it('returns empty when every thread is archived, a replica, a delegation, or a bot job (078-b3)', () => {
    const hidden: Task[] = [
      makeTask('t-archived-at', { archivedAt: '2026-12-21T00:00:00Z' }),
      makeTask('t-archived-flag', { archived: true }),
      makeTask('t-replica', {
        replica: {
          ownerRuntimeId: 'rt-1',
          ownerName: 'Remote',
          threadId: 'orig-1',
          projectName: 'Proj',
        },
      }),
      makeTask('t-delegation', {
        delegation: {
          parentTaskId: 'p-1',
          parentRunId: 'run-1',
          key: 'k',
          role: 'subagent',
        },
      }),
      makeTask('t-bot', {
        botJob: {
          botId: 'bot-1',
          runId: 'run-1',
        },
      }),
    ]
    expect(dashboardActiveThreads(hidden)).toEqual([])
  })

  it('preserves the full active thread count above 8 instead of capping at 8 (078-b4)', () => {
    const forty = Array.from({ length: 40 }, (_, index) => makeTask(`t-${index + 1}`))
    const active = dashboardActiveThreads(forty)
    expect(active).toHaveLength(40)
  })
})
