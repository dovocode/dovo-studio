import { afterEach, expect, it, vi } from 'vite-plus/test'
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { Schema } from 'effect'
import {
  decode,
  defaultTaskHarness,
  noStudioTools,
  resolveTaskAgent,
  buildThreadTree,
  threadFailureKey,
  taskFailureVersion,
  linkedThreadPageSchema,
  studioReference,
  workerProgressSchema,
} from '@dovo/protocol'
import { startRuntime } from '../index.js'
import { fixture } from '../testing/fixture.js'
import { deferred, runtimeIntegration, waitForRuntime } from '../testing/integration.js'
import type { AgentAdapter, AgentRun } from '../agents/execution/types.js'
import { threadSnapshot } from './thread-snapshot.js'
import { MutationReceipts } from '../storage/mutation-receipts.js'
vi.setConfig(runtimeIntegration)
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
  vi.restoreAllMocks()
})
function barrier() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
const owner = 'targeted-subagent-owner-token-at-least-32-chars'
const childSchema = Schema.Struct({
  id: Schema.String,
  runtimeId: Schema.String,
  threadId: Schema.String,
  running: Schema.Boolean,
  result: Schema.optional(Schema.String),
  requestedModel: Schema.optional(Schema.String),
  executedModel: Schema.optional(Schema.String),
  offline: Schema.Boolean,
  stopRequested: Schema.optional(Schema.Boolean),
})
async function setup(readOnly = false) {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: owner, port: 0 })
  const s = runtime.services
  cleanups.push(() => runtime.close())
  s.store.update(() => f.workspace)
  s.preferences.save({ enableStudioThreads: true })
  const scratch = await s.scratch.ensure()
  cleanups.push(async () => {
    await rm(s.scratch.root, { recursive: true, force: true })
  })
  const parent = s.tasks.create({
    title: 'General coordinator',
    repositoryId: scratch.id,
    agentId: 'agent',
    objective: 'Coordinate work',
  })
  if (readOnly)
    s.store.updateTask(parent.id, (task) => ({
      ...task,
      agentOverrides: { permission: 'read-only' },
    }))
  const release = barrier(),
    entered = barrier()
  let childRun: ((run: AgentRun) => Promise<void>) | undefined
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      if (run.taskId === parent.id) {
        entered.resolve()
        await release.promise
        run.onText('Coordinator finished')
        return
      }
      if (childRun) await childRun(run)
      else run.onText('Child completed its focused task')
    },
  })
  const execution = await s.tasks.start(parent.id)
  const done = execution.done.catch(() => {})
  cleanups.push(async () => {
    release.resolve()
    await done
  })
  await entered.promise
  const runId = s.store.taskSummary(parent.id).activeRunId
  if (!runId) throw new Error('Parent did not start')
  const token = s.runCredentials.issue(
    {
      taskId: parent.id,
      runId,
      permissions: { provider: 'codex', permission: readOnly ? 'read-only' : 'ask' },
      readOnly,
      artifacts: false,
      pipelineWatching: false,
      pullRequestWatching: false,
      deviceHub: false,
      memoryScopes: [],
      studioTools: { ...noStudioTools(), threads: true },
    },
    new AbortController().signal,
  )
  const origin = `http://127.0.0.1:${runtime.port}`
  const post = (action: string, input: object = {}, signal?: AbortSignal) =>
    fetch(`${origin}/api/subagents/${action}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, taskId: parent.id, parentRunId: runId }),
      signal,
    })
  return {
    s,
    runtime,
    f,
    parent,
    origin,
    post,
    runId,
    release,
    setChild: (run: (run: AgentRun) => Promise<void>) => {
      childRun = run
    },
  }
}
async function pair(
  source: Awaited<ReturnType<typeof setup>>,
  target: Awaited<ReturnType<typeof setup>>,
) {
  const token = randomUUID()
  target.s.devices.add('Paired source', token)
  const sessionId = randomUUID()
  const peer = {
    id: 'paired-desktop',
    name: 'Preferred desktop',
    // Studio learns the persistent runtime ID from its first authenticated snapshot.
    connection: { address: target.origin, token, runtimeId: target.s.runtimeId },
  }
  const register = async (enabled: boolean) => {
    const response = await fetch(source.origin + '/api/studio/peers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, peers: enabled ? [peer] : [] }),
    })
    expect(response.status).toBe(200)
  }
  await register(true)
  return { register, token, peer }
}
const request = {
  key: 'focused-work',
  name: 'Focused child',
  prompt: 'Inspect the selected project',
  repositoryId: 'repo',
  provider: 'codex',
  execution: 'main',
}

it('reads only a saved linked thread through the paired parent and stops serving it after unlink', async () => {
  const source = await setup(),
    target = await setup()
  await pair(source, target)
  const child = decode(
    childSchema,
    await (
      await source.post('spawn', {
        ...request,
        runtimeId: target.s.runtimeId,
      })
    ).json(),
  )
  await waitForRuntime(async () => {
    await source.s.threadWatch.tick()
    expect(source.s.threadWatch.list(source.parent.id)[0]?.snapshot?.runtimeId).toBe(
      target.s.runtimeId,
    )
    expect(threadSnapshot(target.s, child.threadId).phase).toBe('completed')
  })
  const body = {
    parentTaskId: source.parent.id,
    runtimeIdentity: target.s.runtimeId,
    threadId: child.threadId,
  }
  const post = (input: object, headers: Record<string, string> = {}) =>
    fetch(source.origin + '/api/threads/linked/read', {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(input),
    })
  expect((await post(body, { Authorization: 'Bearer invalid' })).status).toBe(401)
  expect((await post(body, { 'X-Dovo-Agent-Access': '1' })).status).toBe(403)
  expect((await post({ ...body, threadId: target.parent.id })).status).toBe(403)
  expect((await post({ ...body, runtimeIdentity: source.s.runtimeId })).status).toBe(403)
  const reply = await post(body)
  const value: unknown = await reply.json()
  expect(reply.status, JSON.stringify(value)).toBe(200)
  expect(decode(linkedThreadPageSchema, value)).toMatchObject({
    title: 'Focused child',
    history: {
      messages: expect.arrayContaining([
        expect.objectContaining({ role: 'assistant', text: 'Child completed its focused task' }),
      ]),
    },
  })
  source.s.threadWatch.stop(source.parent.id, target.s.runtimeId, child.threadId)
  expect((await post(body)).status).toBe(403)
})

it.each([
  ['unchanged', 200],
  ['unlinked', 403],
  ['relinked', 409],
  ['unpaired', 409],
  ['reader revoked', 401],
  ['wrong thread ID', 409],
  ['wrong reference ID', 409],
  ['wrong reference runtime', 409],
  ['wrong reference kind', 409],
] as const)(
  'checks a linked transcript again when its in-flight reply returns %s',
  async (event, status) => {
    const source = await setup()
    const target = await setup()
    const { register } = await pair(source, target)
    const body = {
      parentTaskId: source.parent.id,
      runtimeIdentity: target.s.runtimeId,
      threadId: target.parent.id,
    }
    const watch = () =>
      source.s.threadWatch.watch(body.parentTaskId, body.runtimeIdentity, body.threadId, 'Peer')
    watch()
    await waitForRuntime(async () => {
      await source.s.threadWatch.tick()
      expect(source.s.threadWatch.list(body.parentTaskId)[0]?.snapshot?.runtimeId).toBe(
        body.runtimeIdentity,
      )
    })

    const readerToken = randomUUID()
    const reader = source.s.devices.add('Paired transcript reader', readerToken)
    const arrived = deferred<void>()
    const deliver = deferred<void>()
    const originalFetch = globalThis.fetch
    let firstReplyHeld = false
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (resource, init) => {
      const response = await originalFetch(resource, init)
      const url = new URL(resource instanceof Request ? resource.url : resource)
      if (url.href !== target.origin + '/api/studio/forward' || typeof init?.body !== 'string')
        return response
      const command = JSON.parse(init.body).command
      if (command?.action !== 'read' || firstReplyHeld) return response
      expect(response.status).toBe(200)
      firstReplyHeld = true
      arrived.resolve()
      await deliver.promise
      const altered: Partial<Record<typeof event, { id?: string; reference?: string }>> = {
        'wrong thread ID': { id: 'another-thread' },
        'wrong reference ID': {
          reference: studioReference(body.runtimeIdentity, 'thread', 'another-thread'),
        },
        'wrong reference runtime': {
          reference: studioReference('another-computer', 'thread', body.threadId),
        },
        'wrong reference kind': {
          reference: studioReference(body.runtimeIdentity, 'browser', body.threadId),
        },
      }
      const override = altered[event]
      if (!override) return response
      const page = (await response.json()) as { thread: { id: string; reference: string } }
      return Response.json({ ...page, thread: { ...page.thread, ...override } })
    })

    const read = () =>
      fetch(source.origin + '/api/threads/linked/read', {
        method: 'POST',
        headers: { Authorization: `Bearer ${readerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    const expectTranscript = async (response: Response, status: number) => {
      expect(response.status).toBe(status)
      const value: unknown = await response.json()
      const page =
        value && typeof value === 'object' && 'history' in value
          ? decode(linkedThreadPageSchema, value)
          : undefined
      expect(!!page).toBe(status === 200)
      expect(page?.history.messages.some(({ text }) => text === 'Coordinate work') ?? false).toBe(
        status === 200,
      )
    }
    const pending = read()
    try {
      await Promise.race([
        arrived.promise,
        pending.then((reply) => {
          throw new Error(`Read finished before the peer reply was held (${reply.status})`)
        }),
      ])
      if (event === 'unlinked' || event === 'relinked')
        source.s.threadWatch.stop(body.parentTaskId, body.runtimeIdentity, body.threadId)
      if (event === 'relinked') {
        watch()
        await expectTranscript(await read(), 200)
      }
      if (event === 'unpaired') await register(false)
      if (event === 'reader revoked') source.s.devices.revoke(reader)
    } finally {
      deliver.resolve()
      await pending
    }
    await expectTranscript(await pending, status)
    if (event === 'unpaired') {
      await register(true)
      await expectTranscript(await read(), 200)
    }
  },
)

