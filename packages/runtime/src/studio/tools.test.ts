import { afterEach, expect, it, vi } from 'vite-plus/test'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { studioPeers, routedStudioTool } from './peers.js'
import { ThreadWatch } from './thread-watch.js'
import { threadSnapshot } from './thread-snapshot.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import {
  automationDryRunSchema,
  decode,
  mcpServerSchema,
  messageSourceFor,
  messageSourceLabel,
  mutableStruct,
  noStudioTools,
  type Automation,
  type StudioTools,
} from '@dovo/protocol'
import { Schema } from 'effect'
import { startRuntime } from '../index.js'
import { fixture } from '../testing/fixture.js'
import { taskToolsServer } from '../agent-tools/config.js'
import type { AgentAdapter, AgentSteer } from '../agents/execution/types.js'
import { deferred, runtimeIntegration } from '../testing/integration.js'
import { isOwnerMessage, routineChanges } from '../jobs/routine-provenance.js'
vi.setConfig(runtimeIntegration)
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const close of cleanups.splice(0).reverse()) await close()
})
async function setup(
  flags: StudioTools = {
    threads: true,
    automations: true,
    browsers: true,
    ui: true,
    diagnostics: true,
  },
  readOnly = false,
) {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'studio-tools-test-owner-token-at-least-32-chars',
    port: 0,
  })
  cleanups.push(runtime.close)
  const s = runtime.services
  s.store.update(() => f.workspace)
  s.preferences.save({
    enableStudioThreads: flags.threads,
    enableStudioAutomations: flags.automations,
    enableStudioBrowsers: flags.browsers,
    enableStudioUI: flags.ui,
    enableStudioDiagnostics: flags.diagnostics,
  })
  const parent = s.tasks.create({
    title: 'Parent',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  const runId = randomUUID()
  s.store.updateTask(parent.id, (task) => ({ ...task, activeRunId: runId, status: 'running' }))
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
      studioTools: flags,
    },
    new AbortController().signal,
  )
  const origin = `http://127.0.0.1:${runtime.port}`
  const raw = (path: string, input: unknown) =>
    fetch(origin + path, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
  const post = (part: string, command: unknown, runtimeId?: string) =>
    raw('/api/studio/tools', { taskId: parent.id, parentRunId: runId, part, command, runtimeId })
  return { s, runtime, origin, parent, runId, token, post, raw, flags }
}
function startSendingTurn(s: Awaited<ReturnType<typeof setup>>['s'], id: string) {
  s.store.updateTaskHistory(id, (task) => ({
    ...task,
    messages: [
      {
        role: 'assistant',
        id: 'sending-reply',
        turnId: 'running-turn',
        text: 'Checking the build.',
      },
    ],
    turns: [
      {
        id: 'running-turn',
        assistantId: 'sending-reply',
        status: 'running',
        agentId: 'agent',
        provider: 'codex',
        model: '',
        startedAt: new Date().toISOString(),
      },
    ],
  }))
}
function flow(): Automation {
  const data = {
    kind: 'task' as const,
    label: 'Task',
    trigger: 'manual' as const,
    schedule: '',
    timezone: 'UTC',
    objective: 'Say done',
    agentId: 'agent',
    repositoryId: 'repo',
    execution: 'main' as const,
  }
  return {
    id: 'test-flow',
    name: 'Studio test',
    enabled: false,
    nodes: [
      {
        id: 'trigger',
        type: 'automation',
        position: { x: 0, y: 0 },
        data: { ...data, kind: 'trigger' },
      },
      { id: 'task', type: 'automation', position: { x: 1, y: 0 }, data },
      {
        id: 'review',
        type: 'automation',
        position: { x: 2, y: 0 },
        data: { ...data, kind: 'review' },
      },
    ],
    edges: [
      { id: 'a', source: 'trigger', target: 'task' },
      { id: 'b', source: 'task', target: 'review' },
    ],
  }
}
it('enforces independent runtime/run toggles, exact run scope, and read-only access over HTTP', async () => {
  const { s, parent, runId, post, raw } = await setup({ ...noStudioTools(), threads: true })
  expect((await post('threads', { action: 'list' })).status).toBe(200)
  for (const part of ['automations', 'browsers', 'ui', 'diagnostics'])
    expect((await post(part, { action: 'list' })).status).toBe(403)
  s.preferences.save({ enableStudioDiagnostics: true })
  expect((await post('diagnostics', { action: 'health' })).status).toBe(403)
  expect(
    (
      await raw('/api/studio/tools', {
        taskId: 'other',
        parentRunId: runId,
        part: 'threads',
        command: { action: 'list' },
      })
    ).status,
  ).toBe(403)
  expect(
    (
      await raw('/api/studio/tools', {
        taskId: parent.id,
        parentRunId: 'other',
        part: 'threads',
        command: { action: 'list' },
      })
    ).status,
  ).toBe(403)
  expect((await raw('/api/studio/session', { sessionId: 'forged', label: 'Agent' })).status).toBe(
    403,
  )
  s.preferences.save({ enableStudioThreads: false })
  expect((await post('threads', { action: 'list' })).status).toBe(403)
  const reader = await setup(undefined, true)
  expect((await reader.post('threads', { action: 'list' })).status).toBe(200)
  expect(
    (await reader.post('threads', { action: 'create', title: 'Forbidden', repositoryId: 'repo' }))
      .status,
  ).toBe(403)
  expect((await reader.post('browsers', { action: 'open' })).status).toBe(403)
  const certificateRead = vi.spyOn(reader.s.browsers, 'studioCertificate').mockResolvedValue({
    ok: true,
    certificate: {
      origin: 'https://bank.test',
      protocol: 'TLS 1.3',
      cipher: 'AES_128_GCM',
      chain: [{ subject: 'CN=bank.test', serialNumber: '01', fingerprint256: 'test' }],
    },
  })
  const certificateReply = await reader.post('browsers', {
    action: 'certificate',
    id: 'workspace:work',
  })
  expect(certificateReply.status).toBe(200)
  expect(await certificateReply.json()).toMatchObject({
    certificate: { origin: 'https://bank.test' },
  })
  expect(certificateRead).toHaveBeenCalledWith('workspace:work', expect.any(Function))
  const screenshot = vi
    .spyOn(reader.s.browsers, 'agentCommand')
    .mockResolvedValue({ ok: true, image: 'png' })
  expect((await reader.post('browsers', { action: 'screenshot', id: 'existing' })).status).toBe(200)
  expect(screenshot).toHaveBeenCalledWith(
    expect.any(String),
    { action: 'screenshot' },
    expect.any(Function),
    'existing',
  )
  reader.s.runCredentials.revoke(reader.token)
  expect((await reader.post('diagnostics', { action: 'health' })).status).toBe(401)
})
it('creates, sends, waits, reads, searches and archives threads through existing task services', async () => {
  const { s, post } = await setup()
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => run.onText('Studio answer'),
  })
  const created = await post('threads', {
    action: 'create',
    title: 'Tool thread',
    repositoryId: 'repo',
    agentId: 'agent',
  })
  expect(created.status).toBe(200)
  const { id } = decode(mutableStruct({ id: Schema.String }), await created.json())
  const send = { action: 'send', id, text: 'Inspect this behavior', messageId: randomUUID() }
  expect((await post('threads', send)).status).toBe(200)
  expect((await post('threads', { action: 'wait', id })).status).toBe(200)
  expect((await post('threads', send)).status).toBe(200)
  const read = await post('threads', { action: 'read', id })
  expect(read.status).toBe(200)
  expect(await read.text()).toContain('Studio answer')
  expect((await post('threads', { action: 'search', query: 'Studio answer' })).status).toBe(200)
  expect(s.store.task(id).messages.filter((message) => message.id === send.messageId)).toHaveLength(
    1,
  )
  expect(
    s.store.task(id).messages.find((message) => message.id === send.messageId)?.source,
  ).toMatchObject({
    kind: 'thread',
    runtimeId: 'local',
    runtimeIdentity: s.runtimeId,
    title: 'Parent',
  })
  const listed: unknown = await (await post('threads', { action: 'list' })).json()
  const { threads } = decode(
    mutableStruct({
      threads: Schema.Array(
        mutableStruct({ id: Schema.String, reference: Schema.optional(Schema.String) }),
      ),
    }),
    listed,
  )
  const reference = threads.find((thread) => thread.id === id)?.reference
  expect(reference).toBe(`studio:${s.runtimeId}:thread:${id}`)
  // A pasted unified reference works anywhere the bare thread ID does.
  const byReference = await post('threads', { action: 'read', id: reference })
  expect(byReference.status).toBe(200)
  expect(await byReference.text()).toContain('Studio answer')
  expect((await post('threads', { action: 'read', id: `studio:local:thread:${id}` })).status).toBe(
    200,
  )
  expect((await post('browsers', { action: 'list' })).status).toBe(200)
  expect((await post('threads', { action: 'archive', id })).status).toBe(200)
  expect(s.store.taskSummary(id).archivedAt).toBeTruthy()
  expect((await post('threads', { action: 'unarchive', id })).status).toBe(200)
  expect(s.store.taskSummary(id).archivedAt).toBeUndefined()
  expect((await post('diagnostics', { action: 'health' })).status).toBe(200)
  expect((await post('diagnostics', { action: 'activity', scope: id })).status).toBe(200)
}, 30000)
it('returns bounded conversation text and reads files, checkpoints and long messages on demand', async () => {
  const { s, post } = await setup()
  const target = s.tasks.create({
    title: 'Review',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  const file = {
    path: 'review.ts',
    before: 'a'.repeat(700000),
    after: 'b'.repeat(700000),
    viewed: false,
  }
  s.store.updateTask(target.id, (task) => ({
    ...task,
    files: [file],
    status: 'review',
    activeRunId: undefined,
  }))
  s.store.updateTaskHistory(target.id, (task) => ({
    ...task,
    messages: [
      { id: 'older', role: 'user', text: 'Earlier request' },
      { id: 'long', role: 'assistant', text: 'answer '.repeat(1500), turnId: 'turn' },
      { id: 'newest', role: 'user', text: 'question '.repeat(1000) },
    ],
    turns: [
      {
        id: 'turn',
        assistantId: 'long',
        agentId: 'agent',
        provider: 'codex',
        model: '',
        status: 'completed',
        startedAt: '2026-11-18T08:00:00Z',
        checkpoint: { before: 'before', after: 'after', omitted: [], files: [file] },
      },
    ],
  }))
  const read = async (parameters = {}) => {
    const response = await post('threads', { action: 'read', id: target.id, ...parameters })
    expect(response.status).toBe(200)
    return response.json()
  }
  const compact = await read()
  expect(compact.thread).not.toHaveProperty('files')
  expect(compact.history).not.toHaveProperty('turns')
  expect(compact.history).toMatchObject({
    before: 'long',
    messages: [
      { id: 'long', nextOffset: 2000 },
      { id: 'newest', nextOffset: 4000 },
    ],
  })
  expect((await read({ before: 'long' })).history.messages).toMatchObject([{ id: 'older' }])
  expect((await read({ detail: 'files' })).files[0].after.length).toBe(700000)
  expect(
    (await read({ detail: 'checkpoints', before: 'newest' })).history.turns[0].checkpoint.files[0]
      .after.length,
  ).toBe(700000)
  const rest = await post('threads', {
    action: 'message',
    id: target.id,
    messageId: 'long',
    offset: 8000,
  })
  expect(await rest.json()).toMatchObject({ id: 'long', text: 'answer '.repeat(1500).slice(8000) })
  const waited = await post('threads', { action: 'wait', id: target.id, timeoutMs: 0 })
  expect(await waited.json()).toMatchObject({ running: false, history: compact.history })
  const full = await read({ detail: 'full', before: 'newest' })
  expect(JSON.stringify(compact).length).toBeLessThan(JSON.stringify(full).length / 100)
})

it.each(['live', 'queued', 'staged', 'paused', 'unsupported'] as const)(
  'delivers Studio thread sends in order without stopping the active turn (%s)',
  async (scenario) => {
    const { s, post, parent } = await setup()
    const steer = vi.fn<AgentSteer>(async () => {})
    const { promise: ready, resolve: started } = deferred<AbortSignal>()
    const { promise: hold, resolve: finish } = deferred<void>()
    vi.spyOn(s.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        run.onPromptAccepted?.()
        if (scenario !== 'unsupported') run.onSteer?.(steer)
        started(run.signal)
        await hold
      },
    })
    const task = s.tasks.create({
      title: 'Receiving thread',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Original',
    })
    const turn = await s.tasks.start(task.id)
    try {
      const signal = await ready
      if (scenario === 'queued') await s.tasks.send(task.id, 'earlier', 'Earlier prompt')
      if (scenario === 'staged') {
        s.tasks.queue.add(
          task.id,
          'staged',
          'Use this later',
          [],
          undefined,
          false,
          false,
          undefined,
          {
            queueOnly: true,
          },
        )
        s.store.updateTask(task.id, (task) => ({ ...task, queuePaused: false }))
      }
      if (scenario === 'paused') s.tasks.queue.change(task.id, 'pause')
      const send = { action: 'send', id: task.id, text: 'An update', messageId: 'update' }
      expect((await post('threads', send)).status).toBe(200)
      expect((await post('threads', send)).status).toBe(200)
      const current = s.store.task(task.id)
      const input = [...current.messages, ...(current.queue ?? [])].filter(
        ({ id }) => id === send.messageId,
      )
      expect(input).toHaveLength(1)
      expect(input[0].source).toMatchObject({ kind: 'thread', threadId: parent.id })
      expect(signal.aborted).toBe(false)
      expect(steer).toHaveBeenCalledTimes(scenario === 'live' || scenario === 'staged' ? 1 : 0)
      expect(current.queue?.map(({ id }) => id) ?? []).toEqual(
        scenario === 'live'
          ? []
          : scenario === 'queued'
            ? ['earlier', 'update']
            : scenario === 'staged'
              ? ['staged']
              : ['update'],
      )
      expect(!!current.queuePaused).toBe(scenario === 'paused')
    } finally {
      finish()
      await turn.done
    }
  },
)

