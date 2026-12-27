import {
  deferred,
  runtimeIntegration,
  waitForRuntime as waitForTask,
} from '../../testing/integration'
import {
  decode,
  questionPromptSchema,
  conversationTurns,
  recentTools,
  conversationToolsByMessage,
} from '@dovo/protocol'
import type { AgentAdapter } from '../execution/types'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { startRuntime } from '../../index'
import { fixture } from '../../testing/fixture'
import type { AgentRun, AgentSteer } from '../execution/types'
import { defaultTaskHarness, type Agent, type Task } from '@dovo/protocol'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { OwnedProcessShutdownError } from '../execution/stop-owned-child'
import { runClientEffect } from '@dovo/client-runtime'
vi.setConfig(runtimeIntegration)
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})
async function setup() {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'test-owner-token-with-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  runtime.services.store.update(() => f.workspace)
  return runtime.services
}

it('keeps Grok tools running when active steering is not ready', async () => {
  const s = await setup()
  let owner: AgentRun | undefined
  let release = () => {}
  const finished = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      owner = run
      await finished
      run.onText('Done')
    },
  })
  const task = s.tasks.create({
    title: 'Grok',
    repositoryId: 'repo',
    agentId: '',
    objective: 'Work',
    harness: defaultTaskHarness('grok'),
  })
  const running = await s.tasks.start(task.id)
  await waitForTask(() => expect(owner).toBeDefined())
  if (!owner) throw new Error('Missing Grok run')
  const run = owner
  try {
    await expect(s.tasks.steer(task.id, 'steer', 'New direction')).rejects.toThrow(
      'not ready for steering',
    )
    expect(run.signal.aborted).toBe(false)
    expect(s.store.taskSummary(task.id).queue ?? []).toHaveLength(0)
  } finally {
    release()
    await running.done
  }
})
it('admits both runs when checkout availability checks finish together', async () => {
  const s = await setup()
  const cwd = s.store.get().repositories[0]!.path
  vi.spyOn(s.checkouts, 'directory').mockResolvedValue(cwd)
  vi.spyOn(s.checkouts.linked, 'resolve').mockResolvedValue([])
  let releaseChecks!: () => void
  const checked = new Promise<void>((resolve) => {
    releaseChecks = resolve
  })
  let arrivals = 0
  vi.spyOn(s.git, 'assertCheckoutAvailable').mockImplementation(async () => {
    if (++arrivals === 2) releaseChecks()
    await checked
  })
  let finishProvider!: () => void
  const providerDone = new Promise<void>((resolve) => {
    finishProvider = resolve
  })
  const run = vi.fn<AgentAdapter['run']>(async (run) => {
    await providerDone
    run.onText('Done')
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const tasks = ['First', 'Second'].map((title) =>
    s.tasks.create({ title, repositoryId: 'repo', agentId: 'agent', objective: 'Work' }),
  )
  try {
    const results = await Promise.all(tasks.map((task) => s.tasks.start(task.id)))
    finishProvider()
    await Promise.all(results.map(({ done }) => done))
    expect(run).toHaveBeenCalledTimes(2)
    for (const task of tasks)
      expect(s.store.task(task.id).turns?.at(-1)?.checkpoint?.sharedCheckout).toBe(true)
  } finally {
    releaseChecks()
    finishProvider()
  }
})
it('pauses accepted input when restart admission fails and resumes it exactly once', async () => {
  const s = await setup()
  const run = vi.fn<AgentAdapter['run']>(async (run) => {
    run.onText('Done')
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const task = s.tasks.create({
    title: 'Restart',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  const lease = s.tasks.prepareRestart(true)
  await expect(s.tasks.send(task.id, 'restart-message', 'Continue after restart')).resolves.toEqual(
    { ok: true },
  )
  expect(s.store.taskSummary(task.id)).toMatchObject({
    queuePaused: true,
    queue: [{ id: 'restart-message', text: 'Continue after restart' }],
    error: expect.stringContaining('Runtime is restarting'),
  })
  expect(run).not.toHaveBeenCalled()
  s.tasks.cancelRestart(lease.id)
  await (
    await s.tasks.start(task.id)
  ).done
  expect(run).toHaveBeenCalledTimes(1)
  expect(
    s.store.task(task.id).messages.filter((message) => message.id === 'restart-message'),
  ).toHaveLength(1)
  expect(s.store.taskSummary(task.id).queue ?? []).toEqual([])
})
it('refreshes harness sessions when optional MCP features change and favors replies over artifacts', async () => {
  const s = await setup()
  const runs: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onSession('feature-session')
      run.onText('Done')
    },
  })
  const task = s.tasks.create({
    title: 'Optional tools',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Work',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  const tools = (index: number) =>
    runs[index]?.agent.resources?.mcpServers.find((server) => server.name === 'dovo_task')
  expect(tools(0)?.envValues).toMatchObject({
    DOVO_TASK_LINKED_PROJECTS_ENABLED: '1',
    DOVO_TASK_PR_WATCHING_ENABLED: '0',
    DOVO_TASK_PIPELINE_WATCHING_ENABLED: '0',
    DOVO_TASK_ARTIFACTS_ENABLED: '0',
    DOVO_TASK_MEMORY_SCOPES: '[]',
  })
  expect(runs[0]?.agent.instructions).not.toContain('PR follow-up is enabled')
  expect(runs[0]?.agent.instructions).not.toContain('PR monitoring:')
  expect(runs[0]?.agent.instructions).not.toContain('Memory scopes:')
  s.memory.configure({ scope: 'system', enabled: true })
  s.memory.configure({ scope: 'project', repositoryId: 'repo', enabled: true })
  s.memory.write({
    scope: 'project',
    repositoryId: 'repo',
    key: 'note',
    content: 'Notes must be explicitly read',
  })
  s.preferences.save({
    enablePullRequestWatching: true,
    enablePipelineWatching: true,
    enableArtifacts: true,
  })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[1]?.sessionId).toBeUndefined()
  expect(tools(1)?.envValues).toMatchObject({
    DOVO_TASK_PR_WATCHING_ENABLED: '1',
    DOVO_TASK_PIPELINE_WATCHING_ENABLED: '1',
    DOVO_TASK_ARTIFACTS_ENABLED: '1',
    DOVO_TASK_MEMORY_SCOPES: '["system","project"]',
  })
  expect(runs[1]?.agent.instructions).toContain('Do not poll with sleeps or CLI checks')
  expect(runs[1]?.agent.instructions).toContain('Prefer replies/repository files')
  expect(runs[1]?.agent.instructions).toContain('pipeline_watch')
  expect(runs[1]?.agent.instructions).toContain('register relevant runs with pipeline_watch')
  expect(runs[1]?.agent.instructions).toContain('Register each replacement run')
  expect(runs[1]?.agent.instructions).toContain('If registration fails, say monitoring is inactive')
  expect(runs[1]?.agent.instructions).not.toContain(
    'register merely because you triggered a pipeline',
  )
  expect(runs[1]?.agent.instructions).toContain('Memory scopes:')
  expect(runs[1]?.agent.instructions).not.toContain('Notes must be explicitly read')
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[2]?.sessionId).toBe('feature-session')
  s.preferences.save({ enablePullRequestBabysitting: true })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[3]?.sessionId).toBeUndefined()
  expect(runs[3]?.agent.instructions).toContain('PR follow-up is enabled')
  expect(runs[3]?.agent.instructions).toContain('Keep merge approval manual')
  expect(runs[3]?.agent.instructions).toContain('Never force-push/rebase as a fallback')

  s.preferences.save({ enablePullRequestWatching: false, enableLinkedProjectsTool: false })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[4]?.sessionId).toBeUndefined()
  expect(tools(4)?.envValues?.DOVO_TASK_PR_WATCHING_ENABLED).toBe('0')
  expect(tools(4)?.envValues?.DOVO_TASK_LINKED_PROJECTS_ENABLED).toBe('0')
  expect(runs[4]?.agent.instructions).not.toContain('Project links:')
  expect(runs[4]?.agent.instructions).not.toContain('PR monitoring:')
  expect(runs[4]?.agent.instructions).not.toContain('PR follow-up is enabled')
  s.preferences.save({ enablePipelineWatching: false })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[5]?.sessionId).toBeUndefined()
  expect(tools(5)?.envValues?.DOVO_TASK_PIPELINE_WATCHING_ENABLED).toBe('0')
  expect(runs[5]?.agent.instructions).not.toContain('CI/release monitoring:')
  s.memory.configure({ scope: 'system', enabled: false })
  s.memory.configure({ scope: 'project', repositoryId: 'repo', enabled: false })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[6]?.sessionId).toBeUndefined()
  expect(tools(6)?.envValues?.DOVO_TASK_MEMORY_SCOPES).toBe('[]')
  expect(runs[6]?.agent.instructions).not.toContain('Memory scopes:')
  s.preferences.save({ enableLinkedProjectsTool: true })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[7]?.sessionId).toBeUndefined()
  expect(tools(7)?.envValues?.DOVO_TASK_LINKED_PROJECTS_ENABLED).toBe('1')
  expect(runs[7]?.agent.instructions).toContain('Project links:')
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[8]?.sessionId).toBe('feature-session')
  s.preferences.save({ enableLinkedProjectsTool: false })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[9]?.sessionId).toBeUndefined()
  expect(tools(9)?.envValues?.DOVO_TASK_LINKED_PROJECTS_ENABLED).toBe('0')
  expect(runs[9]?.agent.instructions).not.toContain('Project links:')
})
it('publishes the first provider text immediately and batches subsequent tokens', async () => {
  const s = await setup()
  const run = vi.fn<AgentAdapter['run']>(async (input) => {
    input.onText('First token')
    expect(s.store.task(input.taskId!).messages.at(-1)?.text).toBe('First token')
    input.onText(' and second')
    expect(s.store.task(input.taskId!).messages.at(-1)?.text).toBe('First token')
    input.onTextBoundary?.()
    expect(s.store.task(input.taskId!).messages.at(-1)?.text).toBe('First token and second')
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const task = s.tasks.create({
    title: 'Streaming',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Reply',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(run).toHaveBeenCalledOnce()
  expect(s.store.task(task.id).status).toBe('review')
})
it('starts due follow-ups and chained drafts from the host scheduler', async () => {
  const s = await setup()
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      run.onText('Done')
    },
  })
  const source = s.tasks.create({
    title: 'Source',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'First',
  })
  await (
    await s.tasks.start(source.id)
  ).done
  const follower = s.tasks.create({
    title: 'Follower',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Second',
  })
  s.store.updateTask(follower.id, (task) => ({
    ...task,
    startAfter: { taskId: source.id, messageId: 'chain', text: '' },
  }))
  await s.tasks.runScheduled()
  expect(s.store.task(follower.id).startAfter).toBeUndefined()
  expect(s.store.task(follower.id).status).not.toBe('draft')
  s.store.updateTask(source.id, (task) => ({
    ...task,
    scheduledMessages: [
      { id: 'later', text: 'Check CI', at: new Date(Date.now() - 1000).toISOString() },
    ],
  }))
  await s.tasks.runScheduled()
  expect(s.store.task(source.id).scheduledMessages).toEqual([])
  expect(
    s.store.task(source.id).queue?.some((message) => message.id === 'later') ||
      s.store.task(source.id).messages.some((message) => message.id === 'later'),
  ).toBe(true)
})
it('stores streamed Claude tool input once, in the finished tool row', async () => {
  const s = await setup()
  const input = { file_path: 'notes.md', content: 'First line. Second line.' }
  const streamed = (delta: Record<string, unknown>) => ({
    type: 'stream_event',
    event: { type: 'content_block_delta', index: 0, delta },
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      run.onEvent?.('stream_event', streamed({ type: 'text_delta', text: 'Saving notes' }))
      run.onText('Saving notes')
      run.onEvent?.(
        'stream_event',
        streamed({ type: 'citations_delta', citation: { cited_text: 'Source' } }),
      )
      for (const partial_json of JSON.stringify(input).match(/.{1,12}/g)!)
        run.onEvent?.('stream_event', streamed({ type: 'input_json_delta', partial_json }))
      run.onEvent?.('assistant', {
        type: 'assistant',
        message: { content: [{ type: 'tool_use', id: 'write-1', name: 'Write', input }] },
      })
    },
  })
  const task = s.tasks.create({
    title: 'Notes',
    repositoryId: 'repo',
    agentId: '',
    objective: 'Save notes',
    harness: defaultTaskHarness('claude'),
  })
  await (
    await s.tasks.start(task.id)
  ).done

  const events = (kind: string) =>
    s.activity.list('', kind, 0, task.id).events.map(({ payload }) => JSON.parse(payload).event)
  expect(new Set(events('agent-event').map(({ event }) => event.delta.type))).toEqual(
    new Set(['text_delta', 'citations_delta']),
  )
  expect(events('tool').map(({ message }) => message.content[0].input)).toEqual([input])
  expect(s.store.task(task.id).messages.at(-1)?.text).toBe('Saving notes')
})
it('streams, resumes a task and starts a fresh session when its configuration changes', async () => {
  const s = await setup(),
    runs: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onSession('session-1')
      run.onEvent?.('tool.completed', {
        command: 'git status',
        exitCode: 0,
      })
      run.onText('Hello')
      run.onText(' world')
    },
  })
  const task = s.tasks.create({
    title: 'Test',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'First request',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(
    runs[0].agent.resources?.mcpServers.find((server) => server.name === 'dovo_task'),
  ).toMatchObject({
    enabled: true,
    transport: 'stdio',
    envValues: { DOVO_TASK_ID: task.id, DOVO_TASK_READ_ONLY: '0' },
  })
  expect(s.store.task(task.id).messages.at(-1)?.text).toBe('Hello world')
  expect(s.store.task(task.id).status).toBe('review')
  expect(s.store.task(task.id).turns?.at(-1)?.runtimeHost).toBeTruthy()
  expect(s.activity.list('tool.completed', 'agent-event', 0).events[0].payload).toContain(
    'git status',
  )
  s.store.updateTaskHistory(task.id, (t) => ({
    ...t,
    messages: [
      ...t.messages,
      {
        id: 'followup',
        role: 'user',
        text: 'Follow up',
      },
    ],
  }))
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[1].sessionId).toBe('session-1')
  expect(runs[1].prompt).toBe('user: Follow up')
  s.store.patch({
    collection: 'agents',
    id: 'agent',
    changes: {
      instructions: {
        before: '',
        after: 'Changed',
      },
    },
  })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[2].sessionId).toBeUndefined()
  s.store.patch({
    collection: 'agents',
    id: 'agent',
    changes: {
      reasoning: {
        before: null,
        after: 'high',
      },
    },
  })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[3].sessionId).toBeUndefined()
  expect(runs[3].agent.reasoning).toBe('high')
})
it.each(['codex', 'claude'] as const)(
  'dispatches native %s goals without a history wrapper and retains the session',
  async (provider) => {
    const s = await setup()
    s.store.update((state) => ({
      ...state,
      agents: state.agents.map((agent) => ({ ...agent, provider })),
    }))
    const runs: AgentRun[] = []
    vi.spyOn(s.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        runs.push(run)
        run.onSession('goal-session')
        run.onText('Native response')
      },
    })
    const task = s.tasks.create({
      title: 'Goal',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: '/goal Fix tests',
    })
    await (
      await s.tasks.start(task.id)
    ).done
    expect(runs[0]).toMatchObject({
      goal: { action: 'set', objective: 'Fix tests' },
      prompt: '/goal Fix tests',
    })
    s.store.updateTaskHistory(task.id, (current) => ({
      ...current,
      contextUsage: { used: 100, limit: 100, updatedAt: new Date().toISOString() },
      messages: [...current.messages, { id: 'view-goal', role: 'user', text: '/goal' }],
    }))
    await (
      await s.tasks.start(task.id)
    ).done
    expect(runs[1]).toMatchObject({
      goal: { action: 'get' },
      prompt: '/goal',
      sessionId: 'goal-session',
    })
    expect(s.store.task(task.id).messages.some((message) => message.id === 'view-goal')).toBe(true)
  },
)