it('runs a project child from General in its own checkout and consumes its answer without duplicate delivery', async () => {
  const source = await setup()
  let cwd = ''
  source.setChild(async (run) => {
    cwd = run.cwd
    run.onText('Project inspected')
  })
  const created = await source.post('spawn', request)
  expect(created.status).toBe(200)
  const child = decode(childSchema, await created.json())
  expect(child.runtimeId).toBe('local')
  expect(source.s.store.taskSummary(child.threadId).spawnParent).toEqual({
    runtimeId: source.s.runtimeId,
    threadId: source.parent.id,
    title: source.parent.title,
  })
  const result = await source.post('wait', { id: child.id })
  expect(result.status).toBe(200)
  expect(decode(childSchema, await result.json())).toMatchObject({
    running: false,
    result: 'Project inspected',
  })
  expect(cwd).toBe(source.f.directory)
  expect(cwd).not.toBe(await source.s.scratch.directory(source.parent.id))
  await source.s.threadWatch.tick()
  expect(source.s.store.taskSummary(source.parent.id).queue ?? []).toHaveLength(0)
  const listing = await source.post('list')
  expect(await listing.text()).toContain(child.id)
  expect(source.s.threadWatch.list(source.parent.id)).toMatchObject([
    {
      delegated: true,
      relation: 'spawned',
      snapshot: {
        projectName: source.s.store
          .get()
          .repositories.find((repository) => repository.id === request.repositoryId)?.name,
      },
    },
  ])
})

it('lets a Bot steer a project worker while its thread stays independent', async () => {
  const source = await setup()
  source.s.store.updateTask(source.parent.id, (task) => ({
    ...task,
    bot: {
      role: 'Coordinator',
      responsibilities: 'Steer project work',
      state: 'active',
      revision: randomUUID(),
      createdAt: task.createdAt,
      updatedAt: task.createdAt,
    },
  }))
  const response = await source.post('spawn', request)
  expect(response.status).toBe(200)
  const child = decode(childSchema, await response.json())
  expect(source.s.store.taskSummary(child.threadId).spawnParent).toMatchObject({
    threadId: source.parent.id,
    steering: true,
  })
  expect(source.s.threadWatch.list(source.parent.id)).toMatchObject([
    { threadId: child.threadId, delegated: true, steering: true },
  ])
  expect((await source.post('wait', { id: child.id })).status).toBe(200)
  expect(threadSnapshot(source.s, child.threadId).threads?.[0]?.parent).toBeUndefined()
})

it('targets paired projects with the parent permissions and deduplicates concurrent retries across receipt reconstruction', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  const input = { ...request, runtimeId: pairing.peer.id, agentId: 'agent', provider: undefined }
  const replies = await Promise.all([source.post('spawn', input), source.post('spawn', input)])
  expect(replies.map((response) => response.status)).toEqual([200, 200])
  const children = await Promise.all(
    replies.map(async (response) => decode(childSchema, await response.json())),
  )
  expect(children[0].id).toBe(children[1].id)
  expect(target.s.store.get().tasks.filter((task) => task.title === input.name)).toHaveLength(1)
  const remote = target.s.store.taskSummary(children[0].threadId)
  expect(resolveTaskAgent(remote, target.s.store.get().agents)?.permission).toBe('ask')
  expect(source.s.threadWatch.list(source.parent.id)[0].computerName).toBe('Preferred desktop')
  source.s.mutations = new MutationReceipts(source.s.db)
  expect((await source.post('spawn', input)).status).toBe(200)
  expect((await source.post('spawn', { ...input, prompt: 'Different work' })).status).toBe(409)
  expect((await source.post('spawn', { ...input, runtimeId: 'local' })).status).toBe(409)
  const listed = await source.post('list', { runtimeId: pairing.peer.id, repositoryId: 'repo' })
  const text = await listed.text()
  expect(text).toContain(children[0].id)
  expect(text).not.toContain(pairing.token)
  expect(text).not.toContain(target.origin)
  const forbidden = await target.post('read', { id: children[0].id })
  expect(forbidden.status).toBe(403)
})

it('delivers a remote final answer once and retains completed results when offline', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  const finish = barrier()
  cleanups.push(async () => finish.resolve())
  target.setChild(async (run) => {
    await finish.promise
    run.onEvent?.('model/rerouted', { toModel: 'executed-remote-model' })
    run.onText('Child completed its focused task')
  })
  const created = await source.post('spawn', { ...request, runtimeId: pairing.peer.id })
  const child = decode(childSchema, await created.json())
  await pairing.register(false)
  finish.resolve()
  await waitForRuntime(() => {
    expect(target.s.store.taskSummary(child.threadId).status).toBe('review')
    // Review is persisted before the run releases its reservation; results wait for both.
    expect(threadSnapshot(target.s, child.threadId).phase).toBe('completed')
  })
  const savedTurn = target.s.store.taskSummary(child.threadId).history.latestTurn
  expect(savedTurn?.status).toBe('completed')
  target.s.store.updateTaskHistory(child.threadId, (task) => ({
    ...task,
    messages: [
      ...task.messages,
      ...Array.from({ length: 250 }, (_, index) => ({
        id: `later-input-${index}`,
        role: 'user' as const,
        text: `Later input ${index}`,
      })),
      { id: 'unrelated-notice', role: 'assistant', text: 'Unrelated notice outside the turn' },
    ],
  }))
  expect(
    target.s.store
      .historyPage(child.threadId)
      ?.messages.some(({ id }) => id === savedTurn?.assistantId),
  ).toBe(false)
  await pairing.register(true)
  await source.s.threadWatch.tick()
  const queued = source.s.store.taskSummary(source.parent.id).subagentInbox ?? []
  expect(queued).toHaveLength(1)
  expect(queued[0].text).toContain('Child completed its focused task')
  expect(queued[0].text).toContain('Executed model: executed-remote-model')
  expect(queued[0].subagentResultId).toBe(child.id)
  await source.s.threadWatch.tick()
  expect(source.s.store.taskSummary(source.parent.id).subagentInbox).toHaveLength(1)
  const result = await source.post('read', { id: child.id })
  expect(decode(childSchema, await result.json())).toMatchObject({
    result: 'Child completed its focused task',
    executedModel: 'executed-remote-model',
  })
  expect(source.s.store.taskSummary(source.parent.id).queue ?? []).toHaveLength(0)
  await pairing.register(false)
  const offline = await source.post('read', { id: child.id })
  expect(decode(childSchema, await offline.json())).toMatchObject({
    offline: true,
    running: false,
    executedModel: 'executed-remote-model',
  })
})

it('keeps a child spawned under a replaced profile ID readable with its original ID and receipt', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  const replace = (peers: unknown[]) =>
    fetch(source.origin + '/api/studio/peers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: randomUUID(), peers }),
    })
  // Before Studio learned runtime IDs, children were saved under the profile ID.
  const unverified = { address: target.origin, token: pairing.token }
  expect((await replace([{ ...pairing.peer, connection: unverified }])).status).toBe(200)
  const input = { ...request, runtimeId: pairing.peer.id }
  const child = decode(childSchema, await (await source.post('spawn', input)).json())
  expect(child.runtimeId).toBe(pairing.peer.id)
  await waitForRuntime(() => {
    expect(target.s.store.taskSummary(child.threadId).status).toBe('review')
    // Review is persisted before the run releases its reservation; results wait for both.
    expect(threadSnapshot(target.s, child.threadId).phase).toBe('completed')
  })
  await source.s.threadWatch.tick()
  expect(source.s.threadWatch.list(source.parent.id)[0].snapshot?.runtimeId).toBe(
    target.s.runtimeId,
  )
  // Studio re-pairs the same computer under a new profile; the old profile ID disappears.
  const replacement = { ...pairing.peer, id: 'replacement-desktop' }
  expect((await replace([replacement])).status).toBe(200)
  const read = decode(childSchema, await (await source.post('read', { id: child.id })).json())
  expect(read).toMatchObject({ id: child.id, offline: false })
  expect(read.result).toBe('Child completed its focused task')
  source.s.mutations = new MutationReceipts(source.s.db)
  expect(decode(childSchema, await (await source.post('spawn', input)).json()).id).toBe(child.id)
  expect(target.s.store.get().tasks.filter((task) => task.title === request.name)).toHaveLength(1)
  expect((await replace([])).status).toBe(200)
  const offline = decode(childSchema, await (await source.post('read', { id: child.id })).json())
  expect(offline).toMatchObject({ id: child.id, offline: true })
})