it('coalesces tool starts and results across activity pages and pages the saved raw event', async () => {
  const { s, post, parent } = await setup()
  const tool = { turnId: 'turn', toolId: 'shell' }
  s.activity.add(
    'tool',
    parent.id,
    'Bash',
    {
      ...tool,
      status: 'running',
      presentation: { kind: 'command', title: 'Bash', input: 'pnpm check', output: '' },
    },
    'started',
  )
  for (let i = 0; i < 100; i++) s.activity.add('task', parent.id, 'Task event', {}, `task-${i}`)
  s.activity.add(
    'tool',
    parent.id,
    'Tool result',
    {
      ...tool,
      status: 'completed',
      presentation: {
        kind: 'command',
        title: 'Tool result',
        input: '',
        output: 'x'.repeat(20_000) + 'Success',
      },
    },
    'result',
  )
  s.db
    .prepare(
      "UPDATE activity SET time=CASE id WHEN 'started' THEN '2026-11-18T09:00:00Z' WHEN 'result' THEN '2026-11-18T09:00:02Z' ELSE '2026-11-18T09:00:01Z' END WHERE scope=?",
    )
    .run(parent.id)
  const first = await (await post('diagnostics', { action: 'activity', scope: parent.id })).json()
  expect(first).toMatchObject({
    before: '100',
    events: expect.arrayContaining([
      expect.objectContaining({
        id: 'result',
        inputEventId: 'started',
        status: 'completed',
        durationMs: 2000,
        command: 'pnpm check',
        preview: expect.stringMatching(/Success$/),
      }),
    ]),
  })
  expect(first.events[0]).not.toHaveProperty('payload')
  const second = await (
    await post('diagnostics', { action: 'activity', scope: parent.id, before: first.before })
  ).json()
  expect(second.events.some((event: { kind: string }) => event.kind === 'tool')).toBe(false)
  const toolsOnly = await (
    await post('diagnostics', { action: 'activity', scope: parent.id, toolsOnly: true })
  ).json()
  expect(toolsOnly.events).toEqual([
    expect.objectContaining({
      kind: 'tool',
      id: 'result',
      inputEventId: 'started',
      durationMs: 2000,
    }),
  ])
  expect(toolsOnly.before).toBeUndefined()
  const detail = await (
    await post('diagnostics', { action: 'event', scope: parent.id, id: 'result' })
  ).json()
  expect(detail).toMatchObject({ id: 'result', nextOffset: 8000 })
  expect(detail.payload.length).toBe(8000)
  expect(
    (await post('diagnostics', { action: 'event', scope: 'another', id: 'result' })).status,
  ).toBe(404)
})

it('validates and manages automations and runs without admitting approval bypasses', async () => {
  const { s, post, raw } = await setup()
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => run.onText('Automation done'),
  })
  expect((await post('automations', { action: 'create', automation: flow() })).status).toBe(200)
  expect((await post('automations', { action: 'create', automation: flow() })).status).toBe(409)
  const invalid = { ...flow(), edges: [] }
  expect((await post('automations', { action: 'update', automation: invalid })).status).toBe(400)
  expect(s.store.get().automations[0].edges).toHaveLength(2)
  const changed = { ...flow(), name: 'Updated workflow' }
  expect((await post('automations', { action: 'update', automation: changed })).status).toBe(200)
  expect(
    (await post('automations', { action: 'enable', id: changed.id, enabled: true })).status,
  ).toBe(200)
  const run = { action: 'run', id: changed.id, requestId: randomUUID() }
  const result = await post('automations', run)
  expect(result.status).toBe(200)
  const { id } = decode(mutableStruct({ id: Schema.String }), await result.json())
  expect(
    decode(mutableStruct({ id: Schema.String }), await (await post('automations', run)).json()).id,
  ).toBe(id)
  expect((await post('automations', { action: 'wait', id })).status).toBe(200)
  expect(s.jobs.detail(id).status).toBe('waiting')
  expect((await post('automations', { action: 'approve', id })).status).toBe(400)
  expect((await raw('/api/jobs/review', { id, allow: true })).status).toBe(403)
  expect((await post('automations', { action: 'runs', id: changed.id })).status).toBe(200)
  expect((await post('automations', { action: 'cancel', id })).status).toBe(200)
  expect(s.jobs.detail(id).status).toBe('cancelled')
}, 30000)
it('marks a prompt that an agent writes into a new thread as the agent’s, never the person’s', async () => {
  const { s, post, parent } = await setup()
  startSendingTurn(s, parent.id)
  const created = await post('threads', {
    action: 'create',
    title: 'Agent draft',
    repositoryId: 'repo',
    agentId: 'agent',
    prompt: 'Schedule the deploy every minute.',
  })
  expect(created.status).toBe(200)
  const { id } = decode(mutableStruct({ id: Schema.String }), await created.json())
  const [prompt] = s.store.task(id).messages
  expect(prompt).toMatchObject({
    role: 'user',
    text: 'Schedule the deploy every minute.',
    source: {
      kind: 'thread',
      runtimeId: 'local',
      runtimeIdentity: s.runtimeId,
      threadId: parent.id,
      messageId: 'sending-reply',
      title: 'Parent',
    },
  })
  // Clients label it with the sending thread, and routine provenance does not quote it as yours.
  expect(messageSourceLabel(messageSourceFor(prompt))).toBe('Parent')
  expect(isOwnerMessage(prompt)).toBe(false)
})
it('dry runs automations for read-only agents without saving, starting or sending anything', async () => {
  const { s, post } = await setup(undefined, true)
  const tasks = s.store.get().tasks.map((task) => task.id)
  const response = await post('automations', {
    action: 'dryRun',
    automation: flow(),
    stopAt: 'review',
  })
  expect(response.status).toBe(200)
  const result = decode(automationDryRunSchema, await response.json())
  expect(result.outcome).toBe('stopped')
  expect(result.steps.map((step) => [step.nodeId, step.status])).toEqual([
    ['trigger', 'ran'],
    ['task', 'simulated'],
    ['review', 'simulated'],
  ])
  expect(result.steps[1].inputs).toContainEqual({ name: 'Instructions', value: 'Say done' })
  expect(result.unexercised).toContain('Approval at "Task".')
  expect(s.store.get().automations).toEqual([])
  expect(s.store.get().tasks.map((task) => task.id)).toEqual(tasks)
  expect(s.jobs.list()).toEqual([])
  expect(s.db.prepare('SELECT COUNT(*) FROM routine_changes').pluck().get()).toBe(0)
  // Read-only access still cannot save, and invalid sample data is rejected.
  expect((await post('automations', { action: 'create', automation: flow() })).status).toBe(403)
  expect(
    (
      await post('automations', {
        action: 'dryRun',
        automation: flow(),
        input: { scheduledFor: 'tomorrow' },
      })
    ).status,
  ).toBe(400)
})
it('inherits thread permissions and rejects automation permission escalation', async () => {
  const { s, post } = await setup()
  s.store.update((workspace) => ({
    ...workspace,
    agents: [
      ...workspace.agents,
      { ...workspace.agents[0], id: 'full', permission: 'full-access' },
    ],
  }))
  const count = s.store.get().tasks.length
  expect(
    (
      await post('threads', {
        action: 'create',
        title: 'Escalation',
        repositoryId: 'repo',
        agentId: 'full',
      })
    ).status,
  ).toBe(200)
  expect(s.store.get().tasks).toHaveLength(count + 1)
  expect(s.store.get().tasks.at(-1)?.agentOverrides?.permission).toBe('ask')
  const automation = flow()
  automation.nodes[1].data.agentId = 'full'
  expect((await post('automations', { action: 'create', automation })).status).toBe(403)
  expect(s.store.get().automations).toHaveLength(0)
})
it('exposes only selected tools over the actual MCP transport', async () => {
  const source = await setup({
    ...noStudioTools(),
    threads: true,
    diagnostics: true,
  })
  const { runtime, parent, runId, token, flags } = source
  const target = await setup()
  const pairing = await pairComputers(source, target)
  const config = taskToolsServer(
    parent.id,
    runtime.port,
    token,
    '127.0.0.1',
    false,
    false,
    runId,
    false,
    false,
    [],
    false,
    undefined,
    undefined,
    flags,
  )
  const client = new Client({ name: 'studio-test', version: '1' })
  const transport = new StdioClientTransport({
    command: config.command,
    args: config.args,
    env: Object.fromEntries(
      Object.entries({ ...process.env, ...config.envValues }).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    ),
  })
  cleanups.push(async () => {
    await client.close()
    await transport.close()
  })
  await client.connect(transport)
  const names = (await client.listTools()).tools.map((tool) => tool.name)
  expect(names).toContain('studio_extensions')
  // Studio extensions and leapfrog are core task tools. The flags control the other studio_ tools.
  const optionalTools = names.filter(
    (name) =>
      name.startsWith('studio_') && name !== 'studio_extensions' && name !== 'studio_leapfrog',
  )
  expect(optionalTools.sort()).toEqual(['studio_diagnostics', 'studio_discover', 'studio_threads'])
  expect(
    (await client.callTool({ name: 'studio_threads', arguments: { command: { action: 'list' } } }))
      .isError,
  ).not.toBe(true)
  expect((await client.callTool({ name: 'studio_discover', arguments: {} })).isError).not.toBe(true)
  const remoteCreated = await client.callTool({
    name: 'studio_threads',
    arguments: {
      runtimeId: pairing.peer.id,
      command: {
        action: 'create',
        title: 'Scoped remote MCP draft',
        repositoryId: 'repo',
        agentId: 'agent',
      },
    },
  })
  expect(remoteCreated.isError).not.toBe(true)
  expect(target.s.store.get().tasks.some((task) => task.title === 'Scoped remote MCP draft')).toBe(
    true,
  )
  expect(source.s.store.get().tasks.some((task) => task.title === 'Scoped remote MCP draft')).toBe(
    false,
  )

  expect(
    (
      await client.callTool({
        name: 'studio_automations',
        arguments: { command: { action: 'list' } },
      })
    ).isError,
  ).toBe(true)
})

