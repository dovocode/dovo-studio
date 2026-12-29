import { afterEach, expect, it, vi } from 'vite-plus/test'
import type { AgentAdapter } from '../agents/execution/types.js'
import { startRuntime } from '../index.js'
import { fixture } from '../testing/fixture.js'
import { deferred, runtimeIntegration, waitForRuntime } from '../testing/integration.js'

vi.setConfig(runtimeIntegration)
const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
  vi.restoreAllMocks()
})

/** A parent that answered and is saving its files, and a worker whose result is not delivered yet. */
async function parentSavingItsTurn() {
  const files = await fixture()
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'finished-parent-test-token-of-32-characters',
    port: 0,
  })
  const save = deferred<void>()
  cleanups.push(
    files.cleanup,
    () => runtime.close(),
    async () => save.resolve(),
  )
  const s = runtime.services
  s.preferences.save({ enableStudioThreads: true })
  s.store.update(() => files.workspace)
  const parentPrompts: string[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      if (run.taskId === parent.id) parentPrompts.push(run.prompt)
      run.onText(run.taskId === parent.id ? `Parent answer ${parentPrompts.length}` : 'Late result')
    },
  })
  const create = (title: string) =>
    s.tasks.create({ title, repositoryId: 'repo', agentId: 'agent', objective: title })
  const parent = create('Parent')
  const worker = create('Worker')
  await (
    await s.tasks.start(worker.id)
  ).done

  const snapshot = s.git.snapshot.bind(s.git)
  let failSave = false
  vi.spyOn(s.git, 'snapshot').mockImplementation(async (cwd, ref) => {
    if (ref.endsWith('/after')) {
      await save.promise
      if (failSave) {
        failSave = false
        throw new Error('Disk is full')
      }
    }
    return snapshot(cwd, ref)
  })
  const execution = await s.tasks.start(parent.id)
  await waitForRuntime(() => expect(s.store.taskSummary(parent.id).runPhase).toBe('finalizing'))
  const [turn] = s.store.task(parent.id).turns ?? []
  expect(turn).toMatchObject({ status: 'completed' })
  return {
    s,
    id: parent.id,
    turn: turn!,
    parentPrompts,
    pause: () => s.tasks.queue.change(parent.id, 'pause'),
    deliver: async () => {
      s.threadWatch.watch(
        parent.id,
        'local',
        worker.id,
        'This computer',
        undefined,
        'spawned',
        true,
      )
      await s.threadWatch.tick()
      await s.threadWatch.tick()
    },
    finishSaving: async (outcome: 'saved' | 'failed' = 'saved') => {
      failSave = outcome === 'failed'
      save.resolve()
      await execution.done
    },
    idle: () =>
      waitForRuntime(() => {
        const task = s.store.task(parent.id)
        expect(task.activeRunId).toBeUndefined()
        expect(task.runPhase).toBeUndefined()
        return task
      }),
  }
}
type Parent = Awaited<ReturnType<typeof parentSavingItsTurn>>

const orders: Array<[string, (parent: Parent) => Promise<void>]> = [
  [
    'while the parent saves',
    async (parent) => {
      await parent.deliver()
      expect(parent.s.store.taskSummary(parent.id).runPhase).toBe('finalizing')
      await parent.finishSaving()
    },
  ],
  [
    'after the parent saved',
    async (parent) => {
      await parent.finishSaving()
      await parent.idle()
      await parent.deliver()
    },
  ],
]

/** The recorded reply and outcome never change, whatever arrives later. */
const expectOriginalTurn = (parent: Parent) => {
  const task = parent.s.store.task(parent.id)
  expect(task.turns?.[0]).toMatchObject({
    id: parent.turn.id,
    status: 'completed',
    finishedAt: parent.turn.finishedAt,
  })
  expect(task.messages.find((message) => message.id === parent.turn.assistantId)?.text).toBe(
    'Parent answer 1',
  )
  return task
}

it.each(orders)('keeps a paused parent settled when a result arrives %s', async (_, arrive) => {
  const parent = await parentSavingItsTurn()
  parent.pause()
  await arrive(parent)
  await parent.idle()
  const task = expectOriginalTurn(parent)
  expect(task.turns).toHaveLength(1)
  expect(task.queuePaused).toBe(true)
  expect(task.subagentInbox).toHaveLength(1)
  expect(task.subagentInbox?.[0]?.text).toContain('Late result')
  expect(parent.parentPrompts).toHaveLength(1)
})

it.each(orders)('handles a result that arrives %s in one separate turn', async (_, arrive) => {
  const parent = await parentSavingItsTurn()
  await arrive(parent)
  await waitForRuntime(() => expect(parent.parentPrompts).toHaveLength(2))
  await parent.idle()
  await parent.deliver()
  const task = expectOriginalTurn(parent)
  expect(task.turns?.map((turn) => turn.status)).toEqual(['completed', 'completed'])
  expect(task.subagentInbox ?? []).toEqual([])
  expect(parent.parentPrompts).toHaveLength(2)
  expect(parent.parentPrompts[1]).toContain('Late result')
})

it('keeps the outcome and the result when saving fails, then retries both once', async () => {
  const parent = await parentSavingItsTurn()
  parent.pause()
  await parent.deliver()
  await parent.finishSaving('failed')
  await waitForRuntime(() =>
    expect(parent.s.store.taskSummary(parent.id).activeRunId).toBeUndefined(),
  )
  expect(expectOriginalTurn(parent).subagentInbox).toHaveLength(1)
  expect(parent.parentPrompts).toHaveLength(1)

  await (
    await parent.s.tasks.start(parent.id)
  ).done
  await waitForRuntime(() => expect(parent.parentPrompts).toHaveLength(2))
  const task = await parent.idle()
  expectOriginalTurn(parent)
  expect(task.turns).toHaveLength(2)
  expect(task.subagentInbox ?? []).toEqual([])
})