it('permits read-only General coordinators to launch and read strictly read-only target children', async () => {
  const source = await setup(true),
    target = await setup()
  const pairing = await pair(source, target)
  const created = await source.post('spawn', {
    ...request,
    runtimeId: pairing.peer.id,
    permission: 'full-access',
  })
  expect(created.status).toBe(200)
  const raw = await created.json()
  const child = decode(childSchema, raw)
  const access = {
    permission: 'read-only',
    approvalPolicy: 'never',
    sandboxMode: 'read-only',
    permissionClampedFrom: 'full-access',
  }
  expect(raw).toMatchObject(access)
  expect(await (await source.post('list')).json()).toMatchObject({ agents: [access] })
  await waitForRuntime(() => {
    expect(target.s.store.taskSummary(child.threadId).status).toBe('review')
    // Review is persisted before the run releases its reservation; results wait for both.
    expect(threadSnapshot(target.s, child.threadId).phase).toBe('completed')
  })
  expect(
    resolveTaskAgent(target.s.store.taskSummary(child.threadId), target.s.store.get().agents)
      ?.permission,
  ).toBe('read-only')
  expect((await source.post('read', { id: child.id })).status).toBe(200)
  source.s.preferences.save({ enableStudioThreads: false })
  expect(source.s.threadWatch.list(source.parent.id)[0].pauseReason).toBe('studio-tools-disabled')
  source.s.preferences.save({ enableStudioThreads: true })
  expect(source.s.threadWatch.list(source.parent.id)[0].pauseReason).toBeUndefined()
  expect(source.s.threadWatch.list(source.parent.id)[0].paused).toBeUndefined()
})

it('recovers a lost local acknowledgement using the original remote create receipt', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  source.s.preferences.save({ maxActiveChildAgents: 1 })
  const watch = vi.spyOn(source.s.threadWatch, 'watch')
  watch.mockImplementationOnce(() => {
    throw new Error('Acknowledgement interrupted')
  })
  const input = { ...request, runtimeId: pairing.peer.id }
  expect((await source.post('spawn', input)).status).toBe(500)
  expect((await source.post('spawn', { ...input, key: 'another-launch' })).status).toBe(409)
  expect((await source.post('spawn', input)).status).toBe(200)
  expect(target.s.store.get().tasks.filter((task) => task.title === request.name)).toHaveLength(1)
})

it('persists offline cancellation until the paired computer returns', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  const childStarted = barrier()
  target.setChild(async (run) => {
    childStarted.resolve()
    await new Promise<void>((resolve) =>
      run.signal.addEventListener('abort', () => resolve(), { once: true }),
    )
  })
  const created = await source.post('spawn', { ...request, runtimeId: pairing.peer.id })
  const child = decode(childSchema, await created.json())
  await childStarted.promise
  await pairing.register(false)
  const cancelled = await source.post('cancel', { id: child.id })
  expect(cancelled.status).toBe(200)
  expect(decode(childSchema, await cancelled.json()).stopRequested).toBe(true)
  await waitForRuntime(() =>
    expect(source.s.threadWatch.list(source.parent.id)[0].stopRequested).toBe(true),
  )
  expect(target.s.store.taskSummary(child.threadId).status).toBe('running')
  await pairing.register(true)
  await waitForRuntime(async () => {
    await source.s.threadWatch.tick()
    expect(source.s.threadWatch.list(source.parent.id)[0].status).toBe('stopped')
  })
  await waitForRuntime(() =>
    expect(target.s.store.taskSummary(child.threadId).status).toBe('cancelled'),
  )
})

it('counts remote children towards the shared limit and requests their cancellation on parent Stop', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  source.s.preferences.save({ maxActiveChildAgents: 1 })
  target.setChild(async (run) => {
    await new Promise<void>((resolve) =>
      run.signal.addEventListener('abort', () => resolve(), { once: true }),
    )
  })
  const created = await source.post('spawn', { ...request, runtimeId: pairing.peer.id })
  const child = decode(childSchema, await created.json())
  expect(
    (
      await source.post('spawn', {
        key: 'another',
        name: 'Local child',
        prompt: 'Work',
        provider: 'codex',
      })
    ).status,
  ).toBe(409)
  await pairing.register(false)
  source.s.tasks.cancel(source.parent.id)
  expect(source.s.threadWatch.list(source.parent.id)[0].stopRequested).toBe(true)
  await pairing.register(true)
  await waitForRuntime(async () => {
    await source.s.threadWatch.tick()
    expect(source.s.threadWatch.list(source.parent.id)[0].status).toBe('stopped')
  })
  await waitForRuntime(() =>
    expect(target.s.store.taskSummary(child.threadId).status).toBe('cancelled'),
  )
})

it('rejects disabled features, conflicting targets and unsupported permissions before creating children', async () => {
  const source = await setup()
  expect((await source.post('spawn', { ...request, checkoutId: 'linked' })).status).toBe(400)
  expect(
    (await source.post('spawn', { ...request, key: 'unsupported', provider: 'acp' })).status,
  ).toBe(400)
  source.s.preferences.save({ enableStudioThreads: false })
  expect((await source.post('spawn', { ...request, key: 'disabled' })).status).toBe(403)
  expect(source.s.store.get().tasks.filter((task) => task.title === request.name)).toHaveLength(0)
})

it('creates a separate General child on a paired computer and preserves logical nesting limits', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  const created = await source.post('spawn', {
    key: 'general-remote',
    name: 'Remote research',
    prompt: 'Inspect available tools',
    runtimeId: pairing.peer.id,
    provider: 'codex',
  })
  expect(created.status).toBe(200)
  const child = decode(childSchema, await created.json())
  expect(target.s.store.taskSummary(child.threadId)).toMatchObject({
    repositoryId: 'dovo:scratch',
    coordinationDepth: 1,
  })
  expect(await target.s.scratch.directory(child.threadId)).not.toBe(
    await target.s.scratch.directory(target.parent.id),
  )
  source.s.store.updateTask(source.parent.id, (task) => ({ ...task, coordinationDepth: 3 }))
  expect(
    (await source.post('spawn', { ...request, key: 'too-deep', runtimeId: pairing.peer.id }))
      .status,
  ).toBe(409)
})

it('owns targeted children by the paired runtime ID and treats this runtime ID as local', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  const response = await fetch(source.origin + '/api/studio/peers', {
    method: 'POST',
    headers: { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId: randomUUID(),
      peers: [
        {
          ...pairing.peer,
          connection: { ...pairing.peer.connection, runtimeId: target.s.runtimeId },
        },
      ],
    }),
  })
  expect(response.status).toBe(200)
  const created = await source.post('spawn', { ...request, runtimeId: pairing.peer.id })
  expect(created.status).toBe(200)
  const child = decode(childSchema, await created.json())
  expect(child.runtimeId).toBe(target.s.runtimeId)
  // Receipts keep the caller's raw ID: the same arguments replay, an alias is another request.
  source.s.mutations = new MutationReceipts(source.s.db)
  const retried = await source.post('spawn', { ...request, runtimeId: pairing.peer.id })
  expect(decode(childSchema, await retried.json()).id).toBe(child.id)
  expect((await source.post('spawn', { ...request, runtimeId: target.s.runtimeId })).status).toBe(
    409,
  )
  expect(target.s.store.get().tasks.filter((task) => task.title === request.name)).toHaveLength(1)
  const listed = decode(
    Schema.Struct({ runtimeId: Schema.String }),
    await (await source.post('list', { runtimeId: pairing.peer.id, repositoryId: 'repo' })).json(),
  )
  expect(listed.runtimeId).toBe(target.s.runtimeId)
  const local = await source.post('spawn', {
    key: 'same-checkout',
    name: 'Same checkout',
    prompt: 'Inspect this checkout',
    runtimeId: source.s.runtimeId,
    provider: 'codex',
  })
  expect(local.status).toBe(200)
  expect(source.s.threadWatch.list(source.parent.id)).toHaveLength(1)
  expect(
    source.s.store.get().tasks.some((task) => task.delegation?.parentTaskId === source.parent.id),
  ).toBe(true)
})

it('returns a durable draft reference when the target cannot start and refuses unsupported read-only providers', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  vi.spyOn(target.s.tasks, 'start').mockRejectedValueOnce(new Error('Provider is unavailable'))
  const created = await source.post('spawn', { ...request, runtimeId: pairing.peer.id })
  expect(created.status).toBe(200)
  expect(
    decode(Schema.Struct({ startError: Schema.String }), await created.clone().json()).startError,
  ).toContain('Provider is unavailable')
  const child = decode(childSchema, await created.json())
  expect(target.s.store.taskSummary(child.threadId).status).toBe('draft')
  expect((await source.post('spawn', { ...request, runtimeId: pairing.peer.id })).status).toBe(200)
  expect(target.s.store.get().tasks.filter((task) => task.title === request.name)).toHaveLength(1)
  const reader = await setup(true)
  expect(
    (await reader.post('spawn', { ...request, key: 'unsupported-reader', provider: 'hermes' }))
      .status,
  ).toBe(400)
  expect(reader.s.store.get().tasks.filter((task) => task.title === request.name)).toHaveLength(0)
})