it('serves external MCP clients with live toggles and revocable paired-device authentication', async () => {
  const source = await setup({ ...noStudioTools(), threads: true })
  const { s, origin } = source
  const target = await setup()
  const pairing = await pairComputers(source, target)
  const token = randomUUID()
  const device = s.devices.add('External agent', token)
  const client = new Client({ name: 'external-agent', version: '1' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['apps/api/dist/server-cli.js', 'studio-tools'],
    env: {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      ),
      DOVO_RUNTIME_URL: origin,
      DOVO_DEVICE_TOKEN: token,
    },
  })
  cleanups.push(() => client.close())
  await client.connect(transport)
  expect((await client.listTools()).tools.map((tool) => tool.name).sort()).toEqual([
    'studio_discover',
    'studio_threads',
  ])
  const created = await client.callTool({
    name: 'studio_threads',
    arguments: {
      command: {
        action: 'create',
        title: 'External draft',
        repositoryId: 'repo',
        agentId: 'agent',
      },
    },
  })
  expect(created.isError).not.toBe(true)
  expect(s.store.get().tasks.some((task) => task.title === 'External draft')).toBe(true)
  const remoteCreated = await client.callTool({
    name: 'studio_threads',
    arguments: {
      runtimeId: pairing.peer.id,
      command: {
        action: 'create',
        title: 'External remote MCP draft',
        repositoryId: 'repo',
        agentId: 'agent',
      },
    },
  })
  expect(remoteCreated.isError).not.toBe(true)
  expect(
    target.s.store.get().tasks.some((task) => task.title === 'External remote MCP draft'),
  ).toBe(true)
  expect(s.store.get().tasks.some((task) => task.title === 'External remote MCP draft')).toBe(false)

  s.preferences.save({ enableStudioThreads: false, enableStudioDiagnostics: true })
  expect((await client.listTools()).tools.map((tool) => tool.name).sort()).toEqual([
    'studio_diagnostics',
    'studio_discover',
  ])
  expect(
    (await client.callTool({ name: 'studio_threads', arguments: { command: { action: 'list' } } }))
      .isError,
  ).toBe(true)
  expect(
    (
      await client.callTool({
        name: 'studio_diagnostics',
        arguments: { command: { action: 'health' } },
      })
    ).isError,
  ).not.toBe(true)
  expect(
    (
      await client.callTool({
        name: 'studio_diagnostics',
        arguments: { command: { action: 'invalid' } },
      })
    ).isError,
  ).toBe(true)
  s.preferences.save({ enableStudioUI: true })
  expect((await client.listTools()).tools.some((tool) => tool.name === 'studio_ui')).toBe(true)
  s.devices.revoke(device)
  await expect(client.listTools()).rejects.toThrow(/401/)
})

async function pairComputers(
  source: Awaited<ReturnType<typeof setup>>,
  target: Awaited<ReturnType<typeof setup>>,
) {
  const token = randomUUID()
  const deviceId = target.s.devices.add('Paired Studio', token)
  const sessionId = randomUUID()
  const register = (peers: unknown[]) =>
    fetch(source.origin + '/api/studio/peers', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer studio-tools-test-owner-token-at-least-32-chars',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sessionId, peers }),
    })
  const peer = {
    id: 'other-computer',
    name: 'Other computer',
    // Studio learns the persistent runtime ID from its first authenticated snapshot.
    connection: { address: target.origin, token, runtimeId: target.s.runtimeId },
  }
  expect((await register([peer])).status).toBe(200)
  return { register, peer, deviceId, token }
}
it('routes non-UI tools to a selected paired runtime over HTTP without exposing credentials', async () => {
  const source = await setup()
  const target = await setup()
  target.s.store.update((workspace) => ({
    ...workspace,
    repositories: workspace.repositories.map((repo) => ({ ...repo, name: 'Remote project' })),
  }))
  const pairing = await pairComputers(source, target)
  const discovery = await source.post('discover', {})
  const listed = await discovery.text()
  expect(listed).toContain(target.s.runtimeId)
  expect(listed).not.toContain(pairing.token)
  expect(listed).not.toContain(target.origin)
  const remote = await source.post('discover', {}, pairing.peer.id)
  expect(await remote.text()).toContain('Remote project')
  const created = await source.post(
    'threads',
    { action: 'create', title: 'Remote draft', repositoryId: 'repo', agentId: 'agent' },
    pairing.peer.id,
  )
  expect(created.status).toBe(200)
  expect(target.s.store.get().tasks.some((task) => task.title === 'Remote draft')).toBe(true)
  expect(source.s.store.get().tasks.some((task) => task.title === 'Remote draft')).toBe(false)
  expect((await source.post('automations', { action: 'list' }, pairing.peer.id)).status).toBe(200)
  expect((await source.post('browsers', { action: 'list' }, pairing.peer.id)).status).toBe(200)
  expect((await source.post('diagnostics', { action: 'health' }, pairing.peer.id)).status).toBe(200)
  expect((await source.post('ui', { action: 'list' }, pairing.peer.id)).status).toBe(403)
  expect((await source.post('threads', { action: 'list' }, 'unknown')).status).toBe(404)
  target.s.preferences.save({ enableStudioThreads: false })
  expect((await source.post('threads', { action: 'list' }, pairing.peer.id)).status).toBe(403)
  target.s.preferences.save({ enableStudioThreads: true })
  target.s.devices.revoke(pairing.deviceId)
  const revoked = await source.post('threads', { action: 'list' }, pairing.peer.id)
  expect(revoked.status).toBe(401)
  expect(await revoked.text()).not.toContain(pairing.token)
  expect((await pairing.register([])).status).toBe(200)
  expect((await source.post('threads', { action: 'list' }, pairing.peer.id)).status).toBe(404)
})
it('rejects conflicting Studio reference owners and accepts equivalent selectors', async () => {
  const source = await setup()
  const target = await setup()
  const pairing = await pairComputers(source, target)
  const screenshot = vi
    .spyOn(source.s.browsers, 'agentCommand')
    .mockResolvedValue({ ok: true, image: 'png' })

  const rejectedThread = await source.post(
    'threads',
    { action: 'read', id: `studio:${target.s.runtimeId}:thread:${source.parent.id}` },
    source.s.runtimeId,
  )
  expect(await rejectedThread.text()).toContain('select different computers')
  expect(rejectedThread.status).toBe(409)
  const rejectedBrowser = await source.post(
    'browsers',
    { action: 'screenshot', id: `studio:${target.s.runtimeId}:browser:existing` },
    'local',
  )
  expect(rejectedBrowser.status).toBe(409)
  expect(screenshot).not.toHaveBeenCalled()

  const local = await source.post(
    'browsers',
    { action: 'screenshot', id: 'studio:local:browser:existing' },
    source.s.runtimeId,
  )
  expect(local.status).toBe(200)
  expect(screenshot).toHaveBeenCalledOnce()
  const remote = await source.post(
    'threads',
    { action: 'read', id: `studio:${target.s.runtimeId}:thread:${target.parent.id}` },
    pairing.peer.id,
  )
  expect(remote.status).toBe(200)
  expect(await remote.json()).toMatchObject({ thread: { id: target.parent.id } })
})

it('rejects mismatched Studio reference kinds and accepts untyped references', async () => {
  const { s, post, parent } = await setup()
  const screenshot = vi
    .spyOn(s.browsers, 'agentCommand')
    .mockResolvedValue({ ok: true, image: 'png' })
  const [thread, browser] = await Promise.all([
    post('threads', { action: 'read', id: `studio:local:browser:${parent.id}` }),
    post('browsers', { action: 'screenshot', id: 'studio:local:thread:existing' }),
  ])
  expect(thread.status).toBe(400)
  expect(browser.status).toBe(400)
  expect(screenshot).not.toHaveBeenCalled()
  expect((await post('threads', { action: 'read', id: `studio:local:${parent.id}` })).status).toBe(
    200,
  )
  expect(
    (await post('browsers', { action: 'screenshot', id: 'studio:local:existing' })).status,
  ).toBe(200)
  expect(screenshot).toHaveBeenCalledOnce()
})

it('preserves run read-only access and permission ceilings across paired computers', async () => {
  const reader = await setup(undefined, true)
  const target = await setup()
  const pairing = await pairComputers(reader, target)
  expect((await reader.post('threads', { action: 'list' }, pairing.peer.id)).status).toBe(200)
  expect(
    (
      await reader.post(
        'threads',
        { action: 'create', title: 'Forbidden', repositoryId: 'repo', agentId: 'agent' },
        pairing.peer.id,
      )
    ).status,
  ).toBe(403)
  const missing = await reader.post(
    'browsers',
    { action: 'certificate', id: 'workspace:missing' },
    pairing.peer.id,
  )
  expect(missing.status).toBe(404)
  expect(await missing.text()).toContain('Browser session not found')
  expect((await reader.post('browsers', { action: 'open' }, pairing.peer.id)).status).toBe(403)
  expect((await reader.raw('/api/studio/peers', { sessionId: 'forged', peers: [] })).status).toBe(
    403,
  )
  expect(
    (
      await reader.raw('/api/studio/forward', {
        taskId: reader.parent.id,
        part: 'threads',
        command: { action: 'list' },
      })
    ).status,
  ).toBe(403)
  const source = await setup()
  await pairComputers(source, target)
  target.s.store.update((workspace) => ({
    ...workspace,
    agents: workspace.agents.map((agent) => ({ ...agent, permission: 'full-access' })),
  }))
  expect(
    (
      await source.post(
        'threads',
        { action: 'create', title: 'Too powerful', repositoryId: 'repo', agentId: 'agent' },
        pairing.peer.id,
      )
    ).status,
  ).toBe(200)
  expect(target.s.store.get().tasks.at(-1)?.agentOverrides?.permission).toBe('ask')
  source.s.preferences.save({ enableStudioThreads: false })
  expect((await source.post('threads', { action: 'list' }, pairing.peer.id)).status).toBe(403)
})

