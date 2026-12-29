import { afterEach, expect, it, vi } from 'vite-plus/test'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  decode,
  defaultTaskHarness,
  threadMoveReviewSchema,
  type ProjectTransferStart,
} from '@dovo/protocol'
import { startRuntime } from '../../index.js'
import { exec } from '../../process.js'
import { deferred, runtimeIntegration, waitForRuntime } from '../../testing/integration.js'
import type { AgentAdapter } from '../../agents/execution/types.js'
import { addRepository } from './repositories.js'

vi.setConfig(runtimeIntegration)
const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})
const owner = 'scheduled-move-test-owner-of-32-characters'

/** Two paired computers and a thread with a running turn on the source. */
async function runningThread() {
  const root = await mkdtemp(join(tmpdir(), 'dovo-scheduled-move-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  vi.stubEnv('DOVO_DATA_ROOT', join(root, 'dovo'))
  const open = async () => {
    const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: owner, port: 0 })
    cleanups.push(() => runtime.close())
    return runtime
  }
  const source = await open()
  const target = await open()
  const s = source.services
  const path = join(root, 'project')
  await mkdir(path)
  await writeFile(join(path, 'readme.txt'), 'Source project')
  await exec('git', ['init', '-b', 'main', path])
  await exec('git', ['config', 'user.email', 'move@example.test'], { cwd: path })
  await exec('git', ['config', 'user.name', 'Move test'], { cwd: path })
  await exec('git', ['add', '.'], { cwd: path })
  await exec('git', ['commit', '-qm', 'Initial'], { cwd: path })
  const repository = await addRepository(s, { source: 'local', name: 'Project', path })
  const pair = (peers: 'target' | 'none') =>
    s.retrievalPeers.register('owner', {
      sessionId: 'move',
      peers:
        peers === 'none'
          ? []
          : [
              {
                id: target.services.runtimeId,
                name: 'Workstation',
                connection: {
                  address: `http://127.0.0.1:${target.port}`,
                  token: owner,
                  runtimeId: target.services.runtimeId,
                },
              },
            ],
    })
  pair('target')
  const firstTurn = deferred<void>()
  cleanups.push(async () => firstTurn.resolve())
  const prompts: string[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      prompts.push(run.prompt)
      run.onSession('source-session')
      if (prompts.length === 1) await firstTurn.promise
      run.onText(`Answer ${prompts.length}`)
    },
  })
  const task = s.tasks.create({
    title: 'Move me',
    repositoryId: repository.id,
    agentId: '',
    execution: 'main',
    objective: 'First turn',
    harness: defaultTaskHarness('codex'),
  })
  await s.tasks.start(task.id)
  await waitForRuntime(() => expect(prompts).toHaveLength(1))
  const post = async (action: string, input: unknown) => {
    const response = await fetch(
      `http://127.0.0.1:${source.port}/api/scm/project-transfer/${action}`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      },
    )
    return { status: response.status, body: await response.json() }
  }
  const input: ProjectTransferStart = {
    id: randomUUID(),
    repositoryId: repository.id,
    targetId: target.services.runtimeId,
    ignoredFiles: [],
    handoff: { taskId: task.id, stop: false },
  }
  return {
    s,
    target: target.services,
    id: task.id,
    path,
    prompts,
    input,
    post,
    pair,
    review: async () =>
      decode(threadMoveReviewSchema, (await post('review', { id: task.id })).body),
    finishTurns: async () => {
      firstTurn.resolve()
      await waitForRuntime(() => {
        const current = s.store.taskSummary(task.id)
        expect(current.queue ?? []).toEqual([])
        expect(current.activeRunId).toBeUndefined()
        expect(current.runPhase).toBeUndefined()
      })
    },
    moved: () =>
      waitForRuntime(() => {
        expect(s.projectTransfers.list().map((job) => job.state)).toEqual(['completed'])
        return s.store.taskSummary(task.id)
      }, 20_000),
  }
}

