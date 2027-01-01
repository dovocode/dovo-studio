import { describe, expect, it } from 'vite-plus/test'
import type { RuntimeOverview, RuntimeSnapshot, Task } from '@dovo/protocol'
import {
  defaultShareThread,
  parseOpenThreadRoute,
  resolveShareThreadSubmit,
  selectShareThreads,
  type ShareThreadCandidate,
} from './share-to-thread'

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    title: 'Fix mobile keyboard',
    repositoryId: 'repo-1',
    agentId: 'dovo:codex',
    status: 'review',
    createdAt: '2026-12-18T10:00:00.000Z',
    updatedAt: '2026-12-18T12:00:00.000Z',
    messages: [],
    files: [],
    draft: '',
    example: false,
    ...overrides,
  } as Task
}

function makeSnapshot(tasks: Task[], caps: Partial<RuntimeSnapshot> = {}): RuntimeSnapshot {
  return {
    workspace: {
      repositories: [{ id: 'repo-1', name: 'dovo-studio', path: '/repo' }],
      tasks,
    },
    directMessageSupported: true,
    promptQueueStagingSupported: true,
    queuePausePreservationSupported: true,
    ...caps,
  } as unknown as RuntimeSnapshot
}

function makeOverview(
  id: string,
  name: string,
  tasks: Task[],
  connected = true,
  caps: Partial<RuntimeSnapshot> = {},
): RuntimeOverview {
  return {
    profile: {
      id,
      name,
      connection: { address: `http://127.0.0.1:4000`, token: 'tok' },
    },
    connected,
    snapshot: connected ? makeSnapshot(tasks, caps) : null,
  } as unknown as RuntimeOverview
}

describe('parseOpenThreadRoute', () => {
  it('parses runtimeId and taskId from thread routes', () => {
    expect(parseOpenThreadRoute('/thread/mac-studio/task-123')).toEqual({
      runtimeId: 'mac-studio',
      taskId: 'task-123',
    })
    expect(parseOpenThreadRoute('/(tasks)/thread/rt%201/task%2F2')).toEqual({
      runtimeId: 'rt 1',
      taskId: 'task/2',
    })
    expect(parseOpenThreadRoute('/')).toBeNull()
    expect(parseOpenThreadRoute('/settings')).toBeNull()
  })
})

describe('selectShareThreads', () => {
  it('pins the previously viewed thread first, then running threads, then recency, and filters archived/offline', () => {
    const idleOld = makeTask({
      id: 'idle-old',
      title: 'Currently open thread',
      updatedAt: '2026-12-18T08:00:00.000Z',
    })
    const running = makeTask({
      id: 'running-1',
      title: 'Active build',
      status: 'running',
      activeRunId: 'run-1',
      updatedAt: '2026-12-18T09:00:00.000Z',
    })
    const recent = makeTask({
      id: 'recent-1',
      title: 'Recent chat',
      updatedAt: '2026-12-18T14:00:00.000Z',
    })
    const archived = makeTask({
      id: 'arch-1',
      title: 'Archived thread',
      archivedAt: '2026-12-18T15:00:00.000Z',
    })
    const offlineTask = makeTask({ id: 'off-1', title: 'Offline machine thread' })

    const results = selectShareThreads(
      [
        makeOverview('rt-1', 'Mac Studio', [idleOld, running, recent, archived], true),
        makeOverview('rt-2', 'Offline Mac', [offlineTask], false),
      ],
      { runtimeId: 'rt-1', taskId: 'idle-old' },
      '',
    )

    expect(results.map((r) => r.taskId)).toEqual(['idle-old', 'running-1', 'recent-1'])
    expect(results[0]?.isPreferred).toBe(true)
    expect(results[1]?.running).toBe(true)

    const filtered = selectShareThreads(
      [makeOverview('rt-1', 'Mac Studio', [idleOld, running, recent], true)],
      null,
      'build',
    )
    expect(filtered.map((r) => r.taskId)).toEqual(['running-1'])
  })
})

