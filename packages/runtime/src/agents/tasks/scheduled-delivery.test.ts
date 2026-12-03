import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { decode, mutableStruct } from '@dovo/protocol'
import { Effect, Schema } from 'effect'
import { startRuntime } from '../../index'
import { deferred } from '../../testing/integration'
import { UnattendedSpend } from './spend-limit'
import { ModelSelection } from './model-selection'

const scheduled = { id: 'scheduled', text: 'Follow up', at: new Date(0).toISOString() }
const spendPause = { spentUsd: 2, limitUsd: 1, unpricedTurns: 0, at: scheduled.at }
const failure = new Error('Delivery was interrupted')
const runtimes: Awaited<ReturnType<typeof startRuntime>>[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const runtime of runtimes.splice(0)) await runtime.close()
})

async function setup() {
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'scheduled-delivery-owner-token-at-least-thirty-two-characters',
    port: 0,
  })
  runtimes.push(runtime)
  const { tasks, store } = runtime.services
  const draft = (title: string) =>
    tasks.create({ title, repositoryId: '', agentId: '', objective: '' })
  const followUp = (title: string) => {
    const task = draft(title)
    store.updateTask(task.id, (current) => ({ ...current, scheduledMessages: [scheduled] }))
    return task.id
  }
  const chain = (text: string) => {
    const source = draft('Finished source')
    store.updateTaskHistory(source.id, (current) => ({
      ...current,
      status: 'review',
      turns: [
        {
          id: 'turn',
          assistantId: 'reply',
          agentId: '',
          provider: 'codex',
          model: '',
          reasoning: '',
          startedAt: scheduled.at,
          finishedAt: scheduled.at,
          status: 'completed',
        },
      ],
    }))
    const task = draft('Chained draft')
    store.updateTask(task.id, (current) => ({
      ...current,
      startAfter: { taskId: source.id, messageId: scheduled.id, text },
    }))
    return task.id
  }
  return { tasks, store, followUp, chain }
}

async function stopDuringAdmission(
  tasks: Awaited<ReturnType<typeof setup>>['tasks'],
  resume: () => void,
) {
  const shutdown = tasks.dispose()
  try {
    await vi.waitFor(() => expect(tasks.isRestarting()).toBe(true))
  } finally {
    resume()
  }
  await shutdown
}

const caseSchema = mutableStruct({
  input: mutableStruct({
    kind: Schema.Literals(['followUp', 'chain']),
    stopping: Schema.Boolean,
    outcome: Schema.Literals(['rejected', 'accepted', 'spendHeld']),
  }),
  final: mutableStruct({
    disposition: Schema.Literals(['pending', 'delivered', 'failed']),
    queuePaused: Schema.Boolean,
    spendPause: Schema.Boolean,
  }),
})
const fixture = new URL(
  '../../../../../verification/scheduled-delivery-cases.jsonl',
  import.meta.url,
)
const cases = readFileSync(fixture, 'utf8')
  .trim()
  .split('\n')
  .map((line) => decode(caseSchema, JSON.parse(line)))

it.each(cases)('matches Lean scheduled delivery case $input', async ({ input, final }) => {
  const { tasks, store, followUp, chain } = await setup()
  const id =
    input.kind === 'followUp'
      ? followUp('Scheduled follow-up')
      : chain(input.outcome === 'accepted' ? scheduled.text : '')
  const entered = deferred<void>()
  const resume = deferred<void>()
  const attempt = async () => {
    entered.resolve()
    await resume.promise
    if (input.outcome === 'spendHeld') {
      store.updateTask(id, (task) => ({ ...task, spendPause }))
      return
    }
    if (input.outcome === 'accepted') tasks.queue.add(id, scheduled.id, scheduled.text)
    throw failure
  }
  if (input.kind === 'followUp' || input.outcome === 'accepted')
    vi.spyOn(tasks, 'send').mockImplementation(async () => {
      await attempt()
      return { ok: true }
    })
  else if (input.outcome === 'spendHeld' && !input.stopping) {
    vi.spyOn(UnattendedSpend.prototype, 'limitUsd').mockReturnValue(spendPause.limitUsd)
    vi.spyOn(UnattendedSpend.prototype, 'reached').mockReturnValue(spendPause)
  } else
    vi.spyOn(tasks, 'start').mockImplementation(async () => {
      await attempt()
      return { done: Promise.resolve() }
    })
  const tick = tasks.runScheduled()
  if (input.stopping) {
    await entered.promise
    await stopDuringAdmission(tasks, resume.resolve)
  } else resume.resolve()
  await tick
  const task = store.taskSummary(id)
  const message = task.scheduledMessages?.[0]
  const disposition =
    input.kind === 'followUp'
      ? message?.failed
        ? 'failed'
        : message
          ? 'pending'
          : 'delivered'
      : task.startAfter
        ? 'pending'
        : task.error
          ? 'failed'
          : 'delivered'
  expect({ disposition, queuePaused: !!task.queuePaused, spendPause: !!task.spendPause }).toEqual(
    final,
  )
  expect(task.spendPause).toEqual(final.spendPause ? spendPause : undefined)
  const accepted = input.outcome === 'accepted'
  expect(!!store.taskSubmission(id, scheduled.id)).toBe(accepted)
  expect(task.queue?.map(({ id }) => id) ?? []).toEqual(accepted ? [scheduled.id] : [])
})

it('continues the tick when a thread is deleted while its follow-up is being submitted', async () => {
  const { tasks, store, followUp } = await setup()
  const removed = followUp('Will be deleted')
  const remaining = followUp('Still scheduled')
  const entered = deferred<void>()
  const resume = deferred<void>()
  const send = vi.spyOn(tasks, 'send').mockImplementation(async (id, messageId, text) => {
    if (id === removed) {
      entered.resolve()
      await resume.promise
      throw failure
    }
    tasks.queue.add(id, messageId, text)
    return { ok: true }
  })
  const tick = tasks.runScheduled()
  await entered.promise
  try {
    store.update((workspace) => ({
      ...workspace,
      tasks: workspace.tasks.filter(({ id }) => id !== removed),
    }))
  } finally {
    resume.resolve()
  }
  await tick
  expect(send.mock.calls.map(([id]) => id)).toEqual([removed, remaining])
  expect(store.taskSummary(remaining).scheduledMessages).toEqual([])
  expect(store.taskSubmission(remaining, scheduled.id)).toBeDefined()
})

it.each(['chain', 'followUp'] as const)(
  'keeps accepted %s input without pausing its queue when shutdown interrupts admission',
  async (kind) => {
    const { tasks, store, chain, followUp } = await setup()
    const id = kind === 'chain' ? chain(scheduled.text) : followUp('Scheduled follow-up')
    const entered = deferred<void>()
    const resume = deferred<void>()
    vi.spyOn(ModelSelection.prototype, 'resolveEffect').mockImplementation(() =>
      Effect.promise(async () => {
        entered.resolve()
        await resume.promise
      }),
    )
    const tick = tasks.runScheduled()
    await entered.promise
    await stopDuringAdmission(tasks, resume.resolve)
    await tick
    const task = store.taskSummary(id)
    expect(task.startAfter?.messageId).toBe(kind === 'chain' ? scheduled.id : undefined)
    expect(task.scheduledMessages ?? []).toEqual([])
    expect(task.queue?.map(({ id }) => id)).toEqual([scheduled.id])
    expect(store.taskSubmission(id, scheduled.id)).toBeDefined()
    expect(task.queuePaused).toBeFalsy()
    expect(task.error).toBeUndefined()
  },
)
