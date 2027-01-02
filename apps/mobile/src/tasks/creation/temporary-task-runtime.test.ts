import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Effect, Schema } from 'effect'
import { expect, it, vi } from 'vite-plus/test'
import { RegistryProvider } from '@effect/atom-react'
import type { RuntimeSnapshot, Task } from '@dovo/protocol'
import type { Runtime } from '../../runtime/connection/context'

vi.mock('../../runtime/connection/provider', async () => {
  return await import('../../runtime/connection/context')
})

vi.mock('../../runtime/state/detail-draft-storage', () => ({
  detailDraftStorage: {
    getAllKeys: async () => [],
    getItem: async () => null,
    setItem: async () => {},
    removeItem: async () => {},
  },
}))

import {
  RuntimeValueProvider,
  useRuntimeRef,
  useRuntimeSelector,
} from '../../runtime/connection/context'
import { isTemporaryDirectorDraft } from '../directors/director-draft'
import { TemporaryTaskRuntime } from './temporary-task-runtime'

function sampleTask(id = 'draft-thread'): Task {
  return {
    id,
    title: 'New thread',
    repositoryId: 'mobile-repo',
    agentId: '',
    status: 'draft',
    createdAt: '2026-12-15T09:00:00.000Z',
    messages: [],
    files: [],
    draft: '',
    example: false,
  }
}

function makeRuntime(calls: Array<{ path: string; input: unknown; method?: string }>): Runtime {
  const callEffect: Runtime['callEffect'] = (path, input, _schema, method) => {
    calls.push({ path, input, method })
    if (path === '/api/tasks/message')
      return Effect.succeed({ ok: true, revision: 2, runtimeInstanceId: 'rt-1' } as never)
    return Effect.succeed({ ok: true, revision: 1 } as never)
  }
  const readRuntimeEffect: Runtime['readRuntimeEffect'] = (_profile, path, input, schema, method) =>
    callEffect(path, input, schema, method)
  const call: Runtime['call'] = (path, input, schema, method) =>
    Effect.runPromise(callEffect(path, input, schema, method))
  const readRuntime: Runtime['readRuntime'] = (_profile, path, input, schema, method) =>
    Effect.runPromise(callEffect(path, input, schema, method))
  return {
    snapshot: {
      threadStartSupported: true,
      workspace: {
        tasks: [],
      },
    } as unknown as RuntimeSnapshot,
    connection: { address: 'http://127.0.0.1:4123', token: 'token' },
    profile: {
      id: 'host',
      name: 'Host',
      connection: { address: 'http://127.0.0.1:4123', token: 'token' },
    },
    profiles: [],
    overviews: [],
    activeId: 'host',
    legacyDraftRuntimeId: null,
    connected: true,
    ready: true,
    registryLoaded: true,
    recovering: false,
    error: '',
    callEffect,
    readEffect: callEffect,
    readRuntimeEffect,
    call,
    read: call,
    readRuntime,
  } as unknown as Runtime
}

function renderInsideTemporaryRuntime(outer: Runtime, task: Task, Consumer: () => null) {
  renderToStaticMarkup(
    createElement(
      RegistryProvider,
      null,
      createElement(RuntimeValueProvider, {
        value: outer,
        children: createElement(TemporaryTaskRuntime, {
          task,
          onCommit: () => {},
          children: () => createElement(Consumer),
        }),
      }),
    ),
  )
}

it('routes useRuntimeSelector and useRuntimeRef first-send calls through TemporaryTaskRuntime with createTask', async () => {
  const calls: Array<{ path: string; input: unknown; method?: string }> = []
  const outer = makeRuntime(calls)
  const task = sampleTask()
  let selectedCallEffect: Runtime['callEffect'] | undefined
  let selectedReadEffect: Runtime['readEffect'] | undefined
  let selectedSnapshot: Runtime['snapshot'] | undefined
  let selectedLocalAttachmentDraft: Runtime['localAttachmentDraft'] | undefined
  let refCallEffect: Runtime['callEffect'] | undefined

  function Consumer() {
    selectedCallEffect = useRuntimeSelector((runtime) => runtime.callEffect)
    selectedReadEffect = useRuntimeSelector((runtime) => runtime.readEffect)
    selectedSnapshot = useRuntimeSelector((runtime) => runtime.snapshot)
    selectedLocalAttachmentDraft = useRuntimeSelector((runtime) => runtime.localAttachmentDraft)
    refCallEffect = useRuntimeRef().current.callEffect
    return null
  }

  renderInsideTemporaryRuntime(outer, task, Consumer)

  expect(selectedCallEffect).toBeDefined()
  expect(selectedCallEffect).not.toBe(outer.callEffect)
  expect(refCallEffect).toBe(selectedCallEffect)
  expect(selectedSnapshot?.workspace.tasks.some((item) => item.id === task.id)).toBe(true)
  expect(selectedLocalAttachmentDraft?.(task.id)?.id).toBe(task.id)

  // Background task-list reads must not create the temporary thread on the server.
  await Effect.runPromise(selectedReadEffect!('/api/tasks/barriers/list', {}, Schema.Unknown))
  expect(calls).toEqual([{ path: '/api/tasks/barriers/list', input: {}, method: undefined }])

  // Sending the first message must attach createTask via threadStartMessage in one request.
  await Effect.runPromise(
    selectedCallEffect!(
      '/api/tasks/message',
      {
        id: task.id,
        messageId: 'msg-1',
        text: 'Installed app first send',
        attachmentIds: [],
      },
      Schema.Unknown,
    ),
  )
  expect(calls[1]?.path).toBe('/api/tasks/message')
  const startInput = calls[1]?.input as { createTask?: Task } | undefined
  expect(startInput?.createTask?.id).toBe(task.id)
})