it('records a provider-confirmed manual compaction on the resumed session', async () => {
  const s = await setup()
  const runs: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onSession('session-1')
      if (run.compact)
        run.onEvent?.('item/completed', {
          item: { id: 'compact', type: 'contextCompaction' },
        })
      else run.onText('Initial answer')
    },
  })
  const task = s.tasks.create({
    title: 'Compaction',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'First request',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  s.store.updateTaskHistory(task.id, (current) => ({
    ...current,
    messages: [...current.messages, { id: 'compact-request', role: 'user', text: '/compact' }],
  }))
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[1]).toMatchObject({ compact: true, prompt: '/compact', sessionId: 'session-1' })
  expect(s.store.task(task.id).compactions).toMatchObject([
    { provider: 'codex', trigger: 'manual', sessionId: 'session-1', textOffset: 0 },
  ])
  expect(s.store.task(task.id).contextUsage).toBeUndefined()
})
it('runs two threads in the same checkout and stops only the selected thread', async () => {
  const s = await setup()
  const cwd = s.store.get().repositories[0]!.path
  const decisions = new Map<string, string>()
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: vi
      .fn<AgentAdapter['run']>()
      .mockImplementationOnce(async () => writeFile(join(cwd, 'hello.txt'), 'first solo change\n'))
      .mockImplementation(async (run) => {
        decisions.set(run.taskId!, await run.approve('Command', 'test'))
        run.signal.throwIfAborted()
        run.onText('Done')
      }),
  })
  const task = s.tasks.create({
    title: 'First',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Test',
    execution: 'main',
  })
  const second = s.tasks.create({
    title: 'Second',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Test',
    execution: 'main',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  const earlierTurn = s.store.task(task.id).turns![0]!
  expect(earlierTurn.checkpoint?.sharedCheckout).toBeUndefined()
  s.store.updateTaskHistory(task.id, (current) => ({
    ...current,
    messages: [...current.messages, { id: 'shared-request', role: 'user', text: 'Work again' }],
  }))
  const execution = await s.tasks.start(task.id)
  await waitForTask(() => expect(s.approvals.list()).toHaveLength(1))
  const otherExecution = await s.tasks.start(second.id)
  await waitForTask(() => expect(s.approvals.list()).toHaveLength(2))
  await writeFile(join(cwd, 'hello.txt'), 'shared change\n')
  s.tasks.cancel(task.id)
  await expect(execution.done).rejects.toThrow('Cancelled')
  expect(s.store.task(task.id).status).toBe('cancelled')
  expect(s.store.task(second.id).status).toBe('running')
  const remaining = s.approvals.list()
  expect(remaining).toMatchObject([{ taskId: second.id }])
  s.approvals.respond(remaining[0]!.id, true)
  await otherExecution.done
  expect(s.approvals.list()).toHaveLength(0)
  expect(decisions.get(task.id)).toBe('deny')
  expect(decisions.get(second.id)).toBe('approve')
  expect(s.store.task(second.id).status).toBe('review')
  for (const id of [task.id, second.id]) {
    const turn = s.store.task(id).turns!.at(-1)!
    expect(turn.checkpoint).toMatchObject({
      sharedCheckout: true,
      after: expect.any(String),
      files: [expect.objectContaining({ path: 'hello.txt', after: 'shared change\n' })],
    })
    await expect(s.tasks.restoreFile(id, 'hello.txt', turn.id)).rejects.toMatchObject({
      status: 409,
    })
  }
  await expect(s.tasks.restoreFile(task.id, 'hello.txt', earlierTurn.id)).rejects.toThrow(
    'could overwrite changes from other threads',
  )
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async () => writeFile(join(cwd, 'hello.txt'), 'solo change\n'),
  })
  s.store.updateTaskHistory(second.id, (current) => ({
    ...current,
    messages: [
      ...current.messages,
      { id: 'solo-follow-up', role: 'user', text: 'Make a solo change' },
    ],
  }))
  await (
    await s.tasks.start(second.id)
  ).done
  expect(s.store.task(second.id).turns).toHaveLength(2)
  const turn = s.store.task(second.id).turns!.at(-1)!
  expect(turn.checkpoint?.sharedCheckout).toBeUndefined()
  await expect(s.tasks.restoreFile(second.id, 'hello.txt', turn.id)).resolves.toEqual({ ok: true })
  expect(await readFile(join(cwd, 'hello.txt'), 'utf8')).toBe('shared change\n')
})
it('holds a queued follow-up when another thread in the checkout has not stopped', async () => {
  const s = await setup()
  const [first, second] = ['First', 'Second'].map((title) =>
    s.tasks.create({ title, repositoryId: 'repo', agentId: 'agent', objective: 'Work' }),
  )
  let confirmShutdown!: () => void
  const confirmed = new Promise<void>((resolve) => {
    confirmShutdown = resolve
  })
  const run = vi.fn<AgentAdapter['run']>(async (active) => {
    await active.approve('Wait', 'Hold this turn')
    if (active.taskId === first.id)
      throw new OwnedProcessShutdownError('Provider still running', { confirmed })
    active.onText('Done')
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  try {
    const firstRun = await s.tasks.start(first.id)
    const secondRun = await s.tasks.start(second.id)
    await waitForTask(() => expect(s.approvals.list()).toHaveLength(2))
    await s.tasks.send(second.id, 'pending-follow-up', 'Continue')
    s.approvals.respond(s.approvals.list().find((item) => item.taskId === first.id)!.id, true)
    await expect(firstRun.done).rejects.toThrow('Provider still running')
    s.approvals.respond(s.approvals.list().find((item) => item.taskId === second.id)!.id, true)
    await expect(secondRun.done).rejects.toThrow('shutdown has not been confirmed')
    expect(run).toHaveBeenCalledTimes(2)
    expect(s.store.task(second.id)).toMatchObject({
      queuePaused: true,
      queue: [{ id: 'pending-follow-up' }],
      turns: [{ status: 'completed' }],
    })
  } finally {
    confirmShutdown()
  }
})
it('preserves line steering and includes it in the next agent turn', async () => {
  const s = await setup(),
    prompts: string[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      prompts.push(run.prompt)
      run.onText('Done')
    },
  })
  const task = s.tasks.create({
    title: 'Review',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Fix',
  })
  s.store.updateTask(task.id, (t) => ({
    ...t,
    files: [
      {
        path: 'a.ts',
        before: 'old',
        after: 'new',
        viewed: false,
      },
    ],
  }))
  const starting = s.tasks.start(task.id)
  s.tasks.feedback({
    id: task.id,
    path: 'a.ts',
    side: 'additions',
    start: 1,
    end: 1,
    excerpt: 'new',
    body: 'Handle cancellation',
  })
  expect(s.store.task(task.id).messages.at(-1)?.diffComment?.body).toBe('Handle cancellation')
  expect(() =>
    s.tasks.feedback({
      id: task.id,
      path: 'a.ts',
      side: 'additions',
      start: 1,
      end: 1,
      excerpt: 'stale',
      body: 'Fix',
    }),
  ).toThrow('diff changed')
  await (
    await starting
  ).done
  expect(prompts[0]).toContain('a.ts:1-1 (new version)')
  expect(prompts[0]).toContain('Handle cancellation')
})
it('queues follow-ups during a turn, deduplicates retries and drains in the chosen order', async () => {
  const s = await setup(),
    prompts: string[] = []
  let release = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      prompts.push(run.prompt)
      run.onSession('queue-session')
      if (prompts.length === 1) await gate
      run.onText('Completed')
    },
  })
  const task = s.tasks.create({
    title: 'Queue',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'First',
  })
  const execution = await s.tasks.start(task.id)
  await waitForTask(() => expect(prompts).toHaveLength(1))
  await s.tasks.send(task.id, 'second', 'Second')
  await s.tasks.send(task.id, 'second', 'Second')
  await s.tasks.send(task.id, 'third', 'Third')
  s.tasks.queue.change(task.id, 'up', 'third')
  expect(s.store.task(task.id).queue).toHaveLength(2)
  release()
  await execution.done
  expect(prompts.slice(1)).toEqual(['user: Third', 'user: Second'])
  expect(s.store.task(task.id).queue).toEqual([])
  expect(s.store.task(task.id).turns?.map((turn) => turn.status)).toEqual([
    'completed',
    'completed',
    'completed',
  ])
  expect(s.store.task(task.id).messages.filter((m) => m.id === 'second')).toHaveLength(1)
})
it('queues a new follow-up during Stop and starts it after the stopped provider exits', async () => {
  const s = await setup()
  let release = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const run = vi.fn<AgentAdapter['run']>(async (input) => {
    input.onSession('stop-session')
    if (run.mock.calls.length === 1) {
      input.onText('Partially completed')
      await gate
      input.signal.throwIfAborted()
    } else input.onText('Follow-up complete')
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const task = s.tasks.create({
    title: 'Stop then send',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'First request',
  })
  const execution = await s.tasks.start(task.id)
  const stopped = execution.done.then(
    () => undefined,
    (error: unknown) => error,
  )
  try {
    await waitForTask(() => expect(run).toHaveBeenCalledOnce())
    s.tasks.cancel(task.id)
    const send = () =>
      runClientEffect(
        s.tasks.sendEffect(task.id, 'after-stop', 'Follow up after stopping', [], false, true),
      )
    await send()
    await send()
    expect(run).toHaveBeenCalledOnce()
    expect(s.store.task(task.id).queue?.map(({ id }) => id)).toEqual(['after-stop'])
  } finally {
    release()
  }
  expect(await stopped).toMatchObject({ message: 'Cancelled by user' })
  await waitForTask(() => expect(s.store.task(task.id).status).toBe('review'))
  expect(run).toHaveBeenCalledTimes(2)
  expect(run.mock.calls[1]?.[0].prompt).toContain('Follow up after stopping')
  expect(s.store.task(task.id).messages.filter(({ id }) => id === 'after-stop')).toHaveLength(1)
})

it('keeps an automation message in a snoozed thread without waking it', async () => {
  const s = await setup()
  const task = s.tasks.create({
    title: 'Snoozed',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  const snoozedUntil = '2099-01-01T00:00:00Z'
  s.store.updateTask(task.id, (current) => ({ ...current, snoozedUntil, queuePaused: true }))
  await s.tasks.send(task.id, 'routine', 'Scheduled follow-up', [], {
    kind: 'automation',
    automationId: 'flow',
    runId: 'run',
    title: 'Daily',
  })
  expect(s.store.task(task.id)).toMatchObject({
    snoozedUntil,
    queue: [{ id: 'routine' }],
  })
  await s.tasks.send(task.id, 'human', 'Explicit follow-up')
  expect(s.store.task(task.id).snoozedUntil).toBeNull()
})

it.each(['codex', 'opencode', 'cursor'] as const)(
  'retains an unaccepted %s prompt when stopped and uses it on explicit continuation',
  async (provider) => {
    const s = await setup()
    s.store.update((workspace) => ({
      ...workspace,
      agents: workspace.agents.map((agent) => ({ ...agent, provider, permission: 'read-only' })),
    }))
    const gate = deferred<void>()
    const run = vi.fn<AgentAdapter['run']>(async (input) => {
      input.onSession('early-stop')
      if (run.mock.calls.length === 1) {
        await gate.promise
        input.signal.throwIfAborted()
      }
      input.onText('Done')
    })
    vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
    const task = s.tasks.create({
      title: 'Early stop',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Keep my first request',
    })
    const execution = await s.tasks.start(task.id)
    const stopped = execution.done.then(
      () => undefined,
      (error: unknown) => error,
    )
    try {
      await waitForTask(() => expect(run).toHaveBeenCalledOnce())
      s.tasks.cancel(task.id)
    } finally {
      gate.resolve()
    }
    expect(await stopped).toMatchObject({ message: 'Cancelled by user' })
    expect(run).toHaveBeenCalledOnce()
    expect(s.store.task(task.id).runAttempt?.promptAccepted).toBe(false)
    await (
      await s.tasks.start(task.id)
    ).done
    expect(run.mock.calls[1]?.[0].prompt).toContain('Keep my first request')
    expect(
      s.store.task(task.id).messages.filter((message) => message.role === 'user'),
    ).toHaveLength(1)
  },
)

it('pauses remaining input on cancellation and retains failed input on resume', async () => {
  const s = await setup()
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      run.onSession('interrupted')
      await run.approve('Wait', 'Fixture')
      run.signal.throwIfAborted()
    },
  })
  const task = s.tasks.create({
    title: 'Pause',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Keep this instruction',
  })
  const execution = await s.tasks.start(task.id)
  await waitForTask(() => expect(s.approvals.list()).toHaveLength(1))
  await s.tasks.send(task.id, 'followup', 'Then verify')
  s.tasks.cancel(task.id)
  await expect(execution.done).rejects.toThrow('Cancelled by user')
  expect(s.store.task(task.id).queuePaused).toBe(true)
  expect(s.store.task(task.id).queue).toHaveLength(1)
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      expect(run.prompt).toContain('Keep this instruction')
      expect(run.prompt).toContain('Then verify')
    },
  })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(s.store.task(task.id).turns?.map((turn) => turn.status)).toEqual([
    'cancelled',
    'completed',
  ])
})
it('reserves tasks before checkout preparation and isolates task model overrides', async () => {
  const s = await setup()
  const task = s.tasks.create({
    title: 'Reserve',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Test',
  })
  s.store.patch({
    collection: 'tasks',
    id: task.id,
    changes: {
      agentOverrides: {
        before: null,
        after: {
          model: 'custom-model',
          reasoning: 'high',
        },
      },
    },
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      expect(run.agent.model).toBe('custom-model')
      expect(run.agent.reasoning).toBe('high')
    },
  })
  const first = s.tasks.start(task.id)
  await expect(s.tasks.start(task.id)).rejects.toThrow('already running')
  expect(() =>
    s.store.patch({
      collection: 'tasks',
      id: task.id,
      changes: {
        archived: {
          before: null,
          after: true,
        },
      },
    }),
  ).toThrow('Stop the active turn')
  await (
    await first
  ).done
  expect(s.store.get().agents[0].model).not.toBe('custom-model')
})
it('keeps completed agent work successful when the diff refresh fails', async () => {
  const s = await setup()
  vi.spyOn(s.git, 'changes').mockRejectedValue(new Error('Review path unavailable'))
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => run.onText('Done'),
  })
  const task = s.tasks.create({
    title: 'Review failure',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Work',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(s.store.task(task.id).status).toBe('review')
  expect(s.store.task(task.id).turns?.[0].status).toBe('completed')
  expect(s.store.task(task.id).error).toContain('Could not refresh changes')
})
it('retains the full conversation when a fresh session fails after a configuration change', async () => {
  const s = await setup(),
    prompts: string[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      prompts.push(run.prompt)
      run.onSession(prompts.length === 1 ? 'original-session' : 'replacement-session')
      if (prompts.length === 2) throw new Error('Provider disconnected')
      run.onText('Completed')
    },
  })
  const task = s.tasks.create({
    title: 'Resume changed agent',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Preserve the original requirement',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  s.store.patch({
    collection: 'tasks',
    id: task.id,
    changes: {
      agentOverrides: {
        before: null,
        after: {
          model: 'another-model',
        },
      },
    },
  })
  await expect((await s.tasks.start(task.id)).done).rejects.toThrow('Provider disconnected')
  await (
    await s.tasks.start(task.id)
  ).done
  expect(prompts[2]).toContain('Preserve the original requirement')
  expect(prompts[2]).toContain('assistant: Completed')
})
it('persists separate checkpoint diffs for completed and failed turns', async () => {
  const s = await setup()
  const { writeFile } = await import('node:fs/promises')
  const { join } = await import('node:path')
  let attempt = 0
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      expect(s.store.task(s.store.get().tasks[0].id).turns?.at(-1)?.checkpoint?.before).toBeTruthy()
      await writeFile(
        join(run.cwd, 'hello.txt'),
        ++attempt === 1 ? 'first turn\n' : 'partial failure\n',
      )
      if (attempt === 2) throw new Error('Provider failed')
    },
  })
  const task = s.tasks.create({
    title: 'Checkpoints',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Edit',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  const first = s.store.task(task.id).turns?.[0]?.checkpoint
  expect(first?.files[0]).toMatchObject({
    before: 'original\n',
    after: 'first turn\n',
  })
  await expect((await s.tasks.start(task.id)).done).rejects.toThrow('Provider failed')
  const turns = s.store.task(task.id).turns
  expect(turns?.[0]?.checkpoint).toEqual(first)
  expect(turns?.[1]).toMatchObject({
    status: 'failed',
    checkpoint: {
      files: [
        {
          path: 'hello.txt',
          before: 'first turn\n',
          after: 'partial failure\n',
          viewed: false,
        },
      ],
    },
  })
})
it.each(['none', 'early', 'snapshot', 'persisted', 'manual'] as const)(
  'keeps quota failure and Stop state consistent (%s)',
  async (timing) => {
    const s = await setup()
    s.defaults.save(
      {
        ...s.defaults.get(),
        scopedSettings: {
          shared: [],
          environment: { taskBehavior: { quotaResume: true, quotaSnooze: true } },
        },
      },
      false,
    )
    const task = s.tasks.create({
      title: 'Quota Stop race',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Work',
    })
    const manualSnooze = '2099-01-01T00:00:00.000Z'
    const run = vi.fn<AgentAdapter['run']>(async (input) => {
      if (run.mock.calls.length > 1) return
      input.onEvent?.('account/rateLimits/updated', {
        rateLimits: {
          primary: {
            usedPercent: 100,
            windowDurationMins: 300,
            resetsAt: Math.floor(Date.now() / 1000) + 3600,
          },
        },
      })
      if (timing === 'early') s.tasks.cancel(task.id)
      throw new Error('Usage limit reached')
    })
    vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
    const snapshot = s.git.snapshot.bind(s.git)
    vi.spyOn(s.git, 'snapshot').mockImplementation(async (cwd, ref, signal) => {
      if (timing === 'snapshot' && ref.endsWith('/after')) s.tasks.cancel(task.id)
      return snapshot(cwd, ref, signal)
    })
    const update = s.store.updateTaskHistory.bind(s.store)
    let stopped = false
    vi.spyOn(s.store, 'updateTaskHistory').mockImplementation((id, change, receipt, action) => {
      const result = update(id, change, receipt, action)
      if (
        !stopped &&
        (timing === 'persisted' || timing === 'manual') &&
        s.store.task(task.id).quotaContinuation
      ) {
        stopped = true
        if (timing === 'manual')
          s.store.updateTask(task.id, (current) => ({
            ...current,
            snoozedUntil: manualSnooze,
          }))
        s.tasks.cancel(task.id)
      }
      return result
    })
    await expect((await s.tasks.start(task.id)).done).rejects.toThrow('Usage limit reached')
    const after = s.store.task(task.id)
    expect(after.status).toBe(timing === 'none' ? 'failed' : 'cancelled')
    expect(after.turns?.at(-1)?.status).toBe(after.status)
    const resetAt = expect.any(String)
    expect(after.quotaContinuation).toEqual(
      timing === 'none'
        ? { resume: true, turnId: after.turns?.at(-1)?.id, at: resetAt }
        : undefined,
    )
    expect(after.snoozedUntil ?? null).toBe(
      timing === 'none' ? after.quotaContinuation?.at : timing === 'manual' ? manualSnooze : null,
    )
    if (timing === 'none') {
      const expired = new Date(Date.now() - 1000).toISOString()
      s.store.updateTask(task.id, (current) => ({
        ...current,
        quotaContinuation: current.quotaContinuation && {
          ...current.quotaContinuation,
          at: expired,
        },
        snoozedUntil: expired,
      }))
    }
    await s.tasks.runScheduled()
    await waitForTask(() => expect(run).toHaveBeenCalledTimes(timing === 'none' ? 2 : 1))
  },
)
it('keeps a streaming store failure failed when Stop follows the internal abort', async () => {
  const s = await setup()
  const task = s.tasks.create({
    title: 'Store failure',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Work',
  })
  const update = s.store.updateTaskHistory.bind(s.store)
  let failed = false
  vi.spyOn(s.store, 'updateTaskHistory').mockImplementation((id, change, receipt, action) => {
    const next = change(s.store.task(id))
    if (!failed && next.messages.some((message) => message.text === 'first buffered')) {
      failed = true
      throw new Error('Streaming SQLite failure')
    }
    return update(id, change, receipt, action)
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (input) => {
      input.onText('first')
      input.onText(' buffered')
      await waitForTask(() => expect(input.signal.aborted).toBe(true))
      s.tasks.cancel(task.id)
      input.signal.throwIfAborted()
    },
  })
  await expect((await s.tasks.start(task.id)).done).rejects.toThrow('Streaming SQLite failure')
  expect(s.store.task(task.id)).toMatchObject({
    status: 'failed',
    turns: [{ status: 'failed' }],
    error: expect.stringContaining('Streaming SQLite failure'),
  })
  expect(s.store.task(task.id).quotaContinuation).toBeUndefined()
})
it('does not start provider work without a baseline and reports after-snapshot failures separately', async () => {
  const s = await setup()
  const run = vi.fn<AgentAdapter['run']>().mockResolvedValue(undefined)
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run,
  })
  const task = s.tasks.create({
    title: 'Capture failure',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Edit',
  })
  const capture = vi
    .spyOn(s.git, 'snapshot')
    .mockRejectedValueOnce(new Error('Baseline unavailable'))
  await expect((await s.tasks.start(task.id)).done).rejects.toThrow('Baseline unavailable')
  expect(run).not.toHaveBeenCalled()
  expect(s.store.task(task.id).turns).toBeUndefined()
  capture.mockRestore()
  const snapshot = s.git.snapshot.bind(s.git)
  vi.spyOn(s.git, 'snapshot')
    .mockImplementationOnce(snapshot)
    .mockRejectedValueOnce(new Error('After snapshot unavailable'))
  await (
    await s.tasks.start(task.id)
  ).done
  expect(run).toHaveBeenCalledOnce()
  expect(s.store.task(task.id)).toMatchObject({
    status: 'review',
    turns: [
      {
        status: 'completed',
        checkpoint: {
          error: 'Could not capture turn changes: After snapshot unavailable',
        },
      },
    ],
  })
})
it('retries failed-turn capture without sending another provider prompt', async () => {
  const s = await setup()
  const run = vi.fn<AgentAdapter['run']>(async () => {
    throw new Error('Provider failed')
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const task = s.tasks.create({
    title: 'Failed capture',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Work',
  })
  const snapshot = s.git.snapshot.bind(s.git)
  const capture = vi
    .spyOn(s.git, 'snapshot')
    .mockImplementationOnce(snapshot)
    .mockRejectedValueOnce(new Error('Capture unavailable'))
    .mockImplementation(snapshot)
  await expect((await s.tasks.start(task.id)).done).rejects.toThrow('Provider failed')
  expect(s.store.task(task.id)).toMatchObject({
    status: 'failed',
    runPhase: 'finalizing',
    restartRecovery: { automatic: false },
  })
  await (
    await s.tasks.start(task.id, true)
  ).done
  expect(run).toHaveBeenCalledOnce()
  expect(s.store.task(task.id)).toMatchObject({ status: 'failed', runPhase: undefined })
  expect(s.store.task(task.id).turns?.at(-1)?.checkpoint?.error).toBeUndefined()
  capture.mockRestore()
})
it('applies task permission overrides and starts a fresh provider session', async () => {
  const s = await setup()
  const runs: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onSession('permissions-session')
    },
  })
  const task = s.tasks.create({
    title: 'Permissions',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Review',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  s.store.updateTask(task.id, (task) => ({
    ...task,
    agentOverrides: {
      permission: 'read-only',
    },
  }))
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[1].agent.permission).toBe('read-only')
  expect(runs[1].sessionId).toBeUndefined()
  expect(s.store.get().agents[0].permission).toBe('ask')
})
it.each([
  { paused: false, fromQueue: false },
  { paused: true, fromQueue: false },
  { paused: false, fromQueue: true },
  { paused: true, fromQueue: true },
])(
  'steers ahead of queued input and preserves its identity and pause state: %j',
  async ({ paused, fromQueue }) => {
    const { runClientEffect } = await import('@dovo/client-runtime')
    const s = await setup()
    const runs: AgentRun[] = []
    vi.spyOn(s.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        runs.push(run)
        run.onSession('steering-session')
        if (runs.length === 1) await run.approve('Wait', 'Steering fixture')
        run.signal.throwIfAborted()
        run.onText('Done')
      },
    })
    const task = s.tasks.create({
      title: 'Steer',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Original',
    })
    const first = await s.tasks.start(task.id)
    await waitForTask(() => expect(s.approvals.list()).toHaveLength(1))
    if (fromQueue) s.tasks.queue.add(task.id, 'steering', 'Change direction now')
    s.store.updateTask(task.id, (current) => ({ ...current, snoozedUntil: '2099-01-01T00:00:00Z' }))
    await s.tasks.send(task.id, 'later', 'Do this later')
    expect(s.store.task(task.id).snoozedUntil).toBeNull()
    s.store.updateTask(task.id, (current) => ({ ...current, snoozedUntil: '2099-01-01T00:00:00Z' }))
    if (paused) s.tasks.queue.change(task.id, 'pause')
    const runId = s.store.task(task.id).activeRunId
    if (!runId) throw new Error('Expected an active run')
    if (fromQueue) await runClientEffect(s.tasks.steerQueuedEffect(task.id, 'steering', runId))
    else await s.tasks.steer(task.id, 'steering', 'Change direction now')
    expect(s.store.task(task.id).snoozedUntil).toBeNull()
    await expect(first.done).rejects.toThrow('Interrupted to apply steering')
    await waitForTask(() => expect(s.store.task(task.id).status).toBe('review'))
    expect(runs[1].sessionId).toBe('steering-session')
    expect(runs[1].prompt).toContain('Change direction now')
    expect(runs[1].prompt).not.toContain('Do this later')
    expect(s.store.task(task.id).turns?.[0].checkpoint?.after).toBeTruthy()
    await waitForTask(() => expect(runs).toHaveLength(paused ? 2 : 3))
    expect(s.store.task(task.id).queue?.map((m) => m.id)).toEqual(paused ? ['later'] : [])
    expect(runs.at(-1)?.prompt).toContain(paused ? 'Change direction now' : 'Do this later')
    await s.tasks.steer(task.id, 'steering', 'Change direction now')
    expect(s.store.task(task.id).messages.filter((m) => m.id === 'steering')).toHaveLength(1)
  },
)
it('rejects steering after the active turn has finished without queuing input', async () => {
  const s = await setup()
  const task = s.tasks.create({
    title: 'Idle',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Original',
  })
  await expect(s.tasks.steer(task.id, 'steer', 'New direction')).rejects.toThrow('turn finished')
  expect(s.store.task(task.id).queue ?? []).toEqual([])
})
it('Stop during steering leaves the instruction queued without restarting', async () => {
  const s = await setup()
  let release = () => {}
  const finishing = new Promise<void>((resolve) => {
    release = resolve
  })
  const adapter: AgentAdapter = {
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      try {
        await run.approve('Wait', 'Stop steering fixture')
      } finally {
        await finishing
      }
      run.signal.throwIfAborted()
    },
  }
  const runSpy = vi.spyOn(adapter, 'run')
  vi.spyOn(s.agents, 'get').mockResolvedValue(adapter)
  const task = s.tasks.create({
    title: 'Stop steering',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Original',
  })
  await s.tasks.start(task.id)
  await waitForTask(() => expect(s.approvals.list()).toHaveLength(1))
  const steering = s.tasks.steer(task.id, 'steering', 'New direction')
  s.tasks.cancel(task.id)
  release()
  await steering
  expect(runSpy).toHaveBeenCalledTimes(1)
  expect(s.store.task(task.id).queue?.map((m) => m.id)).toEqual(['steering'])
  expect(s.store.task(task.id).queuePaused).toBe(true)
})
it('runs a task-specific harness without a saved agent and resets sessions after harness changes', async () => {
  const s = await setup()
  const runs: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onSession('inline-session')
      run.onText('Done')
    },
  })
  s.store.update((w) => ({
    ...w,
    agents: [],
  }))
  const task = s.tasks.create({
    title: 'Inline',
    repositoryId: 'repo',
    agentId: '',
    objective: 'Work',
  })
  const harness = {
    provider: 'codex' as const,
    model: 'inline-model',
    reasoning: 'high',
    permission: 'read-only' as const,
    instructions: 'Task-specific instructions',
    endpoint: 'custom-codex',
  }
  s.store.patch({
    collection: 'tasks',
    id: task.id,
    changes: {
      harness: {
        before: task.harness,
        after: harness,
      },
    },
  })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[0].agent).toMatchObject({
    ...harness,
    instructions: expect.stringContaining(harness.instructions),
  })
  expect(s.store.get().agents).toEqual([])
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[1].sessionId).toBe('inline-session')
  s.store.patch({
    collection: 'tasks',
    id: task.id,
    changes: {
      harness: {
        before: harness,
        after: {
          ...harness,
          model: 'another-model',
        },
      },
    },
  })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[2].sessionId).toBeUndefined()
  expect(runs[2].agent.model).toBe('another-model')
})
it('applies project resources with custom-agent overrides and resets changed sessions', async () => {
  const s = await setup(),
    runs: AgentRun[] = []
  const skill = {
    name: 'review',
    description: 'Review',
    content: 'Project rules',
    enabled: true,
  }
  s.store.update((workspace) => ({
    ...workspace,
    repositories: workspace.repositories.map((repo) => ({
      ...repo,
      resources: {
        mcpServers: [],
        skills: [skill],
      },
    })),
  }))
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onSession('resources-session')
      run.onText('Done')
    },
  })
  const task = s.tasks.create({
    title: 'Resources',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Review',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[0].agent.instructions).toContain('- review: Review')
  expect(runs[0].agent.instructions).toContain('skill_read')
  expect(runs[0].agent.instructions).not.toContain('Project rules')
  expect(runs[0].agent.resources?.skills).toEqual([skill])
  s.store.update((workspace) => ({
    ...workspace,
    agents: workspace.agents.map((agent) => ({
      ...agent,
      resources: {
        mcpServers: [],
        skills: [
          {
            ...skill,
            enabled: false,
          },
        ],
      },
    })),
  }))
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[1].agent.instructions).not.toContain('Project rules')
  expect(runs[1].agent.instructions).not.toContain('- review: Review')
  expect(runs[1].sessionId).toBeUndefined()
})
it.each([false, true])(
  'steers natively without restarting or replaying accepted input (paused=%s)',
  async (paused) => {
    const s = await setup()
    const runs: AgentRun[] = []
    let release = () => {}
    const completed = new Promise<void>((resolve) => {
      release = resolve
    })
    const steer = vi.fn<AgentSteer>(async () => {})
    vi.spyOn(s.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        runs.push(run)
        run.onSession('native-session')
        if (runs.length === 1) {
          run.onText('Before steering')
          run.onTextBoundary?.()
          run.onEvent?.('item/started', {
            item: {
              type: 'commandExecution',
              id: 'ownership-command',
              command: 'echo before',
              status: 'inProgress',
            },
          })
          run.onSteer?.(steer)
          await completed
          run.onSteer?.(undefined)
        }
        run.onText('After steering')
        run.onEvent?.('item/completed', {
          item: {
            type: 'commandExecution',
            id: 'ownership-command',
            command: 'echo before',
            status: 'completed',
            aggregatedOutput: 'before',
          },
        })
      },
    })
    const task = s.tasks.create({
      title: 'Native',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Original',
    })
    const execution = await s.tasks.start(task.id)
    await waitForTask(() => expect(runs).toHaveLength(1))
    await s.tasks.send(task.id, 'later', 'Do this later')
    if (paused) s.tasks.queue.change(task.id, 'pause')
    const todos: Task['nativeTodos'] = [{ text: 'Previous work', status: 'completed' }]
    s.store.updateTask(task.id, (task) => ({ ...task, nativeTodos: todos }))
    await s.tasks.steer(task.id, 'live', 'New direction')
    expect(s.store.task(task.id).nativeTodos).toBeUndefined()
    s.store.updateTask(task.id, (task) => ({ ...task, nativeTodos: todos }))
    await s.tasks.steer(task.id, 'live', 'New direction')
    expect(s.store.task(task.id).nativeTodos).toEqual(todos)
    expect(steer).toHaveBeenCalledTimes(1)
    expect(steer).toHaveBeenCalledWith({
      id: 'live',
      prompt: 'New direction',
      attachments: [],
    })
    expect(runs[0].signal.aborted).toBe(false)
    expect(
      s.store
        .task(task.id)
        .messages.slice(-3)
        .map((m) => m.text),
    ).toEqual(['Before steering', 'New direction', ''])
    const live = s.store.task(task.id)
    expect(conversationTurns(live)).toHaveLength(1)
    expect(live.messages.every((message) => message.turnId === live.turns?.[0]?.id)).toBe(true)
    expect(live.messages[1]?.textBreaks).toEqual([15])
    release()
    await execution.done
    expect(runs).toHaveLength(paused ? 1 : 2)
    expect(s.store.task(task.id).queue?.map((m) => m.id)).toEqual(paused ? ['later'] : [])
    expect(s.store.task(task.id).turns?.every((turn) => turn.status === 'completed')).toBe(true)
    expect(s.store.task(task.id).consumedMessageIds).toContain('live')
    expect(runs[1]?.prompt).toBe(paused ? undefined : 'user: Do this later')
    expect(runs[1]?.sessionId).toBe(paused ? undefined : 'native-session')
    {
      const finished = s.store.task(task.id)
      const tools = recentTools(s.activity.list('', 'tool', 0, task.id).events)
      expect(
        conversationToolsByMessage(finished, tools).get(finished.messages[1]!.id),
      ).toHaveLength(1)
      expect(conversationToolsByMessage(finished, tools).has(finished.messages[3]!.id)).toBe(false)
    }
  },
)
it('retains unconfirmed native steering in a paused queue and does not automatically replay it', async () => {
  const s = await setup()
  let release = () => {}
  const completed = new Promise<void>((resolve) => {
    release = resolve
  })
  const steer = vi.fn<AgentSteer>(async () => {
    throw new Error('Connection closed before acknowledgement')
  })
  let ready = false
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      run.onSteer?.(steer)
      ready = true
      await completed
    },
  })
  const task = s.tasks.create({
    title: 'Native',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Original',
  })
  const execution = await s.tasks.start(task.id)
  await waitForTask(() => expect(ready).toBe(true))
  await s.tasks.steer(task.id, 'live', 'New direction')
  expect(s.store.task(task.id).error).toContain('not confirmed')
  expect(
    s.store.task(task.id).queue?.find((message) => message.id === 'live')?.steering,
  ).toBeUndefined()
  await s.tasks.steer(task.id, 'live', 'New direction')
  release()
  await execution.done
  expect(steer).toHaveBeenCalledTimes(1)
  expect(s.store.task(task.id).queuePaused).toBe(true)
  expect(s.store.task(task.id).queue?.map((m) => m.id)).toEqual(['live'])
})
it('does not strand input received between the final queue check and run cleanup', async () => {
  const s = await setup()
  const prompts: string[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      run.onSession('handoff')
      prompts.push(run.prompt)
    },
  })
  const task = s.tasks.create({
    title: 'Handoff',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Original',
  })
  const originalTask = s.store.taskSummary.bind(s.store)
  let injected = false
  vi.spyOn(s.store, 'taskSummary').mockImplementation((id) => {
    const value = originalTask(id)
    if (id === task.id && value.status === 'review' && !injected) {
      injected = true
      queueMicrotask(() => {
        void s.tasks.send(id, 'late', 'Arrived at handoff')
      })
    }
    return value
  })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(injected).toBe(true)
  expect(prompts).toEqual(['user: Original', 'user: Arrived at handoff'])
  expect(s.store.task(task.id).queue).toEqual([])
})
it.each(['pause', 'stop'] as const)(
  'preserves %s requested while native steering is awaiting acknowledgement',
  async (action) => {
    const s = await setup()
    let accept = () => {},
      finish = () => {}
    const acknowledged = new Promise<void>((resolve) => {
      accept = resolve
    })
    const completed = new Promise<void>((resolve) => {
      finish = resolve
    })
    let ready = false
    const steer = vi.fn<AgentSteer>(async () => acknowledged)
    vi.spyOn(s.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        run.onSteer?.(steer)
        ready = true
        await completed
        run.signal.throwIfAborted()
      },
    })
    const task = s.tasks.create({
      title: 'Native pause',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Original',
    })
    const execution = await s.tasks.start(task.id)
    const done = execution.done.catch(() => {})
    await waitForTask(() => expect(ready).toBe(true))
    await s.tasks.send(task.id, 'later', 'Do this later')
    const steering = s.tasks.steer(task.id, 'live', 'New direction')
    await waitForTask(() => expect(steer).toHaveBeenCalledTimes(1))
    expect(s.store.task(task.id).queue?.find((message) => message.id === 'live')?.steering).toBe(
      true,
    )
    if (action === 'stop') s.tasks.cancel(task.id)
    else s.tasks.queue.change(task.id, 'pause')
    accept()
    await steering
    finish()
    await done
    expect(s.store.task(task.id).queuePaused).toBe(true)
    expect(s.store.task(task.id).queue?.map((m) => m.id)).toEqual(['later'])
    expect(s.store.task(task.id).consumedMessageIds).toContain('live')
  },
)
it.each(['live', 'finished', 'declined'] as const)(
  'delivers Astra message-form answers when %s',
  async (timing) => {
    const s = await setup()
    const { questionPromptSchema } = await import('@dovo/protocol')
    const prompt = decode(questionPromptSchema, {
      title: 'Choose output',
      blocking: false,
      questions: [
        {
          id: 'style',
          header: 'Style',
          question: 'Which output style?',
          options: [
            {
              value: 'Compact',
              label: 'Compact',
            },
          ],
        },
      ],
    })
    const runs: AgentRun[] = []
    let finish = () => {}
    const completed = new Promise<void>((resolve) => {
      finish = resolve
    })
    const steer = vi.fn<AgentSteer>(async () => {})
    vi.spyOn(s.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        runs.push(run)
        run.onSession('astra-form-session')
        if (runs.length === 1) {
          run.onSteer?.(steer)
          run.onQuestions?.(prompt)
          if (timing === 'live') await completed
        }
        run.onText('Done')
      },
    })
    const task = s.tasks.create({
      title: 'Astra forms',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Original',
    })
    const execution = await s.tasks.start(task.id)
    await waitForTask(() => expect(s.questions.list()).toHaveLength(1))
    if (timing !== 'live') await execution.done
    const id = s.questions.list()[0].id
    s.questions.respond(
      id,
      timing === 'declined'
        ? null
        : {
            style: ['Compact'],
          },
    )
    s.questions.respond(
      id,
      timing === 'declined'
        ? null
        : {
            style: ['Compact'],
          },
    )
    await waitForTask(() =>
      expect(timing === 'live' ? steer.mock.calls.length : runs.length).toBe(
        timing === 'live' ? 1 : 2,
      ),
    )
    finish()
    await execution.done
    expect(s.questions.list()).toHaveLength(0)
    expect(s.store.task(task.id).messages.filter((m) => m.role === 'user')).toHaveLength(2)
    expect(
      s.store.task(task.id).messages.find((m) => m.role === 'user' && m.text !== 'Original')?.text,
    ).toBe(
      timing === 'declined'
        ? 'The user declined to answer:\nWhich output style?'
        : 'Which output style?\nCompact',
    )
    expect(steer).toHaveBeenCalledTimes(timing === 'live' ? 1 : 0)
  },
)
it('Stop dismisses Astra message forms without sending an answer or starting another turn', async () => {
  const s = await setup()
  const { questionPromptSchema } = await import('@dovo/protocol')
  const adapter: AgentAdapter = {
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      run.onQuestions?.(
        decode(questionPromptSchema, {
          title: 'Optional',
          blocking: false,
          questions: [
            {
              id: 'one',
              header: '',
              question: 'Any context?',
            },
          ],
        }),
      )
      await run.approve('Wait', 'Fixture')
      run.signal.throwIfAborted()
    },
  }
  const runSpy = vi.spyOn(adapter, 'run')
  vi.spyOn(s.agents, 'get').mockResolvedValue(adapter)
  const task = s.tasks.create({
    title: 'Stop form',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Original',
  })
  const execution = await s.tasks.start(task.id)
  await waitForTask(() => expect(s.questions.list()).toHaveLength(1))
  s.tasks.cancel(task.id)
  await expect(execution.done).rejects.toThrow('Cancelled')
  expect(s.questions.list()).toHaveLength(0)
  expect(runSpy).toHaveBeenCalledTimes(1)
  expect(s.store.task(task.id).messages.filter((m) => m.role === 'user')).toHaveLength(1)
})
it('queues a second form answer while the first native steering acknowledgement is pending', async () => {
  const s = await setup()
  const { questionPromptSchema } = await import('@dovo/protocol')
  let accept = () => {},
    finish = () => {}
  const acknowledged = new Promise<void>((resolve) => {
    accept = resolve
  })
  const completed = new Promise<void>((resolve) => {
    finish = resolve
  })
  const steer = vi.fn<AgentSteer>(async () => acknowledged)
  const runs: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      if (runs.length === 1) {
        run.onSteer?.(steer)
        for (const question of ['First question?', 'Second question?'])
          run.onQuestions?.(
            decode(questionPromptSchema, {
              title: 'Question',
              blocking: false,
              questions: [
                {
                  id: 'answer',
                  header: '',
                  question,
                },
              ],
            }),
          )
        await completed
      }
    },
  })
  const task = s.tasks.create({
    title: 'Concurrent forms',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Original',
  })
  const execution = await s.tasks.start(task.id)
  await waitForTask(() => expect(s.questions.list()).toHaveLength(2))
  const [first, second] = s.questions.list()
  s.questions.respond(first.id, {
    answer: ['One'],
  })
  await waitForTask(() => expect(steer).toHaveBeenCalledTimes(1))
  s.questions.respond(second.id, {
    answer: ['Two'],
  })
  expect(s.store.task(task.id).queue?.map((m) => m.text)).toContain('Second question?\nTwo')
  accept()
  finish()
  await execution.done
  expect(
    s.store
      .task(task.id)
      .messages.filter((m) => m.role === 'user')
      .map((m) => m.text),
  ).toEqual(['Original', 'First question?\nOne', 'Second question?\nTwo'])
  expect(s.store.task(task.id).queue).toEqual([])
})
it('persists exposed reasoning once per turn item alongside tools and flushes at completion', async () => {
  const s = await setup()
  s.store.update((workspace) => ({
    ...workspace,
    agents: workspace.agents.map((agent) => ({
      ...agent,
      provider: 'codex',
    })),
  }))
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      run.onEvent?.('item/started', {
        item: {
          id: 'reason',
          type: 'reasoning',
          summary: [],
          content: ['hidden'],
        },
      })
      run.onEvent?.('item/reasoning/summaryTextDelta', {
        itemId: 'reason',
        summaryIndex: 0,
        delta: 'Checking the files.',
      })
      run.onEvent?.('item/reasoning/textDelta', {
        itemId: 'reason',
        delta: 'hidden',
      })
      run.onEvent?.('item/completed', {
        item: {
          id: 'read',
          type: 'commandExecution',
          command: 'git status',
          status: 'completed',
          exitCode: 0,
        },
      })
      run.onText('Done.')
    },
  })
  const task = s.tasks.create({
    title: 'Reasoning',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Test activity',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  const rows = s.activity.list('', 'task-activity', 0, task.id).events
  expect(rows.map((row) => row.kind).sort()).toEqual(['reasoning', 'tool'])
  const summary = rows.find((row) => row.kind === 'reasoning')!
  expect(JSON.parse(summary.payload)).toMatchObject({
    turnId: s.store.task(task.id).turns![0]!.id,
    status: 'completed',
    reasoning: {
      text: 'Checking the files.',
    },
  })
  expect(s.activity.list('hidden', '', 0, task.id).events).toEqual([])
})
it('refuses to execute legacy task configuration with a provider different from its first turn', async () => {
  const s = await setup()
  s.store.update((workspace) => ({
    ...workspace,
    tasks: [
      {
        id: 'legacy-provider',
        title: 'Legacy provider mismatch',
        repositoryId: 'repo',
        agentId: 'agent',
        status: 'review',
        createdAt: '',
        messages: [
          {
            id: 'first',
            role: 'user',
            text: 'Continue',
          },
        ],
        files: [],
        draft: '',
        example: false,
        harness: {
          provider: 'claude',
          model: '',
          permission: 'ask',
          endpoint: '',
          instructions: '',
        },
        turns: [
          {
            id: 'original',
            assistantId: 'answer',
            agentId: 'agent',
            provider: 'codex',
            model: '',
            startedAt: '',
            status: 'completed',
          },
        ],
      },
    ],
  }))
  const execute = vi.fn<AgentAdapter['run']>()
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: execute,
  })
  const run = await s.tasks.start('legacy-provider')
  await expect(run.done).rejects.toThrow('This task uses codex')
  expect(execute).not.toHaveBeenCalled()
})
it.each(['custom', 'built-in'] as const)(
  'uses the %s choice made in a draft for the first send, including its instructions and resources',
  async (choice) => {
    const s = await setup(),
      runs: AgentRun[] = []
    const custom: Agent = {
      ...defaultTaskHarness('claude'),
      id: 'custom',
      name: 'Project reviewer',
      instructions: 'Review using the team conventions.',
      endpoint: 'custom-claude',
      args: ['--profile', 'review'],
      resources: {
        mcpServers: [],
        skills: [
          {
            name: 'review',
            description: 'Review',
            content: 'Use the custom review skill.',
            enabled: true,
          },
        ],
      },
    }
    const builtin = defaultTaskHarness('codex')
    const task: Task = {
      id: 'new-task',
      title: 'New task',
      repositoryId: 'repo',
      agentId: choice === 'custom' ? '' : custom.id,
      harness: choice === 'custom' ? builtin : null,
      agentOverrides:
        choice === 'built-in'
          ? {
              model: 'old-override',
            }
          : undefined,
      status: 'draft',
      createdAt: '',
      messages: [],
      files: [],
      draft: 'Review the project',
      example: false,
    }
    s.store.update((workspace) => ({
      ...workspace,
      agents: [...workspace.agents, custom],
      tasks: [...workspace.tasks, task],
    }))
    s.store.patch({
      collection: 'tasks',
      id: task.id,
      changes: {
        agentId: {
          before: task.agentId,
          after: choice === 'custom' ? custom.id : '',
        },
        harness: {
          before: task.harness,
          after: choice === 'custom' ? null : builtin,
        },
        agentOverrides: {
          before: task.agentOverrides,
          after: null,
        },
      },
    })
    if (choice === 'custom')
      s.store.patch({
        collection: 'tasks',
        id: task.id,
        changes: {
          agentOverrides: {
            before: null,
            after: {
              model: 'task-model',
              reasoning: 'high',
              permission: 'workspace-write',
            },
          },
        },
      })
    expect(s.store.task(task.id).providerLock).toBeUndefined()
    vi.spyOn(s.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        runs.push(run)
        run.onText('Reviewed')
      },
    })
    await s.tasks.send(task.id, 'first-input', 'Review the project')
    await waitForTask(() => expect(s.store.task(task.id).status).toBe('review'))
    expect(runs).toHaveLength(1)
    const configured = runs[0].agent
    const expected =
      choice === 'custom'
        ? {
            id: custom.id,
            name: custom.name,
            provider: 'claude',
            endpoint: custom.endpoint,
            args: custom.args,
            resources: custom.resources,
            model: 'task-model',
            reasoning: 'high',
            permission: 'workspace-write',
          }
        : {
            id: `task:${task.id}`,
            provider: 'codex',
            model: '',
            permission: 'full-access',
            resources: {
              mcpServers: [],
              skills: [],
            },
          }
    expect({
      ...configured,
      resources: configured.resources && {
        ...configured.resources,
        mcpServers: configured.resources.mcpServers.filter((server) => server.name !== 'dovo_task'),
      },
    }).toMatchObject(expected)
    expect(configured.args).toEqual(choice === 'custom' ? custom.args : undefined)
    expect(configured.instructions.includes(custom.instructions)).toBe(choice === 'custom')
    expect(configured.instructions.includes('- review: Review')).toBe(choice === 'custom')
    expect(configured.instructions).not.toContain('Use the custom review skill.')
    expect(configured.endpoint === custom.endpoint).toBe(choice === 'custom')
    expect(s.store.task(task.id).agentId).toBe(choice === 'custom' ? custom.id : '')
    expect(s.store.task(task.id).agentOverrides).toEqual(
      choice === 'custom'
        ? {
            model: 'task-model',
            reasoning: 'high',
            permission: 'workspace-write',
          }
        : undefined,
    )
    expect(s.store.get().agents.find((agent) => agent.id === custom.id)).toEqual(custom)
    expect(s.store.task(task.id).providerLock).toBe(configured.provider)
    expect(s.store.task(task.id).turns?.[0]).toMatchObject({
      agentId: configured.id,
      provider: configured.provider,
      status: 'completed',
    })
  },
)

