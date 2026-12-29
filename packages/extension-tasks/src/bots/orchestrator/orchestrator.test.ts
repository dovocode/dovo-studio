import { expect, it } from 'vite-plus/test'
import {
  SCRATCH_PROJECT_ID,
  decode,
  snapshotSchema,
  type RuntimeSnapshot,
  type ThreadWaitBarrier,
} from '@dovo/protocol'
import { createTask, type Task } from '@dovo/studio-core'
import type { TaskSource } from '../../list/task-collection'
import { barrierTargets, waitingBarriers } from '../../list/barrier-targets'
import { executionGraph, graphCounts, type GraphNode } from '../../detail/execution-graph'
import {
  attachTargets,
  finishedWorkers,
  followCandidates,
  followedWorkers,
  groupCandidates,
  nextFollowed,
  pausableWorkers,
  resumableWorkers,
  workerCounts,
  workerDecisions,
} from './workers'

const thread = (id: string, changes: Partial<Task> = {}): Task => ({
  ...createTask({ title: `Thread ${id}`, repositoryId: 'repo', agentId: '', objective: '' }),
  id,
  status: 'review',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...changes,
})
const running = (id: string, changes: Partial<Task> = {}) =>
  thread(id, { status: 'running', activeRunId: `run-${id}`, ...changes })
const bot = (id: string, followedThreadIds: string[] | undefined, changes: Partial<Task> = {}) =>
  thread(id, {
    bot: {
      role: 'Coordinator',
      responsibilities: '',
      state: 'active',
      revision: 'r1',
      updatedAt: '2026-12-01T10:00:00.000Z',
      ...(followedThreadIds ? { followedThreadIds } : {}),
    } as Task['bot'],
    ...changes,
  })

function computer(
  runtimeId: string,
  tasks: Task[],
  snapshot: Partial<RuntimeSnapshot> = {},
  online = true,
): TaskSource {
  const decoded = decode(snapshotSchema, {
    revision: 1,
    owner: true,
    runtimeHost: runtimeId,
    workspace: {
      version: 1,
      runtimeAddress: '',
      agents: [],
      automations: [],
      tasks: [],
      repositories: [{ id: 'repo', name: 'Dovo', path: '/dovo', branch: 'main' }],
    },
    approvals: [],
    questions: [],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
  })
  const workspace = { ...decoded.workspace, tasks }
  return {
    runtimeId,
    name: runtimeId,
    workspace,
    snapshot: { ...decoded, runtimeId: `identity-${runtimeId}`, workspace, ...snapshot },
    online,
  }
}
const approval = (id: string, taskId: string, once = true) => ({
  id,
  taskId,
  title: `Run ${id}`,
  detail: 'pnpm test',
  scopes: { once, session: false, always: false },
  createdAt: '2026-12-01T10:02:00.000Z',
})
const question = (id: string, taskId: string, routing?: 'parent' | 'human') =>
  ({
    id,
    taskId,
    routing,
    createdAt: '2026-12-01T10:01:00.000Z',
    prompt: {
      title: 'Which target?',
      questions: [
        {
          id: 'target',
          question: 'Which target?',
          header: '',
          inputType: 'text',
          options: [
            { label: 'Staging', value: 'staging' },
            { label: 'Production', value: 'production' },
          ],
          custom: false,
          multiple: false,
          secret: false,
        },
      ],
    },
  }) as unknown as RuntimeSnapshot['questions'][number]

const fleet = () => {
  const orchestrator = bot('bot', [
    'run',
    'wait',
    'done',
    'halted',
    'gone',
    'studio:identity-mac:thread:mac-1',
  ])
  const linux = computer(
    'linux',
    [
      orchestrator,
      running('run'),
      running('wait'),
      thread('done'),
      thread('halted', { status: 'cancelled' }),
      thread('other', { updatedAt: '2026-12-01T12:00:00.000Z' }),
      thread('older'),
    ],
    { approvals: [approval('a1', 'wait')], questions: [question('q1', 'run', 'parent')] },
  )
  const mac = computer('mac', [running('mac-1'), running('mac-2')])
  return { orchestrator, linux, mac }
}

it('#114 counts followed threads by state and keeps a missing thread visible', () => {
  const { orchestrator, linux, mac } = fleet()
  const workers = followedWorkers(orchestrator, [linux, mac], 'linux')
  expect(workers.map((worker) => worker.state)).toEqual([
    'running',
    'waiting',
    'done',
    'stopped',
    'unavailable',
    'running',
  ])
  expect(workerCounts(workers)).toEqual({ running: 2, waiting: 1, done: 1, failed: 0, offline: 0 })
})