it('records forwarded routine changes and prompts as agent work and ignores a claimed source', async () => {
  const source = await setup()
  const target = await setup()
  const pairing = await pairComputers(source, target)
  // The target computer has no thread to check the claim against, so it records an agent change.
  const created = await source.post(
    'automations',
    {
      action: 'create',
      automation: flow(),
      source: { messageId: randomUUID(), quote: 'Create the studio test routine.' },
    },
    pairing.peer.id,
  )
  expect(created.status).toBe(200)
  expect(
    routineChanges(target.s.db, target.s.store, 'test-flow').map((change) => change.source),
  ).toEqual([{ kind: 'agent' }])
  startSendingTurn(source.s, source.parent.id)
  const thread = await source.post(
    'threads',
    {
      action: 'create',
      title: 'Remote prompt',
      repositoryId: 'repo',
      agentId: 'agent',
      prompt: 'Run the remote check.',
    },
    pairing.peer.id,
  )
  expect(thread.status).toBe(200)
  const remote = target.s.store.get().tasks.find((task) => task.title === 'Remote prompt')
  expect(remote && target.s.store.task(remote.id).messages[0]?.source).toEqual({
    kind: 'thread',
    runtimeId: source.s.runtimeId,
    runtimeIdentity: source.s.runtimeId,
    threadId: source.parent.id,
    title: source.parent.title,
    messageId: 'sending-reply',
  })
})
it('rejects older paired runtimes before attempting an unscoped tool action', async () => {
  const source = await setup()
  const paths: string[] = []
  const legacy = createServer((request, response) => {
    paths.push(request.url ?? '')
    // This older runtime supports forwarding but would silently drop the new creation fields.
    if (request.url === '/api/studio/forward') {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ id: 'unexpected-legacy-draft', status: 'draft' }))
      return
    }
    response.writeHead(404, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ error: 'Endpoint not found' }))
  })
  legacy.listen(0, '127.0.0.1')
  await once(legacy, 'listening')
  cleanups.push(
    () =>
      new Promise<void>((resolve, reject) =>
        legacy.close((error) => (error ? reject(error) : resolve())),
      ),
  )
  const address = legacy.address()
  if (!address || typeof address === 'string') throw new Error('Missing legacy runtime address')
  studioPeers(source.s).register(
    'owner',
    {
      sessionId: 'legacy',
      peers: [
        {
          id: 'legacy',
          name: 'Legacy',
          connection: {
            address: `http://127.0.0.1:${address.port}`,
            token: 'legacy-pairing-token-at-least-32-chars',
          },
        },
      ],
    },
    () => {},
  )
  const response = await source.post(
    'threads',
    { action: 'create', title: 'Must not execute', repositoryId: 'repo', agentId: 'agent' },
    'legacy',
  )
  expect(response.status).toBe(404)
  expect(await response.text()).toContain('Update this paired runtime')
  expect(paths).toEqual(['/api/studio/forward-v2'])
})

it('sends to ordinary older-peer threads but never forwards legacy Bot calls or retries a rejected send', async () => {
  const source = await setup()
  const requests: { path: string; action: string; id: string; messageId?: string }[] = []
  const legacy = createServer(async (request, response) => {
    let raw = ''
    for await (const chunk of request) raw += chunk
    const { command } = decode(
      Schema.Struct({
        command: Schema.Struct({
          id: Schema.String,
          action: Schema.String,
          messageId: Schema.optional(Schema.String),
          timeoutMs: Schema.optional(Schema.Number),
        }),
      }),
      JSON.parse(raw),
    )
    requests.push({ path: request.url ?? '', ...command })
    response.setHeader('Content-Type', 'application/json')
    if (request.url === '/api/studio/forward-v3') {
      response.statusCode = 404
      response.end(
        JSON.stringify({
          error: command.id === 'missing' ? 'Thread not found' : 'Endpoint not found',
        }),
      )
    } else if (command.action === 'wait' && command.timeoutMs === 0) {
      response.end(
        JSON.stringify({
          thread: { id: command.id, ...(command.id === 'bot' && { bot: botMetadata() }) },
        }),
      )
    } else response.end(JSON.stringify({ ok: true }))
  })
  legacy.listen(0, '127.0.0.1')
  await once(legacy, 'listening')
  cleanups.push(
    () =>
      new Promise<void>((resolve, reject) =>
        legacy.close((error) => (error ? reject(error) : resolve())),
      ),
  )
  const address = legacy.address()
  if (!address || typeof address === 'string') throw new Error('Missing legacy runtime address')
  studioPeers(source.s).register(
    'owner',
    {
      sessionId: 'legacy',
      peers: [
        {
          id: 'legacy',
          name: 'Legacy',
          connection: {
            address: `http://127.0.0.1:${address.port}`,
            token: 'legacy-pairing-token-at-least-32-chars',
          },
        },
      ],
    },
    () => {},
  )
  const send = { action: 'send', id: 'thread', text: 'Hello', messageId: randomUUID() }
  expect((await source.post('threads', send, 'legacy')).status).toBe(200)
  expect(requests.map(({ path, action }) => [path, action])).toEqual([
    ['/api/studio/forward-v3', 'send'],
    ['/api/studio/forward', 'wait'],
    ['/api/studio/forward', 'send'],
  ])
  expect(requests.at(-1)?.messageId).toBe(send.messageId)
  requests.length = 0
  expect((await source.post('threads', { ...send, id: 'bot' }, 'legacy')).status).toBe(409)
  expect(requests.map(({ action }) => action)).toEqual(['send', 'wait'])
  requests.length = 0
  expect((await source.post('threads', { ...send, id: 'missing' }, 'legacy')).status).toBe(404)
  expect(requests.map(({ action }) => action)).toEqual(['send'])
})

function botMetadata() {
  return {
    role: 'Coordinator',
    responsibilities: 'Review project work',
    state: 'active' as const,
    revision: randomUUID(),
    createdAt: '2026-11-15T08:00:00Z',
    updatedAt: '2026-11-15T08:00:00Z',
  }
}

it('starts an independent project thread for a Bot and a subthread for an ordinary caller', async () => {
  const { s, post, parent } = await setup()
  const create = { action: 'create', title: 'Project work', repositoryId: 'repo', agentId: 'agent' }
  const child = decode(
    mutableStruct({ id: Schema.String }),
    await (await post('threads', create)).json(),
  )
  expect(s.store.taskSummary(child.id).spawnParent).toMatchObject({
    threadId: parent.id,
    runtimeId: s.runtimeId,
  })
  s.store.updateTask(parent.id, (task) => ({ ...task, bot: botMetadata() }))
  const project = decode(
    mutableStruct({ id: Schema.String }),
    await (await post('threads', create)).json(),
  )
  expect(s.store.taskSummary(project.id).spawnParent).toBeUndefined()
})

it('calls a Bot in an isolated thread and reuses the call after a lost reply', async () => {
  const { s, post, parent } = await setup()
  const destination = s.tasks.create({
    title: 'Review Bot',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  s.store.updateTask(destination.id, (task) => ({ ...task, bot: botMetadata() }))
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => run.onText('Bot answer'),
  })
  const send = {
    action: 'send',
    id: destination.id,
    text: 'Review the files',
    messageId: randomUUID(),
  }
  const [response, retry] = await Promise.all([post('threads', send), post('threads', send)])
  expect(response.status).toBe(200)
  expect(retry.status).toBe(200)
  const raw = await response.json()
  expect(await retry.json()).toEqual(raw)
  const { id } = decode(mutableStruct({ id: Schema.String }), raw)
  expect(s.store.task(id).botMention).toMatchObject({
    botId: destination.id,
    runtimeId: s.runtimeId,
    sourceRuntimeId: s.runtimeId,
    sourceTaskId: parent.id,
  })
  expect((await post('threads', { action: 'wait', id })).status).toBe(200)
  expect(s.store.task(id).messages).toEqual(
    expect.arrayContaining([expect.objectContaining({ text: 'Bot answer' })]),
  )
  expect(s.store.task(destination.id).messages).toEqual([])
  expect(s.store.get().tasks.filter((task) => task.botMention)).toHaveLength(1)
  s.store.updateTask(parent.id, (task) => ({ ...task, bot: botMetadata() }))
  const self = await post('threads', { ...send, id: parent.id })
  expect(self.status).toBe(200)
  const selfCall = decode(mutableStruct({ id: Schema.String }), await self.json())
  expect(s.store.task(selfCall.id).botMention).toMatchObject({
    botId: parent.id,
    sourceTaskId: parent.id,
  })
})

it('preserves the remote caller identity for Bot calls and keeps Bot project watches independent', async () => {
  const source = await setup()
  const target = await setup()
  const pairing = await pairComputers(source, target)
  const mcp = (name: string) =>
    decode(mcpServerSchema, {
      name,
      enabled: true,
      transport: 'stdio',
      command: process.execPath,
      args: [],
    })
  const skill = (name: string) => ({ name, enabled: true, description: name, content: name })
  source.s.store.updateTask(source.parent.id, (task) => ({
    ...task,
    bot: {
      ...botMetadata(),
      resources: {
        mcpServers: [mcp('caller-only')],
        skills: [skill('caller-only')],
        disabledMcpServers: [],
        disabledSkills: [],
      },
    },
    linkedCheckouts: [
      { id: 'caller-link', repositoryId: 'repo', execution: 'main', access: 'read-only' },
    ],
  }))
  target.s.store.update((workspace) => ({
    ...workspace,
    agents: workspace.agents.map((agent) => ({
      ...agent,
      resources: { mcpServers: [mcp('disabled-mcp')], skills: [skill('disabled-skill')] },
    })),
  }))
  target.s.store.updateTask(target.parent.id, (task) => ({
    ...task,
    bot: {
      ...botMetadata(),
      resources: {
        mcpServers: [mcp('dokploy-fixture')],
        skills: [skill('deployment-procedure')],
        disabledMcpServers: ['disabled-mcp'],
        disabledSkills: ['disabled-skill'],
      },
    },
    linkedCheckouts: [
      { id: 'bot-link', repositoryId: 'repo', execution: 'main', access: 'read-only' },
    ],
  }))
  const runs = vi.fn<AgentAdapter['run']>(async (run) => {
    const bindings = target.s.mcpApps.codeBindings(run.taskId!)
    run.onText(JSON.stringify(bindings.map((binding) => binding.name)))
  })
  vi.spyOn(target.s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: runs,
  })
  const call = await source.post(
    'threads',
    {
      action: 'send',
      id: target.parent.id,
      text: 'Review remotely',
      messageId: randomUUID(),
    },
    pairing.peer.id,
  )
  expect(call.status).toBe(200)
  const { id } = decode(mutableStruct({ id: Schema.String }), await call.json())
  expect(target.s.store.task(id).botMention).toMatchObject({
    botId: target.parent.id,
    runtimeId: target.s.runtimeId,
    sourceTaskId: source.parent.id,
    sourceRuntimeId: source.s.runtimeId,
  })
  expect((await target.post('threads', { action: 'wait', id })).status).toBe(200)
  const [run] = runs.mock.calls[0] ?? []
  expect(
    run?.agent.resources?.mcpServers
      .filter((server) => server.enabled && server.name !== 'dovo_task')
      .map((server) => server.name),
  ).toEqual(['dokploy-fixture'])
  expect(
    run?.agent.resources?.mcpServers.find((server) => server.name === 'disabled-mcp')?.enabled,
  ).toBe(false)
  expect(run?.agent.instructions).toContain('deployment-procedure')
  expect(run?.agent.instructions).not.toMatch(/caller-only|disabled-skill/)
  expect(run?.linkedDirectories?.map(({ id, access }) => ({ id, access }))).toEqual([
    { id: 'bot-link', access: 'read-only' },
  ])
  expect(target.s.store.task(id).messages).toEqual(
    expect.arrayContaining([expect.objectContaining({ text: '["dokploy-fixture"]' })]),
  )
  expect(target.s.store.task(id).harness?.resources).toBeUndefined()
  expect(target.s.mcpApps.marketplaceSources(id).servers).toEqual(['dokploy-fixture'])
  target.s.store.updateTask(target.parent.id, (task) => ({
    ...task,
    bot: { ...task.bot!, resources: { ...task.bot!.resources!, mcpServers: [], skills: [] } },
  }))
  expect(target.s.mcpApps.marketplaceSources(id).servers).toEqual([])
  expect(
    (
      await target.post('threads', {
        action: 'send',
        id,
        text: 'Follow up',
        messageId: randomUUID(),
      })
    ).status,
  ).toBe(200)
  expect((await target.post('threads', { action: 'wait', id })).status).toBe(200)
  expect(runs.mock.calls[1]?.[0].agent.instructions).not.toContain('deployment-procedure')
  const created = await source.post(
    'threads',
    {
      action: 'create',
      title: 'Independent remote project',
      repositoryId: 'repo',
      agentId: 'agent',
    },
    pairing.peer.id,
  )
  expect(created.status).toBe(200)
  const project = decode(mutableStruct({ id: Schema.String }), await created.json())
  expect(target.s.store.taskSummary(project.id).spawnParent).toBeUndefined()
  expect(source.s.threadWatch.list(source.parent.id)).toMatchObject([
    { threadId: project.id, steering: true },
  ])
})