it('settles task admission racing executor shutdown without leaving a running task', async () => {
  const { Effect, Fiber, Exit } = await import('effect')
  const s = await setup()
  const task = s.tasks.create({
    title: 'Race',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Race shutdown',
  })
  const starting = Effect.runFork(s.tasks.startEffect(task.id))
  await s.tasks.dispose()
  const result = await Effect.runPromise(Fiber.await(starting).pipe(Effect.timeout('1 second')))
  expect(Exit.isFailure(result)).toBe(true)
  expect(s.store.task(task.id).status).not.toBe('running')
})

it('settles provider output before checkpointing and rejects callbacks from a retired turn', async () => {
  const s = await setup()
  let releaseCapture = () => {}
  const capture = new Promise<void>((resolve) => {
    releaseCapture = resolve
  })
  let provider: AgentRun | undefined
  const snapshot = s.git.snapshot.bind(s.git)
  vi.spyOn(s.git, 'snapshot').mockImplementation(async (cwd, ref) => {
    if (ref.endsWith('/after')) await capture
    return snapshot(cwd, ref)
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      provider = run
      run.onSession('owned-session')
      run.onText('Finished')
    },
  })
  const task = s.tasks.create({
    title: 'Finalize',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Work',
  })
  const execution = await s.tasks.start(task.id)
  try {
    await waitForTask(() => expect(s.store.task(task.id).runPhase).toBe('finalizing'))
    const turn = s.store.task(task.id).turns?.at(-1)
    expect(turn?.status).toBe('completed')
    expect(turn?.finishedAt).toBeTruthy()
    expect(s.store.task(task.id).messages.at(-1)?.text).toBe('Finished')
    expect(() => s.tasks.requireIdle(task.id)).toThrow('active turn')
    const revision = s.store.version()
    provider?.onText('late output')
    provider?.onSession('stale-session')
    provider?.onActivity('Still working')
    provider?.onEvent?.('item/started', {
      item: { type: 'subAgentActivity', agentThreadId: 'stale', kind: 'started' },
    })
    expect(await provider?.approve('Too late', 'Must not appear')).toBe('deny')
    expect(
      await provider?.ask(
        decode(questionPromptSchema, {
          title: 'Retired provider',
          questions: [{ id: 'late', header: 'Late', question: 'Too late?', options: [] }],
        }),
      ),
    ).toBeNull()
    expect(s.store.version()).toBe(revision)
    expect(s.approvals.list()).toHaveLength(0)
    s.tasks.queue.change(task.id, 'pause')
    const steering = s.tasks.steer(task.id, 'during-finalize', 'Next request')
    await waitForTask(() => expect(s.store.task(task.id).queue?.[0]?.id).toBe('during-finalize'))
    expect(provider?.signal.aborted).toBe(false)
    expect(s.store.task(task.id).queue?.[0]?.id).toBe('during-finalize')
    releaseCapture()
    await steering
    await execution.done
    await waitForTask(() => expect(s.store.task(task.id).runPhase).toBeUndefined())
    expect(s.store.task(task.id).turns?.[0]?.finishedAt).toBe(turn?.finishedAt)
    expect(s.store.task(task.id).sessionId).toBe('owned-session')
  } finally {
    releaseCapture()
    await execution.done
  }
})

