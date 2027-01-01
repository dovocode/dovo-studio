import { expect, it } from 'vite-plus/test'
import type { Task, Subagent } from '../index.js'
import { decode } from '../shared/schema.js'
import {
  taskFamilyIds,
  taskFamilyInputIds,
  taskSubagents,
  indexTaskSubagents,
  taskFamilyWorking,
  taskFamilyRunToken,
  taskRemoteHumanInputs,
  subagentSpawnSchema,
} from './delegation.js'

it('rejects misspelled permission fields at the delegation request boundary', () => {
  const input = { taskId: 'parent', key: 'review', name: 'Review', prompt: 'Inspect files' }
  expect(() => decode(subagentSpawnSchema, { ...input, permissions: 'read-only' })).toThrow(
    /permissions/,
  )
  expect(decode(subagentSpawnSchema, { ...input, permission: 'read-only' })).toMatchObject({
    permission: 'read-only',
  })
})

const task = (id: string, parentTaskId?: string): Task => ({
  id,
  title: id,
  agentId: '',
  repositoryId: '',
  status: 'draft',
  createdAt: '',
  draft: '',
  example: false,
  messages: [],
  files: [],
  ...(parentTaskId ? { delegation: { parentTaskId, parentRunId: 'attempt', key: id } } : {}),
})
const agent = (id: string, status: Subagent['status'] = 'working'): Subagent => ({
  id,
  taskId: id,
  source: 'dovo',
  name: id,
  provider: 'codex',
  status,
  startedAt: '',
  updatedAt: '',
})
it('collects the complete descendant family without including unrelated threads or looping', () => {
  const tasks = [task('parent'), task('child', 'parent'), task('nested', 'child'), task('other')]
  expect(taskFamilyIds(tasks, 'parent')).toEqual(new Set(['parent', 'child', 'nested']))
  tasks[0] = task('parent', 'nested')
  expect(taskFamilyIds(tasks, 'parent')).toEqual(new Set(['parent', 'child', 'nested']))
})
it('keeps nested and exited agents in the agents overview and drops missing task links', () => {
  const parent = { ...task('parent'), subagents: [agent('child'), agent('missing')] }
  const child = { ...task('child', 'parent'), subagents: [agent('nested', 'completed')] }
  const tasks = [parent, child, task('nested', 'child'), task('other')]
  expect(taskSubagents(parent, tasks).map((record) => record.id)).toEqual(['nested', 'child'])
  expect(taskSubagents(parent, tasks).filter((record) => record.status === 'working')).toEqual([
    agent('child'),
  ])
})
it('indexes a snapshot once while keeping each family and newer snapshot independent', () => {
  const parent = { ...task('parent'), subagents: [agent('child')] }
  const child = task('child', parent.id)
  const other = { ...task('other'), subagents: [agent('other-child')] }
  const tasks = [parent, child, other, task('other-child', other.id)]
  const indexed = indexTaskSubagents(tasks)
  expect(indexed(parent)).toEqual([agent('child')])
  expect(indexed(other)).toEqual([agent('other-child')])
  const newer = indexTaskSubagents(tasks.filter((entry) => entry.id !== child.id))
  expect(newer(parent)).toEqual([])
  expect(indexed(parent)).toEqual([agent('child')])
})
it('hides native workers whose owning run ended while retaining a working Dovo descendant', () => {
  const parent = {
    ...task('parent'),
    status: 'review' as const,
    subagents: [agent('child'), { ...agent('native'), source: undefined, taskId: undefined }],
  }
  const child = {
    ...task('child', parent.id),
    status: 'running' as const,
    subagents: [{ ...agent('nested-native'), source: undefined, taskId: undefined }],
  }
  const indexed = indexTaskSubagents([parent, child])
  expect(indexed(parent).map((record) => record.id)).toEqual(['nested-native', 'native', 'child'])
  expect(indexed(parent, true).map((record) => record.id)).toEqual(['nested-native', 'child'])
})

it('orders subagents descending by start time with reverse insertion tie-breaking', () => {
  const first = {
    ...agent('first'),
    startedAt: '2026-12-27T10:00:00.000Z',
    updatedAt: '2026-12-27T10:09:00.000Z',
  }
  const second = {
    ...agent('second'),
    startedAt: '2026-12-27T10:02:00.000Z',
    updatedAt: '2026-12-27T10:02:00.000Z',
  }
  const thirdSameMs = {
    ...agent('third'),
    startedAt: '2026-12-27T10:02:00.000Z',
    updatedAt: '2026-12-27T10:02:00.000Z',
  }
  const newest = {
    ...agent('newest'),
    startedAt: '2026-12-27T10:05:00.000Z',
    updatedAt: '2026-12-27T10:05:00.000Z',
  }
  const parent = {
    ...task('parent'),
    subagents: [first, second, thirdSameMs, newest],
  }
  const tasks = [
    parent,
    task('first', 'parent'),
    task('second', 'parent'),
    task('third', 'parent'),
    task('newest', 'parent'),
  ]
  expect(taskSubagents(parent, tasks).map((record) => record.id)).toEqual([
    'newest',
    'third',
    'second',
    'first',
  ])
})