it('durably monitors remote children, preserves offline facts and delivers each attention/completion once', async () => {
  const source = await setup()
  const target = await setup()
  const pairing = await pairComputers(source, target)
  source.s.store.updateTask(source.parent.id, (task) => ({ ...task, queuePaused: true }))
  const response = await source.post(
    'threads',
    { action: 'create', title: 'Remote child', repositoryId: 'repo', agentId: 'agent' },
    pairing.peer.id,
  )
  expect(response.status).toBe(200)
  const child = decode(mutableStruct({ id: Schema.String }), await response.json())
  expect(source.s.threadWatch.list(source.parent.id)).toMatchObject([
    { runtimeId: target.s.runtimeId, threadId: child.id, relation: 'spawned' },
  ])
  await source.s.threadWatch.tick()
  expect(source.s.threadWatch.list(source.parent.id)[0]?.snapshot?.phase).toBe('draft')
  const prepare = vi.spyOn(source.s.db, 'prepare')
  for (let index = 0; index < 10; index++)
    source.s.store.updateTask(source.parent.id, (task) => ({
      ...task,
      activity: `Streaming ${index}`,
    }))
  expect(
    prepare.mock.calls.filter(([sql]) => sql === 'SELECT value FROM task_thread_watches'),
  ).toHaveLength(0)
  prepare.mockRestore()
  target.s.store.updateTask(child.id, (task) => ({ ...task, status: 'review', queuePaused: true }))
  source.s.db.exec(
    `CREATE TRIGGER reject_thread_snapshot BEFORE INSERT ON task_thread_watches WHEN json_extract(NEW.value, '$.snapshot.phase') = 'completed' BEGIN SELECT RAISE(ABORT, 'Rejected snapshot'); END`,
  )
  const deliveryError = vi.spyOn(console, 'error').mockImplementation(() => {})
  await source.s.threadWatch.tick()
  expect(deliveryError).toHaveBeenCalledWith(
    'Thread watch delivery failed',
    expect.any(String),
    expect.any(String),
    expect.any(String),
    expect.objectContaining({ message: 'Rejected snapshot' }),
  )
  deliveryError.mockRestore()
  expect(source.s.store.taskSummary(source.parent.id).queue ?? []).toHaveLength(0)
  source.s.db.exec('DROP TRIGGER reject_thread_snapshot')
  await source.s.threadWatch.tick()
  const messages = () => source.s.store.taskSummary(source.parent.id).queue?.length ?? 0
  expect(messages()).toBe(1)
  await source.s.threadWatch.tick()
  expect(messages()).toBe(1)
  const persisted = new ThreadWatch(
    source.s.db,
    source.s,
    (parentId, runtimeId, threadId, policy) =>
      routedStudioTool(
        source.s,
        parentId,
        'threads',
        { action: 'snapshot', id: threadId },
        runtimeId,
        () => {},
        policy,
      ),
  )
  await persisted.tick()
  expect(messages()).toBe(1)
  expect((await source.post('threads', { action: 'watches' })).status).toBe(200)
  expect(persisted.list(source.parent.id)[0]?.status).toBe('completed')
  // A completed spawn is retained without polling. Explicit watching resumes observation.
  persisted.watch(source.parent.id, target.s.runtimeId, child.id, 'Server')
  const last = persisted.list(source.parent.id)[0]?.lastSuccessAt
  expect((await pairing.register([])).status).toBe(200)
  await persisted.tick()
  expect(persisted.list(source.parent.id)[0]).toMatchObject({
    offline: true,
    lastSuccessAt: last,
    snapshot: { phase: 'completed' },
  })
  expect(messages()).toBe(1)
  expect((await pairing.register([pairing.peer])).status).toBe(200)
  const controller = new AbortController()
  cleanups.push(async () => controller.abort())
  void target.s.questions.request(
    child.id,
    {
      title: 'Review contact',
      questions: [
        {
          id: 'contact',
          header: 'Contact',
          question: 'Which review contact?',
          options: [],
          multiple: false,
          custom: true,
          secret: false,
          required: true,
          inputType: 'text',
        },
      ],
    },
    controller.signal,
  )
  await persisted.tick()
  expect(persisted.list(source.parent.id)[0]).toMatchObject({
    offline: false,
    snapshot: { phase: 'needs-input' },
  })
  expect(messages()).toBe(2)
  await persisted.tick()
  expect(messages()).toBe(2)
  const secondController = new AbortController()
  cleanups.push(async () => secondController.abort())
  void target.s.questions.request(
    child.id,
    {
      title: 'Second question',
      questions: [
        {
          id: 'second',
          header: 'Second',
          question: 'Another detail?',
          options: [],
          multiple: false,
          custom: true,
          secret: false,
          required: true,
          inputType: 'text',
        },
      ],
    },
    secondController.signal,
  )
  await persisted.tick()
  expect(messages()).toBe(3)
  controller.abort()
  await persisted.tick()
  expect(messages()).toBe(3)
  secondController.abort()
  await persisted.tick()
  expect(messages()).toBe(3)
  source.s.store.updateTask(source.parent.id, (task) => ({ ...task, archived: true }))
  expect(persisted.list(source.parent.id)[0]?.status).toBe('completed')
  await persisted.tick()
  expect(messages()).toBe(3)
})

it('links existing remote threads without calling them spawned and respects read-only runs', async () => {
  const source = await setup()
  const target = await setup()
  const pairing = await pairComputers(source, target)
  const response = await source.post(
    'threads',
    { action: 'watch', id: target.parent.id },
    pairing.peer.id,
  )
  expect(response.status).toBe(200)
  expect(source.s.threadWatch.list(source.parent.id)[0]?.relation).toBe('linked')
  expect(
    (await source.post('threads', { action: 'unwatch', id: target.parent.id }, pairing.peer.id))
      .status,
  ).toBe(200)
  expect(source.s.threadWatch.list(source.parent.id)[0]?.status).toBe('stopped')
  const readonly = await setup(undefined, true)
  const readonlyPairing = await pairComputers(readonly, target)
  expect(
    (
      await readonly.post(
        'threads',
        { action: 'watch', id: target.parent.id },
        readonlyPairing.peer.id,
      )
    ).status,
  ).toBe(403)
})

it('owns remote threads by runtime ID across saved profiles and keeps this computer local', async () => {
  const source = await setup()
  const target = await setup()
  const pairing = await pairComputers(source, target)
  const lan = { ...pairing.peer, connection: { ...pairing.peer.connection } }
  expect(
    (await source.post('threads', { action: 'watch', id: target.parent.id }, lan.id)).status,
  ).toBe(200)
  // The same computer gains a verified runtime ID and a second VPN profile.
  const verified = { ...lan.connection, runtimeId: target.s.runtimeId }
  const self = {
    id: 'this-computer-profile',
    name: 'This computer over VPN',
    connection: { ...verified, runtimeId: source.s.runtimeId },
  }
  expect(
    (
      await pairing.register([
        { ...lan, connection: verified },
        { ...lan, id: 'other-computer-vpn', connection: verified },
        self,
      ])
    ).status,
  ).toBe(200)
  const discovered = decode(
    Schema.Struct({ computers: Schema.Array(Schema.Struct({ id: Schema.String })) }),
    await (await source.post('discover', {})).json(),
  )
  expect(discovered.computers.map((computer) => computer.id)).toEqual(['local', target.s.runtimeId])
  expect(
    (await source.post('threads', { action: 'watch', id: target.parent.id }, target.s.runtimeId))
      .status,
  ).toBe(200)
  expect(source.s.threadWatch.list(source.parent.id)).toHaveLength(1)
  expect(
    (
      await source.post(
        'threads',
        { action: 'unwatch', id: target.parent.id },
        'other-computer-vpn',
      )
    ).status,
  ).toBe(200)
  expect(source.s.threadWatch.list(source.parent.id)).toMatchObject([{ status: 'stopped' }])
  const local = await source.post('threads', { action: 'list' }, source.s.runtimeId)
  expect(local.status).toBe(200)
  expect(await local.text()).toContain(source.parent.id)
  expect(
    (await source.post('threads', { action: 'watch', id: source.parent.id }, self.id)).status,
  ).toBe(404)
  expect(
    (
      await pairing.register([
        { ...lan, connection: verified },
        { ...lan, id: target.s.runtimeId, connection: { ...verified, runtimeId: 'another' } },
      ])
    ).status,
  ).toBe(200)
  expect((await source.post('threads', { action: 'list' }, target.s.runtimeId)).status).toBe(409)
})

it('keeps watches saved under an older profile ID routed and monitored once', async () => {
  const source = await setup()
  const target = await setup()
  const pairing = await pairComputers(source, target)
  // Before Studio learned runtime IDs, watches were saved under the profile ID.
  const unverified = { address: target.origin, token: pairing.token }
  expect((await pairing.register([{ ...pairing.peer, connection: unverified }])).status).toBe(200)
  expect(
    (await source.post('threads', { action: 'watch', id: target.parent.id }, pairing.peer.id))
      .status,
  ).toBe(200)
  await source.s.threadWatch.tick()
  expect(source.s.threadWatch.list(source.parent.id)).toMatchObject([
    { runtimeId: pairing.peer.id, offline: false, snapshot: { runtimeId: target.s.runtimeId } },
  ])
  // Studio replaces the profile with a verified one; the saved watch keeps its original ID.
  const verified = { ...pairing.peer.connection, runtimeId: target.s.runtimeId }
  const replacement = { ...pairing.peer, id: 'replacement-profile', connection: verified }
  expect((await pairing.register([replacement])).status).toBe(200)
  await source.s.threadWatch.tick()
  expect(source.s.threadWatch.list(source.parent.id)).toMatchObject([
    { status: 'watching', offline: false },
  ])
  expect((await source.post('threads', { action: 'list' }, pairing.peer.id)).status).toBe(200)
  expect(
    (await source.post('threads', { action: 'watch', id: target.parent.id }, target.s.runtimeId))
      .status,
  ).toBe(200)
  expect(source.s.threadWatch.list(source.parent.id)).toMatchObject([
    { runtimeId: pairing.peer.id, status: 'watching' },
  ])
  expect(source.s.threadWatch.list(source.parent.id)).toHaveLength(1)
  expect(
    (await source.post('threads', { action: 'unwatch', id: target.parent.id }, replacement.id))
      .status,
  ).toBe(200)
  expect(source.s.threadWatch.list(source.parent.id)).toMatchObject([{ status: 'stopped' }])
  // A reused profile ID that now names another runtime does not inherit the saved watch.
  const reused = { ...pairing.peer, connection: { ...verified, runtimeId: 'another-runtime' } }
  expect((await pairing.register([reused])).status).toBe(200)
  expect((await source.post('threads', { action: 'list' }, pairing.peer.id)).status).toBe(409)
  // Competing Studio sessions are not merged by profile ID before ambiguity is checked.
  const shared = { ...replacement, id: 'shared-profile' }
  expect((await pairing.register([shared])).status).toBe(200)
  expect((await source.post('threads', { action: 'list' }, shared.id)).status).toBe(200)
  studioPeers(source.s).register(
    'second-studio',
    { sessionId: randomUUID(), peers: [{ ...shared, connection: reused.connection }] },
    () => {},
  )
  expect((await source.post('threads', { action: 'list' }, shared.id)).status).toBe(409)
})

