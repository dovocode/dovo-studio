import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  decode,
  mdxSignalDispatchResponseSchema,
  mdxSignalsListResponseSchema,
  snapshotSchema,
} from '@dovo/protocol'
import { startRuntime } from '../index.js'
import { fixture } from '../testing/fixture.js'
import { openDatabase } from './database.js'
import { MdxSignalStore } from './mdx-signals.js'

vi.setConfig({ testTimeout: 60_000 })
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

describe('MdxSignalStore (SQLite unit)', () => {
  it('validates MDX, enforces expectedRevision, patches objects, binds MCP events, and reconciles', () => {
    const db = openDatabase(':memory:')
    let revisions = 0
    const store = new MdxSignalStore(db, () => {
      revisions += 1
    })

    // Invalid MDX (raw <script> / unknown JS) is rejected at the boundary
    expect(() =>
      store.set({
        taskId: 'task-1',
        key: 'deploy',
        mdx: '<script>alert(1)</script>',
        source: 'agent',
      }),
    ).toThrow(/valid declarative/i)

    // Create valid signal with value + declarative MDX + registered action
    const created = store.set({
      taskId: 'task-1',
      key: 'deploy',
      value: { status: 'running', progress: 40 },
      mdx: '<Metric label="Deploy" value="$signal:deploy/status" tone="info" />',
      actions: {
        retry: { kind: 'emit-event', confirm: false },
      },
      source: 'agent',
    })
    expect(created.revision).toBe(1)
    expect(revisions).toBe(1)

    // Optimistic locking conflict
    expect(() =>
      store.set({
        taskId: 'task-1',
        key: 'deploy',
        value: { status: 'stale' },
        expectedRevision: 99,
        source: 'agent',
      }),
    ).toThrow(/expected 99/i)

    // Shallow object patch increments revision
    const patched = store.patch({
      taskId: 'task-1',
      key: 'deploy',
      patch: { progress: 85 },
      source: 'agent',
    })
    expect(patched.revision).toBe(2)
    expect(patched.value).toEqual({ status: 'running', progress: 85 })

    // Bind an MCP event subscription and apply an incoming batch
    const binding = store.bindSubscription({
      taskId: 'task-1',
      signalKey: 'deploy',
      subscriptionId: 'sub-ci',
      pointer: '/payload',
      mdxPointer: '/card',
      merge: true,
    })
    expect(binding.subscriptionId).toBe('sub-ci')

    store.applyMcpEvents('task-1', 'sub-ci', [
      {
        eventId: 'ev-1',
        data: {
          payload: { status: 'healthy', progress: 100 },
          card: '<Badge label="Healthy" tone="success" />',
        },
      },
    ])

    const updated = store.get('task-1', 'deploy')
    expect(updated?.revision).toBe(3)
    expect(updated?.source).toBe('mcp-event:sub-ci')
    expect(updated?.value).toEqual({ status: 'healthy', progress: 100 })
    expect(updated?.mdx).toBe('<Badge label="Healthy" tone="success" />')

    // Invalid MDX coming from an external MCP event is atomically rejected without poisoning the signal
    store.applyMcpEvents('task-1', 'sub-ci', [
      {
        eventId: 'ev-2',
        data: {
          payload: { status: 'degraded' },
          card: '<iframe src="https://evil.example" />',
        },
      },
    ])
    const afterBadMdx = store.get('task-1', 'deploy')
    expect(afterBadMdx?.value).toEqual({ status: 'healthy', progress: 100 })
    expect(afterBadMdx?.mdx).toBe('<Badge label="Healthy" tone="success" />')

    // Record and read signal events
    const ev = store.recordEvent('task-1', 'deploy', 'retry', { reason: 'manual' })
    expect(ev.seq).toBeGreaterThan(0)
    expect(store.readEvents('task-1', { key: 'deploy' })).toHaveLength(1)
    expect(store.readEvents('task-1', { key: 'deploy', afterSeq: ev.seq })).toHaveLength(0)

    // Unbind subscription and reconcile away deleted threads
    expect(store.unbindSubscription('task-1', 'sub-ci', 'deploy')).toBe(1)
    expect(store.listBindings('task-1')).toHaveLength(0)

    store.set({ taskId: 'task-2', key: 'temp', value: 1, source: 'agent' })
    store.reconcile(new Set(['task-1']))
    expect(store.get('task-1', 'deploy')).toBeDefined()
    expect(store.get('task-2', 'temp')).toBeUndefined()
  })
})