it('keeps live native agents in an idle thread and drops liveness when the provider disconnects', () => {
  const native: Subagent = {
    ...agent('native'),
    source: undefined,
    taskId: undefined,
    sessionLive: true,
  }
  const parent: Task = { ...task('parent'), status: 'review', subagents: [native] }
  expect(taskSubagents(parent, [parent], true)).toEqual([native])
  const closed: Task = { ...parent, subagents: [{ ...native, sessionLive: false }] }
  expect(taskSubagents(closed, [closed], true)).toEqual([])
})

it('holds the full family for native work and pending results and guards native stop snapshots', () => {
  const native: Subagent = {
    ...agent('native'),
    source: undefined,
    taskId: undefined,
    sessionId: 'session',
    sessionLive: true,
    status: 'unknown',
  }
  const parent = { ...task('parent'), status: 'review' as const }
  const child = { ...task('child', 'parent'), status: 'review' as const, subagents: [native] }
  const before = [parent, child]
  expect(taskFamilyWorking(before, parent.id)).toBe(true)
  expect(taskSubagents(parent, before, true)).toEqual([native])
  const pending = {
    ...child,
    subagents: [
      {
        ...native,
        status: 'completed' as const,
        finishedAt: 'now',
        completion: 'pending' as const,
        completionId: 'result',
      },
    ],
  }
  expect(taskFamilyWorking([parent, pending], parent.id)).toBe(true)
  const settled = {
    ...pending,
    subagents: [{ ...pending.subagents[0], completion: 'read' as const }],
  }
  expect(taskFamilyWorking([parent, settled], parent.id)).toBe(false)
  expect(taskFamilyRunToken(before, parent.id)).not.toBe(
    taskFamilyRunToken([parent, pending], parent.id),
  )
})

it('changes the stop guard when a native child is reused in the same session', () => {
  const native: Subagent = {
    ...agent('native'),
    source: undefined,
    sessionId: 'session',
    sessionLive: true,
    startedAt: 'first',
  }
  const parent = { ...task('parent'), status: 'review' as const, subagents: [native] }
  const newer = { ...parent, subagents: [{ ...native, startedAt: 'second' }] }
  expect(taskFamilyRunToken([parent], parent.id)).not.toBe(taskFamilyRunToken([newer], parent.id))
})

it('surfaces nested child input on ancestors without crossing independent families or looping', () => {
  const tasks = [task('root'), task('child', 'root'), task('nested', 'child'), task('other')]
  expect(taskFamilyInputIds(tasks, ['nested'])).toEqual(new Set(['nested', 'child', 'root']))
  tasks[0] = task('root', 'nested')
  expect(taskFamilyInputIds(tasks, ['nested', 'other'])).toEqual(
    new Set(['nested', 'child', 'root', 'other']),
  )
})

it('rolls routine-worker and nested worker input up to its Bot without crossing Bots or adding lifecycle ownership', () => {
  const bot = task('bot')
  const other = task('other-bot')
  const worker: Task = { ...task('routine-worker'), botJob: { botId: bot.id, runId: 'run' } }
  const child = task('nested-worker', worker.id)
  const tasks = [bot, other, worker, child]
  expect(taskFamilyInputIds(tasks, [child.id])).toEqual(new Set([child.id, worker.id, bot.id]))
  expect(taskFamilyInputIds(tasks, [])).toEqual(new Set())
  expect(taskFamilyIds(tasks, bot.id)).toEqual(new Set([bot.id]))
})

it('rolls side-thread input up to the parent without adding lifecycle ownership', () => {
  const parent = task('parent')
  const side: Task = {
    ...task('side'),
    sideThread: {
      parentTaskId: parent.id,
      objective: '',
      source: 'head',
      contextMessageCount: 0,
      parentHistoryRevision: 0,
      contextHash: '',
      permissionCeiling: { provider: 'codex', permission: 'read-only' },
    },
  }
  const worker = task('worker', side.id)
  expect(taskFamilyInputIds([parent, side, worker], [worker.id])).toEqual(
    new Set(['worker', 'side', 'parent']),
  )
  expect(taskFamilyIds([parent, side, worker], parent.id)).toEqual(new Set(['parent']))
})