it('retires a running target child when the coordinator permissions are narrowed', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  const started = barrier()
  target.setChild(async (run) => {
    started.resolve()
    await new Promise<void>((resolve) =>
      run.signal.addEventListener('abort', () => resolve(), { once: true }),
    )
  })
  const created = await source.post('spawn', { ...request, runtimeId: pairing.peer.id })
  const child = decode(childSchema, await created.json())
  await started.promise
  source.s.store.updateTask(source.parent.id, (task) => ({
    ...task,
    agentOverrides: { permission: 'read-only' },
  }))
  await waitForRuntime(async () => {
    await source.s.threadWatch.tick()
    expect(target.s.store.taskSummary(child.threadId).status).toBe('cancelled')
  })
  expect(source.s.threadWatch.list(source.parent.id)[0].stopRequested).toBe(true)
})

it('bounds returned answers and exposes failed child outcomes instead of an earlier answer', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  target.setChild(async (run) => {
    run.onText('x'.repeat(25000))
  })
  const created = await source.post('spawn', { ...request, runtimeId: pairing.peer.id })
  const child = decode(childSchema, await created.json())
  const result = await source.post('wait', { id: child.id })
  const answer = decode(
    Schema.Struct({ result: Schema.String, resultTruncated: Schema.Boolean }),
    await result.json(),
  )
  expect(answer.result).toHaveLength(20000)
  expect(answer.resultTruncated).toBe(true)
  expect(await (await source.post('list')).text()).not.toContain('x'.repeat(100))
  target.s.store.updateTask(child.threadId, (task) => ({
    ...task,
    status: 'failed',
    error: 'Provider authentication expired',
  }))
  const failed = await source.post('read', { id: child.id })
  expect(
    decode(
      Schema.Struct({
        status: Schema.String,
        result: Schema.optional(Schema.String),
        error: Schema.String,
      }),
      await failed.json(),
    ),
  ).toEqual({ status: 'failed', result: undefined, error: 'Provider authentication expired' })
})

it('pages a long remote reply under one revision and never joins it with a newer reply', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  const reply = 'a'.repeat(20_000) + 'b'.repeat(5000)
  target.setChild(async (run) => run.onText(reply))
  const child = decode(
    childSchema,
    await (await source.post('spawn', { ...request, runtimeId: pairing.peer.id })).json(),
  )
  await source.post('wait', { id: child.id })
  const pageSchema = Schema.Struct({
    result: Schema.optional(Schema.String),
    nextOffset: Schema.optional(Schema.Number),
    resultRevision: Schema.optional(Schema.String),
    resultChanged: Schema.optional(Schema.Boolean),
    note: Schema.optional(Schema.String),
  })
  const read = async (input: object = {}) =>
    decode(pageSchema, await (await source.post('read', { id: child.id, ...input })).json())
  const first = await read()
  const rest = { offset: first.nextOffset, resultRevision: first.resultRevision }
  expect(rest.offset).toBe(20_000)
  expect(`${first.result}${(await read(rest)).result}`).toBe(reply)

  const turn = target.s.store.taskSummary(child.threadId).history.latestTurn
  target.s.store.updateTaskHistory(child.threadId, (task) => ({
    ...task,
    messages: task.messages.map((message) =>
      message.id === turn?.assistantId ? { ...message, text: 'c'.repeat(reply.length) } : message,
    ),
  }))
  expect(await read(rest)).toMatchObject({ resultChanged: true, nextOffset: 0 })
  expect((await read(rest)).result).toBeUndefined()
  expect((await read()).result).toBe('c'.repeat(20_000))

  await pairing.register(false)
  const offline = await read({ offset: 20_000 })
  expect(offline.result).toBeUndefined()
  expect(offline.note).toContain('Preferred desktop')
})

it('checks a quiet remote worker without a model turn and keeps the last confirmed time offline', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  const release = barrier()
  cleanups.push(async () => release.resolve())
  const childRuns: string[] = []
  target.setChild(async (run) => {
    childRuns.push(run.prompt)
    run.onActivity('Reading the project files')
    await release.promise
  })
  const child = decode(
    childSchema,
    await (await source.post('spawn', { ...request, runtimeId: pairing.peer.id })).json(),
  )
  await waitForRuntime(() =>
    expect(target.s.store.taskSummary(child.threadId).activity).toBe('Reading the project files'),
  )
  const check = async () => {
    const response = await fetch(`${source.origin}/api/tasks/worker-progress`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        taskId: source.parent.id,
        worker: { kind: 'thread', runtimeId: child.runtimeId, threadId: child.threadId },
      }),
    })
    expect(response.status).toBe(200)
    return decode(workerProgressSchema, await response.json())
  }
  const turns = target.s.store.taskSummary(child.threadId).history.turns
  expect(turns).toBe(1)
  expect(await check()).toMatchObject({
    activity: 'Reading the project files',
    running: true,
    offline: false,
    computerName: 'Preferred desktop',
  })
  const confirmed = await check()
  expect(childRuns).toHaveLength(1)
  expect(target.s.store.taskSummary(child.threadId).history.turns).toBe(turns)
  expect(source.s.store.taskSummary(source.parent.id).subagentInbox ?? []).toEqual([])

  await pairing.register(false)
  expect(await check()).toMatchObject({
    offline: true,
    running: true,
    confirmedAt: confirmed.confirmedAt,
  })
})

it('keeps ownership and capacity when monitoring is stopped, and can still cancel that work', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  source.s.preferences.save({ maxActiveChildAgents: 1 })
  const started = barrier()
  target.setChild(async (run) => {
    started.resolve()
    await new Promise<void>((resolve) =>
      run.signal.addEventListener('abort', () => resolve(), { once: true }),
    )
  })
  const created = await source.post('spawn', { ...request, runtimeId: pairing.peer.id })
  const child = decode(childSchema, await created.json())
  await started.promise
  source.s.threadWatch.stop(source.parent.id, pairing.peer.id, child.threadId)
  expect(
    (await source.post('spawn', { ...request, key: 'another', runtimeId: pairing.peer.id })).status,
  ).toBe(409)
  expect(
    decode(childSchema, await (await source.post('read', { id: child.id })).json()).running,
  ).toBe(true)
  expect((await source.post('cancel', { id: child.id })).status).toBe(200)
  await waitForRuntime(async () => {
    await source.s.threadWatch.tick()
    expect(target.s.store.taskSummary(child.threadId).status).toBe('cancelled')
  })
})

it('retries the same target key after a temporary connection failure', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  const input = { ...request, runtimeId: pairing.peer.id }
  await pairing.register(false)
  expect((await source.post('spawn', input)).status).toBe(404)
  await pairing.register(true)
  expect((await source.post('spawn', input)).status).toBe(200)
  expect(target.s.store.get().tasks.filter((task) => task.title === request.name)).toHaveLength(1)
})

it('returns background grandchildren and acknowledges a remote failure without losing descendant attention', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  const created = await source.post('spawn', { ...request, runtimeId: pairing.peer.id })
  expect(created.status).toBe(200)
  const child = decode(childSchema, await created.json())
  await waitForRuntime(() => {
    expect(target.s.store.taskSummary(child.threadId).status).toBe('review')
    // Review is persisted before the run releases its reservation; results wait for both.
    expect(threadSnapshot(target.s, child.threadId).phase).toBe('completed')
  })
  target.s.store.updateTask(child.threadId, (task) => ({
    ...task,
    status: 'failed',
    error: 'Provider failed',
  }))
  const grandchild = target.s.tasks.create({
    title: 'Grandchild input',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  target.s.store.updateTask(grandchild.id, (task) => ({
    ...task,
    delegation: { parentTaskId: child.threadId, parentRunId: 'run', key: 'grandchild' },
  }))
  vi.spyOn(target.s.approvals, 'list').mockReturnValue([
    { id: 'input', taskId: grandchild.id, title: 'Allow', detail: '', createdAt: '' },
  ])
  await source.s.threadWatch.tick()
  const watch = source.s.threadWatch.list(source.parent.id)[0]
  expect(watch.snapshot?.threads?.find((entry) => entry.threadId === grandchild.id)).toMatchObject({
    title: 'Grandchild input',
    permission: 'ask',
    approvalPolicy: 'on-request',
    attention: ['approval:input'],
  })
  expect(watch.snapshot?.phase).toBe('needs-input')
  const reply = await source.post('wait', { id: child.id, timeoutMs: 3000 })
  expect(reply.status).toBe(200)
  expect(await reply.json()).toMatchObject({
    running: true,
    pendingApprovals: 1,
    pendingApprovalDetails: [
      { id: 'input', taskId: grandchild.id, title: 'Allow', threadTitle: 'Grandchild input' },
    ],
  })
  const snapshot = threadSnapshot(source.s, source.parent.id)
  expect(snapshot.threads?.find((entry) => entry.threadId === grandchild.id)?.parent).toMatchObject(
    { threadId: child.threadId, runtimeId: target.s.runtimeId },
  )
  const parent = { ...source.s.store.taskSummary(source.parent.id), threadWatches: [watch] }
  const tree = buildThreadTree([
    {
      key: JSON.stringify(['local', parent.id]),
      task: parent,
      needsInput: false,
      projectName: 'General',
      source: {
        runtimeId: 'local',
        name: 'Source',
        online: true,
        snapshot: { runtimeId: source.s.runtimeId, questions: [], approvals: [] },
      },
    },
  ])
  const branch = tree.nodes.get(JSON.stringify(['local', parent.id]))!.children[0]
  expect(branch.phase).toBe('failed')
  expect(branch.children[0]).toMatchObject({ title: 'Grandchild input', needsInput: true })
  expect(tree.roots[0].needsInput).toBe(true)
  const key = threadFailureKey(
    target.s.runtimeId,
    child.threadId,
    taskFailureVersion(target.s.store.taskSummary(child.threadId)),
  )
  expect(branch.failureKey).toBe(key)
  const response = await fetch(source.origin + '/api/tasks/acknowledge-subagent-failure', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + owner, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: parent.id, key }),
  })
  expect(response.status).toBe(200)
  expect(source.s.store.taskSummary(parent.id).acknowledgedSubagentFailures).toEqual([key])
  expect(target.s.store.taskSummary(child.threadId).acknowledgedSubagentFailures).toBeUndefined()
})