it('acknowledges retried removed submissions without resurrecting them or starting a provider', async () => {
  const s = await setup()
  const run = vi.fn<AgentAdapter['run']>()
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const task = s.tasks.create({
    title: 'Retry',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Work',
  })
  s.tasks.queue.change(task.id, 'pause')
  await s.tasks.send(task.id, 'request', 'Follow-up')
  s.tasks.queue.change(task.id, 'remove', 'request')
  expect(await s.tasks.send(task.id, 'request', 'Follow-up')).toEqual({ ok: true })
  expect(await s.tasks.steer(task.id, 'request', 'Follow-up')).toEqual({ ok: true })
  expect(s.store.task(task.id).queue).toEqual([])
  expect(run).not.toHaveBeenCalled()
})

it('keeps provider success when finalization storage fails and retries capture without another prompt', async () => {
  const s = await setup()
  const paths = ['hello.txt', 'second.txt', 'third.txt']
  const run = vi.fn<AgentAdapter['run']>(async (context) => {
    for (const path of paths) await writeFile(join(context.cwd, path), 'Finished edit\n')
    context.onText('Done')
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const task = s.tasks.create({
    title: 'Capture failure',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Do work',
  })
  const update = s.store.updateTaskHistory.bind(s.store)
  let fail = true
  vi.spyOn(s.store, 'updateTaskHistory').mockImplementation((id, fn, receipt, action) => {
    const next = fn(s.store.task(id))
    if (fail && next.status === 'review') {
      fail = false
      throw new Error('SQLite finalization failure')
    }
    return update(id, fn, receipt, action)
  })
  await (
    await s.tasks.start(task.id)
  ).done
  const completed = s.store.task(task.id).turns?.at(-1)
  expect(completed?.status).toBe('completed')
  expect(s.store.task(task.id)).toMatchObject({
    status: 'review',
    runPhase: 'finalizing',
    queuePaused: true,
  })
  expect(s.store.task(task.id).error).toContain('SQLite finalization failure')
  await (
    await s.tasks.start(task.id)
  ).done
  expect(run).toHaveBeenCalledTimes(1)
  expect(s.store.task(task.id).turns?.at(-1)?.finishedAt).toBe(completed?.finishedAt)
  expect(s.store.task(task.id).turns?.at(-1)?.checkpoint?.after).toBeTruthy()
  expect(s.store.task(task.id).files.map((file) => [file.path, file.preview?.kind])).toEqual(
    paths.map((path) => [path, 'deferred']),
  )
  expect(s.store.task(task.id).runPhase).toBeUndefined()
  expect(s.store.task(task.id).error).toBeUndefined()
})

it('finishes saving a completed read-only child in Git without capturing changes or repeating its prompt', async () => {
  const s = await setup()
  const run = vi.fn<AgentAdapter['run']>(async (context) => context.onText('Child answer'))
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const parent = s.tasks.create({
    title: 'Parent',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Coordinate',
  })
  const child = s.tasks.create({
    title: 'Read-only child',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Inspect',
  })
  s.store.updateTask(child.id, (task) => ({
    ...task,
    agentOverrides: { permission: 'read-only' },
    delegation: {
      parentTaskId: parent.id,
      parentRunId: 'previous-parent-attempt',
      key: 'inspect',
      completion: 'read',
    },
  }))
  const update = s.store.updateTaskHistory.bind(s.store)
  let fail = true
  vi.spyOn(s.store, 'updateTaskHistory').mockImplementation((id, change, receipt, action) => {
    if (fail && id === child.id && change(s.store.task(id)).status === 'review') {
      fail = false
      throw new Error('SQLite finalization failure')
    }
    return update(id, change, receipt, action)
  })
  const snapshot = vi.spyOn(s.git, 'snapshot')
  await (
    await s.tasks.start(child.id)
  ).done
  const completed = s.store.task(child.id).turns?.at(-1)
  expect(completed).toMatchObject({ status: 'completed' })
  expect(completed?.checkpoint).toBeUndefined()
  expect(s.store.task(child.id)).toMatchObject({ status: 'review', runPhase: 'finalizing' })

  await (
    await s.tasks.start(child.id)
  ).done

  expect(run).toHaveBeenCalledOnce()
  expect(snapshot).not.toHaveBeenCalled()
  expect(s.store.task(child.id)).toMatchObject({ status: 'review', turns: [completed] })
  expect(s.store.task(child.id).runPhase).toBeUndefined()
  expect(s.store.task(child.id).restartRecovery).toBeUndefined()
  expect(s.store.task(child.id).messages.at(-1)?.text).toBe('Child answer')
  expect(s.store.task(parent.id).messages.every(({ text }) => text !== 'Child answer')).toBe(true)
})

it('durably admits each queued turn before inspecting its checkout', async () => {
  const s = await setup()
  const { WorkspaceStore } = await import('../../storage/workspace')
  const task = s.tasks.create({
    title: 'Queue crash',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'First request',
  })
  s.tasks.queue.add(task.id, 'second-input', 'Second request')
  // First request is already in the transcript; hold the follow-up until its own turn.
  s.store.updateTask(task.id, (t) => ({
    ...t,
    restartRecovery: { kind: 'turn', automatic: false },
  }))
  const inspect = s.git.inspect.bind(s.git)
  let release = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let recovered: Task | undefined
  vi.spyOn(s.git, 'inspect').mockImplementation(async (cwd) => {
    if (s.store.task(task.id).runAttempt?.inputMessageIds.includes('second-input')) {
      recovered = new WorkspaceStore(s.db).task(task.id)
      await gate
    }
    return inspect(cwd)
  })
  const run = vi.fn<AgentAdapter['run']>(async (context) => context.onText('Done'))
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const execution = await s.tasks.start(task.id)
  try {
    await waitForTask(() => expect(recovered).toBeDefined())
    expect(recovered).toMatchObject({
      status: 'failed',
      restartRecovery: { kind: 'turn', automatic: true },
      runAttempt: { inputMessageIds: ['second-input'], promptAccepted: false },
      queue: [],
    })
    expect(recovered?.messages.some((m) => m.id === 'second-input')).toBe(true)
    expect(run).toHaveBeenCalledTimes(1)
  } finally {
    release()
    await execution.done
  }
})

it('retains legacy session consumption when admitting a new queued request', async () => {
  const s = await setup()
  const run = vi.fn<AgentAdapter['run']>(async (context) => {
    context.onSession('legacy-session')
    context.onText('Done')
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const task = s.tasks.create({
    title: 'Legacy',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Already completed original',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  s.store.updateTask(task.id, (current) => ({ ...current, consumedMessageIds: undefined }))
  s.tasks.queue.add(task.id, 'follow-up', 'New queued request')
  await (
    await s.tasks.start(task.id)
  ).done
  expect(run.mock.calls[1][0].prompt).toContain('New queued request')
  expect(run.mock.calls[1][0].prompt).not.toContain('Already completed original')
})

it('flushes streamed text at provider boundaries and retains them on the assistant message', async () => {
  const s = await setup()
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      run.onText('Progress.')
      run.onTextBoundary?.()
      run.onTextBoundary?.()
      run.onText('Final answer.')
      run.onTextBoundary?.()
    },
  })
  const task = s.tasks.create({
    title: 'Boundaries',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Test boundaries',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  const reply = s.store.task(task.id).messages.find((message) => message.role === 'assistant')
  expect(reply).toMatchObject({ text: 'Progress.Final answer.', textBreaks: [9, 22] })
})

it.each([false, true])(
  'replaces only the current provider text and preserves sealed progress and tools (flushed=%s)',
  async (flushed) => {
    const s = await setup()
    const draft = ' \nDraft ❤️. \n'
    let taskId = ''
    const waitForFlushedText = () =>
      waitForTask(() =>
        expect(s.store.task(taskId).messages.at(-1)?.text).toBe('Progress.' + draft),
      )
    vi.spyOn(s.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        run.onText('Progress.')
        run.onTextBoundary?.()
        run.onEvent?.('item/started', {
          item: { type: 'commandExecution', id: 'tool', command: 'pwd', status: 'inProgress' },
        })
        run.onText(draft)
        if (flushed) await waitForFlushedText()
        run.onTextReplace?.('Final ❤️.', draft.length)
        run.onText(' Draft suffix.')
        run.onTextReplace?.('Final ❤️. Confirmed.', 'Final ❤️. Draft suffix.'.length)
        run.onEvent?.('item/completed', {
          item: { type: 'commandExecution', id: 'tool', command: 'pwd', status: 'completed' },
        })
      },
    })
    const task = s.tasks.create({
      title: 'Canonical response',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Finalize text',
    })
    taskId = task.id
    await (
      await s.tasks.start(task.id)
    ).done
    const finished = s.store.task(task.id)
    const reply = finished.messages.find((message) => message.role === 'assistant')
    expect(finished.status).toBe('review')
    expect(finished.error).toBeUndefined()
    expect(finished.turns?.at(-1)?.status).toBe('completed')
    expect(reply).toMatchObject({ text: 'Progress.Final ❤️. Confirmed.', textBreaks: [9] })
    const tools = recentTools(s.activity.list('', 'tool', 0, task.id).events)
    expect(tools).toMatchObject([{ status: 'completed' }])
    expect(JSON.parse(tools[0]!.payload)).toMatchObject({ toolId: 'tool' })
    expect(conversationToolsByMessage(finished, tools).get(reply!.id)).toHaveLength(1)
  },
)

it('keeps steering input and tool ownership when canonical text replaces a segment across messages', async () => {
  const s = await setup()
  let current: AgentRun | undefined
  let release = () => {}
  const completed = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      current = run
      run.onText('Earlier progress.')
      run.onTextBoundary?.()
      run.onText('Old draft.')
      run.onEvent?.('item/started', {
        item: {
          type: 'commandExecution',
          id: 'original-tool',
          command: 'pwd',
          status: 'inProgress',
        },
      })
      run.onSteer?.(async () => {})
      await completed
      run.onText('New draft.')
      run.onTextReplace?.('Canonical answer.', 'Old draft.New draft.'.length)
      run.onEvent?.('item/completed', {
        item: {
          type: 'commandExecution',
          id: 'original-tool',
          command: 'pwd',
          status: 'completed',
        },
      })
    },
  })
  const task = s.tasks.create({
    title: 'Steered response',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Original request',
  })
  const execution = await s.tasks.start(task.id)
  try {
    await waitForTask(() => expect(current).toBeDefined())
    await s.tasks.steer(task.id, 'steering-input', 'A clarification')
  } finally {
    release()
    await execution.done
  }
  const finished = s.store.task(task.id)
  expect(finished.status).toBe('review')
  expect(finished.messages.map((message) => message.text)).toEqual([
    'Original request',
    'Earlier progress.',
    'A clarification',
    'Canonical answer.',
  ])
  expect(finished.messages[1]?.textBreaks).toEqual([17])
  expect(conversationTurns(finished)).toHaveLength(1)
  const tools = recentTools(s.activity.list('', 'tool', 0, task.id).events)
  expect(tools).toMatchObject([{ status: 'completed' }])
  expect(JSON.parse(tools[0]!.payload)).toMatchObject({ toolId: 'original-tool' })
  expect(conversationToolsByMessage(finished, tools).get(finished.messages[1]!.id)).toHaveLength(1)
  expect(conversationToolsByMessage(finished, tools).has(finished.messages[3]!.id)).toBe(false)
})