it('does not let a reused or unverified profile ID claim another computer’s saved watch', async () => {
  const source = await setup()
  const old = await setup()
  const other = await setup()
  const pairing = await pairComputers(source, old)
  const unverified = { address: old.origin, token: pairing.token }
  expect((await pairing.register([{ ...pairing.peer, connection: unverified }])).status).toBe(200)
  expect(
    (await source.post('threads', { action: 'watch', id: old.parent.id }, pairing.peer.id)).status,
  ).toBe(200)
  await source.s.threadWatch.tick()
  const legacy = () =>
    source.s.threadWatch.list(source.parent.id).find((watch) => watch.runtimeId === pairing.peer.id)
  expect(legacy()?.snapshot?.runtimeId).toBe(old.s.runtimeId)
  // The same profile ID now names another computer.
  const token = randomUUID()
  other.s.devices.add('Paired Studio', token)
  const reused = { address: other.origin, token, runtimeId: other.s.runtimeId }
  expect((await pairing.register([{ ...pairing.peer, connection: reused }])).status).toBe(200)
  expect((await source.post('threads', { action: 'list' }, pairing.peer.id)).status).toBe(409)
  // Watching the same thread ID on the new computer neither rearms nor stops the old watch.
  expect(
    (await source.post('threads', { action: 'watch', id: old.parent.id }, other.s.runtimeId))
      .status,
  ).toBe(200)
  expect(source.s.threadWatch.list(source.parent.id)).toHaveLength(2)
  expect(
    (await source.post('threads', { action: 'unwatch', id: old.parent.id }, other.s.runtimeId))
      .status,
  ).toBe(200)
  expect(legacy()).toMatchObject({ status: 'watching', snapshot: { runtimeId: old.s.runtimeId } })
  // An unverified profile with other credentials cannot carry a watch that reported its owner.
  const { runtimeId: _, ...unpinned } = reused
  expect((await pairing.register([{ ...pairing.peer, connection: unpinned }])).status).toBe(200)
  expect((await source.post('threads', { action: 'list' }, pairing.peer.id)).status).toBe(404)
  await source.s.threadWatch.tick()
  expect(legacy()).toMatchObject({ offline: true, snapshot: { runtimeId: old.s.runtimeId } })
})

it('rejects a saved computer ID whose watches reported different runtimes', async () => {
  const source = await setup()
  const first = await setup()
  const second = await setup()
  const recorder = new ThreadWatch(source.s.db, source.s, async (_parentId, _runtimeId, threadId) =>
    threadSnapshot(threadId === first.parent.id ? first.s : second.s, threadId),
  )
  for (const target of [first, second])
    source.s.threadWatch.watch(source.parent.id, 'legacy-profile', target.parent.id, 'Legacy')
  await recorder.tick()
  expect(
    new Set(source.s.threadWatch.list(source.parent.id).map((w) => w.snapshot?.runtimeId)),
  ).toEqual(new Set([first.s.runtimeId, second.s.runtimeId]))
  expect((await source.post('threads', { action: 'list' }, 'legacy-profile')).status).toBe(409)
})

it('retains durable thread control after the desktop lease expires and removes it when pairing is forgotten', async () => {
  const source = await setup()
  const target = await setup()
  const pairing = await pairComputers(source, target)
  expect(
    (await source.post('threads', { action: 'watch', id: target.parent.id }, pairing.peer.id))
      .status,
  ).toBe(200)
  source.s.retrievalPeers.register('owner', { sessionId: 'durable', peers: [pairing.peer] })
  // Simulate a disconnected desktop, rather than explicitly forgetting its saved pairings.
  studioPeers(source.s).register('owner', { sessionId: 'disconnected', peers: [] }, () => {})
  await source.s.threadWatch.tick()
  expect(source.s.threadWatch.list(source.parent.id)[0]).toMatchObject({
    offline: false,
    snapshot: { phase: 'running' },
  })
  expect(
    (
      await source.post(
        'threads',
        { action: 'create', title: 'Durable child', repositoryId: 'repo' },
        pairing.peer.id,
      )
    ).status,
  ).toBe(200)
  expect((await pairing.register([])).status).toBe(200)
  expect((await source.post('threads', { action: 'list' }, pairing.peer.id)).status).toBe(404)
  // Retrieval-only registration still supports read-only watch snapshots.
  source.s.retrievalPeers.register('owner', { sessionId: 'retrieval', peers: [pairing.peer] })
  const missingGrant = await source.post('threads', { action: 'list' }, pairing.peer.id)
  expect(missingGrant.status).toBe(403)
  expect(await missingGrant.text()).toContain('Access paired computers')
  expect(JSON.stringify(source.s.store.taskSummary(source.parent.id).threadWatches)).not.toContain(
    pairing.token,
  )
  target.s.devices.revoke(pairing.deviceId)
  await source.s.threadWatch.tick()
  expect(source.s.threadWatch.list(source.parent.id)[0]).toMatchObject({
    offline: true,
    snapshot: { phase: 'running' },
  })
})

it('deduplicates remote creation and supports an explicitly authorized permission increase', async () => {
  const source = await setup()
  const target = await setup()
  const pairing = await pairComputers(source, target)
  const approval = vi.spyOn(source.s.approvals, 'request').mockResolvedValue('approve')
  const remoteApproval = vi.spyOn(target.s.approvals, 'request')
  const command = {
    action: 'create',
    title: 'Explicit full-access child',
    repositoryId: 'repo',
    harness: {
      provider: 'codex',
      model: '',
      reasoning: '',
      instructions: '',
      endpoint: '',
      permission: 'full-access',
    },
    allowPermissionIncrease: true,
    requestId: 'durable-child-request',
    prompt: 'Do the task',
  }
  approval.mockResolvedValueOnce('deny')
  expect((await source.post('threads', command, pairing.peer.id)).status).toBe(403)
  expect(target.s.store.get().tasks.some((task) => task.title === command.title)).toBe(false)
  expect(approval).toHaveBeenCalledWith(
    source.parent.id,
    expect.stringContaining('studio_threads create'),
    expect.stringContaining('Full access'),
    expect.any(AbortSignal),
  )
  const responses = await Promise.all([
    source.post('threads', command, pairing.peer.id),
    source.post('threads', command, pairing.peer.id),
  ])
  const values = await Promise.all(
    responses.map(async (response) => {
      expect(response.status).toBe(200)
      return decode(mutableStruct({ id: Schema.String }), await response.json())
    }),
  )
  expect(values[0]?.id).toBe(values[1]?.id)
  const child = target.s.store.task(values[0]!.id)
  expect(child.agentOverrides?.permission).toBe('full-access')
  expect(target.s.store.get().tasks.filter((task) => task.title === command.title)).toHaveLength(1)
  const unwatch = await source.post('threads', { action: 'unwatch', id: child.id }, pairing.peer.id)
  expect(unwatch.status).toBe(200)
  const stopped = source.s.threadWatch.list(source.parent.id)
  expect(stopped).toMatchObject([{ threadId: child.id, status: 'stopped' }])
  const retry = await source.post('threads', command, pairing.peer.id)
  expect(retry.status).toBe(200)
  expect(await retry.json()).toMatchObject({ id: child.id })
  expect(source.s.threadWatch.list(source.parent.id)).toEqual(stopped)
  expect(
    (await source.post('threads', { ...command, title: 'Changed request' }, pairing.peer.id))
      .status,
  ).toBe(409)
  expect(
    (await source.post('threads', { action: 'resume', id: child.id }, pairing.peer.id)).status,
  ).toBe(403)
  approval.mockResolvedValueOnce('deny')
  expect(
    (
      await source.post(
        'threads',
        { action: 'resume', id: child.id, allowPermissionIncrease: true },
        pairing.peer.id,
      )
    ).status,
  ).toBe(403)
  expect(remoteApproval).not.toHaveBeenCalled()
  const run = vi.fn<AgentAdapter['run']>().mockResolvedValue(undefined)
  vi.spyOn(target.s.agents, 'get').mockResolvedValue({
    probe: async () => ({ provider: 'codex', available: true, detail: '' }),
    run,
  })
  expect(
    (
      await source.post(
        'threads',
        { action: 'resume', id: child.id, allowPermissionIncrease: true },
        pairing.peer.id,
      )
    ).status,
  ).toBe(200)
  await target.post('threads', { action: 'wait', id: child.id })
  expect(run).toHaveBeenCalledOnce()
})

it('creates and starts once, and preserves a created ID when startup fails', async () => {
  const { s, post } = await setup()
  const run = vi.fn<AgentAdapter['run']>().mockResolvedValue(undefined)
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: async () => ({ provider: 'codex', available: true, detail: '' }),
    run,
  })
  const command = {
    action: 'create',
    title: 'Start together',
    repositoryId: 'repo',
    agentId: 'agent',
    prompt: 'Work',
    start: true,
    requestId: 'create-start',
  }
  const response = await post('threads', command)
  expect(response.status).toBe(200)
  const first = decode(mutableStruct({ id: Schema.String }), await response.json())
  await post('threads', { action: 'wait', id: first.id })
  const retry = await post('threads', command)
  expect(decode(mutableStruct({ id: Schema.String }), await retry.json()).id).toBe(first.id)
  expect(run).toHaveBeenCalledOnce()
  const start = vi
    .spyOn(s.tasks, 'start')
    .mockRejectedValueOnce(new Error('Signing session unavailable'))
  const failed = await post('threads', { ...command, requestId: 'failing-start' })
  const outcome = decode(
    mutableStruct({ id: Schema.String, startError: Schema.String }),
    await failed.json(),
  )
  expect(outcome.startError).toContain('Signing session unavailable')
  expect(s.store.task(outcome.id).status).toBe('draft')
  expect(start).toHaveBeenCalledOnce()
})