it('sends idempotent follow-ups to an owned paired child and receives a fresh inbox result', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  let turns = 0
  target.setChild(async (run) => {
    turns++
    run.onText(`Remote answer ${turns}`)
  })
  const spawned = await source.post('spawn', { ...request, runtimeId: pairing.peer.id })
  expect(spawned.status).toBe(200)
  const child = decode(childSchema, await spawned.json())
  expect(
    decode(childSchema, await (await source.post('wait', { id: child.id })).json()).result,
  ).toBe('Remote answer 1')
  const followup = { id: child.id, key: 'second-review', prompt: 'Review again' }
  const sent = await source.post('send', followup)
  expect(sent.status).toBe(200)
  expect((await source.post('send', followup)).status).toBe(200)
  expect((await source.post('send', { ...followup, prompt: 'Different' })).status).toBe(409)
  const waited = await source.post('wait', { id: child.id })
  expect(decode(childSchema, await waited.json()).result).toContain('Remote answer 2')
  expect(turns).toBe(2)
  expect((await source.post('send', { ...followup, id: 'someone-else' })).status).toBe(403)
  expect(source.s.store.taskSummary(source.parent.id).queue ?? []).toEqual([])
})

it('lists and reads a late native result without exposing it to the user queue', async () => {
  const source = await setup()
  const completionId = 'native-result:codex:session:child:started'
  source.s.store.updateTask(source.parent.id, (task) => ({
    ...task,
    subagents: [
      {
        id: 'native-child',
        provider: 'codex',
        name: 'Native reviewer',
        status: 'completed',
        source: undefined,
        startedAt: 'started',
        updatedAt: 'finished',
        finishedAt: 'finished',
        result: 'Native answer',
        completion: 'pending',
        completionId,
      },
    ],
  }))
  await source.s.tasks.runScheduled()
  const list = await source.post('list')
  expect(await list.json()).toMatchObject({ inbox: [{ id: completionId }] })
  expect(source.s.store.taskSummary(source.parent.id).queue ?? []).toEqual([])
  const result = await source.post('read', { id: completionId })
  expect(result.status).toBe(200)
  expect(await result.json()).toMatchObject({ result: 'Native answer', running: false })
  expect(source.s.store.taskSummary(source.parent.id).subagentInbox).toEqual([])
  expect(source.s.store.taskSummary(source.parent.id).subagents?.[0].completion).toBe('read')
  // A restarted native child must not overwrite an older unread result or receive its acknowledgement.
  source.s.tasks.queue.addSubagentResult(
    source.parent.id,
    'older',
    'Earlier native answer',
    completionId,
  )
  source.s.store.updateTask(source.parent.id, (task) => ({
    ...task,
    subagents: task.subagents?.map((agent) => ({
      ...agent,
      completionId: 'native-result:new-attempt',
      completion: 'pending',
      result: 'New answer',
    })),
  }))
  const earlier = await source.post('read', { id: completionId })
  expect(earlier.status).toBe(200)
  expect(await earlier.json()).toMatchObject({ result: 'Earlier native answer' })
  expect(source.s.store.taskSummary(source.parent.id).subagents?.[0].completion).toBe('pending')
  expect((await source.post('read', { id: 'native-result:someone-else' })).status).toBe(403)
})

it('routes local child questions to the parent inbox, validates answers and escalates the original form', async () => {
  const source = await setup()
  const prompt = decode((await import('@dovo/protocol')).questionPromptSchema, {
    title: 'Choose test coverage',
    questions: [
      {
        id: 'coverage',
        header: 'Coverage',
        question: 'Which tests?',
        options: [{ value: 'targeted', label: 'Targeted' }],
        custom: false,
      },
    ],
  })
  const answers: unknown[] = []
  source.setChild(async (run) => {
    answers.push(await source.s.questions.request(run.taskId!, prompt, run.signal))
    answers.push(await source.s.questions.request(run.taskId!, prompt, run.signal))
    run.onText('Child finished')
  })
  const response = await source.post('spawn', {
    key: 'local-questions',
    name: 'Test child',
    prompt: 'Inspect tests',
    provider: 'claude',
  })
  expect(response.status).toBe(200)
  const child = decode(Schema.Struct({ id: Schema.String }), await response.json())
  await waitForRuntime(() => expect(source.s.questions.list()).toHaveLength(1))
  const first = source.s.questions.list()[0]
  expect(first.routing).toBe('parent')
  const waiting = await source.post(
    'wait',
    { id: child.id, timeoutMs: 20000 },
    AbortSignal.timeout(5000),
  )
  expect(waiting.status).toBe(200)
  expect(await waiting.json()).toMatchObject({
    questions: [expect.objectContaining({ id: first.id })],
  })
  expect(source.s.store.taskSummary(source.parent.id).subagentInbox).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: `subagent-question:${first.id}`, subagentResultId: child.id }),
    ]),
  )
  const publicSnapshot = await fetch(source.origin + '/api/snapshot', {
    headers: { Authorization: `Bearer ${owner}` },
  }).then((response) => response.json())
  expect(publicSnapshot.questions).toEqual([])
  expect(
    (
      await source.post('answer', {
        id: source.parent.id,
        questionId: first.id,
        answers: { coverage: ['targeted'] },
      })
    ).status,
  ).toBe(403)
  expect(
    (
      await source.post('answer', {
        id: child.id,
        questionId: first.id,
        answers: { coverage: ['invalid'] },
      })
    ).status,
  ).toBe(400)
  const answer = { id: child.id, questionId: first.id, answers: { coverage: ['targeted'] } }
  expect((await source.post('answer', answer)).status).toBe(200)
  expect((await source.post('answer', answer)).status).toBe(200)
  await waitForRuntime(() => expect(source.s.questions.list()[0]?.id).not.toBe(first.id))
  const second = source.s.questions.list()[0]
  expect((await source.post('answer', { id: child.id, questionId: second.id })).status).toBe(200)
  expect(source.s.questions.list()[0]).toMatchObject({
    id: second.id,
    taskId: child.id,
    routing: 'human',
  })
  expect(
    (
      await source.post('answer', {
        id: child.id,
        questionId: second.id,
        answers: { coverage: ['targeted'] },
      })
    ).status,
  ).toBe(403)
  const { taskInputVisible, taskInputOwner } = await import('@dovo/protocol')
  expect(
    taskInputVisible(source.s.store.get().tasks, source.parent.id, source.s.questions.list()[0]),
  ).toBe(true)
  expect(taskInputOwner(source.s.store.get().tasks, child.id)).toBe(source.parent.id)
  source.s.questions.respondNotification({
    taskId: source.parent.id,
    id: second.id,
    fieldId: 'coverage',
    value: 'targeted',
  })
  await waitForRuntime(() =>
    expect(answers).toEqual([{ coverage: ['targeted'] }, { coverage: ['targeted'] }]),
  )
})

