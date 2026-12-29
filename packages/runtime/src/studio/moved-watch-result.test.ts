import { afterEach, expect, it, vi } from 'vite-plus/test'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultTaskHarness } from '@dovo/protocol'
import { startRuntime } from '../index.js'
import { exec } from '../process.js'
import type { AgentAdapter } from '../agents/execution/types.js'
import { addRepository } from '../scm/repositories/repositories.js'
import { runtimeIntegration, waitForRuntime } from '../testing/integration.js'

vi.setConfig(runtimeIntegration)
const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})
const owner = 'moved-watch-test-owner-of-32-characters'

/** A parent that moved to a paired computer while the thread it watched had not run yet. */
async function movedParent() {
  const root = await mkdtemp(join(tmpdir(), 'dovo-moved-watch-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  vi.stubEnv('DOVO_DATA_ROOT', join(root, 'dovo'))
  const prompts: string[] = []
  const open = async (name: string) => {
    await mkdir(join(root, name), { recursive: true })
    const runtime = await startRuntime({
      databasePath: join(root, name, 'runtime.sqlite'),
      ownerToken: owner,
      port: 0,
    })
    runtime.services.preferences.save({ enableStudioThreads: true })
    vi.spyOn(runtime.services.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        prompts.push(run.prompt)
        run.onSession(`${name}-session`)
        run.onText(`Answer from ${name}`)
      },
    })
    return runtime
  }
  let source = await open('source')
  let target = await open('target')
  cleanups.push(
    () => source.close(),
    () => target.close(),
  )
  const pair = (paired: boolean) =>
    source.services.retrievalPeers.registerStudio('owner', {
      sessionId: 'move',
      peers: paired
        ? [
            {
              id: target.services.runtimeId,
              name: 'Workstation',
              connection: {
                address: `http://127.0.0.1:${target.port}`,
                token: owner,
                runtimeId: target.services.runtimeId,
              },
            },
          ]
        : [],
    })
  pair(true)
  const path = join(root, 'project')
  await mkdir(path)
  await writeFile(join(path, 'readme.txt'), 'Source project')
  await exec('git', ['init', '-b', 'main', path])
  await exec('git', ['config', 'user.email', 'move@example.test'], { cwd: path })
  await exec('git', ['config', 'user.name', 'Move test'], { cwd: path })
  await exec('git', ['add', '.'], { cwd: path })
  await exec('git', ['commit', '-qm', 'Initial'], { cwd: path })
  const s = source.services
  const repository = await addRepository(s, { source: 'local', name: 'Project', path })
  const create = (title: string) =>
    s.tasks.create({
      title,
      repositoryId: repository.id,
      agentId: '',
      execution: 'main',
      objective: title,
      harness: { ...defaultTaskHarness('codex'), permission: 'ask' },
    })
  const parent = create('Parent')
  const child = create('Watched child')
  await (
    await s.tasks.start(parent.id)
  ).done
  s.threadWatch.watch(parent.id, 'local', child.id, 'Laptop')
  await s.projectTransfers.start(
    {
      id: randomUUID(),
      repositoryId: repository.id,
      targetId: target.services.runtimeId,
      ignoredFiles: [],
      handoff: { taskId: parent.id, stop: false },
    },
    'owner',
    () => {},
  )
  await waitForRuntime(
    () => expect(s.projectTransfers.list().map((job) => job.state)).toEqual(['completed']),
    20_000,
  )
  const movedId = s.store.taskSummary(parent.id).machineHandoff!.targetTaskId!
  return {
    prompts,
    pair,
    source: () => source.services,
    target: () => target.services,
    finishChild: async () => {
      await (
        await source.services.tasks.start(child.id)
      ).done
      await waitForRuntime(() =>
        expect(source.services.store.taskSummary(child.id)).toMatchObject({
          status: 'review',
          activeRunId: undefined,
        }),
      )
    },
    watch: () => source.services.threadWatch.list(parent.id)[0],
    moved: () => target.services.store.taskSummary(movedId),
    restartBoth: async () => {
      await source.close()
      await target.close()
      source = await open('source')
      target = await open('target')
      pair(true)
    },
  }
}

it('delivers a late result once to the moved parent, also after both computers restart', async () => {
  const thread = await movedParent()
  await thread.source().threadWatch.tick()
  expect(thread.watch()).toMatchObject({ status: 'watching' })
  expect(thread.watch()?.movedResult).toBeUndefined()
  await thread.finishChild()
  const before = thread.prompts.length
  await thread.source().threadWatch.tick()
  await thread.restartBoth()
  await thread.source().threadWatch.tick()

  expect(thread.watch()).toMatchObject({
    status: 'completed',
    movedResult: { state: 'delivered' },
  })
  const moved = thread.moved()
  expect(moved.subagentInbox).toHaveLength(1)
  expect(moved.subagentInbox?.[0]?.text).toContain('Answer from source')
  // Nothing runs on the new computer until its owner sends a message there.
  expect(moved.queuePaused).toBe(true)
  expect(thread.prompts).toHaveLength(before)

  await thread.target().tasks.send(moved.id, 'continue', 'Use the result')
  await (
    await thread.target().tasks.start(moved.id)
  ).done
  await waitForRuntime(() => expect(thread.moved().subagentInbox ?? []).toEqual([]))
  expect(thread.prompts.at(-1)).toContain('Answer from source')
  expect(thread.prompts.filter((prompt) => prompt.includes('Answer from source'))).toHaveLength(1)
})

it('keeps the result at the source with the reason when the pairing is gone', async () => {
  const thread = await movedParent()
  thread.pair(false)
  await thread.finishChild()
  await thread.source().threadWatch.tick()
  expect(thread.watch()).toMatchObject({
    status: 'watching',
    snapshot: { result: 'Answer from source' },
    movedResult: {
      state: 'kept',
      reason: expect.stringContaining('Reconnect the destination computer'),
    },
  })
  expect(thread.moved().subagentInbox ?? []).toEqual([])

  thread.pair(true)
  await thread.source().threadWatch.tick()
  expect(thread.watch()).toMatchObject({ movedResult: { state: 'delivered' } })
  expect(thread.moved().subagentInbox).toHaveLength(1)
})

it('does not deliver to a moved thread that lost the access its watch was started with', async () => {
  const thread = await movedParent()
  await thread.finishChild()
  thread.target().store.updateTask(thread.moved().id, (task) => ({
    ...task,
    agentOverrides: { permission: 'read-only' },
  }))
  await thread.source().threadWatch.tick()
  expect(thread.watch()?.movedResult).toEqual({
    state: 'kept',
    reason: expect.stringContaining('less access than its watch had'),
  })
  expect(thread.moved().subagentInbox ?? []).toEqual([])
})