it('applies local PATCH /api/workspace edits via useRuntimeSelector without creating the thread early', async () => {
  const calls: Array<{ path: string; input: unknown; method?: string }> = []
  const outer = makeRuntime(calls)
  const task = sampleTask('draft-edit')
  let selectedCallEffect: Runtime['callEffect'] | undefined

  function Consumer() {
    selectedCallEffect = useRuntimeSelector((runtime) => runtime.callEffect)
    return null
  }

  renderInsideTemporaryRuntime(outer, task, Consumer)

  const patched = await Effect.runPromise(
    selectedCallEffect!(
      '/api/workspace',
      {
        collection: 'tasks',
        id: task.id,
        changes: {
          repositoryId: { before: 'mobile-repo', after: 'selected-repo' },
        },
      },
      Schema.Struct({ revision: Schema.Number }),
      'PATCH',
    ),
  )
  expect(patched).toEqual({ revision: 0 })
  expect(calls).toEqual([])

  await Effect.runPromise(
    selectedCallEffect!(
      '/api/tasks/message',
      {
        id: task.id,
        messageId: 'msg-2',
        text: 'Send after repo edit',
        attachmentIds: [],
      },
      Schema.Unknown,
    ),
  )
  expect(calls).toHaveLength(1)
  const startInput = calls[0]?.input as { createTask?: Task } | undefined
  expect(startInput?.createTask?.repositoryId).toBe('selected-repo')
})

it('renders safely when a hosted summary snapshot omits task.messages', () => {
  const calls: Array<{ path: string; input: unknown; method?: string }> = []
  const task = sampleTask('summary-only')
  const outer = makeRuntime(calls)
  outer.snapshot = {
    threadStartSupported: true,
    workspace: {
      tasks: [{ id: task.id, draftAttachments: [] }],
    },
  } as unknown as RuntimeSnapshot

  let renderedTask: Task | undefined
  renderToStaticMarkup(
    createElement(
      RegistryProvider,
      null,
      createElement(RuntimeValueProvider, {
        value: outer,
        children: createElement(TemporaryTaskRuntime, {
          task,
          onCommit: () => {},
          children: (visibleTask) => {
            renderedTask = visibleTask
            return null
          },
        }),
      }),
    ),
  )

  expect(renderedTask?.id).toBe(task.id)
})

it('sends temporary Director first message atomically with createTask and captain instead of pre-creating via /api/workspace', async () => {
  const calls: Array<{ path: string; input: unknown; method?: string }> = []
  const outer = makeRuntime(calls)
  const task = sampleTask('draft-director')
  let selectedRuntime: Runtime | undefined

  function Consumer() {
    selectedRuntime = useRuntimeRef().current
    return null
  }

  renderInsideTemporaryRuntime(outer, task, Consumer)

  expect(selectedRuntime).toBeDefined()
  // Even though TemporaryTaskRuntime projects the draft into snapshot.workspace.tasks,
  // it must still identify as temporary so first-send stays atomic.
  expect(selectedRuntime!.snapshot?.workspace.tasks.some((item) => item.id === task.id)).toBe(true)
  expect(selectedRuntime!.isTemporaryTask?.(task.id)).toBe(true)
  expect(isTemporaryDirectorDraft(selectedRuntime!, task.id)).toBe(true)

  await Effect.runPromise(
    selectedRuntime!.callEffect(
      '/api/tasks/message',
      {
        id: task.id,
        messageId: 'msg-dir-1',
        text: 'Coordinate the mobile audit fix',
        attachmentIds: [],
        captain: {
          enabled: true,
          executionMode: 'coordinator',
          instructions: 'Delegate and verify.',
        },
      },
      Schema.Unknown,
    ),
  )

  expect(calls).toHaveLength(1)
  expect(calls[0]?.path).toBe('/api/tasks/message')
  const startInput = calls[0]?.input as
    | { createTask?: Task; captain?: { enabled?: boolean; executionMode?: string } }
    | undefined
  expect(startInput?.createTask?.id).toBe(task.id)
  expect(startInput?.captain).toEqual({
    enabled: true,
    executionMode: 'coordinator',
    instructions: 'Delegate and verify.',
  })
})

it('falls back cleanly when threadStartSupported is false for a temporary Director draft', async () => {
  const calls: Array<{ path: string; input: unknown; method?: string }> = []
  const outer = makeRuntime(calls)
  outer.snapshot = {
    threadStartSupported: false,
    workspace: { tasks: [] },
  } as unknown as RuntimeSnapshot
  const task = sampleTask('draft-director-legacy')
  let selectedRuntime: Runtime | undefined

  function Consumer() {
    selectedRuntime = useRuntimeRef().current
    return null
  }

  renderInsideTemporaryRuntime(outer, task, Consumer)

  await Effect.runPromise(
    selectedRuntime!.callEffect(
      '/api/tasks/message',
      {
        id: task.id,
        messageId: 'msg-dir-legacy',
        text: 'Coordinate on older computer',
        attachmentIds: [],
        captain: { enabled: true, rules: 'Keep diffs focused.' },
      },
      Schema.Unknown,
    ),
  )

  expect(calls.map((c) => c.path)).toEqual([
    '/api/workspace',
    '/api/tasks/captain',
    '/api/tasks/message',
  ])
  expect((calls[2]?.input as Record<string, unknown> | undefined)?.captain).toBeUndefined()
})