it('#122 follows a canonical reference on another computer and shows it offline', () => {
  const { orchestrator, linux, mac } = fleet()
  const remote = (online: boolean) =>
    followedWorkers(orchestrator, [linux, { ...mac, online }], 'linux').at(-1)!
  expect(remote(true)).toMatchObject({ state: 'running', remote: true, title: 'Thread mac-1' })
  expect(remote(false)).toMatchObject({ state: 'offline', title: 'Thread mac-1' })
  const local = followedWorkers(orchestrator, [linux, { ...mac, online: false }], 'linux')[0]
  expect(local?.state).toBe('running')
})

it('#115 queues human requests from followed threads and their subagents only', () => {
  const child = running('child', {
    delegation: { parentTaskId: 'run' } as Task['delegation'],
  })
  const source = computer(
    'linux',
    [bot('bot', ['run', 'wait']), running('run'), running('wait'), child],
    {
      approvals: [
        approval('a1', 'child'),
        approval('a2', 'wait', false),
        approval('a3', 'stranger'),
      ],
      questions: [question('q1', 'wait'), question('q2', 'child', 'parent')],
    },
  )
  const [first, ...rest] = workerDecisions(
    followedWorkers(source.workspace.tasks[0]!, [source], 'linux'),
  )
  expect(first).toMatchObject({
    kind: 'question',
    requestId: 'q1',
    projectName: 'Dovo',
    quick: { mode: 'choice', fieldId: 'target' },
  })
  expect(rest).toMatchObject([
    { kind: 'approval', requestId: 'a1', taskTitle: 'Thread child', allowOnce: true },
    { kind: 'approval', requestId: 'a2', allowOnce: false },
  ])
  expect(rest).toHaveLength(2)
})

it('#115 offers no decision for an offline computer', () => {
  const { linux } = fleet()
  const orchestrator = linux.workspace.tasks[0]!
  expect(
    workerDecisions(followedWorkers(orchestrator, [{ ...linux, online: false }], 'linux')),
  ).toEqual([])
})

it('#116 lists waiting, running and recent threads before the reader types', () => {
  const { linux, mac } = fleet()
  const input = {
    sources: [linux, mac],
    botRuntimeId: 'linux',
    followed: [] as string[],
    query: '',
    otherComputers: false,
  }
  expect(followCandidates(input).map((entry) => entry.id)).toEqual([
    'wait',
    'run',
    'other',
    'done',
    'halted',
    'older',
  ])
  expect(groupCandidates(followCandidates(input)).map(({ id }) => id)).toEqual([
    'waiting',
    'running',
    'recent',
  ])
  expect(followCandidates({ ...input, query: 'OLD' }).map((entry) => entry.id)).toEqual(['older'])
  expect(followCandidates({ ...input, followed: ['wait'] })[0]?.id).toBe('run')
  const many = computer(
    'linux',
    Array.from({ length: 12 }, (_, index) => running(`t${index}`)),
  )
  expect(followCandidates({ ...input, sources: [many] })).toHaveLength(8)
})

it('#122 lists threads on other computers only when this computer can follow them', () => {
  const { linux, mac } = fleet()
  const ids = (otherComputers: boolean) =>
    followCandidates({
      sources: [linux, mac],
      botRuntimeId: 'linux',
      followed: ['studio:identity-mac:thread:mac-1'],
      query: 'mac',
      otherComputers,
    }).map((entry) => entry.id)
  expect(ids(true)).toEqual(['studio:identity-mac:thread:mac-2'])
  expect(ids(false)).toEqual([])
})

it('#117 attaches and detaches one thread without touching the others', () => {
  const target = running('run')
  const source = computer('linux', [bot('bot', ['other']), bot('plain', undefined), target], {
    botOrchestratorSupported: true,
  })
  const attach = attachTargets({ task: target, source, sources: [source] })
  expect(attach.map((entry) => entry.bot.id)).toEqual(['bot'])
  expect(attach[0]?.attached).toBe(false)
  expect(nextFollowed(attach[0]!)).toEqual(['other', 'run'])
  const followed = computer('linux', [bot('bot', ['other', 'run']), target], {
    botOrchestratorSupported: true,
  })
  const detach = attachTargets({ task: target, source: followed, sources: [followed] })
  expect(detach[0]?.attached).toBe(true)
  expect(nextFollowed(detach[0]!)).toEqual(['other'])
})

