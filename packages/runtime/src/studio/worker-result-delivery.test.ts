import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import type { AgentAdapter, AgentRun } from '../agents/execution/types.js'
import { startRuntime } from '../index.js'
import { fixture } from '../testing/fixture.js'
import { runtimeIntegration } from '../testing/integration.js'
import { targetedChildId } from './subagent-target.js'
import { readChild } from './subagents.js'

vi.setConfig(runtimeIntegration)
afterEach(() => vi.restoreAllMocks())

const open = async (databasePath: string, run: (run: AgentRun) => Promise<void>) => {
  const runtime = await startRuntime({
    databasePath,
    ownerToken: 'worker-result-test-token-of-32-characters',
    port: 0,
  })
  runtime.services.preferences.save({ enableStudioThreads: true })
  vi.spyOn(runtime.services.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run,
  })
  return runtime
}

async function parentAndWorker() {
  const files = await fixture()
  const directory = await mkdtemp(join(tmpdir(), 'dovo-worker-result-'))
  const databasePath = join(directory, 'runtime.sqlite')
  let answer = 'A'.repeat(30_000)
  const parentPrompts: string[] = []
  const run = async (input: AgentRun) => {
    if (input.taskId === worker.id) input.onText(answer)
    else {
      parentPrompts.push(input.prompt)
      input.onText('Parent finished')
    }
  }
  let runtime = await open(databasePath, run)
  runtime.services.store.update(() => files.workspace)
  const create = (title: string) =>
    runtime.services.tasks.create({
      title,
      repositoryId: 'repo',
      agentId: 'agent',
      objective: title,
    })
  const parent = create('Parent')
  const worker = create('Worker')
  const watch = () =>
    runtime.services.threadWatch.watch(
      parent.id,
      'local',
      worker.id,
      'This computer',
      undefined,
      'spawned',
      true,
    )
  return {
    parent,
    worker,
    parentPrompts,
    watch,
    services: () => runtime.services,
    childId: targetedChildId({ runtimeId: 'local', threadId: worker.id }),
    answerWith: (text: string) => {
      answer = text
    },
    restart: async () => {
      await runtime.close()
      runtime = await open(databasePath, run)
    },
    close: async () => {
      await runtime.close()
      await files.cleanup()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

it('wakes the parent once per worker run, also after a direct read and a restart', async () => {
  const test = await parentAndWorker()
  const { parent, worker, parentPrompts } = test
  try {
    await (
      await test.services().tasks.start(parent.id)
    ).done
    await (
      await test.services().tasks.start(worker.id)
    ).done
    test.watch()
    parentPrompts.length = 0
    expect(await readChild(test.services(), { taskId: parent.id, id: test.childId })).toMatchObject(
      { running: false, nextOffset: 20_000 },
    )

    await test.restart()
    // A retried follow-up starts the monitor again. The settings change is not a new result.
    test.services().store.updateTask(worker.id, (task) => ({
      ...task,
      agentOverrides: { permission: 'read-only' },
    }))
    test.watch()
    await test.services().threadWatch.tick()
    await test.services().threadWatch.tick()
    expect(test.services().store.taskSummary(parent.id).subagentInbox ?? []).toEqual([])
    expect(parentPrompts).toEqual([])

    test.answerWith('Second answer')
    await test.services().tasks.send(worker.id, 'follow-up', 'Do one more step')
    await vi.waitFor(() =>
      expect(test.services().store.taskSummary(worker.id)).toMatchObject({
        status: 'review',
        activeRunId: undefined,
      }),
    )
    test.watch()
    await test.services().threadWatch.tick()
    await vi.waitFor(() => expect(parentPrompts).toHaveLength(1))
    expect(parentPrompts[0]).toContain('Second answer')
    await vi.waitFor(() =>
      expect(test.services().store.taskSummary(parent.id).activeRunId).toBeUndefined(),
    )
    test.watch()
    await test.services().threadWatch.tick()
    expect(parentPrompts).toHaveLength(1)
  } finally {
    await test.close()
  }
})
