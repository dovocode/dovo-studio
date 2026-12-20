import { afterEach, expect, it, vi } from 'vite-plus/test'
import { randomBytes } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Effect } from 'effect'
import { startRuntime } from '../../index'
import { fixture } from '../../testing/fixture'
import { deferred, runtimeIntegration, waitForRuntime } from '../../testing/integration'
import type { AgentAdapter, AgentRun, AgentSteer } from '../../agents/execution/types'
import { queuedMessageVersion, type Task } from '@dovo/protocol'
import { ModelSelection } from '../../agents/tasks/model-selection'

vi.setConfig(runtimeIntegration)
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})
async function setup() {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const token = randomBytes(32).toString('base64url')
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  cleanups.push(() => runtime.close())
  runtime.services.store.update(() => f.workspace)
  const task = runtime.services.tasks.create({
    title: 'Continue',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'First request',
  })
  const send = (messageId: string, text: string, attachmentIds: string[] = []) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/tasks/message`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: task.id, messageId, text, attachmentIds }),
    })
  const post = (path: 'message' | 'steer' | 'queue' | 'run', input: Record<string, unknown>) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/tasks/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
  const stage = (id: string, messageId: string, text: string, input = {}) =>
    post('message', { id, messageId, text, queueOnly: true, ...input })
  return { ...runtime.services, task, send, post, stage }
}

async function sendQueuedPair(failedReads: number) {
  const s = await setup()
  let release = () => {}
  const finishA = new Promise<void>((resolve) => {
    release = resolve
  })
  const starts: Task[] = []
  const run = vi.fn<AgentAdapter['run']>(async (input) => {
    const task = s.store.task(s.task.id)
    starts.push(task)
    const message = task.runAttempt?.inputMessageIds.at(-1)
    if (message === 'a') await finishA
    input.onText(`Reply to ${message}`)
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const refresh = vi.spyOn(s.git, 'changes')
  try {
    expect((await s.send('a', 'First input')).status).toBe(200)
    await waitForRuntime(() => expect(run).toHaveBeenCalledOnce())
    expect((await s.send('b', 'Second input')).status).toBe(200)
    expect(s.store.task(s.task.id).queue?.map(({ id }) => id)).toEqual(['b'])
    refresh.mockClear()
    for (let i = 0; i < failedReads; i++)
      refresh.mockRejectedValueOnce(new Error('Diff unavailable'))
  } finally {
    release()
  }

  const expectBothTurnsFinished = async () => {
    await waitForRuntime(() => {
      expect(run).toHaveBeenCalledTimes(2)
      expect(s.store.task(s.task.id).activeRunId).toBeUndefined()
    })
    const [first, second] = starts
    expect(first.runAttempt?.inputMessageIds.at(-1)).toBe('a')
    expect(second.runAttempt?.inputMessageIds.at(-1)).toBe('b')
    expect(second.turns?.[0]).toMatchObject({
      status: 'completed',
      checkpoint: { after: expect.any(String) },
    })
    expect(second.messages.filter((item) => item.role === 'assistant' && item.text)).toMatchObject([
      { text: 'Reply to a', turnId: second.turns?.[0].id },
    ])
    const finished = s.store.task(s.task.id)
    expect(finished).toMatchObject({ status: 'review', queue: [] })
    expect(finished.error).toBeUndefined()
    expect(finished.turns?.map((turn) => turn.status)).toEqual(['completed', 'completed'])
    expect(finished.messages.filter((item) => item.role === 'assistant')).toMatchObject([
      { text: 'Reply to a', turnId: finished.turns?.[0].id },
      { text: 'Reply to b', turnId: finished.turns?.[1].id },
    ])
  }
  return { s, run, refresh, expectBothTurnsFinished }
}

it.each([0, 1])('saves A before starting queued B with %i failed diff reads', async (failures) => {
  const pair = await sendQueuedPair(failures)
  await pair.expectBothTurnsFinished()
  expect(pair.refresh).toHaveBeenCalledTimes(2 + failures)
})

it('holds B after both diff reads fail and starts it once after retry and resume', async () => {
  const { s, run, refresh, expectBothTurnsFinished } = await sendQueuedPair(2)
  await waitForRuntime(() => expect(s.store.task(s.task.id).activeRunId).toBeUndefined())
  expect(refresh).toHaveBeenCalledTimes(2)
  expect(run).toHaveBeenCalledOnce()
  expect(s.store.task(s.task.id)).toMatchObject({
    runPhase: 'finalizing',
    queuePaused: true,
    error: expect.stringContaining('Diff unavailable'),
    queue: [expect.objectContaining({ id: 'b' })],
  })
  expect((await s.post('run', { id: s.task.id, saveOnly: true })).status).toBe(200)
  await waitForRuntime(() => expect(s.store.task(s.task.id).activeRunId).toBeUndefined())
  expect(s.store.task(s.task.id).queuePaused).toBe(true)
  expect(s.store.task(s.task.id).runPhase).toBeUndefined()
  expect(run).toHaveBeenCalledOnce()
  expect((await s.post('queue', { id: s.task.id, action: 'resume' })).status).toBe(200)
  await expectBothTurnsFinished()
})

it('resuming a held queue finishes the pending save before dispatching the follow-up', async () => {
  const { s, run, refresh, expectBothTurnsFinished } = await sendQueuedPair(2)
  await waitForRuntime(() => expect(s.store.task(s.task.id).activeRunId).toBeUndefined())
  const unavailable = new Error('Diff still unavailable')
  refresh.mockRejectedValueOnce(unavailable).mockRejectedValueOnce(unavailable)
  const resume = () => s.post('queue', { id: s.task.id, action: 'resume' })
  expect((await resume()).status).toBe(200)
  await waitForRuntime(() => expect(s.store.task(s.task.id).activeRunId).toBeUndefined())
  expect(run).toHaveBeenCalledOnce()
  expect(s.store.task(s.task.id)).toMatchObject({
    queuePaused: true,
    runPhase: 'finalizing',
    error: expect.stringContaining('Diff still unavailable'),
    queue: [expect.objectContaining({ id: 'b' })],
  })
  expect((await resume()).status).toBe(200)
  await expectBothTurnsFinished()
})

it.each(['lost acknowledgement', 'competing publication'] as const)(
  'finishes with the published checkpoint after a %s',
  async (fault) => {
    const s = await setup()
    const run = vi.fn<AgentAdapter['run']>(async (input) => {
      await writeFile(join(input.cwd, 'hello.txt'), 'Agent edit')
      input.onText('Saved reply')
    })
    vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
    const command = s.git.command.bind(s.git)
    let published: string | undefined
    vi.spyOn(s.git, 'command').mockImplementation(async (cwd, args, env) => {
      if (args[0] !== 'update-ref' || !args[1]?.endsWith('/after')) return command(cwd, args, env)
      if (fault === 'competing publication') {
        published = (await command(cwd, ['rev-parse', 'HEAD^{tree}'])).trim()
        await command(cwd, ['update-ref', args[1], published, ''])
        return command(cwd, args, env)
      }
      await command(cwd, args, env)
      published = args[2]
      throw new Error('Checkpoint acknowledgement lost')
    })
    expect((await s.send('first', 'Finish this turn')).status).toBe(200)
    await waitForRuntime(() => {
      expect(run).toHaveBeenCalledOnce()
      expect(s.store.task(s.task.id).activeRunId).toBeUndefined()
    })
    const task = s.store.task(s.task.id)
    expect(published).toBeTruthy()
    expect(task.turns?.at(-1)?.checkpoint?.after).toBe(published)
    expect(task.runPhase).toBeUndefined()
    expect(task.error).toBeUndefined()
  },
)

it('retrying change capture leaves the next message paused until the queue is resumed', async () => {
  const s = await setup()
  let firstProvider: AgentRun | undefined
  const run = vi.fn<AgentAdapter['run']>(async (input) => {
    if (firstProvider) {
      firstProvider.onText('Late reply from the first turn')
      input.onText('Follow-up answer')
    } else {
      firstProvider = input
      input.onText('First answer')
    }
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const snapshot = s.git.snapshot.bind(s.git)
  vi.spyOn(s.git, 'snapshot')
    .mockImplementationOnce(snapshot)
    .mockRejectedValueOnce(new Error('Change storage unavailable'))
    .mockImplementation(snapshot)
  await (
    await s.tasks.start(s.task.id)
  ).done
  const first = s.store.task(s.task.id).turns?.at(-1)
  expect(first).toMatchObject({ status: 'completed' })
  expect(s.store.task(s.task.id)).toMatchObject({ status: 'review', runPhase: 'finalizing' })
  expect((await s.stage(s.task.id, 'next', 'Keep this queued')).status).toBe(200)

  expect((await s.post('run', { id: s.task.id })).status).toBe(200)
  await waitForRuntime(() => expect(s.store.task(s.task.id).activeRunId).toBeUndefined())
  expect(run).toHaveBeenCalledOnce()
  expect(s.store.task(s.task.id)).toMatchObject({
    status: 'review',
    queuePaused: true,
    queue: [expect.objectContaining({ id: 'next' })],
    turns: [expect.objectContaining({ id: first?.id, finishedAt: first?.finishedAt })],
  })
  expect(s.store.task(s.task.id).runPhase).toBeUndefined()

  expect((await s.post('run', { id: s.task.id, saveOnly: true })).status).toBe(200)
  expect(s.store.task(s.task.id).queue?.map((message) => message.id)).toEqual(['next'])
  expect(s.store.task(s.task.id).activeRunId).toBeUndefined()
  expect(run).toHaveBeenCalledOnce()

  expect((await s.post('queue', { id: s.task.id, action: 'resume' })).status).toBe(200)
  await waitForRuntime(() =>
    expect(s.store.task(s.task.id)).toMatchObject({
      status: 'review',
      activeRunId: undefined,
      queue: [],
      turns: [
        expect.objectContaining({ id: first?.id }),
        expect.objectContaining({ status: 'completed' }),
      ],
    }),
  )
  expect(run).toHaveBeenCalledTimes(2)
  const finished = s.store.task(s.task.id)
  expect(finished.messages.filter((message) => message.role === 'assistant')).toMatchObject([
    { text: 'First answer', turnId: first?.id },
    { text: 'Follow-up answer', turnId: finished.turns?.[1]?.id },
  ])
})

it.each([
  { status: 'completed', hidden: true },
  { status: 'in-progress', hidden: false },
  { status: 'pending', hidden: false },
] as const)(
  'a new user message hides only a finished checklist (%s)',
  async ({ status, hidden }) => {
    const s = await setup()
    const run = vi.fn<AgentAdapter['run']>(async (input) => {
      input.onSession('checklist-session')
      input.onText('Done')
    })
    vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
    await (
      await s.tasks.start(s.task.id)
    ).done
    const todos: Task['nativeTodos'] = [
      { text: 'Previous step', status: 'completed' },
      { text: 'Last step', status },
    ]
    const seed = () => s.store.updateTask(s.task.id, (task) => ({ ...task, nativeTodos: todos }))
    seed()
    expect((await s.send('empty', '')).status).toBe(400)
    expect(s.store.task(s.task.id).nativeTodos).toEqual(todos)
    expect((await s.send('next', 'New request')).status).toBe(200)
    await waitForRuntime(() => expect(s.store.task(s.task.id).status).toBe('review'))
    const remaining = hidden ? undefined : todos.filter((todo) => todo.status !== 'completed')
    await waitForRuntime(() => expect(s.store.task(s.task.id).activeRunId).toBeUndefined())
    expect(s.store.task(s.task.id).nativeTodos).toEqual(remaining)
    // Retrying a lost response must not clear a checklist published by the new turn.
    seed()
    expect((await s.send('next', 'New request')).status).toBe(200)
    expect(s.store.task(s.task.id).nativeTodos).toEqual(todos)
    await s.tasks.send(s.task.id, 'notification', 'System watch update')
    await waitForRuntime(() => expect(s.store.task(s.task.id).activeRunId).toBeUndefined())
    expect(s.store.task(s.task.id).nativeTodos).toEqual(remaining)
  },
)

it.each(['cancelled', 'failed', 'review'] as const)(
  'sending a follow-up resumes an idle %s thread and preserves queue order',
  async (status) => {
    const s = await setup()
    const run = vi.fn<AgentAdapter['run']>(async (input) => {
      input.onText('Done')
    })
    vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
    s.tasks.queue.add(s.task.id, 'earlier', 'Earlier queued request')
    s.store.updateTask(s.task.id, (task) => ({
      ...task,
      status,
      queuePaused: true,
      restartRecovery: { kind: 'turn', automatic: false },
    }))
    expect((await s.send('next', 'New follow-up')).status).toBe(200)
    await waitForRuntime(() => {
      expect(s.store.task(s.task.id).status).toBe('review')
      expect(s.store.task(s.task.id).queue ?? []).toHaveLength(0)
    })
    expect(run).toHaveBeenCalledTimes(2)
    expect(run.mock.calls[0]?.[0].prompt).toContain('Earlier queued request')
    expect(run.mock.calls[1]?.[0].prompt).toContain('New follow-up')
    expect(s.store.task(s.task.id).queuePaused).toBe(false)
    expect(s.store.task(s.task.id).restartRecovery).toBeUndefined()
  },
)
it.each(['queue', 'head', 'empty'] as const)(
  'Send now runs only the composer message with a paused %s and deduplicates retries',
  async (pause) => {
    const s = await setup()
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const run = vi.fn<AgentAdapter['run']>(async (input) => {
      await gate
      input.onText('Done')
    })
    vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
    if (pause !== 'empty') {
      s.tasks.queue.add(s.task.id, 'held-first', 'Held first request')
      s.tasks.queue.add(s.task.id, 'held-second', 'Held second request')
      if (pause === 'head') s.tasks.queue.setPaused(s.task.id, 'held-first', true)
    }
    s.store.updateTask(s.task.id, (task) => ({
      ...task,
      status: 'review',
      queuePaused: pause !== 'head',
    }))
    const held = s.store.task(s.task.id).queue ?? []
    const input = {
      id: s.task.id,
      messageId: 'direct',
      text: 'Do this now',
      sendNow: true,
      turnSettings: { provider: 'codex', model: 'large', reasoning: 'high' },
    }
    try {
      expect((await s.post('message', input)).status).toBe(200)
      await waitForRuntime(() => expect(run).toHaveBeenCalledTimes(1))
      expect(run.mock.calls[0]?.[0].prompt).toContain('Do this now')
      expect(run.mock.calls[0]?.[0].prompt).not.toContain('Held first request')
      expect(run.mock.calls[0]?.[0].prompt).not.toContain('Held second request')
      expect(run.mock.calls[0]?.[0].agent.model).toBe('large')
      expect(s.store.task(s.task.id).queue).toEqual(held)
      expect(s.store.task(s.task.id).queuePaused).toBe(pause !== 'empty')
      // A lost-response replay is acknowledged even while that turn is active.
      expect((await s.post('message', input)).status).toBe(200)
      // A different direct send cannot join or start another active turn.
      expect((await s.post('message', { ...input, messageId: 'other-direct' })).status).toBe(409)
      expect(s.store.task(s.task.id).queue).toEqual(held)
      release()
      await waitForRuntime(() => {
        expect(s.store.task(s.task.id).activeRunId).toBeUndefined()
        expect(s.store.task(s.task.id).status).toBe('review')
      })
      expect(s.store.task(s.task.id).queue).toEqual(held)
      expect(s.store.task(s.task.id).queuePaused).toBe(pause !== 'empty')
      expect((await s.post('message', input)).status).toBe(200)
      expect(run).toHaveBeenCalledTimes(1)
      expect(
        s.store.task(s.task.id).messages.filter((message) => message.id === 'direct'),
      ).toHaveLength(1)
    } finally {
      release()
    }
  },
)
it.each([{ queueOnly: true }, { preserveQueuePause: true }])(
  'rejects incompatible Send now options: %s',
  async (options) => {
    const s = await setup()
    const input = { id: s.task.id, messageId: 'invalid', text: 'Now', sendNow: true, ...options }
    expect((await s.post('message', input)).status).toBe(400)
    expect(s.store.task(s.task.id).queue ?? []).toEqual([])
  },
)

it('sends only the selected paused message immediately and keeps its settings, draft and queue order', async () => {
  const s = await setup()
  const id = s.task.id
  const run = vi.fn<AgentAdapter['run']>(async (input) => input.onText('Done'))
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  expect((await s.stage(id, 'first', 'Leave first alone')).status).toBe(200)
  expect(
    (
      await s.stage(id, 'second', 'Run second', {
        turnSettings: { provider: 'codex', model: 'large', reasoning: 'high' },
      })
    ).status,
  ).toBe(200)
  expect((await s.stage(id, 'third', 'Leave third alone')).status).toBe(200)
  s.tasks.queue.setPaused(id, 'second', true)
  s.store.updateTask(id, (task) => ({ ...task, draft: 'Still typing' }))
  const [first, second, third] = s.store.task(id).queue!
  const input = {
    id,
    action: 'send-now',
    messageId: second.id,
    expectedVersion: queuedMessageVersion(second),
  }
  expect((await s.post('queue', input)).status).toBe(200)
  await waitForRuntime(() => expect(s.store.task(id).status).toBe('review'))
  expect((await s.post('queue', input)).status).toBe(200)
  expect(run).toHaveBeenCalledOnce()
  expect(run.mock.calls[0]![0].prompt).toContain('Run second')
  expect(run.mock.calls[0]![0].agent.model).toBe('large')
  const task = s.store.task(id)
  expect(task.queue).toEqual([first, third])
  expect(task.queuePaused).toBe(true)
  expect(task.draft).toBe('Still typing')
  expect(task.messages.filter((m) => m.id === second.id)).toHaveLength(1)
})

it('rejects an immediate send after another computer edits or removes the selection', async () => {
  const s = await setup()
  const id = s.task.id
  await s.stage(id, 'one', 'Before')
  const input = {
    id,
    action: 'send-now',
    messageId: 'one',
    expectedVersion: queuedMessageVersion(s.store.task(id).queue![0]!),
  }
  s.tasks.queue.edit(id, 'one', 'After', 'Before')
  expect((await s.post('queue', input)).status).toBe(409)
  expect(s.store.task(id).queue?.[0]?.text).toBe('After')
  s.tasks.queue.change(id, 'remove', 'one')
  expect((await s.post('queue', input)).status).toBe(409)
  expect(s.store.task(id).activeRunId).toBeUndefined()
})

it('keeps a second immediate send from interrupting preparation and checks for later edits', async () => {
  const s = await setup()
  const id = s.task.id
  await s.stage(id, 'queued', 'Original')
  const input = {
    id,
    action: 'send-now',
    messageId: 'queued',
    expectedVersion: queuedMessageVersion(s.store.task(id).queue![0]!),
  }
  const run = vi.fn<AgentAdapter['run']>(async (input) => input.onText('Done'))
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const checkout = s.checkouts.directory.bind(s.checkouts)
  const chooseModel = vi.spyOn(ModelSelection.prototype, 'resolveEffect')
  const gate = deferred<void>()
  const directory = vi.spyOn(s.checkouts, 'directory').mockImplementation(async (...args) => {
    await gate.promise
    return checkout(...args)
  })
  try {
    expect((await s.post('queue', input)).status).toBe(200)
    await waitForRuntime(() => expect(directory).toHaveBeenCalledOnce())
    expect(chooseModel).toHaveBeenCalledWith(
      id,
      { id: 'queued', expectedVersion: input.expectedVersion },
      expect.any(AbortSignal),
    )
    const runId = s.store.task(id).activeRunId
    expect((await s.post('queue', input)).status).toBe(200)
    expect((await s.post('queue', { ...input, runId })).status).toBe(200)
    expect(s.store.task(id).activeRunId).toBe(runId)
    s.tasks.queue.edit(id, 'queued', 'Changed on another device', 'Original')
  } finally {
    gate.resolve()
  }
  await waitForRuntime(() => expect(s.store.task(id).activeRunId).toBeUndefined())
  expect(run).not.toHaveBeenCalled()
  expect(s.store.task(id).queue?.[0]?.text).toBe('Changed on another device')
  expect(s.store.task(id).queuePaused).toBe(true)
})

it('replays a successful steer without injecting it again and refuses a stale steer on the next run', async () => {
  const s = await setup()
  const steer = vi.fn<AgentSteer>().mockResolvedValue(undefined)
  let finish = () => {}
  const run = vi.fn<AgentAdapter['run']>(async (input) => {
    input.onSession('steering-session')
    input.onSteer?.(steer)
    await new Promise<void>((resolve) => {
      finish = resolve
    })
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const first = await s.tasks.start(s.task.id)
  try {
    await waitForRuntime(() => expect(run).toHaveBeenCalledTimes(1))
    const runId = s.store.task(s.task.id).activeRunId
    const input = { id: s.task.id, messageId: 'steer-retry', text: 'Focus the test', runId }
    const discarded = await s.post('steer', input)
    expect(discarded.status).toBe(200)
    await discarded.body?.cancel()
    expect((await s.post('steer', input)).status).toBe(200)
    expect(steer).toHaveBeenCalledTimes(1)
    expect((await s.stage(s.task.id, 'queued-steer', 'Keep this in the same run')).status).toBe(200)
    const queued = { id: s.task.id, messageId: 'queued-steer', action: 'steer', runId }
    const discardedQueue = await s.post('queue', queued)
    expect(discardedQueue.status).toBe(200)
    await discardedQueue.body?.cancel()
    expect((await s.post('queue', queued)).status).toBe(200)
    expect(steer).toHaveBeenCalledTimes(2)
    await s.stage(s.task.id, 'now', 'Send immediately')
    const now = {
      id: s.task.id,
      messageId: 'now',
      action: 'send-now',
      expectedVersion: queuedMessageVersion(s.store.task(s.task.id).queue![0]!),
    }
    expect((await s.post('queue', now)).status).toBe(409)
    expect((await s.post('queue', { ...now, runId: 'stale' })).status).toBe(409)
    expect((await s.post('queue', { ...now, runId })).status).toBe(200)
    expect((await s.post('queue', { ...now, runId })).status).toBe(200)
    expect(steer).toHaveBeenCalledTimes(3)
    expect(run).toHaveBeenCalledOnce()
    finish()
    await first.done
    expect((await s.send('next-run', 'Start a new turn')).status).toBe(200)
    await waitForRuntime(() => expect(run).toHaveBeenCalledTimes(2))
    expect((await s.post('steer', { ...input, messageId: 'stale-steer' })).status).toBe(409)
    expect(steer).toHaveBeenCalledTimes(3)
  } finally {
    finish()
  }
})

it('sending while a turn is active does not resume a deliberately paused queue', async () => {
  const s = await setup()
  let release = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const run = vi.fn<AgentAdapter['run']>(async (input) => {
    await gate
    input.onText('Done')
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  try {
    const active = await s.tasks.start(s.task.id)
    await waitForRuntime(() => expect(run).toHaveBeenCalledTimes(1))
    s.tasks.queue.change(s.task.id, 'pause')
    expect((await s.send('later', 'Wait for my resume')).status).toBe(200)
    expect(s.store.task(s.task.id).queuePaused).toBe(true)
    release()
    await active.done
    expect(run).toHaveBeenCalledTimes(1)
    expect(s.store.task(s.task.id).queue?.map((message) => message.id)).toEqual(['later'])
    expect((await s.send('later', 'Wait for my resume')).status).toBe(200)
    expect(s.store.task(s.task.id).queuePaused).toBe(true)
    expect(run).toHaveBeenCalledTimes(1)
  } finally {
    release()
  }
})

it('sending to a stopped thread with no queued messages immediately starts the new turn', async () => {
  const s = await setup()
  const run = vi.fn<AgentAdapter['run']>(async (input) => input.onText('Done'))
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  s.store.updateTask(s.task.id, (task) => ({ ...task, status: 'cancelled', queuePaused: true }))
  expect((await s.send('new', 'Continue with this change')).status).toBe(200)
  await waitForRuntime(() => {
    expect(run).toHaveBeenCalledTimes(1)
    expect(s.store.task(s.task.id).status).toBe('review')
  })
  expect(run.mock.calls[0]?.[0].prompt).toContain('Continue with this change')
})

it('reopens a settled thread only on accepted send and does not reopen on replay', async () => {
  const s = await setup()
  const run = vi.fn<AgentAdapter['run']>(async (input) => input.onText('Done'))
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  s.store.updateTask(s.task.id, (task) => ({ ...task, status: 'review', archived: true }))
  s.store.patch({
    collection: 'tasks',
    id: s.task.id,
    changes: { draft: { before: '', after: 'Continue this work' } },
  })
  expect(s.store.task(s.task.id).archived).toBe(true)
  expect((await s.send('invalid', '')).status).toBe(400)
  expect(s.store.task(s.task.id).archived).toBe(true)
  expect((await s.send('follow-up', 'Continue this work')).status).toBe(200)
  await waitForRuntime(() => {
    expect(run).toHaveBeenCalledTimes(1)
    expect(s.store.task(s.task.id).status).toBe('review')
  })
  expect(s.store.task(s.task.id)).toMatchObject({ archived: false, draft: '' })
  s.store.updateTask(s.task.id, (task) => ({ ...task, archived: true }))
  expect((await s.send('follow-up', 'Continue this work')).status).toBe(200)
  expect(s.store.task(s.task.id).archived).toBe(true)
  expect(run).toHaveBeenCalledTimes(1)
})

it('requires explicit restoration for an archived thread', async () => {
  const s = await setup()
  const archivedAt = new Date().toISOString()
  const todos: Task['nativeTodos'] = [{ text: 'Previous work', status: 'completed' }]
  s.store.updateTask(s.task.id, (task) => ({
    ...task,
    status: 'review',
    archived: true,
    archivedAt,
    nativeTodos: todos,
  }))
  expect((await s.send('follow-up', 'Continue')).status).toBe(409)
  expect(s.store.task(s.task.id)).toMatchObject({ archived: true, archivedAt })
  expect(s.store.taskSubmission(s.task.id, 'follow-up')).toBeUndefined()
  expect(s.store.task(s.task.id).nativeTodos).toEqual(todos)
})

it('reopens a settled thread on an attachment-only message after validating its files', async () => {
  const s = await setup()
  const run = vi.fn<AgentAdapter['run']>(async (input) => input.onText('Read attachment'))
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  s.store.updateTask(s.task.id, (task) => ({ ...task, status: 'review', archived: true }))
  const attachmentId = '00000000-0000-4000-8000-000000000001'
  expect((await s.send('missing-file', '', [attachmentId])).status).toBe(404)
  expect(s.store.task(s.task.id).archived).toBe(true)
  const { attachment } = await s.attachments.upload({
    taskId: s.task.id,
    id: attachmentId,
    name: 'note.txt',
    data: Buffer.from('New context').toString('base64'),
  })
  expect(s.store.task(s.task.id).archived).toBe(true)
  expect((await s.send('attachment-only', '', [attachment.id])).status).toBe(200)
  await waitForRuntime(() => {
    expect(run).toHaveBeenCalledTimes(1)
    expect(s.store.task(s.task.id).status).toBe('review')
  })
  expect(s.store.task(s.task.id).archived).toBe(false)
  expect(s.store.task(s.task.id).draftAttachments).toEqual([])
  expect(run.mock.calls[0]?.[0].attachments?.[0]?.name).toBe('note.txt')
})

it('stages several prompts on an idle thread, from its first message, and runs them in order on request', async () => {
  const s = await setup()
  const run = vi.fn<AgentAdapter['run']>(async (input) => input.onText('Done'))
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const start = vi.spyOn(s.tasks, 'startEffect')
  const blank = s.tasks.create({
    title: 'Staged',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  const { attachment } = await s.attachments.upload({
    taskId: blank.id,
    id: '00000000-0000-4000-8000-000000000002',
    name: 'context.txt',
    data: Buffer.from('Staged context').toString('base64'),
  })
  const turnSettings = { provider: 'codex', model: 'large', reasoning: 'high' }
  const first = { attachmentIds: [attachment.id], turnSettings }
  expect((await s.stage(blank.id, 'first', 'First staged', first)).status).toBe(200)
  expect((await s.stage(blank.id, 'second', 'Second staged', { plan: true })).status).toBe(200)
  expect((await s.stage(blank.id, 'third', 'Third staged')).status).toBe(200)
  // A lost-response retry is acknowledged without a second copy.
  expect((await s.stage(blank.id, 'first', 'First staged', first)).status).toBe(200)
  expect(start).not.toHaveBeenCalled()
  expect(run).not.toHaveBeenCalled()
  expect(s.store.task(blank.id)).toMatchObject({ status: 'draft', messages: [], queuePaused: true })
  const queue = s.store.task(blank.id).queue
  expect(queue?.map((message) => message.id)).toEqual(['first', 'second', 'third'])
  expect(queue?.[0]).toMatchObject({ attachments: [attachment], turnSettings })
  expect(queue?.[1]?.plan).toBe(true)
  expect(s.store.task(blank.id).draftAttachments ?? []).toEqual([])

  expect((await s.post('queue', { id: blank.id, action: 'resume' })).status).toBe(200)
  await waitForRuntime(() => {
    expect(run).toHaveBeenCalledTimes(3)
    expect(s.store.task(blank.id).status).toBe('review')
    expect(s.store.task(blank.id).queue ?? []).toHaveLength(0)
  })
  const calls = run.mock.calls.map(([input]) => input)
  expect(calls.map((input) => input.prompt)).toEqual([
    expect.stringContaining('First staged'),
    expect.stringContaining('Second staged'),
    expect.stringContaining('Third staged'),
  ])
  expect(calls[0]?.attachments?.map((file) => file.name)).toEqual(['context.txt'])
  expect(calls[0]?.agent.model).toBe('large')
  expect(calls[1]?.agent.permission).toBe('read-only')
  expect(calls[2]?.agent.permission).toBe('ask')
  expect(s.store.task(blank.id).queuePaused).toBe(false)
})

it('several normal prompts on an idle blank thread start automatically and run in order', async () => {
  const s = await setup()
  let release = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let active = 0
  let overlapped = false
  const run = vi.fn<AgentAdapter['run']>(async (input) => {
    overlapped ||= active++ > 0
    // Only the first turn waits, so the later prompts must queue behind it.
    if (run.mock.calls.length === 1) await gate
    input.onText('Done')
    active--
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const blank = s.tasks.create({
    title: 'Queued',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  const send = (messageId: string, text: string) =>
    s.post('message', { id: blank.id, messageId, text, preserveQueuePause: true })
  // No queue resume request is ever made: delivery is automatic from the first send.
  try {
    expect((await send('first', 'First queued')).status).toBe(200)
    await waitForRuntime(() => expect(run).toHaveBeenCalledTimes(1))
    expect((await send('second', 'Second queued')).status).toBe(200)
    expect((await send('third', 'Third queued')).status).toBe(200)
    // Lost-response retries of the running and the waiting prompt add no second copy.
    expect((await send('first', 'First queued')).status).toBe(200)
    expect((await send('second', 'Second queued')).status).toBe(200)
    expect(s.store.task(blank.id).queuePaused).toBe(false)
    expect(s.store.task(blank.id).queue?.map((message) => message.id)).toEqual(['second', 'third'])
    expect(run).toHaveBeenCalledTimes(1)
    release()
    await waitForRuntime(() => {
      expect(run).toHaveBeenCalledTimes(3)
      expect(s.store.task(blank.id).status).toBe('review')
      expect(s.store.task(blank.id).queue ?? []).toHaveLength(0)
      expect(s.store.task(blank.id).activeRunId).toBeUndefined()
    })
    expect(run.mock.calls.map(([input]) => input.prompt)).toEqual([
      expect.stringContaining('First queued'),
      expect.stringContaining('Second queued'),
      expect.stringContaining('Third queued'),
    ])
    expect(overlapped).toBe(false)
    // Replaying any delivered prompt is acknowledged without running it again.
    expect((await send('third', 'Third queued')).status).toBe(200)
    expect(run).toHaveBeenCalledTimes(3)
    expect(s.store.task(blank.id).queue ?? []).toHaveLength(0)
  } finally {
    release()
  }
})

it.each([false, true])(
  'automatic additions respect an idle queue pause (existing prompts: %s)',
  async (existing) => {
    const s = await setup()
    const run = vi.fn<AgentAdapter['run']>(async (input) => input.onText('Done'))
    vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
    if (existing) s.tasks.queue.add(s.task.id, 'earlier', 'Earlier queued request')
    s.store.updateTask(s.task.id, (task) => ({ ...task, status: 'review', queuePaused: true }))
    const input = {
      id: s.task.id,
      messageId: 'automatic',
      text: 'Automatically added',
      preserveQueuePause: true,
    }
    expect((await s.post('message', input)).status).toBe(200)
    expect((await s.post('message', input)).status).toBe(200)
    expect(run).not.toHaveBeenCalled()
    expect(s.store.task(s.task.id).queuePaused).toBe(true)
    expect(s.store.task(s.task.id).queue?.map((message) => message.id)).toEqual([
      ...(existing ? ['earlier'] : []),
      'automatic',
    ])
    expect((await s.send('explicit', 'Explicitly add and run')).status).toBe(200)
    await waitForRuntime(() => {
      expect(s.store.task(s.task.id).activeRunId).toBeUndefined()
      expect(s.store.task(s.task.id).queue ?? []).toHaveLength(0)
    })
    expect(run).toHaveBeenCalledTimes(existing ? 3 : 2)
  },
)

it('automatic additions respect a paused head without pausing the whole queue', async () => {
  const s = await setup()
  const run = vi.fn<AgentAdapter['run']>(async (input) => input.onText('Done'))
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  s.tasks.queue.add(s.task.id, 'head', 'Paused head')
  s.tasks.queue.setPaused(s.task.id, 'head', true)
  expect(
    (
      await s.post('message', {
        id: s.task.id,
        messageId: 'automatic',
        text: 'Wait behind the head',
        preserveQueuePause: true,
      })
    ).status,
  ).toBe(200)
  expect(run).not.toHaveBeenCalled()
  expect(s.store.task(s.task.id).queuePaused).not.toBe(true)
  expect(s.store.task(s.task.id).queue?.map(({ id, paused }) => ({ id, paused }))).toEqual([
    { id: 'head', paused: true },
    { id: 'automatic', paused: undefined },
  ])
})

it.each([
  { pause: 'queue', held: 'model' },
  { pause: 'head', held: 'model' },
  { pause: 'queue', held: 'checkout' },
  { pause: 'head', held: 'checkout' },
] as const)(
  'honors a $pause pause after acknowledging Send while $held preparation is held',
  async ({ pause, held }) => {
    const s = await setup()
    const run = vi.fn<AgentAdapter['run']>(async (input) => input.onText('Done'))
    vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
    let entered = false
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const prepare = s.checkouts.directory.bind(s.checkouts)
    const directory = vi.spyOn(s.checkouts, 'directory')
    if (held === 'model')
      vi.spyOn(ModelSelection.prototype, 'resolveEffect').mockImplementation((_id, text) =>
        text !== undefined
          ? Effect.void
          : Effect.promise(async () => {
              entered = true
              await gate
            }),
      )
    else {
      directory.mockImplementation(async (...args) => {
        entered = true
        await gate
        return prepare(...args)
      })
    }
    const sending = s.post('message', {
      id: s.task.id,
      messageId: 'automatic',
      text: 'Pause before admission',
      preserveQueuePause: true,
    })
    try {
      await waitForRuntime(() => expect(entered).toBe(true))
      expect((await sending).status).toBe(200)
      expect(s.store.task(s.task.id).activeRunId).toBeDefined()
      if (pause === 'queue') s.tasks.queue.change(s.task.id, 'pause')
      else s.tasks.queue.setPaused(s.task.id, 'automatic', true)
      release()
      await waitForRuntime(() => expect(s.store.task(s.task.id).activeRunId).toBeUndefined())
      expect(run).not.toHaveBeenCalled()
      const task = s.store.task(s.task.id)
      expect(task.activeRunId).toBeUndefined()
      expect(task.status).toBe('draft')
      expect(task.error).toBeUndefined()
      expect(directory).toHaveBeenCalledTimes(held === 'model' ? 0 : 1)
      expect(task.queue?.map((message) => message.id)).toEqual(['automatic'])
      expect(pause === 'queue' ? task.queuePaused : task.queue?.[0]?.paused).toBe(true)
    } finally {
      release()
      await sending
    }
  },
)

it('stages into a stopped, paused queue without resuming or recovering it', async () => {
  const s = await setup()
  const run = vi.fn<AgentAdapter['run']>(async (input) => input.onText('Done'))
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const start = vi.spyOn(s.tasks, 'startEffect')
  s.tasks.queue.add(s.task.id, 'earlier', 'Earlier queued request')
  const restartRecovery = { kind: 'turn', automatic: false } as const
  s.store.updateTask(s.task.id, (task) => ({
    ...task,
    status: 'cancelled',
    queuePaused: true,
    restartRecovery,
  }))
  expect((await s.stage(s.task.id, 'staged', 'Later request')).status).toBe(200)
  // An unpaused idle queue is paused by staging rather than started.
  const idle = s.tasks.create({
    title: 'Idle',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  s.store.updateTask(idle.id, (task) => ({ ...task, status: 'review', queuePaused: false }))
  expect((await s.stage(idle.id, 'idle-staged', 'Wait for me')).status).toBe(200)
  expect(start).not.toHaveBeenCalled()
  expect(run).not.toHaveBeenCalled()
  expect(s.store.task(s.task.id)).toMatchObject({
    status: 'cancelled',
    queuePaused: true,
    restartRecovery,
  })
  expect(s.store.task(s.task.id).queue?.map((message) => message.id)).toEqual(['earlier', 'staged'])
  expect(s.store.task(idle.id)).toMatchObject({ status: 'review', queuePaused: true })
  expect(s.store.task(idle.id).queue?.map((message) => message.id)).toEqual(['idle-staged'])
  const steer = { id: s.task.id, messageId: 'steer', text: 'Now', runId: 'run', queueOnly: true }
  expect((await s.post('steer', steer)).status).toBe(400)
})

it('replaying a staged message after the queue was resumed does not pause it again', async () => {
  const s = await setup()
  let release = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const run = vi.fn<AgentAdapter['run']>(async (input) => {
    await gate
    input.onText('Done')
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  try {
    s.store.updateTask(s.task.id, (task) => ({ ...task, status: 'review' }))
    expect((await s.stage(s.task.id, 'a', 'Staged A')).status).toBe(200)
    expect((await s.stage(s.task.id, 'b', 'Staged B')).status).toBe(200)
    expect(s.store.task(s.task.id).queuePaused).toBe(true)
    expect((await s.post('queue', { id: s.task.id, action: 'resume' })).status).toBe(200)
    await waitForRuntime(() => expect(run).toHaveBeenCalledTimes(1))
    expect(s.store.task(s.task.id).queuePaused).toBe(false)
    // Both the started message and the one still waiting replay as acknowledgements.
    expect((await s.stage(s.task.id, 'a', 'Staged A')).status).toBe(200)
    expect((await s.stage(s.task.id, 'b', 'Staged B')).status).toBe(200)
    expect((await s.stage(s.task.id, 'b', 'Changed B')).status).toBe(409)
    expect(s.store.task(s.task.id).queuePaused).toBe(false)
    expect(s.store.task(s.task.id).queue?.map((message) => message.id)).toEqual(['b'])
    release()
    await waitForRuntime(() => {
      expect(run).toHaveBeenCalledTimes(2)
      expect(s.store.task(s.task.id).queue ?? []).toHaveLength(0)
      expect(s.store.task(s.task.id).activeRunId).toBeUndefined()
    })
    expect(run.mock.calls[1]?.[0].prompt).toContain('Staged B')
  } finally {
    release()
  }
})
