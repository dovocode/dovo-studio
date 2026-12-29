import { afterEach, expect, it, vi } from 'vite-plus/test'
import { runClientEffect } from '@dovo/client-runtime'
import { defaultTaskHarness, type Agent, type TurnSettings } from '@dovo/protocol'
import { startRuntime } from '../../index.js'
import { fixture } from '../../testing/fixture.js'
import { runtimeIntegration, waitForRuntime } from '../../testing/integration.js'
import type { AgentAdapter } from '../execution/types.js'

vi.setConfig(runtimeIntegration)
const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
  vi.restoreAllMocks()
})

/** The first turn runs under a stricter access than its thread, on an agent without native steering. */
async function restrictedTurn() {
  const files = await fixture()
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'steering-order-test-token-of-32-characters',
    port: 0,
  })
  cleanups.push(files.cleanup, () => runtime.close())
  const s = runtime.services
  s.store.update(() => files.workspace)
  const turns: Array<{ prompt: string; permission: Agent['permission'] }> = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      turns.push({ prompt: run.prompt, permission: run.agent.permission })
      // Turns end only when a test finishes them, except the first, which steering interrupts.
      if (turns.length === 1)
        await new Promise((_, reject) =>
          run.signal.addEventListener('abort', () => reject(run.signal.reason), { once: true }),
        )
      run.onText('Done')
    },
  })
  const harness = { ...defaultTaskHarness('codex'), permission: 'full-access' as const }
  const task = s.tasks.create({
    title: 'Steering',
    repositoryId: 'repo',
    agentId: '',
    objective: '',
    harness,
  })
  const askHarness = { ...harness, permission: 'ask' as const }
  const ask: TurnSettings = {
    provider: askHarness.provider,
    model: askHarness.model,
    reasoning: askHarness.reasoning ?? '',
    harness: askHarness,
  }
  await runClientEffect(
    s.tasks.sendEffect(task.id, 'restricted', 'Inspect only', [], false, false, ask),
  )
  await waitForRuntime(() => expect(turns).toHaveLength(1))
  const queuePlan = () =>
    runClientEffect(
      s.tasks.sendEffect(
        task.id,
        'plan',
        'Plan the migration',
        [],
        false,
        false,
        undefined,
        undefined,
        true,
      ),
    )
  return { s, id: task.id, turns, queuePlan }
}

it('keeps a queued plan first when a correction is sent the ordinary way', async () => {
  const { s, id, queuePlan } = await restrictedTurn()
  await queuePlan()
  await s.tasks.send(id, 'correction', 'Use the staging database')
  expect(s.store.taskSummary(id).queue?.map((message) => message.id)).toEqual([
    'plan',
    'correction',
  ])
})

it('steers ahead of a queued plan without widening the access of the active turn', async () => {
  const { s, id, turns, queuePlan } = await restrictedTurn()
  expect(turns[0]).toMatchObject({ permission: 'ask' })
  s.store.updateTask(id, (task) => ({ ...task, queuePaused: true }))
  await queuePlan()
  await s.tasks.steer(id, 'correction', 'Use the staging database')
  await waitForRuntime(() => expect(turns).toHaveLength(2))
  expect(turns[1]!.prompt).toContain('Use the staging database')
  expect(turns[1]).toMatchObject({ permission: 'ask' })
  expect(s.store.taskSummary(id).queue?.map((message) => message.id)).toEqual(['plan'])
})