it('rejects replacements that would erase text outside the provider execution', async () => {
  const s = await setup()
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      run.onText('Keep this.')
      run.onTextReplace?.('Invalid replacement.', 1000)
    },
  })
  const task = s.tasks.create({
    title: 'Invalid replacement',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Keep user input',
  })
  await expect((await s.tasks.start(task.id)).done).rejects.toThrow(
    'Provider text replacement exceeds its streamed output',
  )
  const finished = s.store.task(task.id)
  expect(finished).toMatchObject({
    status: 'failed',
    error: 'Provider text replacement exceeds its streamed output',
  })
  expect(finished.messages.map((message) => message.text)).toEqual([
    'Keep user input',
    'Keep this.',
  ])
})

it('retains separate subscription quotas and identifies a reading that arrives before account metadata', async () => {
  const s = await setup()
  let number = 0
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      number++
      run.onEvent?.('account/rateLimits/read', {
        rateLimits: { primary: { usedPercent: number * 10, windowDurationMins: 300 } },
      })
      run.onEvent?.('account/read', {
        account: { type: 'chatgpt', email: `account${number}@example.com`, planType: 'pro' },
      })
      run.onText('Done')
    },
  })
  for (let index = 0; index < 2; index++) {
    const task = s.tasks.create({
      title: 'Usage',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Check',
    })
    await (
      await s.tasks.start(task.id)
    ).done
    expect(s.store.task(task.id).turns?.at(-1)?.usageAccount?.label).toBe(
      `account${index + 1}@example.com`,
    )
  }
  expect(s.store.get().planLimits).toMatchObject([
    { account: { label: 'account1@example.com' }, usedPercent: 10 },
    { account: { label: 'account2@example.com' }, usedPercent: 20 },
  ])
})

