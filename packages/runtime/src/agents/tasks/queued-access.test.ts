import { afterEach, expect, it, vi } from 'vite-plus/test'
import { defaultTaskHarness, queuedMessageVersion, type Agent } from '@dovo/protocol'
import { runClientEffect } from '@dovo/client-runtime'
import { startRuntime } from '../../index.js'
import { fixture } from '../../testing/fixture.js'
import { deferred, runtimeIntegration, waitForRuntime } from '../../testing/integration.js'
import type { AgentAdapter } from '../execution/types.js'

vi.setConfig(runtimeIntegration)
const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
  vi.restoreAllMocks()
})

/** A thread with one running turn and one message queued behind it. */
async function queuedBehindTurn(permission: Agent['permission']) {
  const files = await fixture()
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'queued-access-test-token-of-32-characters',
    port: 0,
  })
  cleanups.push(files.cleanup, () => runtime.close())
  const s = runtime.services
  s.store.update(() => files.workspace)
  const firstTurn = deferred<void>()
  cleanups.push(async () => firstTurn.resolve())
  const turns: Array<{ prompt: string; permission: Agent['permission'] }> = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      turns.push({ prompt: run.prompt, permission: run.agent.permission })
      if (turns.length === 1) await firstTurn.promise
      run.onText('Done')
    },
  })
  const task = s.tasks.create({
    title: 'Queue',
    repositoryId: 'repo',
    agentId: '',
    objective: 'First turn',
    harness: { ...defaultTaskHarness('codex'), permission },
  })
  await s.tasks.start(task.id)
  await waitForRuntime(() => expect(turns).toHaveLength(1))
  await s.tasks.send(task.id, 'queued', 'Queued work')
  return {
    s,
    id: task.id,
    turns,
    setAccess: (next: Agent['permission']) =>
      s.store.updateTask(task.id, (current) => ({
        ...current,
        agentOverrides: { ...current.agentOverrides, permission: next },
      })),
    finishFirstTurn: () => firstTurn.resolve(),
    idle: () =>
      waitForRuntime(() => {
        const current = s.store.taskSummary(task.id)
        expect(current.activeRunId).toBeUndefined()
        expect(current.status).toBe('review')
        return current
      }),
  }
}

const sendNow = (thread: Awaited<ReturnType<typeof queuedBehindTurn>>, version: string) =>
  runClientEffect(thread.s.tasks.sendQueuedNowEffect(thread.id, 'queued', version))

it('holds a message queued under Ask when the thread now has full access', async () => {
  const thread = await queuedBehindTurn('ask')
  thread.setAccess('full-access')
  thread.finishFirstTurn()
  const [held] = (await thread.idle()).queue ?? []
  expect(held).toMatchObject({
    id: 'queued',
    paused: true,
    accessReview: true,
    accessAtQueue: { permission: 'ask' },
  })
  expect(thread.turns).toHaveLength(1)

  thread.s.tasks.queue.setPaused(thread.id, 'queued', false)
  await thread.s.tasks.start(thread.id)
  await waitForRuntime(() => expect(thread.turns).toHaveLength(2))
  expect(thread.turns[1]).toMatchObject({ permission: 'full-access' })
  expect((await thread.idle()).queue).toEqual([])
  expect(thread.s.store.taskMessage(thread.id, 'queued')).not.toHaveProperty('accessAtQueue')
})

it('sends a held message now only after its review notice was visible', async () => {
  const thread = await queuedBehindTurn('ask')
  const seen = queuedMessageVersion(thread.s.store.taskSummary(thread.id).queue![0]!)
  thread.s.store.updateTask(thread.id, (task) => ({ ...task, queuePaused: true }))
  thread.setAccess('full-access')
  thread.finishFirstTurn()
  await thread.idle()
  await expect(sendNow(thread, seen)).rejects.toThrow('Review its new access')
  const held = thread.s.store.taskSummary(thread.id).queue![0]!
  await sendNow(thread, queuedMessageVersion(held))
  await waitForRuntime(() => expect(thread.turns).toHaveLength(2))
  await thread.idle()
})

it('applies a stricter thread setting to a queued message without a review', async () => {
  const thread = await queuedBehindTurn('full-access')
  thread.setAccess('ask')
  thread.finishFirstTurn()
  // Narrowing access stops the running turn. The queue waits for the user to resume it.
  await waitForRuntime(() =>
    expect(thread.s.store.taskSummary(thread.id)).toMatchObject({
      status: 'cancelled',
      queuePaused: true,
      activeRunId: undefined,
    }),
  )
  await thread.s.tasks.start(thread.id)
  await waitForRuntime(() => expect(thread.turns).toHaveLength(2))
  expect(thread.turns[1]).toMatchObject({ permission: 'ask' })
  await thread.idle()
})