it('moves a thread once its turn, follow-ups and terminals are finished', async () => {
  const thread = await runningThread()
  const { s, id, input } = thread
  expect((await thread.post('schedule', input)).status).toBe(200)
  expect((await thread.post('schedule', input)).status).toBe(200)
  expect((await thread.post('schedule', { ...input, id: randomUUID() })).status).toBe(409)
  await s.tasks.send(id, 'follow-up', 'One more step')
  const terminal = vi
    .spyOn(s.terminals, 'list')
    .mockReturnValue([{ id: 'terminal', taskId: id, exited: false } as never])
  expect(s.scheduledMoves.list()).toMatchObject([
    {
      taskId: id,
      targetName: 'Workstation',
      waitingFor: [
        'The current turn to finish',
        '1 queued message to finish',
        '1 open terminal to close',
      ],
    },
  ])
  await s.scheduledMoves.tick()
  expect(s.projectTransfers.list()).toEqual([])

  await thread.finishTurns()
  expect(thread.prompts).toHaveLength(2)
  await s.scheduledMoves.tick()
  expect(s.projectTransfers.list()).toEqual([])
  expect(s.scheduledMoves.list()).toMatchObject([{ waitingFor: ['1 open terminal to close'] }])

  terminal.mockRestore()
  await s.scheduledMoves.tick()
  await s.scheduledMoves.tick()
  const source = await thread.moved()
  expect(s.scheduledMoves.list()).toEqual([])
  expect(source).toMatchObject({
    sessionId: 'source-session',
    machineHandoff: { state: 'moved', checkpoint: expect.any(String) },
  })
  const received = thread.target.store.get().tasks
  expect(received).toHaveLength(1)
  expect(received[0]!.sessionId).toBeUndefined()
  expect(thread.target.store.task(received[0]!.id).messages.map((message) => message.text)).toEqual(
    ['First turn', 'Answer 1', 'One more step', 'Answer 2'],
  )
})

it('leaves the source usable when the scheduled move is cancelled', async () => {
  const thread = await runningThread()
  const { s, id } = thread
  await thread.post('schedule', thread.input)
  expect((await thread.post('unschedule', { id })).status).toBe(200)
  await thread.finishTurns()
  await s.scheduledMoves.tick()
  expect(s.projectTransfers.list()).toEqual([])
  expect(s.store.taskSummary(id).machineHandoff).toBeUndefined()
  await s.tasks.send(id, 'after-cancel', 'Continue here')
  await thread.finishTurns()
  expect(thread.prompts.at(-1)).toContain('Continue here')
  expect(thread.target.store.get().tasks).toEqual([])
})

it('checks the pairing again after the turn and keeps the source open without it', async () => {
  const thread = await runningThread()
  const { s, id } = thread
  await thread.post('schedule', thread.input)
  thread.pair('none')
  await thread.finishTurns()
  await s.scheduledMoves.tick()
  expect(s.scheduledMoves.list()).toMatchObject([
    { waitingFor: [], error: expect.stringContaining('Reconnect the destination') },
  ])
  expect(s.store.taskSummary(id).machineHandoff).toBeUndefined()

  thread.pair('target')
  await s.scheduledMoves.tick()
  await thread.moved()
  expect(thread.target.store.get().tasks).toHaveLength(1)
})

it('leaves side conversations in place and links them from the moved thread', async () => {
  const thread = await runningThread()
  const { s, id, path } = thread
  await thread.finishTurns()
  const sideChat = s.tasks.create({
    title: 'Check the licence',
    repositoryId: thread.input.repositoryId,
    agentId: '',
    objective: 'Side question',
    harness: defaultTaskHarness('codex'),
  })
  s.store.updateTask(sideChat.id, (task) => ({
    ...task,
    sideThread: {
      parentTaskId: id,
      objective: 'Side question',
      contextMessageCount: 1,
      parentHistoryRevision: 1,
      contextHash: 'hash',
      source: 'head',
      permissionCeiling: { provider: 'codex', permission: 'read-only' },
    },
  }))
  vi.spyOn(s.questions, 'list').mockReturnValue([{ id: 'q', taskId: sideChat.id } as never])
  s.preferences.save({ enableStudioThreads: true })
  s.threadWatch.watch(id, 'laptop-peer', 'remote-thread', 'Laptop', undefined, 'linked', false)
  // No computer answers for this pairing, so its conversation is offline.
  await s.threadWatch.tick()
  const before = s.store.task(sideChat.id)

  const review = await thread.review()
  expect(review.waitingFor).toEqual([])
  expect(review.sideConversations).toMatchObject([
    {
      kind: 'side-chat',
      runtimeId: s.runtimeId,
      threadId: sideChat.id,
      title: 'Check the licence',
      pendingQuestions: 1,
    },
    {
      kind: 'watched-thread',
      computerName: 'Laptop',
      threadId: 'remote-thread',
      offline: true,
    },
  ])

  expect((await thread.post('start', thread.input)).status).toBe(200)
  await thread.moved()
  expect(s.store.task(sideChat.id)).toEqual(before)
  expect(await readFile(join(path, 'readme.txt'), 'utf8')).toBe('Source project')
  const received = thread.target.store.get().tasks
  expect(received).toHaveLength(1)
  expect(received[0]!.sideConversationsElsewhere).toEqual(review.sideConversations)
  expect((await thread.post('start', { ...thread.input, id: randomUUID() })).status).toBe(409)
})