it('persists session-owned native agents after a reply while keeping late output and replaced sessions fenced', async () => {
  const s = await setup()
  let provider: AgentRun | undefined
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      provider = run
      run.onSession('native-session')
      run.onText('Parent reply')
      run.onSubagentEvent?.(
        'item/started',
        { threadId: 'native-child', item: { type: 'commandExecution' } },
        'native-session',
      )
    },
  })
  const task = s.tasks.create({
    title: 'Native lifecycle',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Inspect',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(s.store.task(task.id).subagents?.[0]).toMatchObject({
    id: 'native-child',
    status: 'working',
    sessionLive: true,
  })
  provider?.onSubagentEvent?.(
    'turn/completed',
    { threadId: 'native-child', turn: { status: 'completed' } },
    'native-session',
  )
  expect(s.store.task(task.id).subagents?.[0]?.status).toBe('completed')
  provider?.onText('Late parent output')
  expect(s.store.task(task.id).messages.at(-1)?.text).toBe('Parent reply')
  s.store.updateTask(task.id, (task) => ({ ...task, sessionId: 'replacement-session' }))
  const revision = s.store.version()
  provider?.onSubagentEvent?.(
    'item/started',
    { threadId: 'stale-child', item: { type: 'commandExecution' } },
    'native-session',
  )
  expect(s.store.version()).toBe(revision)
})

it.each(['accept', 'reject'] as const)(
  'steers the original queued message once without a temporary duplicate: %s',
  async (outcome) => {
    const s = await setup()
    const { runClientEffect } = await import('@dovo/client-runtime')
    let acknowledge = () => {},
      finish = () => {},
      ready = false
    const ack = new Promise<void>((resolve) => {
      acknowledge = resolve
    })
    const completed = new Promise<void>((resolve) => {
      finish = resolve
    })
    const steer = vi.fn<AgentSteer>(async () => {
      await ack
      if (outcome === 'reject') throw new Error('not accepted')
    })
    vi.spyOn(s.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        run.onSteer?.(steer)
        ready = true
        await completed
      },
    })
    const task = s.tasks.create({
      title: 'Queued steering',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Original',
    })
    const execution = await s.tasks.start(task.id)
    await waitForTask(() => expect(ready).toBe(true))
    s.tasks.queue.add(task.id, 'queued-input', 'New direction')
    s.tasks.queue.add(task.id, 'later-input', 'Later')
    const runId = s.store.task(task.id).activeRunId!
    const handoff = runClientEffect(s.tasks.steerQueuedEffect(task.id, 'queued-input', runId))
    await waitForTask(() => expect(steer).toHaveBeenCalledTimes(1))
    expect(steer.mock.calls[0]?.[0].id).toBe('queued-input')
    expect(s.store.task(task.id).queue?.map((message) => message.id)).toEqual([
      'queued-input',
      'later-input',
    ])
    expect(
      s.store.task(task.id).messages.filter((message) => message.text === 'New direction'),
    ).toHaveLength(0)
    const before = s.store.task(task.id)
    const blocked = [
      () => s.tasks.queue.edit(task.id, 'queued-input', 'Edited direction', 'New direction'),
      () => s.tasks.queue.change(task.id, 'remove', 'queued-input'),
      () => s.tasks.queue.change(task.id, 'restore', 'queued-input'),
      () =>
        s.tasks.queue.restore(task.id, {
          requestId: 'restore-during-steering',
          messageId: 'queued-input',
          expectedText: 'New direction',
          expectedTurnSettings: null,
          expectedDraftTurnSettings: null,
          expectedAttachmentIds: [],
        }),
    ]
    for (const action of blocked) expect(action).toThrow('being delivered')
    expect(s.store.task(task.id)).toEqual(before)
    // A lost HTTP response retried during acknowledgement must not reinject the message.
    await runClientEffect(s.tasks.steerQueuedEffect(task.id, 'queued-input', runId))
    acknowledge()
    await handoff
    expect(s.store.task(task.id).queue?.map((message) => message.id)).toEqual(
      outcome === 'accept' ? ['later-input'] : ['queued-input', 'later-input'],
    )
    expect(
      s.store
        .task(task.id)
        .messages.filter((message) => message.text === 'New direction')
        .map((message) => message.id),
    ).toEqual(outcome === 'accept' ? ['queued-input'] : [])
    expect(s.store.task(task.id).queuePaused).toBe(outcome === 'reject')
    await runClientEffect(s.tasks.steerQueuedEffect(task.id, 'queued-input', runId))
    expect(steer).toHaveBeenCalledTimes(1)
    s.tasks.queue.change(task.id, 'pause')
    finish()
    await execution.done
  },
)

it('applies Claude steering received during finalization even when the remaining queue is paused', async () => {
  const s = await setup()
  let releaseCapture = () => {}
  const capture = new Promise<void>((resolve) => {
    releaseCapture = resolve
  })
  const snapshot = s.git.snapshot.bind(s.git)
  let captured = false
  vi.spyOn(s.git, 'snapshot').mockImplementation(async (cwd, ref) => {
    if (ref.endsWith('/after') && !captured) {
      captured = true
      await capture
    }
    return snapshot(cwd, ref)
  })
  const runs: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onSession('claude-session')
      run.onText('Done')
    },
  })
  s.store.update((workspace) => ({
    ...workspace,
    agents: workspace.agents.map((agent) => ({ ...agent, provider: 'claude' })),
  }))
  const task = s.tasks.create({
    title: 'Claude steering',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Original',
  })
  const initial = await s.tasks.start(task.id)
  try {
    await waitForTask(() => expect(s.store.task(task.id).runPhase).toBe('finalizing'))
    s.tasks.queue.add(task.id, 'later', 'Later request')
    s.tasks.queue.change(task.id, 'pause')
    const steering = s.tasks.steer(task.id, 'steer-finalizing', 'Change direction')
    await waitForTask(() =>
      expect(
        s.store.task(task.id).queue?.some((message) => message.id === 'steer-finalizing'),
      ).toBe(true),
    )
    releaseCapture()
    await steering
    await initial.done
    await waitForTask(() => expect(runs).toHaveLength(2))
    expect(runs[0].signal.aborted).toBe(false)
    expect(runs[1].sessionId).toBe('claude-session')
    expect(runs[1].prompt).toContain('Change direction')
    expect(runs[1].prompt).not.toContain('Later request')
    expect(s.store.task(task.id).queuePaused).toBe(true)
    expect(s.store.task(task.id).queue?.map((message) => message.id)).toEqual(['later'])
  } finally {
    releaseCapture()
    await initial.done
  }
})

