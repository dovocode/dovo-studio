import { expect, it } from 'vite-plus/test'
import { decode } from '../shared/schema.js'
import { taskSchema } from '../workspace.js'
import { taskFailureVersion, nativeFailureKey, subagentVisible } from './subagent-failures.js'
import { taskParentReference } from './thread-parent.js'

const task = decode(taskSchema, {
  id: 'child',
  title: 'Child',
  repositoryId: '',
  agentId: '',
  status: 'failed',
  createdAt: '',
  draft: '',
  messages: [],
  files: [],
  example: false,
})
const failed = {
  id: 'native',
  name: 'Worker',
  provider: 'codex' as const,
  status: 'failed' as const,
  startedAt: 'start',
  updatedAt: 'end',
  finishedAt: 'end',
}

it('keeps native failures until acknowledged, without suppressing the next execution', () => {
  expect(subagentVisible(failed, true)).toBe(true)
  const legacy = { ...failed, finishedAt: undefined }
  expect(nativeFailureKey('owner', legacy)).toBe(
    nativeFailureKey('owner', { ...legacy, updatedAt: 'refresh' }),
  )
  expect(subagentVisible(failed, true, true)).toBe(false)
  expect(subagentVisible(failed, false, true)).toBe(true)
  expect(nativeFailureKey('owner', failed)).not.toBe(
    nativeFailureKey('owner', { ...failed, startedAt: 'retry' }),
  )
  expect(taskFailureVersion(task)).toBe(taskFailureVersion({ ...task }))
  expect(taskFailureVersion(task)).not.toBe(
    taskFailureVersion({
      ...task,
      runAttempt: { runId: 'run-2', inputMessageIds: [], promptAccepted: true },
    }),
  )
})

it('resolves direct links from persisted parent identity without a cached parent', () => {
  expect(
    taskParentReference(
      {
        ...task,
        sideThread: {
          parentTaskId: 'owner',
          objective: '',
          contextMessageCount: 0,
          parentHistoryRevision: 0,
          contextHash: '',
          source: 'head',
          permissionCeiling: { provider: 'codex', permission: 'ask' },
        },
      },
      'profile',
      [{ ...task, id: 'owner', title: 'Owner' }],
      'identity',
    ),
  ).toEqual({
    runtimeId: 'profile',
    runtimeIdentity: 'identity',
    threadId: 'owner',
    title: 'Owner',
  })
  expect(
    taskParentReference(
      {
        ...task,
        spawnParent: { runtimeId: 'parent-identity', threadId: 'owner', title: 'Coordinator' },
      },
      'child-profile',
      [],
    ),
  ).toEqual({
    runtimeId: 'parent-identity',
    runtimeIdentity: 'parent-identity',
    threadId: 'owner',
    title: 'Coordinator',
  })
  expect(
    taskParentReference(
      { ...task, delegation: { parentTaskId: 'owner', parentRunId: 'run', key: 'key' } },
      'profile',
      [],
      'identity',
    ),
  ).toMatchObject({ runtimeId: 'profile', runtimeIdentity: 'identity', threadId: 'owner' })
})

it('infers legacy ownership only from explicit spawned relationships on the right computer', () => {
  const watch = {
    runtimeId: 'foreign-profile',
    threadId: task.id,
    computerName: 'Server',
    relation: 'spawned' as const,
    status: 'watching' as const,
    offline: false,
    snapshot: {
      runtimeId: 'child-identity',
      title: 'Child',
      phase: 'completed' as const,
      revision: '1',
      attention: [],
      watches: { pipelines: 0, pullRequests: 0, failures: 0 },
    },
  }
  const source = {
    runtimeId: 'parent-profile',
    runtimeIdentity: 'parent-identity',
    tasks: [{ ...task, id: 'owner', threadWatches: [watch] }],
  }
  expect(taskParentReference(task, 'child-profile', [], 'child-identity', [source])).toMatchObject({
    threadId: 'owner',
    runtimeIdentity: 'parent-identity',
  })
  expect(
    taskParentReference(task, 'unrelated-profile', [], 'unrelated-identity', [source]),
  ).toBeUndefined()
  expect(
    taskParentReference(task, 'foreign-profile', [], 'unrelated-identity', [source]),
  ).toBeUndefined()
  expect(
    taskParentReference(task, 'foreign-profile', [], 'child-identity', [
      {
        ...source,
        tasks: [{ ...source.tasks[0], threadWatches: [{ ...watch, snapshot: undefined }] }],
      },
    ]),
  ).toMatchObject({ threadId: 'owner' })
  expect(
    taskParentReference(task, 'child-profile', [], 'child-identity', [
      {
        ...source,
        tasks: [{ ...source.tasks[0], threadWatches: [{ ...watch, relation: 'linked' }] }],
      },
    ]),
  ).toBeUndefined()
})