it('forwards only Crew Rules to a paired worker and resolves an early human answer once', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  source.s.store.updateTask(source.parent.id, (t) => ({
    ...t,
    captain: {
      enabled: true,
      revision: 'initial',
      updatedAt: t.createdAt,
      rules: 'Check every change',
      instructions: 'Private Director instructions',
    },
  }))
  const { questionPromptSchema } = await import('@dovo/protocol')
  const prompt = decode(questionPromptSchema, {
    title: 'Confirm',
    questions: [{ id: 'choice', header: 'Approach', question: 'Which approach?' }],
  })
  let received = ''
  let answer: unknown
  target.setChild(async (run) => {
    received = run.prompt
    answer = await target.s.questions.request(run.taskId!, prompt, run.signal)
    run.onText('Completed')
  })
  const created = await source.post('spawn', { ...request, runtimeId: pairing.peer.id })
  const child = decode(childSchema, await created.json())
  await waitForRuntime(() =>
    expect(target.s.questions.list()[0]).toMatchObject({
      routing: 'parent',
      directorAnswering: true,
    }),
  )
  expect(received).toContain('Check every change')
  expect(received).not.toContain('Private Director instructions')
  const questionId = target.s.questions.list()[0].id
  target.s.questions.respond(questionId, { choice: ['human'] })
  expect(
    await (
      await source.post('answer', { id: child.id, questionId, answers: { choice: ['agent'] } })
    ).json(),
  ).toMatchObject({ ok: true, alreadyAnswered: true })
  expect(answer).toEqual({ choice: ['human'] })
})

it('coordinates paired child questions and exposes human permission requests without granting the agent approval access', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pair(source, target)
  const { questionPromptSchema } = await import('@dovo/protocol')
  const prompt = decode(questionPromptSchema, {
    title: 'Confirm approach',
    questions: [{ id: 'approach', header: 'Approach', question: 'Use existing patterns?' }],
  })
  let remoteAnswer: unknown
  target.setChild(async (run) => {
    remoteAnswer = await target.s.questions.request(run.taskId!, prompt, run.signal)
    await target.s.approvals.request(
      run.taskId!,
      'Run deployment',
      'Human review required',
      run.signal,
    )
    run.onText('Done')
  })
  const response = await source.post('spawn', { ...request, runtimeId: pairing.peer.id })
  expect(response.status).toBe(200)
  const child = decode(childSchema, await response.json())
  await waitForRuntime(() =>
    expect(threadSnapshot(target.s, child.threadId).questions).toHaveLength(1),
  )
  const question = target.s.questions.list()[0]
  expect((await source.post('read', { id: child.id })).status).toBe(200)
  const read = await source.post('read', { id: child.id }).then((response) => response.json())
  expect(read.questions).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: question.id, routing: 'parent' })]),
  )
  expect(
    (
      await source.post('answer', {
        id: child.id,
        questionId: question.id,
        answers: { approach: ['Use existing patterns'] },
      })
    ).status,
  ).toBe(200)
  await waitForRuntime(() => expect(remoteAnswer).toEqual({ approach: ['Use existing patterns'] }))
  await waitForRuntime(() => expect(target.s.approvals.list()).toHaveLength(1))
  const approval = target.s.approvals.list()[0]
  expect(threadSnapshot(target.s, child.threadId).humanInputs).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: approval.id, kind: 'approval', taskId: child.threadId }),
    ]),
  )
  expect(
    (
      await source.post('answer', {
        id: child.id,
        questionId: approval.id,
        answers: { allow: ['yes'] },
      })
    ).status,
  ).toBe(409)
  expect(target.s.approvals.list()).toHaveLength(1)
  target.s.approvals.respond(approval.id, false)
})

it('exposes an unanswered child form to the human if its parent consumes it and ends without resolving it', async () => {
  const source = await setup()
  const { questionPromptSchema } = await import('@dovo/protocol')
  const prompt = decode(questionPromptSchema, {
    title: 'Choose behavior',
    questions: [{ id: 'choice', header: 'Behavior', question: 'Which behavior is intended?' }],
  })
  source.setChild(async (run) => {
    await source.s.questions.request(run.taskId!, prompt, run.signal)
  })
  const response = await source.post('spawn', {
    key: 'unanswered',
    name: 'Worker',
    prompt: 'Inspect',
    provider: 'claude',
  })
  expect(response.status).toBe(200)
  await waitForRuntime(() => expect(source.s.questions.list()[0]?.routing).toBe('parent'))
  source.release.resolve()
  await waitForRuntime(() => expect(source.s.questions.list()[0]?.routing).toBe('human'))
})

it('inherits the target project default harness when an ACP parent spawns a targeted child without provider or agentId', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: owner, port: 0 })
  const s = runtime.services
  cleanups.push(() => runtime.close())
  s.store.update(() => ({
    ...f.workspace,
    agents: [
      ...f.workspace.agents,
      {
        id: 'acp-parent',
        name: 'ACP Parent',
        provider: 'acp',
        model: '',
        instructions: '',
        permission: 'ask',
        endpoint: 'test-acp',
      },
    ],
  }))
  s.preferences.save({ enableStudioThreads: true })
  const scratch = await s.scratch.ensure()
  cleanups.push(async () => {
    await rm(s.scratch.root, { recursive: true, force: true })
  })
  const parent = s.tasks.create({
    title: 'ACP coordinator',
    repositoryId: scratch.id,
    agentId: 'acp-parent',
    objective: 'Coordinate work',
  })
  const release = barrier(),
    entered = barrier()
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      if (run.taskId === parent.id) {
        entered.resolve()
        await release.promise
        run.onText('Coordinator finished')
        return
      }
      run.onText('Child completed')
    },
  })
  const execution = await s.tasks.start(parent.id)
  const done = execution.done.catch(() => {})
  cleanups.push(async () => {
    release.resolve()
    await done
  })
  await entered.promise
  const runId = s.store.taskSummary(parent.id).activeRunId!
  const acpToken = s.runCredentials.issue(
    {
      taskId: parent.id,
      runId,
      permissions: { provider: 'acp', permission: 'ask' },
      readOnly: false,
      artifacts: false,
      pipelineWatching: false,
      pullRequestWatching: false,
      deviceHub: false,
      memoryScopes: [],
      studioTools: { ...noStudioTools(), threads: true },
    },
    new AbortController().signal,
  )
  const origin = `http://127.0.0.1:${runtime.port}`
  const post = (input: object) =>
    fetch(`${origin}/api/subagents/spawn`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${acpToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, taskId: parent.id, parentRunId: runId }),
    })
  const escalated = await post({
    key: 'acp-escalate',
    name: 'Escalated child',
    prompt: 'Inspect repo',
    repositoryId: 'repo',
    approvalPolicy: 'never',
  })
  expect(escalated.status).toBe(403)
  const created = await post({
    key: 'acp-inherit-target',
    sandboxMode: 'read-only',
    name: 'Targeted child',
    prompt: 'Inspect repo',
    repositoryId: 'repo',
  })
  expect(created.status).toBe(200)
  const child = decode(childSchema, await created.json())
  const childAgent = resolveTaskAgent(s.store.taskSummary(child.threadId), s.store.get().agents)
  expect(childAgent).toMatchObject({
    provider: 'codex',
    sandboxMode: 'read-only',
    permission: 'ask',
  })
})