it('persists queued model choices without changing the active run or saved agent defaults', async () => {
  const { runClientEffect } = await import('@dovo/client-runtime')
  const s = await setup()
  const runs: AgentRun[] = []
  let releaseFirst = () => {}
  const first = new Promise<void>((resolve) => {
    releaseFirst = resolve
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      if (runs.length === 1) await first
      run.onText('Done')
    },
  })
  const task = s.tasks.create({
    title: 'Models per turn',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Initial',
  })
  const original = s.store.task(task.id)
  const execution = await s.tasks.start(task.id)
  try {
    await waitForTask(() => expect(runs).toHaveLength(1))
    const send = (id: string, model: string, reasoning: string) =>
      runClientEffect(
        s.tasks.sendEffect(task.id, id, id, [], false, false, {
          provider: 'codex',
          model,
          reasoning,
        }),
      )
    await send('large', 'large-model', 'high')
    await send('small', 'small-model', 'low')
    await s.tasks.send(task.id, 'defaults', 'Use thread defaults')
    expect(runs).toHaveLength(1)
    expect(runs[0].agent.model).toBe('')
    expect(s.store.task(task.id).harness).toEqual(original.harness)
    await expect(
      runClientEffect(
        s.tasks.steerQueuedEffect(task.id, 'large', s.store.task(task.id).activeRunId!),
      ),
    ).rejects.toThrow('queued turn')
  } finally {
    releaseFirst()
    await execution.done
  }
  expect(runs.map((run) => [run.agent.model, run.agent.reasoning])).toEqual([
    ['', undefined],
    ['large-model', 'high'],
    ['small-model', 'low'],
    ['small-model', 'low'],
  ])
  const finished = s.store.task(task.id)
  expect(finished.turns?.map((turn) => [turn.model, turn.reasoning])).toEqual(
    runs.map((run) => [run.agent.model, run.agent.reasoning]),
  )
  expect(finished.harness).toEqual(original.harness)
  expect(finished.agentOverrides).toEqual({
    ...original.agentOverrides,
    model: 'small-model',
    reasoning: 'low',
    serviceTier: null,
    cyberAccessProgram: null,
  })
  expect(s.store.get().agents[0].model).toBe('')
})

it('runs input before a paused message, waits there, and drains later input only after resuming', async () => {
  const s = await setup(),
    prompts: string[] = []
  let release = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      prompts.push(run.prompt)
      run.onSession('individual-pauses')
      if (prompts.length === 1) await gate
      run.onText('Done')
    },
  })
  const task = s.tasks.create({
    title: 'Paused input',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'First',
  })
  const execution = await s.tasks.start(task.id)
  await waitForTask(() => expect(prompts).toHaveLength(1))
  await s.tasks.send(task.id, 'before', 'Run before the pause')
  await s.tasks.send(task.id, 'held', 'Hold this message')
  await s.tasks.send(task.id, 'ready', 'Run this message')
  s.tasks.queue.setPaused(task.id, 'held', true)
  release()
  await execution.done
  expect(prompts).toEqual(['user: First', 'user: Run before the pause'])
  expect(s.store.taskSummary(task.id).queue?.map((message) => message.id)).toEqual([
    'held',
    'ready',
  ])
  expect(s.store.taskSummary(task.id).queuePaused).toBeFalsy()
  await expect(s.tasks.start(task.id)).rejects.toThrow('Resume the first queued message')
  expect(prompts).toHaveLength(2)
  s.tasks.queue.setPaused(task.id, 'held', false)
  await (
    await s.tasks.start(task.id)
  ).done
  expect(prompts).toEqual([
    'user: First',
    'user: Run before the pause',
    'user: Hold this message',
    'user: Run this message',
  ])
  expect(s.store.taskSummary(task.id).queue).toEqual([])
})

it('honors a message paused while its checkout is still being prepared', async () => {
  const s = await setup()
  const task = s.tasks.create({
    title: 'Pause during preparation',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  s.tasks.queue.add(task.id, 'held', 'Run when resumed')
  let release = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const directory = s.checkouts.directory.bind(s.checkouts)
  let preparing = false
  vi.spyOn(s.checkouts, 'directory').mockImplementation(async (...args) => {
    preparing = true
    await gate
    return directory(...args)
  })
  const run = vi.fn<AgentAdapter['run']>(async (context) => context.onText('Done'))
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const starting = s.tasks.start(task.id)
  try {
    await waitForTask(() => expect(preparing).toBe(true))
    s.tasks.queue.setPaused(task.id, 'held', true)
  } finally {
    release()
  }
  await (
    await starting
  ).done
  expect(run).not.toHaveBeenCalled()
  expect(s.store.taskSummary(task.id)).toMatchObject({
    status: 'draft',
    queue: [{ id: 'held', paused: true }],
  })
  expect(s.store.taskSummary(task.id).queuePaused).toBeFalsy()
  expect(s.store.taskSummary(task.id).activeRunId).toBeUndefined()
  s.tasks.queue.setPaused(task.id, 'held', false)
  await (
    await s.tasks.start(task.id)
  ).done
  expect(run).toHaveBeenCalledTimes(1)
})

it('emits completed shell commands once with paired inputs and excludes failed or late events', async () => {
  const s = await setup()
  const completed: Array<{
    taskId: string
    turnId: string
    tool: { input?: unknown; output?: unknown }
  }> = []
  const stop = s.tasks.onCommandCompleted((event) => completed.push(event))
  let emit: AgentRun['onEvent']
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      emit = run.onEvent
      run.onSession('command-session')
      run.onEvent?.('item/started', {
        item: { id: 'create', type: 'commandExecution', command: 'git status' },
      })
      const result = {
        item: {
          id: 'create',
          type: 'commandExecution',
          exitCode: 0,
          status: 'completed',
          aggregatedOutput: 'clean',
        },
      }
      run.onEvent?.('item/completed', result)
      run.onEvent?.('item/completed', result)
      run.onEvent?.('item/completed', {
        item: {
          id: 'failed',
          type: 'commandExecution',
          command: 'git status',
          exitCode: 1,
          status: 'completed',
        },
      })
      run.onText('Done')
    },
  })
  const task = s.tasks.create({
    title: 'Command events',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Check status',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(completed).toHaveLength(1)
  expect(completed[0]).toMatchObject({
    taskId: task.id,
    tool: { input: 'git status', output: 'clean' },
  })
  expect(completed[0].turnId).toBe(s.store.task(task.id).turns?.at(-1)?.id)
  emit?.('item/completed', {
    item: { id: 'late', type: 'commandExecution', command: 'git status', status: 'completed' },
  })
  expect(completed).toHaveLength(1)
  stop()
})

it('bounds a model handover without changing saved history and resumes the replacement session', async () => {
  const s = await setup(),
    runs: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onSession(runs.length === 1 ? 'original-session' : 'handover-session')
      run.onText(runs.length === 1 ? 'Older output '.repeat(10000) : 'Done')
    },
  })
  const task = s.tasks.create({
    title: 'Budgeted handover',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Keep the original requirement',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  const oldMessages = structuredClone(s.store.task(task.id).messages)
  s.store.updateTaskHistory(task.id, (task) => ({
    ...task,
    agentOverrides: { model: 'another-model' },
    messages: [
      ...task.messages,
      { id: 'followup-budget', role: 'user', text: 'Finish the latest request' },
    ],
  }))
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[1].sessionId).toBeUndefined()
  expect(runs[1].prompt).toContain('Keep the original requirement')
  expect(runs[1].prompt).toContain('Finish the latest request')
  expect(runs[1].prompt).toContain('Earlier conversation omitted')
  expect(Buffer.byteLength(runs[1].prompt)).toBeLessThanOrEqual(64000)
  expect(s.store.task(task.id).messages.slice(0, oldMessages.length)).toEqual(oldMessages)
  s.store.updateTaskHistory(task.id, (task) => ({
    ...task,
    messages: [...task.messages, { id: 'next-budget', role: 'user', text: 'Next' }],
  }))
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[2].sessionId).toBe('handover-session')
  expect(runs[2].prompt).toBe('user: Next')
})

it('recovers a context-rejected resume and retains the original and failed pending input', async () => {
  const s = await setup(),
    runs: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      if (runs.length === 2) throw new Error('context_length_exceeded')
      run.onSession(runs.length === 1 ? 'full-session' : 'recovered-session')
      run.onText('Done')
    },
  })
  const task = s.tasks.create({
    title: 'Recover handover',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Original objective',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  s.store.updateTaskHistory(task.id, (task) => ({
    ...task,
    messages: [
      ...task.messages,
      { id: 'pending-recovery', role: 'user', text: 'Keep this pending request' },
    ],
  }))
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs).toHaveLength(3)
  expect(runs[1].sessionId).toBe('full-session')
  expect(runs[2].sessionId).toBeUndefined()
  expect(runs[2].prompt).toContain('Original objective')
  expect(runs[2].prompt).toContain('Keep this pending request')
  expect(s.store.task(task.id).sessionId).toBe('recovered-session')
  s.store.updateTaskHistory(task.id, (task) => ({
    ...task,
    messages: [...task.messages, { id: 'next-recovery', role: 'user', text: 'Next' }],
  }))
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[3].sessionId).toBe('recovered-session')
  expect(runs[3].prompt).toBe('user: Next')
})

it('replaces a provider-confirmed exhausted session before submitting pending input', async () => {
  const s = await setup(),
    runs: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onSession(runs.length === 1 ? 'exhausted' : 'replacement')
      run.onText('Done')
    },
  })
  const task = s.tasks.create({
    title: 'Full context',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Original objective',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  s.store.updateTaskHistory(task.id, (task) => ({
    ...task,
    contextUsage: { used: 200000, limit: 200000, updatedAt: new Date().toISOString() },
    messages: [...task.messages, { id: 'full-pending', role: 'user', text: 'Next request' }],
  }))
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[1].sessionId).toBeUndefined()
  expect(runs[1].prompt).toContain('Original objective')
  expect(runs[1].prompt).toContain('Next request')
  expect(s.store.task(task.id).contextUsage).toBeUndefined()
})

it('preserves accepted but unfinished input when a later continue message needs a bounded handover', async () => {
  const s = await setup(),
    runs: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onSession('original')
      run.onText(runs.length === 2 ? 'Partial output '.repeat(10000) : 'Done')
      if (runs.length === 2) throw new Error('Provider disconnected after accepting input')
    },
  })
  const task = s.tasks.create({
    title: 'Failed input',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Original scope',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  s.store.updateTaskHistory(task.id, (task) => ({
    ...task,
    messages: [
      ...task.messages,
      { id: 'unfinished-request', role: 'user', text: 'Implement the API and validate its schema' },
    ],
  }))
  await expect((await s.tasks.start(task.id)).done).rejects.toThrow('Provider disconnected')
  s.store.updateTaskHistory(task.id, (task) => ({
    ...task,
    agentOverrides: { model: 'new-model' },
    messages: [...task.messages, { id: 'continue-failed', role: 'user', text: 'Continue' }],
  }))
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[2].prompt).toContain('Original scope')
  expect(runs[2].prompt).toContain('Implement the API and validate its schema')
  expect(runs[2].prompt).toContain('user: Continue')
  expect(runs[2].prompt).toContain('Earlier conversation omitted')
})

it.each([false, true])(
  'keeps handover history bounded after an unaccepted handover is cancelled (allocatedSession=%s)',
  async (allocatedSession) => {
    const s = await setup(),
      runs: AgentRun[] = []
    let cancelGate = deferred<void>()
    vi.spyOn(s.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        runs.push(run)
        if (runs.length === 1) {
          run.onSession('original-session')
          run.onText('Completed output '.repeat(6000))
          return
        }
        if (runs.length === 2) {
          if (allocatedSession) run.onSession('unaccepted-handover-session')
          await cancelGate.promise
          run.signal.throwIfAborted()
          return
        }
        run.onSession('recovered-handover-session')
        run.onText('Continued cleanly')
      },
    })
    const task = s.tasks.create({
      title: 'Cancelled handover',
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Original objective',
    })
    await (
      await s.tasks.start(task.id)
    ).done
    const consumedAfterFirst = [...(s.store.task(task.id).consumedMessageIds ?? [])]
    expect(consumedAfterFirst.length).toBeGreaterThanOrEqual(2)
    s.store.updateTaskHistory(task.id, (current) => ({
      ...current,
      agentOverrides: { model: 'next-model' },
      messages: [
        ...current.messages,
        { id: 'first-retry', role: 'user', text: 'Address the issue' },
      ],
    }))
    const second = await s.tasks.start(task.id)
    const stopped = second.done.then(
      () => undefined,
      (error: unknown) => error,
    )
    try {
      await waitForTask(() => expect(runs).toHaveLength(2))
      s.tasks.cancel(task.id)
    } finally {
      cancelGate.resolve()
    }
    expect(await stopped).toMatchObject({ message: 'Cancelled by user' })
    expect(s.store.task(task.id).consumedMessageIds).toEqual(consumedAfterFirst)
    expect(s.store.task(task.id).sessionId).not.toBe('unaccepted-handover-session')

    s.store.updateTaskHistory(task.id, (current) => ({
      ...current,
      messages: [...current.messages, { id: 'second-retry', role: 'user', text: 'Continue' }],
    }))
    await (
      await s.tasks.start(task.id)
    ).done
    expect(runs).toHaveLength(3)
    expect(runs[2].sessionId).toBeUndefined()
    expect(runs[2].prompt).toContain('Original objective')
    expect(runs[2].prompt).toContain('Address the issue')
    expect(runs[2].prompt).toContain('Continue')
    expect(runs[2].prompt).toContain('Earlier conversation omitted')
    expect(Buffer.byteLength(runs[2].prompt)).toBeLessThanOrEqual(64000)
    expect(s.store.task(task.id).sessionId).toBe('recovered-handover-session')
  },
)

