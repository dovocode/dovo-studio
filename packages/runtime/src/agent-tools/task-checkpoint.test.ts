import { describe, expect, it } from 'vite-plus/test'
import { runTaskCheckpointTool } from './task-checkpoint.js'
import type { Services } from '../services.js'

describe('runTaskCheckpointTool', () => {
  it('sets and clears live status checkpoints on the calling thread only', () => {
    let currentTask: Record<string, unknown> = {
      id: 'task-1',
      title: 'Implement auth',
      status: 'running',
    }
    const activities: string[] = []
    const services = {
      store: {
        taskSummary: (id: string) => {
          if (id !== 'task-1') throw new Error('not found')
          return currentTask
        },
        updateTask: (_id: string, fn: (t: Record<string, unknown>) => Record<string, unknown>) => {
          currentTask = fn(currentTask)
        },
      },
      activity: {
        add: (_kind: string, _scope: string, message: string) => activities.push(message),
      },
    } as unknown as Services

    const setRes = runTaskCheckpointTool(
      services,
      'task-1',
      { action: 'set', status: 'in-review', summary: 'PR #42 opened and CI running' },
      'turn-1',
    )
    expect(setRes.checkpoint?.status).toBe('in-review')
    expect(setRes.checkpoint?.updatedBy).toBe('agent')
    expect((currentTask.statusCheckpoint as { summary: string }).summary).toBe(
      'PR #42 opened and CI running',
    )
    expect(activities[0]).toContain('in-review')

    const clearRes = runTaskCheckpointTool(services, 'task-1', { action: 'clear' })
    expect(clearRes).toEqual({ cleared: true })
    expect(currentTask.statusCheckpoint).toBeUndefined()
  })
})