it('inherits the parent harness and model for untargeted local spawns and waits on multiple children', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: owner, port: 0 })
  const s = runtime.services
  cleanups.push(() => runtime.close())
  s.store.update(() => f.workspace)
  const parent = s.tasks.create({
    title: 'Parent with model',
    repositoryId: 'repo',
    execution: 'main',
    agentId: '',
    harness: {
      ...defaultTaskHarness('codex'),
      model: 'gpt-5.4-mini',
      reasoning: 'medium',
      permission: 'workspace-write',
    },
    objective: 'Coordinate parallel workers',
  })
  const entered = barrier()
  const releaseParent = barrier()
  const releaseSecond = barrier()
  let childStarts = 0
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      if (run.taskId === parent.id) {
        entered.resolve()
        await releaseParent.promise
        return
      }
      childStarts++
      if (childStarts === 2) await releaseSecond.promise
      run.onText(`Done ${childStarts}`)
    },
  })
  const execution = await s.tasks.start(parent.id)
  const done = execution.done.catch(() => {})
  cleanups.push(async () => {
    releaseSecond.resolve()
    releaseParent.resolve()
    await done
  })
  await entered.promise
  const runId = s.store.taskSummary(parent.id).activeRunId!
  const token = s.runCredentials.issue(
    {
      taskId: parent.id,
      runId,
      permissions: { provider: 'codex', permission: 'workspace-write' },
      readOnly: false,
      artifacts: false,
      pipelineWatching: false,
      pullRequestWatching: false,
      deviceHub: false,
      memoryScopes: [],
    },
    new AbortController().signal,
  )
  const origin = `http://127.0.0.1:${runtime.port}`
  const post = (path: string, input: object) =>
    fetch(`${origin}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, taskId: parent.id, parentRunId: runId }),
    })

  // Omit both provider and agentId: local child inherits parent harness, model, and reasoning.
  const firstRes = await post('/api/subagents/spawn', {
    key: 'inherit-1',
    name: 'Fast worker',
    prompt: 'Inspect module A',
  })
  expect(firstRes.status).toBe(200)
  const firstChild = (await firstRes.json()) as { id: string }
  const firstAgent = resolveTaskAgent(s.store.taskSummary(firstChild.id), s.store.get().agents)
  expect(firstAgent).toMatchObject({
    provider: 'codex',
    model: 'gpt-5.4-mini',
    reasoning: 'medium',
    permission: 'workspace-write',
  })

  const secondRes = await post('/api/subagents/spawn', {
    key: 'inherit-2',
    name: 'Slow worker',
    prompt: 'Inspect module B',
  })
  expect(secondRes.status).toBe(200)
  const secondChild = (await secondRes.json()) as { id: string }

  // Multi-ID wait with mode="any" wakes immediately as soon as the fast worker completes.
  const anyRes = await post('/api/subagents/wait', {
    ids: [firstChild.id, secondChild.id],
    mode: 'any',
    timeoutMs: 5000,
  })
  expect(anyRes.status).toBe(200)
  const anyPayload = (await anyRes.json()) as {
    mode: string
    completed: boolean
    timedOut: boolean
    children: Array<{ id: string; running: boolean; result?: string }>
  }
  expect(anyPayload.completed).toBe(true)
  expect(anyPayload.timedOut).toBe(false)
  expect(anyPayload.children.some((item) => item.id === firstChild.id && !item.running)).toBe(true)

  // Multi-ID wait rejects unowned child IDs.
  const forged = await post('/api/subagents/wait', {
    ids: [firstChild.id, 'unowned-task-id'],
    mode: 'any',
    timeoutMs: 1000,
  })
  expect(forged.status).toBe(403)

  // Multi-ID wait with mode="all" wakes immediately once the slow worker finishes.
  const allPromise = post('/api/subagents/wait', {
    ids: [firstChild.id, secondChild.id],
    mode: 'all',
    timeoutMs: 5000,
  })
  releaseSecond.resolve()
  const allRes = await allPromise
  expect(allRes.status).toBe(200)
  const allPayload = (await allRes.json()) as {
    completed: boolean
    timedOut: boolean
    children: Array<{ id: string; running: boolean }>
  }
  expect(allPayload.completed).toBe(true)
  expect(allPayload.children.every((item) => !item.running)).toBe(true)
})

it('lets a user spawn a manual subagent directly on an idle thread while enforcing parent permission ceilings', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: owner, port: 0 })
  const s = runtime.services
  cleanups.push(() => runtime.close())
  s.store.update(() => f.workspace)
  const parent = s.tasks.create({
    title: 'Idle parent thread',
    repositoryId: 'repo',
    execution: 'main',
    agentId: '',
    harness: {
      ...defaultTaskHarness('codex'),
      model: 'gpt-5.4-mini',
      permission: 'ask',
    },
    objective: 'Main thread task',
  })
  const childFinished = barrier()
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      run.onText('Manual subagent review done')
      childFinished.resolve()
    },
  })
  const origin = `http://127.0.0.1:${runtime.port}`
  const post = (input: object) =>
    fetch(`${origin}/api/tasks/subagent-spawn`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })

  // Escalating beyond parent permission ceiling (full-access > ask) is rejected or capped to ceiling.
  const spawnRes = await post({
    taskId: parent.id,
    name: 'Code reviewer',
    prompt: 'Review uncommitted changes for regressions',
    permission: 'read-only',
  })
  expect(spawnRes.status).toBe(200)
  const created = (await spawnRes.json()) as { id: string; name: string }
  expect(created.name).toBe('Code reviewer')
  await childFinished.promise
  const childTask = s.store.taskSummary(created.id)
  expect(childTask.delegation?.parentTaskId).toBe(parent.id)
  expect(resolveTaskAgent(childTask, s.store.get().agents)).toMatchObject({
    provider: 'codex',
    model: 'gpt-5.4-mini',
    permission: 'read-only',
  })
})

it('launches local same-repo subagents in isolated Git worktrees without overriding the parent checkout', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const owner = 'isolated-worktree-subagent-owner-token-at-least-32-chars'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: owner, port: 0 })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => f.workspace)
  const parent = s.tasks.create({
    title: 'Parent checkout thread',
    repositoryId: 'repo',
    execution: 'main',
    agentId: '',
    harness: {
      ...defaultTaskHarness('codex'),
      model: 'gpt-5.4',
      permission: 'ask',
    },
    objective: 'Run isolated helper',
  })
  const cwds = new Map<string, string>()
  const done = barrier()
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      if (run.taskId) cwds.set(run.taskId, run.cwd)
      run.onText('Isolated helper done')
      done.resolve()
    },
  })
  const origin = `http://127.0.0.1:${runtime.port}`
  const spawnRes = await fetch(`${origin}/api/tasks/subagent-spawn`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      taskId: parent.id,
      name: 'Isolated helper',
      prompt: 'Edit safely in an isolated worktree',
      execution: 'worktree',
    }),
  })
  expect(spawnRes.status).toBe(200)
  const created = (await spawnRes.json()) as { id: string }
  await done.promise
  const childTask = s.store.taskSummary(created.id)
  expect(childTask.execution).toBe('worktree')
  expect(childTask.delegation?.isolatedWorktree).toBe(true)
  expect(cwds.get(created.id)).toBeTruthy()
  expect(cwds.get(created.id)).not.toBe(f.directory)
})

it('drops parent-only sandboxMode when spawning a different provider and accepts studio thread references', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'cross-provider-subagent-test-owner-token-32-chars',
    port: 0,
  })
  cleanups.push(runtime.close)
  const s = runtime.services
  s.store.update(() => f.workspace)
  const done = deferred<void>()
  const parentStarted = deferred<void>()
  const releaseParent = deferred<void>()
  const codexAdapter: AgentAdapter = {
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      parentStarted.resolve()
      await releaseParent.promise
      run.onText('parent ok')
    },
  }
  const claudeAdapter: AgentAdapter = {
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      run.onText('claude child ok')
      done.resolve()
    },
  }
  vi.spyOn(s.agents, 'get').mockImplementation(async (provider) =>
    provider === 'claude' ? claudeAdapter : codexAdapter,
  )
  const parent = s.tasks.create({
    title: 'Codex sandboxed parent',
    repositoryId: 'repo',
    execution: 'main',
    agentId: '',
    harness: {
      ...defaultTaskHarness('codex'),
      permission: 'workspace-write',
      sandboxMode: 'workspace-write',
    },
    objective: 'Spawn claude reader',
  })
  const parentRun = s.tasks.start(parent.id)
  await parentStarted.promise
  const runId = s.store.taskSummary(parent.id).activeRunId!
  const spawned = s.tasks.subagentSpawn({
    taskId: parent.id,
    parentRunId: runId,
    key: 'claude-reader',
    name: 'Claude reader',
    prompt: 'Inspect safely',
    provider: 'claude',
    permission: 'read-only',
  })
  expect(spawned.id).toBeTruthy()
  await done.promise
  releaseParent.resolve()
  await parentRun.catch(() => {})
  const { matchesTargetedChild, targetedChildId } = await import('./subagent-target.js')
  const watch = { runtimeId: 'remote-mac', threadId: 'child-thread-1' }
  expect(matchesTargetedChild(s.runtimeId, watch, targetedChildId(watch))).toBe(true)
  expect(matchesTargetedChild(s.runtimeId, watch, 'studio:remote-mac:thread:child-thread-1')).toBe(
    true,
  )
  expect(matchesTargetedChild(s.runtimeId, watch, 'studio:other-mac:thread:child-thread-1')).toBe(
    false,
  )
})

