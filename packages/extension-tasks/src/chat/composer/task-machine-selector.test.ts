import { expect, test } from 'vite-plus/test'
import {
  decode,
  defaultTaskHarness,
  runtimeProfile,
  taskMachineDraftState,
  taskSchema,
  type Repository,
  type Task,
} from '@dovo/protocol'
import { moveTaskDraft } from './task-machine-selector'
import { registerTaskComposerDraftFlusher } from './use-composer-draft'

test('moveTaskDraft flushes debounced composer text before sending draft-receive and draft-moved', async () => {
  const originProfile = runtimeProfile(
    {
      address: 'http://origin.local:51464',
      token: 'origin-test-device-token-1234',
    },
    'Origin Mac',
  )
  const destProfile = runtimeProfile(
    {
      address: 'http://dest.local:51464',
      token: 'dest-test-device-token-56789',
    },
    'Dest Linux',
  )
  const originRepo: Repository = {
    id: 'repo-origin',
    name: 'dovo-studio',
    path: '/origin/dovo-studio',
    branch: 'main',
    gitIdentity: 'github.com/dovocode/dovo-studio',
  }
  const destRepo: Repository = {
    id: 'repo-dest',
    name: 'dovo-studio',
    path: '/dest/dovo-studio',
    branch: 'main',
    gitIdentity: 'github.com/dovocode/dovo-studio',
  }
  const staleTask: Task = decode(taskSchema, {
    id: 'draft-1',
    repositoryId: originRepo.id,
    agentId: '',
    title: 'New thread',
    status: 'draft',
    createdAt: '2026-12-18T12:00:00Z',
    messages: [],
    files: [],
    draft: 'Initial text',
    example: false,
    harness: defaultTaskHarness('codex'),
  })

  let currentTask = staleTask
  const calls: Array<{ event: string; payload?: unknown }> = []
  const unregister = registerTaskComposerDraftFlusher(staleTask.id, () => {
    calls.push({ event: 'flush-composer' })
    currentTask = { ...currentTask, draft: 'Initial text with newly typed words' }
    return currentTask.draft
  })

  const makeStore = () =>
    ({
      activeRuntimeId: originProfile.id,
      runtimeRegistry: { profiles: [originProfile, destProfile] },
      snapshot: { checkedDraftMoveSupported: true },
      workspace: {
        repositories: [originRepo],
        agents: [],
        tasks: [currentTask],
      },
      flush: async (taskId?: string) => {
        calls.push({ event: 'flush-store', payload: taskId })
      },
      readRuntime: async (profile: { id: string }, path: string, input: unknown) => {
        calls.push({ event: `${profile.id}:${path}`, payload: input })
        if (path === '/api/tasks/draft-receive') return (input as { task: Task }).task
        return { ok: true }
      },
      request: async () => ({ ok: true }),
      refreshRuntime: async (profile: { id: string }) => {
        calls.push({ event: `refresh:${profile.id}` })
      },
      switchRuntime: async (id: string) => {
        calls.push({ event: `switch:${id}` })
      },
    }) as unknown as Parameters<typeof moveTaskDraft>[0]

  const host = {
    navigate: (target: unknown) => calls.push({ event: 'navigate', payload: target }),
  } as unknown as Parameters<typeof moveTaskDraft>[1]

  const destSource = {
    runtimeId: destProfile.id,
    name: destProfile.name,
    online: true,
    snapshot: { checkedDraftMoveSupported: true, defaults: {} },
    workspace: { repositories: [destRepo], agents: [], tasks: [] },
  } as unknown as Parameters<typeof moveTaskDraft>[3]

  try {
    await moveTaskDraft(makeStore(), host, staleTask, destSource, destRepo, {
      getLatestStore: makeStore,
    })
  } finally {
    unregister()
  }

  expect(calls.slice(0, 4).map((entry) => entry.event)).toEqual([
    'flush-composer',
    'flush-store',
    `${destProfile.id}:/api/tasks/draft-receive`,
    `${originProfile.id}:/api/tasks/draft-moved`,
  ])
  expect(calls[1]?.payload).toBe(staleTask.id)

  const receivePayload = calls[2]?.payload as { task: Task }
  expect(receivePayload.task.draft).toBe('Initial text with newly typed words')
  expect(receivePayload.task.repositoryId).toBe(destRepo.id)

  const movedPayload = calls[3]?.payload as {
    draft: string
    expected: ReturnType<typeof taskMachineDraftState>
  }
  expect(movedPayload.draft).toBe('Initial text with newly typed words')
  expect(movedPayload.expected).toEqual(taskMachineDraftState(currentTask))
})