it('does not wipe consumedMessageIds when a recoverContext handover fails before acceptance', async () => {
  const s = await setup(),
    runs: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      if (runs.length === 1) {
        run.onSession('full-session')
        run.onText('Large history '.repeat(6000))
        return
      }
      if (runs.length === 2) throw new Error('context_length_exceeded')
      if (runs.length === 3) {
        run.onSession('aborted-recovery-session')
        throw new Error('Temporary provider disconnect before acceptance')
      }
      run.onSession('final-recovered-session')
      run.onText('Recovered after retry')
    },
  })
  const task = s.tasks.create({
    title: 'Interrupted recovery handover',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Original objective',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  const consumedAfterFirst = [...(s.store.task(task.id).consumedMessageIds ?? [])]
  s.store.updateTaskHistory(task.id, (current) => ({
    ...current,
    messages: [...current.messages, { id: 'after-full', role: 'user', text: 'Next step' }],
  }))
  await expect((await s.tasks.start(task.id)).done).rejects.toThrow('Temporary provider disconnect')
  expect(s.store.task(task.id).consumedMessageIds).toEqual(consumedAfterFirst)
  expect(s.store.task(task.id).sessionId).toBeUndefined()

  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs).toHaveLength(4)
  expect(runs[3].sessionId).toBeUndefined()
  expect(runs[3].prompt).toContain('Original objective')
  expect(runs[3].prompt).toContain('Next step')
  expect(runs[3].prompt).toContain('Earlier conversation omitted')
  expect(Buffer.byteLength(runs[3].prompt)).toBeLessThanOrEqual(64000)
  expect(s.store.task(task.id).sessionId).toBe('final-recovered-session')
})

it('self-heals an existing thread whose consumedMessageIds was wiped to [] after completed turns', async () => {
  const s = await setup(),
    runs: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onSession(runs.length === 1 ? 'original-session' : 'healed-session')
      run.onText(runs.length === 1 ? 'Historical reply '.repeat(6000) : 'Healed')
    },
  })
  const task = s.tasks.create({
    title: 'Self-heal wiped consumed ids',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Original objective',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  // Simulate the exact persisted state left by an earlier cancelled handover:
  // consumedMessageIds wiped to [], stale sessionAgentId, and a pending follow-up.
  s.store.updateTaskHistory(task.id, (current) => ({
    ...current,
    status: 'failed',
    sessionAgentId: 'stale-fingerprint',
    consumedMessageIds: [],
    runAttempt: {
      inputMessageIds: current.messages.map((m) => m.id),
      promptAccepted: false,
    },
    messages: [
      ...current.messages,
      { id: 'pending-after-wipe', role: 'user', text: 'Continue from where you stopped.' },
      { id: 'empty-failed-reply', role: 'assistant', text: '' },
    ],
  }))
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs).toHaveLength(2)
  expect(runs[1].sessionId).toBeUndefined()
  expect(runs[1].prompt).toContain('Original objective')
  expect(runs[1].prompt).toContain('Continue from where you stopped.')
  expect(runs[1].prompt).toContain('Earlier conversation omitted')
  expect(Buffer.byteLength(runs[1].prompt)).toBeLessThanOrEqual(64000)
  expect(s.store.task(task.id).sessionId).toBe('healed-session')
  expect(s.store.task(task.id).consumedMessageIds).toContain('pending-after-wipe')
})

it('keeps hook-repair instructions and prior output when its resumed session rejects context', async () => {
  const s = await setup(),
    runs: AgentRun[] = []
  s.store.update((workspace) => ({
    ...workspace,
    agents: workspace.agents.map((agent) => ({
      ...agent,
      resources: {
        skills: [],
        mcpServers: [],
        hooks: [
          {
            name: 'check',
            enabled: true,
            event: 'after-turn',
            timeoutSeconds: 10,
            command:
              "node -e \"const fs=require('node:fs');if(!fs.existsSync('.handover-hook')){fs.writeFileSync('.handover-hook','');process.stdout.write('Expected check failure');process.exitCode=1}\"",
          },
        ],
      },
    })),
  }))
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      if (runs.length === 2) throw new Error('context_length_exceeded')
      run.onSession(runs.length === 1 ? 'original' : 'repaired')
      run.onText(runs.length === 1 ? 'Work before hooks' : 'Repair completed')
    },
  })
  const task = s.tasks.create({
    title: 'Hook recovery',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Original requirement',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs).toHaveLength(3)
  expect(runs[2].sessionId).toBeUndefined()
  expect(runs[2].prompt).toContain('Original requirement')
  expect(runs[2].prompt).toContain('Work before hooks')
  expect(runs[2].prompt).toContain('Required project/agent checks failed')
  expect(runs[2].prompt).toContain('Expected check failure')
})

it('keeps native child approvals available after blocked context recovery but fences stopped or replaced sessions', async () => {
  const s = await setup(),
    runs: AgentRun[] = []
  const stop = vi.fn<() => Promise<void>>(async () => {})
  const approval = vi.spyOn(s.approvals, 'request').mockResolvedValue('approve')
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onSession('native-session')
      run.onNativeSession?.({ stop }, 'native-session')
      if (runs.length === 2) throw new Error('context_length_exceeded')
      run.onText('Parent reply')
      run.onSubagentEvent?.(
        'item/started',
        { threadId: 'native-child', item: { type: 'commandExecution' } },
        'native-session',
      )
    },
  })
  const task = s.tasks.create({
    title: 'Native approvals',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Inspect',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  s.store.updateTaskHistory(task.id, (task) => ({
    ...task,
    messages: [...task.messages, { id: 'blocked-context', role: 'user', text: 'Continue' }],
  }))
  await expect((await s.tasks.start(task.id)).done).rejects.toThrow(
    'background commands are still active',
  )
  expect(stop).not.toHaveBeenCalled()
  const native = runs[1].nativeAgentInteractions
  expect(native).toBeDefined()
  await expect(
    native!.approve('Command', 'Inspect files', new AbortController().signal),
  ).resolves.toBe('approve')
  expect(approval).toHaveBeenCalledTimes(1)
  s.store.updateTask(task.id, (task) => ({ ...task, status: 'cancelled' }))
  await expect(
    native!.approve('Command', 'Inspect files', new AbortController().signal),
  ).resolves.toBe('deny')
  s.store.updateTask(task.id, (task) => ({ ...task, status: 'failed', sessionId: 'replacement' }))
  await expect(
    native!.approve('Command', 'Inspect files', new AbortController().signal),
  ).resolves.toBe('deny')
  expect(approval).toHaveBeenCalledTimes(1)
})

it('blocks configuration handovers without revoking the live native session credential', async () => {
  const s = await setup(),
    runs: AgentRun[] = []
  const stop = vi.fn<() => Promise<void>>(async () => {})
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onSession('native-session')
      run.onNativeSession?.({ stop }, 'native-session')
      run.onText('Parent reply')
      run.onSubagentEvent?.(
        'item/started',
        { threadId: 'native-child', item: { type: 'commandExecution' } },
        'native-session',
      )
    },
  })
  const task = s.tasks.create({
    title: 'Native grant',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Inspect',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  const { readFile } = await import('node:fs/promises')
  const { Schema } = await import('effect')
  const { runCredentials } = await import('../../auth/run-credentials')
  const file = runs[0].agent.resources?.mcpServers.find((server) => server.name === 'dovo_task')
    ?.envValues?.DOVO_TASK_CREDENTIAL_FILE
  expect(file).toBeDefined()
  const { token } = decode(
    Schema.Struct({ token: Schema.String }),
    JSON.parse(await readFile(file!, 'utf8')),
  )
  expect(() => runCredentials(s.store).authenticate(token)).not.toThrow()
  s.store.updateTaskHistory(task.id, (task) => ({
    ...task,
    agentOverrides: { model: 'new-model' },
    messages: [...task.messages, { id: 'blocked-config', role: 'user', text: 'Continue' }],
  }))
  await expect((await s.tasks.start(task.id)).done).rejects.toThrow(
    'background commands are still active',
  )
  expect(runs).toHaveLength(1)
  expect(stop).not.toHaveBeenCalled()
  expect(() => runCredentials(s.store).authenticate(token)).not.toThrow()
})

it('keeps manual compaction available for an exhausted session after accepted input failed', async () => {
  const s = await setup(),
    runs: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onSession('full-session')
      if (run.compact)
        run.onEvent?.('item/completed', { item: { id: 'manual', type: 'contextCompaction' } })
      else run.onText('Partial result')
      if (runs.length === 2) throw new Error('Connection lost')
    },
  })
  const task = s.tasks.create({
    title: 'Manual compaction recovery',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Original',
  })
  await (
    await s.tasks.start(task.id)
  ).done
  s.store.updateTaskHistory(task.id, (task) => ({
    ...task,
    messages: [
      ...task.messages,
      { id: 'failed-before-compact', role: 'user', text: 'Implement feature' },
    ],
  }))
  await expect((await s.tasks.start(task.id)).done).rejects.toThrow('Connection lost')
  s.store.updateTaskHistory(task.id, (task) => ({
    ...task,
    contextUsage: { used: 200000, limit: 200000, updatedAt: new Date().toISOString() },
    messages: [...task.messages, { id: 'manual-compact', role: 'user', text: '/compact' }],
  }))
  await (
    await s.tasks.start(task.id)
  ).done
  expect(runs[2]).toMatchObject({ compact: true, prompt: '/compact', sessionId: 'full-session' })
})

it('aborts Stop and completes checkpoint cleanup even when its durable interrupt write fails', async () => {
  const s = await setup()
  let provider: AgentRun | undefined
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      provider = run
      await run.approve('Wait', 'Cancellation persistence failure')
      run.signal.throwIfAborted()
    },
  })
  const task = s.tasks.create({
    title: 'Stop storage failure',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Wait',
  })
  const execution = await s.tasks.start(task.id)
  await waitForTask(() => expect(s.approvals.list()).toHaveLength(1))
  const cancelQuestions = vi.spyOn(s.questions, 'cancelTask')
  vi.spyOn(s.store, 'updateTask').mockImplementationOnce(() => {
    throw new Error('interrupt disk failure')
  })
  expect(() => s.tasks.cancel(task.id)).toThrow('Could not persist all task cancellation state')
  expect(provider?.signal.aborted).toBe(true)
  expect(cancelQuestions).toHaveBeenCalledWith(task.id)
  await expect(execution.done).rejects.toThrow('Cancelled by user')
  expect(s.approvals.list()).toHaveLength(0)
  expect(s.store.task(task.id).turns?.at(-1)?.checkpoint?.after).toBeTruthy()
})

it('aborts and drains every worker before reporting a shutdown persistence failure', async () => {
  const s = await setup()
  const providers: AgentRun[] = []
  let release = () => {}
  const cleanup = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      providers.push(run)
      await run.approve('Wait', 'Shutdown persistence failure')
      await cleanup
      run.signal.throwIfAborted()
    },
  })
  const executions = []
  for (const title of ['First', 'Second']) {
    const task = s.tasks.create({
      title,
      repositoryId: 'repo',
      agentId: 'agent',
      objective: 'Wait',
      execution: 'worktree',
    })
    executions.push(await s.tasks.start(task.id))
  }
  await waitForTask(() => expect(providers).toHaveLength(2))
  vi.spyOn(s.store, 'updateTask').mockImplementationOnce(() => {
    throw new Error('restart marker disk failure')
  })
  let settled = false
  const closing = s.tasks.dispose().finally(() => {
    settled = true
  })
  const result = closing.catch((error: unknown) => error)
  try {
    await waitForTask(() => expect(providers.every((run) => run.signal.aborted)).toBe(true))
    expect(settled).toBe(false)
  } finally {
    release()
  }
  expect(await result).toMatchObject({
    message: expect.stringContaining('restart marker disk failure'),
  })
  await Promise.all(
    executions.map(({ done }) => expect(done).rejects.toThrow('Runtime shutting down')),
  )
  expect(s.approvals.list()).toHaveLength(0)
})

it('recovers other threads even when a thread in the same checkout awaits approval', async () => {
  const s = await setup()
  const other = await fixture()
  cleanups.push(other.cleanup)
  s.store.update((workspace) => ({
    ...workspace,
    repositories: [...workspace.repositories, { ...other.workspace.repositories[0], id: 'other' }],
  }))
  const tasks = ['repo', 'other', 'repo'].map((repositoryId, index) =>
    s.tasks.create({
      title: `Recovery ${index}`,
      repositoryId,
      agentId: 'agent',
      objective: 'Continue',
    }),
  )
  for (const task of tasks)
    s.store.updateTask(task.id, (current) => ({
      ...current,
      status: 'failed',
      restartRecovery: { kind: 'turn', automatic: true },
    }))
  const invoked: string[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      invoked.push(run.taskId!)
      if (run.taskId === tasks[0].id) {
        await run.approve('Wait', 'Recovery approval')
        run.signal.throwIfAborted()
      }
      run.onText('Recovered')
    },
  })
  s.tasks.continueAfterRestart(() => true)
  await waitForTask(() => {
    expect(s.approvals.list().some((item) => item.taskId === tasks[0].id)).toBe(true)
    expect(s.store.task(tasks[1].id).status).toBe('review')
    expect(s.store.task(tasks[2].id).status).toBe('review')
  })
  expect(invoked).toEqual(expect.arrayContaining(tasks.map((task) => task.id)))
  s.tasks.cancel(tasks[0].id)
})

it('drains delayed scheduler discovery and stops admitting the remaining scheduled messages', async () => {
  const { Effect } = await import('effect')
  const { ModelSelection } = await import('./model-selection')
  const s = await setup()
  const task = s.tasks.create({
    title: 'Delayed scheduled discovery',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Wait',
  })
  s.store.updateTask(task.id, (current) => ({
    ...current,
    scheduledMessages: ['first', 'second'].map((id) => ({
      id,
      text: id,
      at: new Date(0).toISOString(),
    })),
  }))
  let entered = false,
    release = () => {}
  const discovered = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.spyOn(ModelSelection.prototype, 'resolveEffect').mockImplementation((id) =>
    Effect.promise(async () => {
      entered = true
      await discovered
      s.store.updateTask(id, (current) => ({ ...current, draft: 'discovery finished' }))
    }),
  )
  const run = vi.fn<AgentAdapter['run']>(async () => {})
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const scheduled = s.tasks.runScheduled()
  await waitForTask(() => expect(entered).toBe(true))
  let closed = false
  const closing = s.tasks.dispose().then(() => {
    closed = true
  })
  try {
    // An executor handoff gives an incorrectly untracked tick time to escape shutdown.
    await Effect.runPromise(Effect.yieldNow)
    await Effect.runPromise(Effect.yieldNow)
    expect(closed).toBe(false)
  } finally {
    release()
  }
  await Promise.all([closing, scheduled])
  expect(s.store.task(task.id)).toMatchObject({
    draft: 'discovery finished',
    queue: [{ id: 'first' }],
    scheduledMessages: [{ id: 'second' }],
  })
  expect(run).not.toHaveBeenCalled()
  await s.tasks.runScheduled()
  expect(s.store.task(task.id).scheduledMessages).toHaveLength(1)
})