describe('defaultShareThread', () => {
  const candidate = (runtimeId: string, taskId: string) =>
    ({ key: `${runtimeId}:${taskId}`, runtimeId, taskId }) as ShareThreadCandidate
  const candidates = [candidate('mac', 'recent'), candidate('linux', 'chosen')]

  it('starts on the chosen share target instead of the first thread', () => {
    expect(defaultShareThread(candidates, { threadId: 'chosen' })?.key).toBe('linux:chosen')
    expect(defaultShareThread(candidates, { threadId: 'chosen', runtimeId: 'linux' })?.key).toBe(
      'linux:chosen',
    )
    expect(defaultShareThread(candidates, {})?.key).toBe('mac:recent')
  })

  it('selects nothing when the chosen thread or its computer is missing', () => {
    expect(defaultShareThread(candidates, { threadId: 'archived' })).toBeUndefined()
    expect(defaultShareThread(candidates, { threadId: 'chosen', runtimeId: 'mac' })).toBeUndefined()
  })
})

describe('resolveShareThreadSubmit', () => {
  it('supports both immediate Send and explicit Queue (queueOnly) on an idle thread', () => {
    const task = makeTask({ status: 'review' })
    const snapshot = makeSnapshot([task])
    const plan = resolveShareThreadSubmit(task, snapshot)

    expect(plan.primaryIntent).toBe('send')
    expect(plan.canSend).toBe(true)
    expect(plan.canQueue).toBe(true)
    expect(plan.sendLabel).toBe('Send')
    expect(plan.buildRequest('send').request).toEqual({
      endpoint: '/api/tasks/message',
      preserveQueuePause: true,
    })
    expect(plan.buildRequest('queue').request).toEqual({
      endpoint: '/api/tasks/message',
      queueOnly: true,
    })
  })

  it('defaults to Queue on a running thread and allows Steer when activeRunId exists', () => {
    const task = makeTask({ status: 'running', activeRunId: 'run-42' })
    const snapshot = makeSnapshot([task])
    const plan = resolveShareThreadSubmit(task, snapshot)

    expect(plan.primaryIntent).toBe('queue')
    expect(plan.canQueue).toBe(true)
    expect(plan.canSend).toBe(true)
    expect(plan.sendLabel).toBe('Steer')
    expect(plan.buildRequest('queue').request).toEqual({
      endpoint: '/api/tasks/message',
      preserveQueuePause: true,
    })
    expect(plan.buildRequest('send')).toEqual({
      action: 'steer',
      request: { endpoint: '/api/tasks/steer' },
      runId: 'run-42',
    })
  })

  it('respects older runtimes without promptQueueStagingSupported or directMessageSupported', () => {
    const task = makeTask({ status: 'review' })
    const legacySnapshot = makeSnapshot([task], {
      directMessageSupported: undefined,
      promptQueueStagingSupported: undefined,
      queuePausePreservationSupported: undefined,
    })
    const plan = resolveShareThreadSubmit(task, legacySnapshot)

    expect(plan.primaryIntent).toBe('send')
    expect(plan.canSend).toBe(true)
    expect(plan.canQueue).toBe(false)
    expect(plan.buildRequest('send').request).toEqual({ endpoint: '/api/tasks/message' })
  })

  it('supports Send now and Queue on a paused queue thread', () => {
    const task = makeTask({
      status: 'review',
      queuePaused: true,
      queue: [{ id: 'q1', role: 'user', text: 'Waiting', createdAt: '2026-12-18T11:00:00.000Z' }],
    })
    const snapshot = makeSnapshot([task])
    const plan = resolveShareThreadSubmit(task, snapshot)

    expect(plan.canSend).toBe(true)
    expect(plan.canQueue).toBe(true)
    expect(plan.sendLabel).toBe('Send now')
    expect(plan.buildRequest('send').request).toEqual({
      endpoint: '/api/tasks/message',
      sendNow: true,
    })
    expect(plan.buildRequest('queue').request).toEqual({
      endpoint: '/api/tasks/message',
      queueOnly: true,
    })
  })
})
