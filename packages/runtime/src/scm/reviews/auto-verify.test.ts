import { describe, expect, it, vi } from 'vite-plus/test'
import { maybeAutoVerifyTask } from './auto-verify.js'
import type { Services } from '../../services.js'

function mockServices(
  overrides: {
    task?: Record<string, unknown>
    autoVerifyAgentId?: string
    agents?: Array<{ id: string; name: string }>
  } = {},
) {
  const start = vi.fn().mockResolvedValue({ reviews: [] })
  const add = vi.fn()
  const task = {
    id: 'task-1',
    repositoryId: 'repo-1',
    status: 'review',
    files: [{ path: 'src/app.ts' }],
    queue: [],
    ...overrides.task,
  }
  const services = {
    store: {
      taskSummary: () => task,
      projectSettings: () => ({
        taskBehavior: overrides.autoVerifyAgentId
          ? { autoVerifyAgentId: overrides.autoVerifyAgentId }
          : undefined,
      }),
      agentsFor: (repositoryId: string) =>
        repositoryId === task.repositoryId
          ? (overrides.agents ?? [{ id: 'reviewer-claude', name: 'Claude Reviewer' }])
          : [],
    },
    taskReviews: { start },
    activity: { add },
  } as unknown as Services
  return { services, start, add }
}

describe('maybeAutoVerifyTask', () => {
  it('starts a deterministic idempotent working review when autoVerifyAgentId is configured and files changed', async () => {
    const { services, start, add } = mockServices({ autoVerifyAgentId: 'reviewer-claude' })
    await maybeAutoVerifyTask(services, 'task-1', 'turn-42')
    expect(start).toHaveBeenCalledWith(
      'task-1',
      'auto-verify:turn-42',
      'reviewer-claude',
      'working',
    )
    expect(add).toHaveBeenCalledWith(
      'task',
      'task-1',
      'Automatic second-model verification started (Claude Reviewer)',
      { turnId: 'turn-42' },
    )
  })

  it('skips when no files changed, when delegated/bot, or when autoVerifyAgentId is unset', async () => {
    const noFiles = mockServices({ autoVerifyAgentId: 'reviewer-claude', task: { files: [] } })
    await maybeAutoVerifyTask(noFiles.services, 'task-1', 'turn-1')
    expect(noFiles.start).not.toHaveBeenCalled()

    const delegated = mockServices({
      autoVerifyAgentId: 'reviewer-claude',
      task: { delegation: { parentTaskId: 'parent-1' } },
    })
    await maybeAutoVerifyTask(delegated.services, 'task-1', 'turn-2')
    expect(delegated.start).not.toHaveBeenCalled()

    const unconfigured = mockServices({})
    await maybeAutoVerifyTask(unconfigured.services, 'task-1', 'turn-3')
    expect(unconfigured.start).not.toHaveBeenCalled()
  })
})