it('bounds native summaries, prioritizes failures and running work, and excludes private payloads', async () => {
  const { threadNativeAgents } = await import('./subagent-failures.js')
  const agents = Array.from({ length: 50 }, (_, i) => ({
    ...failed,
    id: String(i),
    status: 'completed' as const,
    prompt: 'private prompt',
    result: 'private result',
  }))
  const working = {
    ...failed,
    id: 'working',
    status: 'working' as const,
    sessionLive: true,
    finishedAt: undefined,
  }
  const summaries = threadNativeAgents({
    id: 'owner',
    subagents: [...agents, failed, working, { ...failed, source: 'dovo' }],
  })
  expect(summaries).toHaveLength(40)
  expect(summaries[0]).toMatchObject({ name: 'Worker', status: 'failed', working: false })
  expect(summaries[1].working).toBe(true)
  expect(JSON.stringify(summaries)).not.toMatch(/private|prompt|result|sessionId/)
  expect(threadNativeAgents({ id: 'other-owner', subagents: [failed] })[0].key).not.toBe(
    summaries[0].key,
  )
})

it('reports bounded overflow facts with execution-specific failure acknowledgement', async () => {
  const { threadNativeAgents, threadNativeAgentOverflow } = await import('./subagent-failures.js')
  const task = {
    id: 'owner',
    subagents: Array.from({ length: 42 }, (_, i) => ({ ...failed, id: String(i) })),
  }
  const overflow = threadNativeAgentOverflow(task)!
  expect(overflow).toMatchObject({ total: 2, failed: 2, working: 0 })
  expect(overflow.failureKey).toHaveLength(64)
  expect(JSON.stringify(overflow)).not.toMatch(/prompt|result|sessionId/)
  const renamed = {
    ...task,
    subagents: task.subagents.map((agent) => ({ ...agent, name: 'Renamed', updatedAt: 'later' })),
  }
  expect(threadNativeAgentOverflow(renamed)).toEqual(overflow)
  task.subagents[0].finishedAt = 'retry'
  expect(threadNativeAgentOverflow(task)?.failureKey).not.toBe(overflow.failureKey)
  expect(threadNativeAgents(task)).toHaveLength(40)
})

it('orders native agents newest-first within each status tier and keeps the newest 40', async () => {
  const { threadNativeAgents, threadNativeAgentOverflow } = await import('./subagent-failures.js')
  const agents = Array.from({ length: 42 }, (_, i) => ({
    ...failed,
    id: `done-${i}`,
    name: `Done ${i}`,
    status: 'completed' as const,
    startedAt: `2026-12-27T10:${String(i).padStart(2, '0')}:00.000Z`,
    updatedAt: `2026-12-27T10:${String(i).padStart(2, '0')}:05.000Z`,
    finishedAt: `2026-12-27T10:${String(i).padStart(2, '0')}:05.000Z`,
  }))
  const olderFail = {
    ...failed,
    id: 'fail-old',
    name: 'Fail old',
    startedAt: '2026-12-27T09:00:00.000Z',
  }
  const newerFail = {
    ...failed,
    id: 'fail-new',
    name: 'Fail new',
    startedAt: '2026-12-27T11:00:00.000Z',
  }
  const olderWorking = {
    ...failed,
    id: 'work-old',
    name: 'Work old',
    status: 'working' as const,
    sessionLive: true,
    finishedAt: undefined,
    startedAt: '2026-12-27T09:30:00.000Z',
  }
  const newerWorking = {
    ...failed,
    id: 'work-new',
    name: 'Work new',
    status: 'working' as const,
    sessionLive: true,
    finishedAt: undefined,
    startedAt: '2026-12-27T11:30:00.000Z',
  }
  const task = {
    id: 'owner',
    subagents: [olderFail, newerFail, olderWorking, newerWorking, ...agents],
  }
  const summaries = threadNativeAgents(task)
  expect(summaries).toHaveLength(40)
  expect(summaries.slice(0, 6).map((agent) => agent.name)).toEqual([
    'Fail new',
    'Fail old',
    'Work new',
    'Work old',
    'Done 41',
    'Done 40',
  ])
  expect(summaries.at(-1)?.name).toBe('Done 6')
  expect(threadNativeAgentOverflow(task)).toMatchObject({ total: 6, failed: 0, working: 0 })
})