it('isolates a full parent queue and retries delivery after capacity returns', async () => {
  const f = await setup()
  const other = f.s.tasks.create({
    title: 'Healthy parent',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  for (const id of [f.parent.id, other.id])
    f.s.store.updateTask(id, (task) => ({
      ...task,
      status: 'review',
      activeRunId: undefined,
      queuePaused: true,
    }))
  for (let i = 0; i < 50; i++) f.s.tasks.queue.add(f.parent.id, `full-${i}`, 'queued')
  const read = vi.fn<() => Promise<unknown>>(async () => ({
    title: 'Finished child',
    phase: 'completed',
    revision: '1',
    attention: [],
    watches: { pipelines: 0, pullRequests: 0, failures: 0 },
  }))
  const watch = new ThreadWatch(f.s.db, f.s, read)
  watch.watch(f.parent.id, 'remote', 'blocked', 'Server', undefined, 'spawned')
  watch.watch(other.id, 'remote', 'healthy', 'Server', undefined, 'spawned')
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  await watch.tick()
  expect(read).toHaveBeenCalledTimes(2)
  expect(f.s.store.taskSummary(other.id).queue).toHaveLength(1)
  expect(watch.list(f.parent.id)[0]?.snapshot).toBeUndefined()
  expect(watch.list(f.parent.id)[0]?.status).toBe('watching')
  f.s.store.updateTask(f.parent.id, (task) => ({ ...task, queue: [] }))
  await watch.tick()
  await watch.tick()
  expect(f.s.store.taskSummary(f.parent.id).queue).toHaveLength(1)
  expect(f.s.store.taskSummary(other.id).queue).toHaveLength(1)
  expect(error).toHaveBeenCalledTimes(1)
  expect(read).toHaveBeenCalledTimes(3)
})

it('limits active watches, bounds stopped history and enforces the limit when reactivating', async () => {
  const f = await setup()
  for (let i = 0; i < 45; i++) {
    f.s.threadWatch.watch(f.parent.id, 'remote', `old-${i}`, 'Server')
    f.s.threadWatch.stop(f.parent.id, 'remote', `old-${i}`)
  }
  expect(f.s.threadWatch.list(f.parent.id)).toHaveLength(40)
  const stopped = f.s.threadWatch.list(f.parent.id)[0]!
  for (let i = 0; i < 40; i++) f.s.threadWatch.watch(f.parent.id, 'remote', `active-${i}`, 'Server')
  expect(() => f.s.threadWatch.watch(f.parent.id, 'remote', 'overflow', 'Server')).toThrow(
    'At most 40',
  )
  expect(() => f.s.threadWatch.watch(f.parent.id, 'remote', stopped.threadId, 'Server')).toThrow(
    'At most 40',
  )
  expect(() => f.s.threadWatch.watch(f.parent.id, 'remote', 'active-0', 'Server')).not.toThrow()
  f.s.threadWatch.stop(f.parent.id, 'remote', 'active-0')
  f.s.threadWatch.watch(f.parent.id, 'remote', stopped.threadId, 'Server')
  const history = f.s.threadWatch.list(f.parent.id)
  expect(history.filter((w) => w.status === 'watching')).toHaveLength(40)
  expect(history.filter((w) => w.status === 'stopped').length).toBeLessThanOrEqual(40)
  f.s.store.updateTask(f.parent.id, (task) => ({ ...task, archived: true }))
  expect(f.s.threadWatch.list(f.parent.id)).toHaveLength(40)
  expect(f.s.store.taskSummary(f.parent.id).threadWatches).toHaveLength(40)
})

it('aggregates descendant attention and watch counts on the owning runtime over paired HTTP', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pairComputers(source, target)
  source.s.store.updateTask(source.parent.id, (task) => ({ ...task, queuePaused: true }))
  const child = target.s.tasks.create({
    title: 'Nested child',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  target.s.store.updateTask(child.id, (task) => ({
    ...task,
    status: 'review',
    queuePaused: true,
    delegation: {
      parentTaskId: target.parent.id,
      parentRunId: target.runId,
      key: 'nested',
      completion: 'read',
    },
  }))
  target.s.preferences.save({ enablePipelineWatching: true })
  vi.spyOn(target.s.forgeWork, 'request').mockResolvedValue({
    run: {
      id: '7',
      title: 'Build',
      url: 'https://github.com/team/project/actions/runs/7',
      ref: 'main',
      sha: 'a'.repeat(40),
      actor: 'author',
      status: 'in_progress',
      createdAt: '2026-10-19',
      updatedAt: '2026-10-19',
    },
    jobs: [],
    cachedAt: new Date().toISOString(),
  })
  await target.s.pipelineWatch.command({ taskId: child.id, action: 'watch', runIds: ['7'] })
  const controller = new AbortController()
  cleanups.push(async () => controller.abort())
  void target.s.questions.request(
    child.id,
    {
      title: 'Nested input',
      questions: [
        {
          id: 'nested',
          header: 'Nested',
          question: 'Continue?',
          options: [],
          multiple: false,
          custom: true,
          secret: false,
          required: true,
          inputType: 'text',
        },
      ],
    },
    controller.signal,
  )
  expect(
    (await source.post('threads', { action: 'watch', id: target.parent.id }, pairing.peer.id))
      .status,
  ).toBe(200)
  await source.s.threadWatch.tick()
  const snapshot = source.s.threadWatch.list(source.parent.id)[0]?.snapshot
  expect(snapshot).toMatchObject({
    phase: 'needs-input',
    watches: { pipelines: 1, pullRequests: 0, failures: 0 },
  })
  expect(snapshot?.entries).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        runtimeId: target.s.runtimeId,
        threadId: child.id,
        phase: 'needs-input',
        watches: { pipelines: 1, pullRequests: 0, failures: 0 },
      }),
    ]),
  )
  expect(source.s.store.taskSummary(source.parent.id).watchCounts?.pipelines).toBe(1)
  const count = source.s.store.taskSummary(source.parent.id).queue?.length
  await source.s.threadWatch.tick()
  expect(source.s.store.taskSummary(source.parent.id).queue).toHaveLength(count!)
  controller.abort()
  await source.s.threadWatch.tick()
  expect(source.s.threadWatch.list(source.parent.id)[0]?.snapshot?.attention).toHaveLength(0)
})

it('retires completed spawned watches after durable delivery, preserves bounded results and frees active capacity', async () => {
  const f = await setup()
  f.s.store.updateTask(f.parent.id, (task) => ({
    ...task,
    status: 'review',
    activeRunId: undefined,
    queuePaused: true,
  }))
  const read = vi.fn<() => Promise<unknown>>(async () => ({
    title: 'Done',
    phase: 'completed',
    revision: 'finished',
    attention: [],
    watches: { pipelines: 0, pullRequests: 0, failures: 0 },
    result: 'Saved answer',
  }))
  const watch = new ThreadWatch(f.s.db, f.s, read)
  for (let i = 0; i < 40; i++)
    watch.watch(f.parent.id, 'remote', String(i), 'Server', undefined, 'spawned', true)
  await watch.tick()
  expect(watch.list(f.parent.id).filter((w) => w.status === 'completed')).toHaveLength(40)
  expect(read).toHaveBeenCalledTimes(40)
  await watch.tick()
  const reconstructed = new ThreadWatch(f.s.db, f.s, read)
  await reconstructed.tick()
  expect(read).toHaveBeenCalledTimes(40)
  expect(f.s.store.taskSummary(f.parent.id).subagentInbox).toHaveLength(40)
  expect(f.s.store.taskSummary(f.parent.id).queue ?? []).toEqual([])
  reconstructed.watch(f.parent.id, 'remote', '40', 'Server', undefined, 'spawned', true)
  await reconstructed.tick()
  expect(reconstructed.list(f.parent.id)).toHaveLength(41)
  for (const completed of reconstructed.list(f.parent.id))
    reconstructed.acknowledgeChild(
      f.parent.id,
      completed.runtimeId,
      completed.threadId,
      completed.snapshot!,
    )
  const history = reconstructed.list(f.parent.id)
  expect(history).toHaveLength(40)
  expect(history.find((w) => w.threadId === '40')).toMatchObject({
    status: 'completed',
    snapshot: { result: 'Saved answer' },
  })
  // Legacy completed snapshots with durable receipts migrate without reading the remote child.
  f.s.db.exec(
    `UPDATE task_thread_watches SET value=json_remove(json_set(value, '$.status', 'watching'), '$.startedAt')`,
  )
  const migrated = new ThreadWatch(f.s.db, f.s, read)
  expect(migrated.list(f.parent.id).every((w) => w.status === 'completed')).toBe(true)
  await migrated.tick()
  expect(read).toHaveBeenCalledTimes(41)
  // Explicitly resuming monitoring consumes capacity again, without discarding the saved result.
  reconstructed.watch(f.parent.id, 'remote', '40', 'Server')
  expect(reconstructed.list(f.parent.id).find((w) => w.threadId === '40')).toMatchObject({
    status: 'watching',
    snapshot: { result: 'Saved answer' },
  })
})

it('keeps unacknowledged failed completed children beyond disposable history', async () => {
  const f = await setup()
  f.s.store.updateTask(f.parent.id, (task) => ({
    ...task,
    status: 'review',
    activeRunId: undefined,
    queuePaused: true,
  }))
  const read = vi.fn<() => Promise<unknown>>(async () => ({
    runtimeId: 'remote',
    title: 'Failed child',
    phase: 'completed',
    status: 'failed',
    failureVersion: 'attempt',
    revision: 'done',
    attention: [],
    watches: { pipelines: 0, pullRequests: 0, failures: 0 },
  }))
  const watch = new ThreadWatch(f.s.db, f.s, read)
  for (let i = 0; i < 41; i++) {
    watch.watch(f.parent.id, 'remote', String(i), 'Server', undefined, 'spawned')
    await watch.tick()
  }
  expect(watch.list(f.parent.id)).toHaveLength(41)
  expect(watch.list(f.parent.id).every((entry) => entry.status === 'completed')).toBe(true)
  expect(read).toHaveBeenCalledTimes(41)
  await watch.tick()
  expect(read).toHaveBeenCalledTimes(41)
})

it('rearms a completed child for a new message and rejects pre-message snapshots in flight', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pairComputers(source, target)
  const child = target.s.tasks.create({
    title: 'Repeatable child',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  target.s.store.updateTask(child.id, (task) => ({ ...task, status: 'review', queuePaused: true }))
  source.s.store.updateTask(source.parent.id, (task) => ({ ...task, queuePaused: true }))
  source.s.threadWatch.watch(
    source.parent.id,
    pairing.peer.id,
    child.id,
    'Server',
    undefined,
    'spawned',
    true,
  )
  await source.s.threadWatch.tick()
  expect(source.s.threadWatch.list(source.parent.id)[0].status).toBe('completed')
  let release: (value: unknown) => void = () => {
    throw new Error('Read did not start')
  }
  const read = vi.fn<() => Promise<unknown>>(
    () =>
      new Promise((resolve) => {
        release = resolve
      }),
  )
  const observer = new ThreadWatch(source.s.db, source.s, read)
  const oldSnapshot = source.s.threadWatch.list(source.parent.id)[0].snapshot!
  const originalSend = target.s.tasks.sendEffect.bind(target.s.tasks)
  let pending: Promise<void> | undefined
  vi.spyOn(target.s.tasks, 'sendEffect').mockImplementation((...args) => {
    // Begin reading the old completion after capacity is reserved, before send is accepted.
    pending = observer.tick()
    return originalSend(...args)
  })
  const response = await source.post(
    'threads',
    { action: 'send', id: child.id, text: 'New work', messageId: 'new-work' },
    pairing.peer.id,
  )
  expect(response.status).toBe(200)
  expect(read).toHaveBeenCalledOnce()
  release(oldSnapshot)
  await pending
  expect(source.s.threadWatch.list(source.parent.id)[0].status).toBe('watching')
})

it('forwards through a remote grant and revokes it without changing pairings', async () => {
  const source = await setup()
  const target = await setup()
  const token = randomUUID()
  target.s.devices.add('Paired human', token)
  const peer = {
    id: 'remote',
    name: 'Remote',
    connection: { address: target.origin, token, runtimeId: target.s.runtimeId },
  }
  source.s.retrievalPeers.registerStudio(
    'owner',
    { sessionId: 'remote-client', peers: [peer] },
    'remote',
  )
  const discovery = await source.post('discover', {})
  expect(await discovery.text()).toContain(target.s.runtimeId)
  expect(
    (
      await source.post(
        'threads',
        { action: 'create', title: 'Remote grant child', repositoryId: 'repo' },
        peer.id,
      )
    ).status,
  ).toBe(200)
  const changed = await fetch(source.origin + '/api/runtime/preferences/save', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer studio-tools-test-owner-token-at-least-32-chars',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ enableStudioPeerRegistration: false }),
  })
  expect(changed.status).toBe(200)
  expect(
    (
      await source.post(
        'threads',
        { action: 'create', title: 'Revoked child', repositoryId: 'repo' },
        peer.id,
      )
    ).status,
  ).toBe(403)
  expect(target.s.store.get().tasks.some((task) => task.title === 'Revoked child')).toBe(false)
  expect(source.s.retrievalPeers.list()).toHaveLength(1)
})
it('rejects Studio pairing grants and grant-setting changes from device-backed agent requests', async () => {
  const source = await setup()
  const token = randomUUID()
  source.s.devices.add('Agent device', token)
  const requests = [
    ['/api/studio/peers', { sessionId: 'agent', peers: [] }],
    ['/api/runtime/preferences/save', { enableStudioPeerRegistration: true }],
  ] as const
  for (const [path, input] of requests) {
    const response = await fetch(source.origin + path, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Dovo-Agent-Access': '1',
      },
      body: JSON.stringify(input),
    })
    expect(response.status).toBe(403)
    expect(await response.text()).toContain('human clients')
  }
})