describe('MDX signals HTTP routes, snapshot capability, and agent tool endpoint', () => {
  const ownerToken = 'mdx-signals-owner-token-at-least-32-chars'
  const deviceToken = 'mdx-signals-device-token-at-least-32-chars'

  async function setup() {
    const f = await fixture()
    cleanups.push(f.cleanup)
    for (const key of [
      'CODEX_HOME',
      'CLAUDE_CONFIG_DIR',
      'PI_CODING_AGENT_DIR',
      'XDG_CONFIG_HOME',
    ]) {
      vi.stubEnv(key, join(f.directory, key))
    }
    vi.stubEnv('DOVO_TERMINAL_HOLDER_SUPERVISOR', '')
    cleanups.push(async () => {
      vi.unstubAllEnvs()
    })
    const runtime = await startRuntime({
      databasePath: join(f.directory, 'runtime.sqlite'),
      ownerToken,
      port: 0,
    })
    cleanups.push(runtime.close)
    runtime.services.store.update(() => f.workspace)
    const task = runtime.services.tasks.create({
      repositoryId: f.workspace.repositories[0]?.id ?? 'repo',
      title: 'MDX Signals Test Thread',
      agentId: f.workspace.agents[0]?.id ?? 'agent',
      objective: '',
    })
    const taskId = task.id
    runtime.services.devices.add('Paired laptop', deviceToken)

    const post = (path: string, input: unknown, headers: Record<string, string> = {}) =>
      fetch(`http://127.0.0.1:${runtime.port}/api/${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${deviceToken}`,
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify(input),
      })

    return { runtime, taskId, post }
  }

  it('advertises mdxSignalsSupported, serves CRUD, enforces confirmation gates on dispatch, and respects read-only agent runs', async () => {
    const { runtime, taskId, post } = await setup()

    // 1. Snapshot advertises mdxSignalsSupported
    const snapRes = await fetch(`http://127.0.0.1:${runtime.port}/api/snapshot`, {
      headers: { Authorization: `Bearer ${deviceToken}` },
    })
    expect(snapRes.status).toBe(200)
    const initialSnapshot = decode(snapshotSchema, await snapRes.json())
    expect(initialSnapshot.mdxSignalsSupported).toBe(true)

    // 2. Set a signal with update-signal, emit-event, and confirm-gated send-prompt handlers
    const setRes = await post('mdx-signals/set', {
      taskId,
      key: 'release',
      value: { step: 'staging', clicks: 0 },
      mdx: '<Badge label="$signal:release/step" tone="info" />',
      actions: {
        bump: {
          kind: 'update-signal',
          targetKey: 'release',
          patch: { step: 'ready', clicks: 1 },
        },
        ping: {
          kind: 'emit-event',
        },
        promote: {
          kind: 'send-prompt',
          prompt: 'Promote release to production',
          confirm: true,
        },
      },
    })
    expect(setRes.status).toBe(200)

    // Verify signal is published in /api/snapshot and /api/mdx-signals/list
    const listRes = await post('mdx-signals/list', { taskId })
    expect(listRes.status).toBe(200)
    const listed = decode(mdxSignalsListResponseSchema, await listRes.json())
    expect(listed.signals).toHaveLength(1)
    expect(listed.signals[0]?.key).toBe('release')

    const snapAfterRes = await fetch(`http://127.0.0.1:${runtime.port}/api/snapshot`, {
      headers: { Authorization: `Bearer ${deviceToken}` },
    })
    const snapAfter = decode(snapshotSchema, await snapAfterRes.json())
    expect(snapAfter.mdxSignals?.some((s) => s.taskId === taskId && s.key === 'release')).toBe(true)

    // 3. Unregistered action is rejected with 403
    const unknownActionRes = await post('mdx-signals/dispatch', {
      taskId,
      key: 'release',
      event: 'not-registered',
    })
    expect(unknownActionRes.status).toBe(403)

    // 4. update-signal executes directly and updates signal
    const bumpRes = await post('mdx-signals/dispatch', {
      taskId,
      key: 'release',
      event: 'bump',
    })
    expect(bumpRes.status).toBe(200)
    const bumped = decode(mdxSignalDispatchResponseSchema, await bumpRes.json())
    expect(bumped.ok).toBe(true)
    expect(bumped.signal?.value).toEqual({ step: 'ready', clicks: 1 })

    // 5. emit-event records event readable via /api/mdx-signals/read-events
    const pingRes = await post('mdx-signals/dispatch', {
      taskId,
      key: 'release',
      event: 'ping',
      payload: { from: 'ui' },
    })
    expect(pingRes.status).toBe(200)
    const readEventsRes = await post('mdx-signals/read-events', { taskId, key: 'release' })
    expect(readEventsRes.status).toBe(200)
    const readEventsBody = (await readEventsRes.json()) as {
      events: Array<{ event: string; payload?: unknown }>
    }
    expect(readEventsBody.events).toHaveLength(1)
    expect(readEventsBody.events[0]?.event).toBe('ping')
    expect(readEventsBody.events[0]?.payload).toEqual({ from: 'ui' })

    // 6. send-prompt requires human confirmation when confirmed is false
    const unconfirmedRes = await post('mdx-signals/dispatch', {
      taskId,
      key: 'release',
      event: 'promote',
      confirmed: false,
    })
    expect(unconfirmedRes.status).toBe(200)
    const unconfirmed = decode(mdxSignalDispatchResponseSchema, await unconfirmedRes.json())
    expect(unconfirmed.requiresConfirmation).toBe(true)

    // Agent device access is blocked from dispatching human-only send-prompt actions
    const agentBlockedRes = await post(
      'mdx-signals/dispatch',
      { taskId, key: 'release', event: 'promote', confirmed: true },
      { 'x-dovo-agent-access': '1' },
    )
    expect(agentBlockedRes.status).toBe(403)

    // 7. Agent endpoint respects read-only vs writable runs
    const runController = new AbortController()
    cleanups.push(async () => runController.abort())
    const runId = 'mdx-signals-test-run'
    runtime.services.store.updateTask(taskId, (entry) => ({
      ...entry,
      status: 'running',
      activeRunId: runId,
    }))
    const issue = (readOnly: boolean) =>
      runtime.services.runCredentials.issue(
        {
          taskId,
          runId,
          permissions: { provider: 'codex', permission: readOnly ? 'read-only' : 'ask' },
          readOnly,
          artifacts: true,
          pipelineWatching: false,
          pullRequestWatching: false,
          deviceHub: false,
          memoryScopes: [],
        },
        runController.signal,
      )
    const postAgent = (token: string, body: unknown) =>
      fetch(`http://127.0.0.1:${runtime.port}/api/agent/mdx-signals`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      })

    const roToken = issue(true)
    const agentListRes = await postAgent(roToken, {
      taskId,
      parentRunId: runId,
      command: { action: 'list' },
    })
    expect(agentListRes.status).toBe(200)

    const roWriteRes = await postAgent(roToken, {
      taskId,
      parentRunId: runId,
      command: { action: 'set', key: 'blocked', value: 1 },
    })
    expect(roWriteRes.status).toBe(403)

    const writableToken = issue(false)
    const writableSetRes = await postAgent(writableToken, {
      taskId,
      parentRunId: runId,
      command: { action: 'set', key: 'from-agent', value: { ok: true } },
    })
    expect(writableSetRes.status).toBe(200)

    // 8. Delete cleans up signal
    const delRes = await post('mdx-signals/delete', { taskId, key: 'from-agent' })
    expect(delRes.status).toBe(200)
    expect(runtime.services.mdxSignals.get(taskId, 'from-agent')).toBeUndefined()
  })
})