it('rolls remote attention up through local ancestors without treating offline or paused snapshots as live input', () => {
  const parent = task('parent')
  const child = task('child', 'parent')
  child.threadWatches = [
    {
      runtimeId: 'mac',
      threadId: 'remote',
      computerName: 'Mac Studio',
      relation: 'spawned',
      status: 'watching',
      offline: false,
      snapshot: {
        title: 'Remote',
        phase: 'needs-input',
        revision: 'one',
        attention: ['question'],
        watches: { pipelines: 0, pullRequests: 0, failures: 0 },
      },
    },
  ]
  expect(taskFamilyInputIds([parent, child], [])).toEqual(new Set(['child', 'parent']))
  child.threadWatches[0].offline = true
  expect(taskFamilyInputIds([parent, child], [])).toEqual(new Set())
  child.threadWatches[0].offline = false
  child.threadWatches[0].paused = true
  expect(taskFamilyInputIds([parent, child], [])).toEqual(new Set())
})

it('keeps a local family working while its targeted descendant is active or offline', () => {
  const parent = { ...task('parent'), status: 'review' as const }
  const child = {
    ...task('child', 'parent'),
    status: 'review' as const,
    delegation: {
      parentTaskId: 'parent',
      parentRunId: 'run',
      key: 'child',
      completion: 'read' as const,
    },
  }
  const watch = {
    runtimeId: 'server',
    threadId: 'remote',
    computerName: 'Server',
    delegated: true,
    relation: 'spawned' as const,
    status: 'watching' as const,
    offline: true,
  }
  const remoteWorking = { ...child, threadWatches: [watch] }
  expect(taskFamilyWorking([parent, remoteWorking], parent.id)).toBe(true)
  expect(taskFamilyRunToken([parent, child], parent.id)).not.toBe(
    taskFamilyRunToken([parent, remoteWorking], parent.id),
  )
  expect(
    taskFamilyWorking(
      [parent, { ...child, threadWatches: [{ ...watch, paused: true }] }],
      parent.id,
    ),
  ).toBe(false)
  expect(
    taskFamilyWorking(
      [
        parent,
        {
          ...child,
          threadWatches: [
            {
              ...watch,
              offline: false,
              snapshot: {
                title: 'Remote',
                phase: 'completed' as const,
                revision: 'finished',
                attention: [],
                watches: { pipelines: 0, pullRequests: 0, failures: 0 },
              },
            },
          ],
        },
      ],
      parent.id,
    ),
  ).toBe(false)
})

it('routes remote human review through a directly paired child and excludes paused or offline requests', () => {
  const watch: NonNullable<Task['threadWatches']>[number] = {
    runtimeId: 'paired-computer',
    threadId: 'direct-child',
    computerName: 'Desktop',
    relation: 'spawned',
    delegated: true,
    status: 'watching',
    offline: false,
    snapshot: {
      runtimeId: 'desktop-identity',
      title: 'Child',
      revision: '1',
      phase: 'needs-input',
      attention: ['approval'],
      watches: { pipelines: 0, pullRequests: 0, failures: 0 },
      humanInputs: [
        {
          id: 'approval',
          runtimeId: 'deeper-computer-identity',
          taskId: 'nested-child',
          threadTitle: 'Nested worker',
          title: 'Deploy',
          kind: 'approval',
        },
      ],
    },
  }
  expect(taskRemoteHumanInputs({ threadWatches: [watch] })).toEqual([
    expect.objectContaining({
      taskId: 'direct-child',
      runtimeId: 'paired-computer',
      runtimeIdentity: 'desktop-identity',
      ownerRuntimeIdentity: 'deeper-computer-identity',
      ownerTaskId: 'nested-child',
      threadTitle: 'Nested worker',
    }),
  ])
  for (const changed of [
    { ...watch, paused: true },
    { ...watch, offline: true },
    { ...watch, status: 'stopped' as const },
  ])
    expect(taskRemoteHumanInputs({ threadWatches: [changed] })).toEqual([])
})

it('does not keep a cancelled delegated child working for stale inbox items or pending native completions', () => {
  const parent = { ...task('parent'), status: 'review' as const }
  const child: Task = {
    ...task('child', 'parent'),
    status: 'cancelled',
    subagentInbox: [
      {
        id: 'native-result:1',
        role: 'user',
        text: 'Stopped',
        subagentResultId: 'native-result:1',
        createdAt: '',
      },
    ],
    subagents: [
      {
        ...agent('native', 'stopped'),
        source: undefined,
        taskId: undefined,
        sessionLive: false,
        finishedAt: '2026-10-29T12:00:00Z',
        completion: 'pending',
        completionId: 'native-result:1',
      },
    ],
  }
  expect(taskFamilyWorking([parent, child], child.id)).toBe(false)
  expect(taskFamilyWorking([parent, child], parent.id)).toBe(false)
  const withRunningNested = [
    parent,
    child,
    { ...task('nested', child.id), status: 'running' as const },
  ]
  expect(taskFamilyWorking(withRunningNested, child.id)).toBe(true)
  expect(taskFamilyWorking(withRunningNested, parent.id)).toBe(true)
})