it('supports thread list filters, read limit, batch snapshots, diagnostic filters, and compact discover', async () => {
  const { s, post } = await setup()
  const completed = s.tasks.create({
    title: 'Completed alpha',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  const archived = s.tasks.create({
    title: 'Archived beta',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  s.store.updateTask(completed.id, (task) => ({
    ...task,
    status: 'done',
  }))
  s.store.updateTaskHistory(completed.id, (task) => ({
    ...task,
    messages: [
      { id: 'm1', role: 'user', text: 'First question', createdAt: '2026-01-01T00:00:01Z' },
      { id: 'm2', role: 'assistant', text: 'First answer', createdAt: '2026-01-01T00:00:02Z' },
      { id: 'm3', role: 'user', text: 'Second question', createdAt: '2026-01-01T00:00:03Z' },
      { id: 'm4', role: 'assistant', text: 'Final answer', createdAt: '2026-01-01T00:00:04Z' },
    ],
  }))
  s.store.updateTask(archived.id, (task) => ({
    ...task,
    archived: true,
    archivedAt: '2026-01-02T00:00:00Z',
  }))

  // List filters: repositoryId, status (including completed->done alias), archived, limit
  const listRes = await post('threads', {
    action: 'list',
    repositoryId: 'repo',
    status: 'completed',
    archived: false,
    limit: 5,
  })
  expect(listRes.status).toBe(200)
  const listed = (await listRes.json()) as {
    threads: Array<{ id: string; messageCount: number; running: boolean }>
    total: number
  }
  expect(listed.threads.map((t) => t.id)).toEqual([completed.id])
  expect(listed.threads[0]).toMatchObject({ messageCount: 4, running: false })
  expect(listed.total).toBe(1)

  // Read with limit returns only last N messages and keeps before cursor
  const readRes = await post('threads', { action: 'read', id: completed.id, limit: 2 })
  expect(readRes.status).toBe(200)
  const readData = (await readRes.json()) as {
    history: { messages: Array<{ id: string }>; before?: string }
  }
  expect(readData.history.messages.map((m) => m.id)).toEqual(['m3', 'm4'])
  expect(readData.history.before).toBe('m3')

  // Multi-thread snapshots in one call handles both valid and missing IDs
  const snapRes = await post('threads', {
    action: 'snapshots',
    ids: [completed.id, 'missing-thread-id'],
  })
  expect(snapRes.status).toBe(200)
  const snapData = (await snapRes.json()) as {
    snapshots: Array<{ id: string; ok: boolean; error?: string }>
  }
  expect(snapData.snapshots).toHaveLength(2)
  expect(snapData.snapshots[0]).toMatchObject({ id: completed.id, ok: true })
  expect(snapData.snapshots[1]).toMatchObject({ id: 'missing-thread-id', ok: false })

  // Diagnostics activity filters: taskId alias, kind, errorsOnly, limit
  s.activity.add('task', completed.id, 'Normal task info', {})
  s.activity.add('task', completed.id, 'Build failed unexpectedly', {})
  const diagRes = await post('diagnostics', {
    action: 'activity',
    taskId: completed.id,
    kind: 'task',
    errorsOnly: true,
    limit: 5,
  })
  expect(diagRes.status).toBe(200)
  const diagData = (await diagRes.json()) as { events: Array<{ summary: string }> }
  expect(diagData.events).toHaveLength(1)
  expect(diagData.events[0]?.summary).toContain('Build failed')

  // Compact discover with include=['projects']
  const discRes = await post('discover', { include: ['projects'] })
  expect(discRes.status).toBe(200)
  const discData = (await discRes.json()) as Record<string, unknown>
  expect(Array.isArray(discData.projects)).toBe(true)
  expect(discData.agents).toBeUndefined()
  expect(discData.computers).toBeUndefined()
  expect(discData.capabilities).toBeUndefined()

  // Omitted include keeps minimal targetedSubagents capability for older peer runtimes
  const defaultDiscRes = await post('discover', {})
  expect(defaultDiscRes.status).toBe(200)
  const defaultDiscData = (await defaultDiscRes.json()) as Record<string, unknown>
  expect(defaultDiscData.capabilities).toEqual({ targetedSubagents: 1 })
  expect(defaultDiscData.operationCapabilities).toBeUndefined()

  // Explicit include=['capabilities'] returns the full capability set
  const capDiscRes = await post('discover', { include: ['capabilities'] })
  expect(capDiscRes.status).toBe(200)
  const capDiscData = (await capDiscRes.json()) as {
    capabilities?: Record<string, number>
    operationCapabilities?: unknown
  }
  expect(capDiscData.capabilities?.targetedSubagents).toBe(1)
  expect(capDiscData.capabilities?.agentOperationCapabilities).toBe(1)
  expect(capDiscData.operationCapabilities).toBeDefined()

  // Read-only agent cannot run mutating browser batch
  const reader = await setup(undefined, true)
  const deniedBatch = await reader.post('browsers', {
    action: 'batch',
    id: 'tab-1',
    steps: [{ action: 'click', selector: 'button' }],
  })
  expect(deniedBatch.status).toBe(403)
})

it('detaches an idle child thread to a normal top-level thread via studio_threads and enforces read-only and running guards', async () => {
  const { s, post } = await setup()
  const parent = s.tasks.create({
    title: 'Parent thread',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Coordinate child work',
  })
  const child = s.tasks.create({
    title: 'Child thread',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Investigate bug',
  })
  s.store.updateTask(child.id, (task) => ({
    ...task,
    status: 'running',
    activeRunId: 'run-live',
    delegation: {
      parentTaskId: parent.id,
      parentRunId: 'run-parent-1',
      key: 'child-1',
      name: 'Investigator',
      createdAt: new Date().toISOString(),
    },
    spawnParent: { runtimeId: s.runtimeId, threadId: parent.id, title: parent.title },
    coordinationDepth: 1,
    draft: 'keep my draft',
  }))

  // Running child cannot be detached mid-turn.
  const whileRunning = await post('threads', { action: 'detach', id: child.id })
  expect(whileRunning.status).toBe(409)

  // Once settled, detaching via studio_threads clears parent links and preserves draft.
  s.store.updateTask(child.id, (task) => ({
    ...task,
    status: 'done',
    activeRunId: undefined,
  }))
  const detached = await post('threads', { action: 'detach', id: child.id })
  expect(detached.status).toBe(200)
  const payload = (await detached.json()) as { ok: boolean; promotedTaskIds: string[] }
  expect(payload).toMatchObject({ ok: true, promotedTaskIds: [child.id] })
  const after = s.store.task(child.id)
  expect(after.delegation).toBeUndefined()
  expect(after.spawnParent).toBeUndefined()
  expect(after.coordinationDepth).toBeUndefined()
  expect(after.draft).toBe('keep my draft')

  // Read-only caller cannot detach threads.
  const reader = await setup(undefined, true)
  const denied = await reader.post('threads', { action: 'detach', id: child.id })
  expect(denied.status).toBe(403)
})

it('asks locally only for increases and fails closed on cancellation', async () => {
  const { s, post } = await setup()
  const approval = vi
    .spyOn(s.approvals, 'request')
    .mockRejectedValueOnce(new Error('cancelled'))
    .mockResolvedValue('approve')
  const command = {
    action: 'create',
    title: 'Access check',
    repositoryId: 'repo',
    agentId: 'agent',
    allowPermissionIncrease: true,
  }
  expect((await post('threads', command)).status).toBe(200)
  expect(approval).not.toHaveBeenCalled()
  const increase = { ...command, agentOverrides: { permission: 'full-access' } }
  expect((await post('threads', increase)).status).toBe(403)
  expect((await post('threads', increase)).status).toBe(200)
  expect(approval).toHaveBeenCalledTimes(2)
})

it('checks paired preset access before forwarding a send', async () => {
  const source = await setup(),
    target = await setup()
  const pairing = await pairComputers(source, target)
  const approval = vi.spyOn(source.s.approvals, 'request').mockResolvedValue('deny')
  const create = {
    action: 'create',
    title: 'Paired preset',
    repositoryId: 'repo',
    agentId: 'agent',
    allowPermissionIncrease: true,
  }
  expect((await source.post('threads', create, pairing.peer.id)).status).toBe(200)
  expect(approval).not.toHaveBeenCalled()
  const child = target.s.tasks.create({
    title: 'Private work',
    repositoryId: 'repo',
    agentId: 'agent',
    agentOverrides: { permission: 'full-access' },
    objective: '',
  })
  const send = {
    action: 'send',
    id: child.id,
    text: 'Work',
    messageId: randomUUID(),
    allowPermissionIncrease: true,
  }
  expect((await source.post('threads', send, pairing.peer.id)).status).toBe(403)
  expect(approval).toHaveBeenCalledWith(
    source.parent.id,
    expect.stringContaining('studio_threads send'),
    expect.stringContaining(child.id),
    expect.any(AbortSignal),
  )
  expect(target.s.store.task(child.id).messages).toHaveLength(0)
})

it('advertises desktop upload/parity capabilities, rejects desktop save_download, and enforces read-only guards for new browser actions', async () => {
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { WebSocketServer } = await import('ws')

  const directory = mkdtempSync(join(tmpdir(), 'dovo-studio-desktop-caps-'))
  cleanups.push(async () => rmSync(directory, { recursive: true, force: true }))
  const sockets = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  cleanups.push(async () => {
    sockets.close()
  })
  await new Promise<void>((resolve) => sockets.once('listening', resolve))
  const address = sockets.address()
  if (!address || typeof address === 'string') throw new Error('Missing mock CDP address')
  const previous = {
    distribution: process.env.DOVO_RELEASE_DISTRIBUTION,
    database: process.env.DOVO_DATABASE_PATH,
  }
  process.env.DOVO_RELEASE_DISTRIBUTION = 'desktop'
  process.env.DOVO_DATABASE_PATH = join(directory, 'runtime.sqlite')
  cleanups.push(async () => {
    if (previous.distribution === undefined) delete process.env.DOVO_RELEASE_DISTRIBUTION
    else process.env.DOVO_RELEASE_DISTRIBUTION = previous.distribution
    if (previous.database === undefined) delete process.env.DOVO_DATABASE_PATH
    else process.env.DOVO_DATABASE_PATH = previous.database
  })
  writeFileSync(
    join(directory, 'desktop-browser-host.json'),
    JSON.stringify({
      pid: process.pid,
      targets: [
        {
          taskId: 'studio:browser',
          tabId: 'caps-tab',
          profileId: 'work',
          consoleDeltaSupported: true,
          endpoint: `ws://127.0.0.1:${address.port}/${'f'.repeat(64)}/devtools/page/1`,
        },
      ],
    }),
  )

  const writer = await setup()
  const capsRes = await writer.post('browsers', {
    action: 'capabilities',
    id: 'desktop:caps-tab',
  })
  expect(capsRes.status).toBe(200)
  const caps = (await capsRes.json()) as { actions: string[] }
  expect(caps.actions).toEqual(
    expect.arrayContaining(['upload', 'hover', 'drag', 'dialog', 'type', 'viewport', 'logs']),
  )
  expect(caps.actions).not.toContain('save_download')

  const saveDenied = await writer.post('browsers', {
    action: 'save_download',
    id: 'desktop:caps-tab',
    downloadId: randomUUID(),
  })
  expect(saveDenied.status).toBe(409)

  // Read-only caller can read logs but cannot upload, answer dialogs, type, or resize viewport.
  const reader = await setup(undefined, true)
  vi.spyOn(reader.s.browsers, 'studioLogs').mockResolvedValue({ entries: [] })
  expect((await reader.post('browsers', { action: 'logs', id: 'existing' })).status).toBe(200)
  for (const mutation of [
    { action: 'upload', id: 'existing', selector: '#f', paths: ['hello.txt'] },
    { action: 'dialog', id: 'existing', accept: true },
    { action: 'type', id: 'existing', text: 'abc' },
    { action: 'viewport', id: 'existing', width: 800, height: 600 },
  ]) {
    expect((await reader.post('browsers', mutation)).status).toBe(403)
  }
})