it('detaches an owned idle child thread via /api/subagents/detach while blocking running, read-only, and foreign threads', async () => {
  const { runtime, s } = await setup()
  const entered = deferred<void>()
  const releaseParent = deferred<void>()
  const childDone = deferred<void>()
  const adapter: AgentAdapter = {
    probe: async () => ({ available: true, provider: 'codex', detail: 'ok' }),
    run: async (run) => {
      if (run.prompt.includes('Parent task')) {
        entered.resolve()
        await releaseParent.promise
        run.onText('Parent done')
        return
      }
      run.onText('Child done')
      childDone.resolve()
    },
  }
  vi.spyOn(s.agents, 'get').mockResolvedValue(adapter)
  const parent = s.tasks.create({
    title: 'Parent',
    repositoryId: 'repo',
    execution: 'main',
    agentId: '',
    harness: { ...defaultTaskHarness('codex'), permission: 'workspace-write' },
    objective: 'Parent task',
  })
  const foreignParent = s.tasks.create({
    title: 'Foreign parent',
    repositoryId: 'repo',
    execution: 'main',
    agentId: '',
    harness: { ...defaultTaskHarness('codex'), permission: 'workspace-write' },
    objective: 'Other work',
  })
  const foreignChild = s.tasks.create({
    title: 'Foreign child',
    repositoryId: 'repo',
    execution: 'main',
    agentId: '',
    harness: { ...defaultTaskHarness('codex'), permission: 'workspace-write' },
    objective: 'Other child',
  })
  s.store.updateTask(foreignChild.id, (task) => ({
    ...task,
    status: 'done',
    delegation: {
      parentTaskId: foreignParent.id,
      parentRunId: 'run-foreign-1',
      key: 'foreign-1',
      name: 'Foreign',
      createdAt: new Date().toISOString(),
    },
  }))

  const parentRun = s.tasks.start(parent.id)
  await entered.promise
  const runId = s.store.taskSummary(parent.id).activeRunId!
  const issue = (readOnly: boolean) =>
    s.runCredentials.issue(
      {
        taskId: parent.id,
        runId,
        permissions: { provider: 'codex', permission: readOnly ? 'read-only' : 'workspace-write' },
        readOnly,
        artifacts: false,
        pipelineWatching: false,
        pullRequestWatching: false,
        deviceHub: false,
        memoryScopes: [],
      },
      new AbortController().signal,
    )
  const origin = `http://127.0.0.1:${runtime.port}`
  const post = (token: string, path: string, input: object) =>
    fetch(`${origin}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, taskId: parent.id, parentRunId: runId }),
    })

  try {
    const writeToken = issue(false)
    const spawnRes = await post(writeToken, '/api/subagents/spawn', {
      key: 'detachable-worker',
      name: 'Detachable worker',
      prompt: 'Inspect module',
    })
    expect(spawnRes.status).toBe(200)
    const spawned = (await spawnRes.json()) as { id: string }
    await childDone.promise
    await vi.waitFor(() => {
      expect(s.store.taskSummary(spawned.id).activeRunId).toBeUndefined()
    })

    // Foreign child belonging to another parent cannot be detached via subagent_detach.
    const foreignRes = await post(writeToken, '/api/subagents/detach', { id: foreignChild.id })
    expect(foreignRes.status).toBe(403)

    // Read-only caller cannot detach.
    const roRes = await post(issue(true), '/api/subagents/detach', { id: spawned.id })
    expect(roRes.status).toBe(403)

    // Owned idle child detaches cleanly to a normal top-level thread.
    const okRes = await post(issue(false), '/api/subagents/detach', { id: spawned.id })
    expect(okRes.status).toBe(200)
    const body = (await okRes.json()) as { ok: boolean; promotedTaskIds: string[] }
    expect(body).toMatchObject({ ok: true, promotedTaskIds: [spawned.id] })
    const detachedTask = s.store.task(spawned.id)
    expect(detachedTask.delegation).toBeUndefined()
    expect(detachedTask.spawnParent).toBeUndefined()
    expect(detachedTask.coordinationDepth).toBeUndefined()
  } finally {
    releaseParent.resolve()
    await parentRun.catch(() => {})
  }
})

it('returns compact subagent_list defaults, supports include/model pagination, slices subagent_read, compacts repeat wait(any), and omits duplicate native result fields', async () => {
  const source = await setup()
  const releaseB = deferred<void>()
  let callIndex = 0
  source.setChild(async (run) => {
    callIndex += 1
    if (callIndex === 1) {
      run.onText('A'.repeat(1200))
      return
    }
    await releaseB.promise
    run.onText('B-final-answer')
  })

  const aRes = await source.post('spawn', {
    key: 'child-a',
    name: 'Child A',
    prompt: 'P'.repeat(2000),
  })
  expect(aRes.status).toBe(200)
  const childA = (await aRes.json()) as { id: string }

  const bRes = await source.post('spawn', {
    key: 'child-b',
    name: 'Child B',
    prompt: 'Q'.repeat(2000),
  })
  expect(bRes.status).toBe(200)
  const childB = (await bRes.json()) as { id: string }

  // 1. Default subagent_list omits configurations & projects and strips bulky child prompts.
  const compactList = (await (await source.post('list', {})).json()) as Record<string, unknown>
  expect(compactList.configurations).toBeUndefined()
  expect(compactList.projects).toBeUndefined()
  expect(compactList.available).toMatchObject({
    configurationsCount: expect.any(Number),
    projectsCount: expect.any(Number),
  })
  expect(typeof compactList.hint).toBe('string')
  expect(JSON.stringify(compactList.agents)).not.toContain('P'.repeat(500))

  // 2. Explicit include returns configurations & projects with pagination metadata.
  const fullList = (await (
    await source.post('list', {
      include: ['configurations', 'projects'],
      modelsOffset: 0,
      modelsLimit: 2,
    })
  ).json()) as {
    agents?: unknown
    configurations?: Array<{ modelsLimit?: number; modelsOffset?: number }>
    projects?: unknown[]
  }
  expect(fullList.agents).toBeUndefined()
  expect(Array.isArray(fullList.configurations)).toBe(true)
  expect(fullList.configurations?.[0]).toMatchObject({ modelsOffset: 0, modelsLimit: 2 })
  expect(Array.isArray(fullList.projects)).toBe(true)

  // 3. First wait(mode:"any") settles Child A with its full result, then second wait(mode:"any") waits for B
  //    and returns A as compact alreadyRead without duplicating A's 1200-char result.
  const wait1 = (await (
    await source.post('wait', { ids: [childA.id, childB.id], mode: 'any', timeoutMs: 10000 })
  ).json()) as {
    completed: boolean
    newlySettledIds: string[]
    children: Array<{ id: string; result?: string; alreadyRead?: boolean }>
  }
  expect(wait1.completed).toBe(true)
  expect(wait1.newlySettledIds).toEqual([childA.id])
  expect(wait1.children.find((c) => c.id === childA.id)?.result).toBe('A'.repeat(1200))

  const wait2Promise = source.post('wait', {
    ids: [childA.id, childB.id],
    mode: 'any',
    timeoutMs: 10000,
  })
  releaseB.resolve()
  const wait2 = (await (await wait2Promise).json()) as {
    completed: boolean
    newlySettledIds: string[]
    children: Array<{ id: string; result?: string; alreadyRead?: boolean }>
  }
  expect(wait2.completed).toBe(true)
  expect(wait2.newlySettledIds).toEqual([childB.id])
  const wait2A = wait2.children.find((c) => c.id === childA.id)
  expect(wait2A?.alreadyRead).toBe(true)
  expect(wait2A?.result).toBeUndefined()
  expect(wait2.children.find((c) => c.id === childB.id)?.result).toBe('B-final-answer')

  // 4. subagent_read supports offset & maxChars pagination.
  const page1 = (await (
    await source.post('read', { id: childA.id, offset: 0, maxChars: 500 })
  ).json()) as {
    result: string
    resultTotalChars: number
    resultTruncated: boolean
    nextOffset: number
  }
  expect(page1.result).toHaveLength(500)
  expect(page1.resultTotalChars).toBe(1200)
  expect(page1.resultTruncated).toBe(true)
  expect(page1.nextOffset).toBe(500)

  const page2 = (await (
    await source.post('read', { id: childA.id, offset: 500, maxChars: 1000 })
  ).json()) as {
    result: string
    resultTruncated: boolean
  }
  expect(page2.result).toHaveLength(700)
  expect(page2.resultTruncated).toBe(false)

  // 5. Native child result is NOT duplicated inside nested `subagent`.
  const nativeNow = new Date().toISOString()
  source.s.store.updateTask(source.parent.id, (task) => ({
    ...task,
    subagents: [
      ...(task.subagents ?? []),
      {
        id: 'native-1',
        name: 'Native helper',
        provider: 'codex' as const,
        status: 'completed' as const,
        startedAt: nativeNow,
        updatedAt: nativeNow,
        completionId: 'native-result:n1',
        result: 'UNIQUE-NATIVE-OUTPUT',
      },
    ],
  }))
  const nativeRead = (await (await source.post('read', { id: 'native-result:n1' })).json()) as {
    result?: string
    subagent?: { result?: string }
  }
  expect(nativeRead.result).toBe('UNIQUE-NATIVE-OUTPUT')
  expect(nativeRead.subagent?.result).toBeUndefined()
})

it('recovers after malformed paired discovery and sees a newly added target preset immediately', async () => {
  const source = await setup(),
    target = await setup()
  const { peer } = await pair(source, target)
  const original = globalThis.fetch
  const replies = [
    { agents: 'invalid' },
    { agents: [], capabilities: {} },
    { agents: [], capabilities: { targetedSubagents: 1 } },
    { agents: [{ id: 'new-agent', provider: 'claude' }], capabilities: { targetedSubagents: 1 } },
  ]
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (resource, init) => {
    const url = new URL(resource instanceof Request ? resource.url : resource)
    if (
      replies.length &&
      url.href === target.origin + '/api/studio/forward' &&
      typeof init?.body === 'string' &&
      JSON.parse(init.body).part === 'discover'
    ) {
      return Response.json(replies.shift())
    }
    return original(resource, init)
  })
  const input = { ...request, runtimeId: peer.id, agentId: 'new-agent' }
  expect((await source.post('spawn', input)).ok).toBe(false)
  expect((await source.post('spawn', { ...input, key: 'capability' })).status).toBe(409)
  expect((await source.post('spawn', { ...input, key: 'missing' })).status).toBe(404)
  expect((await source.post('spawn', { ...input, key: 'mismatch' })).status).toBe(400)
  expect(replies).toHaveLength(0)
  target.s.store.update((w) => ({
    ...w,
    agents: [
      ...w.agents,
      { ...defaultTaskHarness('codex'), id: 'new-agent', name: 'New', permission: 'ask' },
    ],
  }))
  const response = await source.post('spawn', { ...input, key: 'added' })
  expect(response.status).toBe(200)
  const child = decode(childSchema, await response.json())
  expect(target.s.store.taskSummary(child.threadId).agentId).toBe('new-agent')
})