it('#117 never offers a Bot, an archived thread or an older computer', () => {
  const target = running('run')
  const offers = (task: Task, snapshot: Partial<RuntimeSnapshot>) => {
    const source = computer('linux', [bot('bot', []), task], snapshot)
    return attachTargets({ task, source, sources: [source] }).length
  }
  expect(offers(target, { botOrchestratorSupported: true })).toBe(1)
  expect(offers(target, {})).toBe(0)
  expect(offers(bot('second', []), { botOrchestratorSupported: true })).toBe(0)
  expect(
    offers(
      { ...target, archivedAt: '2026-12-01T10:00:00.000Z' },
      { botOrchestratorSupported: true },
    ),
  ).toBe(0)
})

it('#125 detaches only finished threads and pauses only known runs', () => {
  const { orchestrator, linux, mac } = fleet()
  const workers = followedWorkers(orchestrator, [linux, mac], 'linux')
  expect(finishedWorkers(workers).map(({ id }) => id)).toEqual(['done'])
  expect(pausableWorkers(workers).map(({ taskId }) => taskId)).toEqual(['run', 'mac-1'])
  expect(resumableWorkers(workers).map(({ id }) => id)).toEqual(['halted'])
  const unknownRun = computer('linux', [bot('bot', ['x']), thread('x', { status: 'running' })])
  expect(
    pausableWorkers(followedWorkers(unknownRun.workspace.tasks[0]!, [unknownRun], 'linux')),
  ).toEqual([])
})

const barrier = (changes: Partial<ThreadWaitBarrier> = {}): ThreadWaitBarrier => ({
  id: 'barrier',
  status: 'waiting',
  mode: 'all',
  targets: [
    { taskId: 'one', desiredStates: ['done'], satisfied: true },
    { taskId: 'two', title: 'Saved title', desiredStates: ['done'], satisfied: false },
    { taskId: 'lost', title: 'Lost thread', desiredStates: ['done'], satisfied: false },
  ],
  action: { kind: 'send', taskId: 'root', prompt: 'Continue' },
  createdByTaskId: 'root',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...changes,
})

it('#120 names each barrier target and ticks off only what the runtime satisfied', () => {
  const source = computer('linux', [thread('one'), running('two')])
  expect(barrierTargets(barrier(), [source], 'linux')).toMatchObject([
    { title: 'Thread one', state: 'done' },
    { title: 'Thread two', state: 'running' },
    { title: 'Lost thread', state: 'idle' },
  ])
  expect(
    barrierTargets(barrier(), [{ ...source, online: false }], 'linux').map(({ state }) => state),
  ).toEqual(['done', 'offline', 'offline'])
  expect(waitingBarriers([barrier(), barrier({ status: 'triggered' })])).toHaveLength(1)
})

it('#119 maps followed threads, subagents, barriers and races in one graph', () => {
  const root = bot('root', ['followed'], { raceId: 'race' })
  const source = computer('linux', [
    root,
    running('followed'),
    running('child', {
      repositoryId: SCRATCH_PROJECT_ID,
      spawnParent: { runtimeId: 'identity-linux', threadId: 'root' } as Task['spawnParent'],
    }),
    thread('contender', { raceId: 'race' }),
    thread('one'),
    running('two'),
  ])
  const graph = executionGraph({
    task: root,
    sources: [source],
    runtimeId: 'linux',
    barriers: [
      barrier(),
      barrier({
        id: 'unrelated',
        createdByTaskId: 'x',
        action: { kind: 'new-thread', prompt: 'x' },
      }),
    ],
  })!
  const edges = (node: GraphNode): string[] =>
    node.children.flatMap((child) => [
      `${child.relation}:${child.target?.threadId ?? child.kind}:${child.state}`,
      ...edges(child),
    ])
  expect(edges(graph)).toEqual([
    'follows:followed:running',
    'spawned:child:running',
    'waits:barrier:waiting',
    'waits:one:done',
    'waits:two:waiting',
    'waits:lost:waiting',
    'races:race:done',
    'races:root:done',
    'races:contender:done',
  ])
  expect(graphCounts(graph)).toEqual({ nodes: 9, active: 5 })
  expect(
    executionGraph({ task: thread('one'), sources: [source], runtimeId: 'linux', barriers: [] }),
  ).toBeUndefined()
})
