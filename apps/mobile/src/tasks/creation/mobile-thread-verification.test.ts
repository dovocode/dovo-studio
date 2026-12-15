import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Effect, Schema } from 'effect'
import { describe, expect, it, vi } from 'vite-plus/test'
import { RegistryProvider } from '@effect/atom-react'
import type { RuntimeSnapshot, Task } from '@dovo/protocol'
import type { Runtime } from '../../runtime/connection/context'

vi.mock('../../runtime/connection/provider', async () => {
  return await import('../../runtime/connection/context')
})

import { RuntimeValueProvider, useRuntimeRef } from '../../runtime/connection/context'
import { TemporaryTaskRuntime } from './temporary-task-runtime'

type LeanCase = {
  input: {
    edited: boolean
    accepted: boolean
    sameText: boolean
    sameScope: boolean
    scopedProvider: boolean
    committed: boolean
    threadStartSupported: boolean
    hosted: boolean
  }
  forkClearsDraft: boolean
  canPublishHistory: boolean
  firstSendRoute:
    | 'atomic-thread-start'
    | 'legacy-create-then-send'
    | 'existing-thread'
    | 'leaked-to-outer-runtime'
}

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

function makeRuntime(
  calls: Array<{ path: string; input: unknown; method?: string }>,
  options: { threadStartSupported: boolean; hostedTask?: Task },
): Runtime {
  const callEffect: Runtime['callEffect'] = (path, input, _schema, method) => {
    calls.push({ path, input, method })
    return Effect.succeed({ ok: true, revision: 2, runtimeInstanceId: 'rt-1' } as never)
  }
  const readRuntimeEffect: Runtime['readRuntimeEffect'] = (_profile, path, input, schema, method) =>
    callEffect(path, input, schema, method)
  const call: Runtime['call'] = (path, input, schema, method) =>
    Effect.runPromise(callEffect(path, input, schema, method))
  const readRuntime: Runtime['readRuntime'] = (_profile, path, input, schema, method) =>
    Effect.runPromise(callEffect(path, input, schema, method))
  return {
    snapshot: {
      threadStartSupported: options.threadStartSupported,
      workspace: {
        tasks: options.hostedTask ? [options.hostedTask] : [],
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

function classifyCalls(calls: readonly { path: string; input: unknown }[], taskId: string) {
  const paths = calls.map((call) => call.path)
  if (paths.length === 2 && paths[0] === '/api/workspace' && paths[1] === '/api/tasks/message')
    return 'legacy-create-then-send'
  const firstInput = calls[0]?.input as { createTask?: { id?: string } } | undefined
  if (
    paths.length === 1 &&
    paths[0] === '/api/tasks/message' &&
    firstInput?.createTask?.id === taskId
  )
    return 'atomic-thread-start'
  if (paths.length === 1 && paths[0] === '/api/tasks/message' && !firstInput?.createTask)
    return 'existing-thread'
  return 'unexpected'
}

describe('MobileThread formal verification', () => {
  it('matches every Lean golden case in verification/mobile-thread-cases.jsonl', async () => {
    const file = resolve(
      import.meta.dirname,
      '../../../../../verification/mobile-thread-cases.jsonl',
    )
    const cases = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as LeanCase)

    expect(cases.length).toBeGreaterThan(0)

    for (const c of cases) {
      const task = sampleTask()
      const calls: Array<{ path: string; input: unknown; method?: string }> = []
      const outer = makeRuntime(calls, {
        threadStartSupported: c.input.threadStartSupported,
        hostedTask: c.input.committed || c.input.hosted ? task : undefined,
      })

      let scopedRuntime: Runtime | undefined
      function Consumer() {
        scopedRuntime = useRuntimeRef().current
        return null
      }

      const inner = c.input.scopedProvider
        ? createElement(TemporaryTaskRuntime, {
            task,
            onCommit: () => {},
            children: () => createElement(Consumer),
          })
        : createElement(Consumer)

      renderToStaticMarkup(
        createElement(
          RegistryProvider,
          null,
          createElement(RuntimeValueProvider, { value: outer, children: inner }),
        ),
      )

      expect(scopedRuntime).toBeDefined()
      await scopedRuntime!.call(
        '/api/tasks/message',
        { id: task.id, messageId: 'msg-1', text: 'hello' },
        Schema.Struct({ ok: Schema.Boolean }),
      )

      const observed = c.input.scopedProvider
        ? classifyCalls(calls, task.id)
        : calls[0]?.path === '/api/tasks/message' &&
            !(calls[0].input as { createTask?: unknown })?.createTask
          ? 'leaked-to-outer-runtime'
          : 'unexpected'
      expect(observed).toBe(c.firstSendRoute)
    }
  })
})
