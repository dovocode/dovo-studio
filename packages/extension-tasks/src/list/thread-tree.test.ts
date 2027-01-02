import type { Task, ThreadWatchSummary } from '@dovo/protocol'
import {
  OVERVIEW_ACTIVE_SUBAGENTS_MAX_VISIBLE,
  activeNestedSubagents,
  decode,
  isActiveNestedSubagent,
  randomUUID,
  snapshotSchema,
  threadChildCount,
  threadChildRows,
  threadInputText,
} from '@dovo/protocol'
import { createTask } from '@dovo/studio-core'
import { expect, it } from 'vite-plus/test'
import { collectTasks, taskCollectionKey, type TaskSource } from './task-collection'
import { buildThreadTree, matchingThreadChildren, threadDescendants } from './thread-tree'

const task = (id: string, extra: Partial<Task> = {}): Task => ({
  ...createTask({ title: id, repositoryId: '', agentId: '', objective: '' }),
  id,
  ...extra,
})
const source = (runtimeId: string, tasks: Task[], online = true): TaskSource => ({
  runtimeId,
  name: runtimeId,
  online,
  snapshot: null,
  workspace: {
    version: 1,
    runtimeAddress: '',
    agents: [],
    repositories: [],
    automations: [],
    tasks,
  },
})
const watch = (extra: Partial<ThreadWatchSummary> = {}): ThreadWatchSummary => ({
  runtimeId: 'server',
  threadId: 'child',
  computerName: 'Server',
  relation: 'spawned',
  status: 'watching',
  offline: false,
  snapshot: {
    title: 'Remote work',
    phase: 'running',
    revision: 'one',
    attention: [],
    watches: { pipelines: 1, pullRequests: 2, failures: 0 },
  },
  ...extra,
})
const key = taskCollectionKey

it('keeps a Bot with routine turns and delegated work as one unified workspace root', () => {
  const bot = task('bot', {
    bot: {
      role: 'Release assistant',
      responsibilities: 'Review releases',
      state: 'active',
      revision: randomUUID(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    messages: [{ id: 'routine-message', role: 'user', text: 'Review this release' }],
    turns: [
      {
        id: 'routine-turn',
        agentId: '',
        provider: 'codex',
        model: 'default',
        assistantId: 'answer',
        status: 'completed',
        startedAt: new Date().toISOString(),
      },
    ],
  })
  const entries = collectTasks([
    source('desktop', [
      bot,
      task('delegated', {
        delegation: { parentTaskId: 'bot', parentRunId: 'routine-turn', key: 'review' },
      }),
      task('normal'),
    ]),
  ])
  const tree = buildThreadTree(entries)
  expect(tree.roots.map((entry) => entry.task.id).sort()).toEqual(['bot', 'normal'])
  expect(tree.roots.filter((entry) => entry.task.bot)).toHaveLength(1)
  expect(
    threadDescendants(tree.nodes.get(key('desktop', 'bot'))!.children).map(
      (child) => child.threadId,
    ),
  ).toEqual(['delegated'])
})

it('nests all local generations and completed children without needing working-agent records', () => {
  const entries = collectTasks([
    source('desktop', [
      task('parent'),
      task('child', {
        delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'child' },
        status: 'done',
      }),
      task('nested', { delegation: { parentTaskId: 'child', parentRunId: 'run', key: 'nested' } }),
    ]),
  ])
  const tree = buildThreadTree(entries)
  expect(tree.roots.map((entry) => entry.task.id)).toEqual(['parent'])
  expect(
    threadDescendants(tree.nodes.get(key('desktop', 'parent'))!.children).map((node) => [
      node.threadId,
      node.phase,
    ]),
  ).toEqual([
    ['child', 'completed'],
    ['nested', 'draft'],
  ])
  expect(tree.rootKeys.get(key('desktop', 'nested'))).toBe(key('desktop', 'parent'))
})

it('groups original children under a parent replica on another computer', () => {
  const entries = collectTasks([
    source('cache', [
      task('parent-copy', {
        replica: {
          ownerRuntimeId: 'owner',
          threadId: 'parent',
          ownerName: 'Owner',
          projectName: '',
        },
      }),
    ]),
    source('owner', [
      task('child', { spawnParent: { runtimeId: 'owner', threadId: 'parent' } }),
      task('nested', { delegation: { parentTaskId: 'child', parentRunId: 'run', key: 'nested' } }),
    ]),
    source('unrelated', [task('parent')]),
  ])
  for (const items of [entries, [...entries].reverse()]) {
    const tree = buildThreadTree(items)
    expect(new Set(tree.roots.map((entry) => entry.key))).toEqual(
      new Set([key('cache', 'parent-copy'), key('unrelated', 'parent')]),
    )
    expect(tree.rootKeys.get(key('owner', 'nested'))).toBe(key('cache', 'parent-copy'))
    const scoped = buildThreadTree(items, undefined, (entry) => entry.source.runtimeId === 'owner')
    expect([...scoped.contextKeys]).toEqual([key('cache', 'parent-copy')])
    expect(scoped.rootKeys.get(key('owner', 'child'))).toBe(key('cache', 'parent-copy'))
  }
})

it.each([true, false])(
  'resolves watched children and descendants to selected replicas (online=%s)',
  (online) => {
    const remote = watch({
      snapshot: {
        ...watch().snapshot!,
        runtimeId: 'owner',
        threads: [
          {
            runtimeId: 'owner',
            threadId: 'nested',
            title: 'Fresh nested',
            parent: { runtimeId: 'owner', threadId: 'child' },
            phase: 'needs-input',
            revision: 'new',
            attention: ['question'],
            watches: { pipelines: 0, pullRequests: 0, failures: 0 },
          },
        ],
      },
    })
    const entries = collectTasks([
      source('desktop', [task('parent', { threadWatches: [remote] })]),
      source(
        'cache',
        ['child', 'nested'].map((id) =>
          task(`${id}-copy`, {
            replica: { ownerRuntimeId: 'owner', threadId: id, ownerName: 'Owner', projectName: '' },
            spawnParent: {
              runtimeId: id === 'child' ? 'desktop' : 'owner',
              threadId: id === 'child' ? 'parent' : 'child',
            },
          }),
        ),
        online,
      ),
    ])
    const tree = buildThreadTree(entries, undefined, undefined, {
      runtimeIds: new Map([['owner', 'paired-owner']]),
    })
    expect(tree.roots.map((entry) => entry.task.id)).toEqual(['parent'])
    expect([...tree.nodes.keys()]).toEqual(entries.map((entry) => entry.key))
    const children = threadDescendants(tree.nodes.get(key('desktop', 'parent'))!.children)
    expect(children.map((node) => [node.runtimeId, node.threadId])).toEqual([
      ['cache', 'child-copy'],
      ['cache', 'nested-copy'],
    ])
    expect(children[1]).toMatchObject({
      title: online ? 'nested-copy' : 'Fresh nested',
      needsInput: !online,
      online: true,
    })
    expect(tree.roots[0].needsInput).toBe(!online)
  },
)

it('deduplicates a paired remote child and keeps unrelated identical IDs and linked work at the top level', () => {
  const entries = collectTasks([
    source('desktop', [
      task('parent', {
        threadWatches: [watch(), watch({ threadId: 'related', relation: 'linked' })],
      }),
    ]),
    source('server', [task('child'), task('related')]),
    source('laptop', [task('child')]),
  ])
  const tree = buildThreadTree(entries)
  expect(tree.roots.map((entry) => entry.key)).toEqual([
    key('desktop', 'parent'),
    key('server', 'related'),
    key('laptop', 'child'),
  ])
  expect(tree.nodes.get(key('desktop', 'parent'))!.children.map((node) => node.key)).toEqual([
    key('server', 'child'),
  ])
  expect(
    threadChildRows(tree.nodes.get(key('desktop', 'parent'))!).map((node) => node.key),
  ).toEqual([key('server', 'child'), key('server', 'related')])
})

it('puts linked Bot work behind the subthread disclosure without creating cycles or losing offline facts', () => {
  const parent = task('parent', {
    threadWatches: [
      watch({
        threadId: 'dory',
        relation: 'linked',
        offline: true,
        snapshot: { ...watch().snapshot!, title: 'Dory', phase: 'completed' },
      }),
      watch({ runtimeId: 'local', threadId: 'parent', relation: 'linked' }),
    ],
  })
  const entries = collectTasks([source('desktop', [parent])])
  const tree = buildThreadTree(entries)
  const rows = threadChildRows(tree.nodes.get(key('desktop', 'parent'))!)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ title: 'Dory', online: false, phase: 'completed', children: [] })
  const unchanged = buildThreadTree(entries, tree.nodes)
  expect(unchanged.nodes.get(key('desktop', 'parent'))).toBe(
    tree.nodes.get(key('desktop', 'parent')),
  )
})

it('retains offline and stopped spawned work and its last known state', () => {
  const tree = buildThreadTree(
    collectTasks([
      source('desktop', [
        task('parent', {
          threadWatches: [
            watch({ status: 'stopped', offline: true, lastSuccessAt: '2026-10-19T08:00:00Z' }),
          ],
        }),
      ]),
    ]),
  )
  expect(tree.nodes.get(key('desktop', 'parent'))!.children[0]).toMatchObject({
    title: 'Remote work',
    phase: 'running',
    online: false,
    paused: true,
    lastSuccessAt: '2026-10-19T08:00:00Z',
  })
})

it('does not hide or duplicate threads when relationships contain cycles or missing parents', () => {
  const entries = collectTasks([
    source('desktop', [
      task('a', { threadWatches: [watch({ runtimeId: 'local', threadId: 'b' })] }),
      task('b', {
        threadWatches: [
          watch({ runtimeId: 'local', threadId: 'a' }),
          watch({ runtimeId: 'local', threadId: 'b' }),
        ],
      }),
      task('orphan', {
        delegation: { parentTaskId: 'missing', parentRunId: 'run', key: 'orphan' },
      }),
    ]),
  ])
  const tree = buildThreadTree(entries)
  expect(tree.roots.map((entry) => entry.task.id)).toEqual(['a', 'orphan'])
  expect(tree.nodes.get(key('desktop', 'a'))!.children.map((node) => node.threadId)).toEqual(['b'])
  expect(tree.nodes.get(key('desktop', 'b'))!.children).toEqual([])
})

it('surfaces remote input on the parent while ignoring stale or paused requests', () => {
  const inputWatch = watch({ snapshot: { ...watch().snapshot!, phase: 'needs-input' } })
  const build = (remote: ThreadWatchSummary) =>
    buildThreadTree(
      collectTasks([source('desktop', [task('parent', { threadWatches: [remote] })])]),
    )
  expect(build(inputWatch).roots[0]!.needsInput).toBe(true)
  expect(build({ ...inputWatch, offline: true }).roots[0]!.needsInput).toBe(false)
  expect(build({ ...inputWatch, paused: true }).roots[0]!.needsInput).toBe(false)
})

it('says what a thread waits for and updates when another request takes its place', () => {
  const createdAt = '2026-12-25T10:00:00.000Z'
  const approval = (id: string, command: string) => ({
    id,
    taskId: 'child',
    title: 'Bash',
    detail: JSON.stringify({ command }),
    createdAt,
  })
  const build = (
    approvals: ReturnType<typeof approval>[],
    previous?: ReturnType<typeof buildThreadTree>,
  ) => {
    const owner = source('desktop', [
      task('parent'),
      task('child', { delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'child' } }),
    ])
    owner.snapshot = decode(snapshotSchema, {
      revision: 1,
      workspace: owner.workspace,
      approvals,
      questions: [],
      terminals: [],
      runs: [],
      devices: [],
      pendingDevices: [],
      owner: true,
    })
    return buildThreadTree(collectTasks([owner]), previous?.nodes)
  }
  const first = build([approval('a', 'pnpm test'), approval('b', 'git push')])
  const parent = first.nodes.get(key('desktop', 'parent'))!
  expect(threadInputText(parent)).toBe('pnpm test')
  const second = build([approval('b', 'git push'), approval('c', 'ls')], first)
  expect(threadInputText(second.nodes.get(key('desktop', 'parent'))!)).toBe('git push')
  const answered = build([], second)
  expect(threadInputText(answered.nodes.get(key('desktop', 'parent'))!)).toBeUndefined()
})

it('keeps unrelated tree objects stable as another thread streams', () => {
  const entries = collectTasks([
    source('desktop', [task('parent', { threadWatches: [watch()] }), task('other')]),
  ])
  const before = buildThreadTree(entries)
  const after = buildThreadTree(
    entries.map((entry) =>
      entry.task.id === 'other' ? { ...entry, task: { ...entry.task, title: 'Streaming' } } : entry,
    ),
    before.nodes,
  )
  expect(after.nodes.get(key('desktop', 'parent'))).toBe(before.nodes.get(key('desktop', 'parent')))
  expect(after.nodes.get(key('desktop', 'other'))).not.toBe(
    before.nodes.get(key('desktop', 'other')),
  )
})

it('uses a live background monitor instead of an older offline UI snapshot', () => {
  const tree = buildThreadTree(
    collectTasks([
      source('desktop', [task('parent', { threadWatches: [watch()] })]),
      source('server', [task('child', { title: 'Old title', status: 'done' })], false),
    ]),
  )
  expect(tree.nodes.get(key('desktop', 'parent'))!.children[0]).toMatchObject({
    title: 'Remote work',
    phase: 'running',
    online: true,
  })
})

it('keeps remote work under its parent after the parent is archived', () => {
  const tree = buildThreadTree(
    collectTasks([
      source('desktop', [
        task('parent', { archivedAt: '2026-10-19T09:00:00Z', threadWatches: [watch()] }),
      ]),
      source('server', [task('child', { status: 'running' })]),
    ]),
  )
  expect(tree.roots.map((entry) => entry.task.id)).toEqual(['parent'])
  expect(tree.nodes.get(key('desktop', 'parent'))?.children[0]?.threadId).toBe('child')
})

it('resolves foreign profile IDs by computer identity and uses live input without counting ancestors twice', () => {
  const server = source('my-server-profile', [
    task('child'),
    task('nested', { delegation: { parentTaskId: 'child', parentRunId: 'run', key: 'nested' } }),
  ])
  server.snapshot = decode(snapshotSchema, {
    runtimeId: 'server-identity',
    revision: 1,
    owner: false,
    workspace: server.workspace,
    approvals: [
      {
        id: 'input',
        taskId: 'nested',
        title: 'Choose',
        detail: 'Choose a path',
        createdAt: '2026-10-19T08:00:00Z',
      },
    ],
    questions: [
      {
        id: 'human',
        taskId: 'nested',
        createdAt: '',
        prompt: {
          title: 'Question',
          questions: [{ id: 'choice', header: '', question: 'Continue?' }],
        },
      },
      {
        id: 'agent',
        taskId: 'child',
        createdAt: '',
        routing: 'parent',
        prompt: {
          title: 'Parent only',
          questions: [{ id: 'choice', header: '', question: 'Continue?' }],
        },
      },
    ],
    secureInputs: [
      {
        id: 'secret',
        taskId: 'nested',
        title: 'Sign in',
        prompt: 'Enter in the secure form',
        destination: { kind: 'command', command: 'fixture', args: [], appendNewline: false },
        directory: '',
        publicKey: 'a'.repeat(64),
        expiresAt: '',
        status: 'pending',
      },
    ],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
  })
  const tree = buildThreadTree(
    collectTasks([
      source('desktop', [
        task('parent', {
          threadWatches: [
            watch({
              runtimeId: 'someone-elses-server-profile',
              snapshot: { ...watch().snapshot!, runtimeId: 'server-identity' },
            }),
          ],
        }),
      ]),
      server,
    ]),
  )
  expect(tree.roots.map((entry) => entry.task.id)).toEqual(['parent'])
  expect(tree.roots[0]!.needsInput).toBe(true)
  const children = tree.nodes.get(key('desktop', 'parent'))!.children
  expect(
    threadDescendants(children)
      .filter((node) => node.phase === 'needs-input')
      .map((node) => node.threadId),
  ).toEqual(['nested'])
  expect(children[0]?.children[0]).toMatchObject({
    approvals: 1,
    questions: 1,
    otherInputs: 1,
  })
  expect(children[0]).toMatchObject({
    runtimeId: 'my-server-profile',
    runtimeIdentity: 'server-identity',
  })
})

it('shows pending cancellation and failed outcomes without treating unwatch as cancellation', () => {
  const parent = task('parent', {
    threadWatches: [watch({ stopRequested: true, delegated: true })],
  })
  let tree = buildThreadTree(collectTasks([source('desktop', [parent])]))
  expect(tree.nodes.get(key('desktop', 'parent'))!.children[0].phase).toBe('stopping')
  const failed = watch({
    snapshot: {
      ...watch().snapshot!,
      phase: 'completed',
      status: 'failed',
      error: 'Provider failed',
    },
  })
  tree = buildThreadTree(
    collectTasks([source('desktop', [task('parent', { threadWatches: [failed] })])]),
  )
  expect(tree.nodes.get(key('desktop', 'parent'))!.children[0].phase).toBe('failed')
})

it('preserves General/project context and offline failures in summaries', async () => {
  const { threadTreeSummary } = await import('@dovo/protocol')
  const entries = collectTasks([
    source('desktop', [
      task('general', {
        threadWatches: [
          watch({
            offline: true,
            snapshot: {
              ...watch().snapshot!,
              projectName: 'Client project',
              status: 'failed',
              phase: 'completed',
            },
          }),
        ],
      }),
    ]),
  ]).map((entry) => ({ ...entry, projectName: 'General' }))
  const tree = buildThreadTree(entries)
  const root = tree.nodes.get(key('desktop', 'general'))!
  expect(root.projectName).toBe('General')
  expect(root.children[0]).toMatchObject({
    projectName: 'Client project',
    phase: 'failed',
    online: false,
  })
  expect(threadTreeSummary(root.children)).toMatchObject({
    total: 1,
    failed: 1,
    offline: 1,
    running: 0,
    attention: 0,
  })
})

it('shows a native session still working between parent turns', () => {
  const entries = collectTasks([
    source('desktop', [
      task('child', {
        status: 'done',
        subagents: [
          {
            id: 'native',
            name: 'Review',
            provider: 'codex',
            status: 'working',
            sessionLive: true,
            startedAt: '',
            updatedAt: '',
          },
        ],
      }),
    ]),
  ])
  expect(buildThreadTree(entries).nodes.get(key('desktop', 'child'))?.phase).toBe('running')
})

it('keeps local agent rows and finds remote children under their immediate owner', async () => {
  const { unlistedThreadBranches, visibleThreadChildren } = await import('@dovo/protocol')
  const entries = collectTasks([
    source('desktop', [
      task('parent'),
      task('child', {
        delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'child' },
        threadWatches: [watch()],
      }),
    ]),
  ])
  const root = buildThreadTree(entries).nodes.get(key('desktop', 'parent'))!
  const branches = unlistedThreadBranches(root, new Set(entries.map((entry) => entry.key)))
  expect(branches.map((branch) => branch.threadId)).toEqual(['child'])
  expect(branches[0]?.children.map((child) => child.threadId)).toEqual(['child'])
  const completed = { ...root, phase: 'completed' as const }
  expect(visibleThreadChildren([completed], true)).toHaveLength(1) // live descendant remains reachable
  expect(visibleThreadChildren([{ ...completed, children: [] }], true)).toEqual([])
})

it('includes targeted same-computer children even without native/Dovo agent records', async () => {
  const { unlistedThreadBranches } = await import('@dovo/protocol')
  const entries = collectTasks([
    source('desktop', [
      task('parent', {
        threadWatches: [watch({ runtimeId: 'local', threadId: 'targeted' })],
      }),
      task('targeted'),
    ]),
  ])
  const tree = buildThreadTree(entries)
  expect(tree.roots.map((entry) => entry.task.id)).toEqual(['parent'])
  const branches = unlistedThreadBranches(
    tree.nodes.get(key('desktop', 'parent'))!,
    new Set([key('desktop', 'parent')]),
  )
  expect(branches[0]?.children[0]).toMatchObject({ runtimeId: 'desktop', threadId: 'targeted' })
})

it('does not hide failed or stopped outcomes behind a saved feedback flag', () => {
  const entries = collectTasks([
    source('desktop', [
      task('failed', { status: 'failed', waitingForFeedback: true }),
      task('stopped', { status: 'cancelled', waitingForFeedback: true }),
    ]),
  ])
  const tree = buildThreadTree(entries)
  expect(tree.nodes.get(key('desktop', 'failed'))?.phase).toBe('failed')
  expect(tree.nodes.get(key('desktop', 'stopped'))?.phase).toBe('stopped')
})

it('keeps matching project/computer children under their parent outside the scope', () => {
  const entries = collectTasks([
    source('desktop', [task('parent', { repositoryId: 'general', threadWatches: [watch()] })]),
    source('server', [
      task('child', { repositoryId: 'project' }),
      task('nested', {
        repositoryId: 'project',
        delegation: { parentTaskId: 'child', parentRunId: 'run', key: 'nested' },
      }),
    ]),
  ])
  for (const include of [
    (entry: (typeof entries)[number]) => entry.task.repositoryId === 'project',
    (entry: (typeof entries)[number]) => entry.source.runtimeId === 'server',
  ]) {
    const tree = buildThreadTree(entries, undefined, include)
    expect(tree.roots.map((entry) => entry.task.id)).toEqual(['parent'])
    expect([...tree.contextKeys]).toEqual([key('desktop', 'parent')])
    expect(tree.nodes.get(key('server', 'child'))?.children.map((child) => child.threadId)).toEqual(
      ['nested'],
    )
  }
})

it('keeps visible subagents behind an archived parent icon', () => {
  const entries = collectTasks([
    source('desktop', [
      task('parent', { archivedAt: '2026-11-09T09:00:00Z', threadWatches: [watch()] }),
      task('local-child', {
        createdAt: '2026-11-09T08:00:00Z',
        delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'child' },
      }),
    ]),
    source('server', [task('child', { createdAt: '2026-11-09T08:05:00Z' })]),
  ])
  const tree = buildThreadTree(entries, undefined, (entry) => !entry.task.archivedAt)
  expect(tree.roots.map((entry) => entry.task.id)).toEqual(['parent'])
  expect([...tree.contextKeys]).toEqual([key('desktop', 'parent')])
  expect(tree.nodes.get(key('desktop', 'parent'))?.children.map((child) => child.threadId)).toEqual(
    ['child', 'local-child'],
  )
})

it('reconstructs bounded remote descendants while rejecting disconnected and cyclic facts', async () => {
  const { threadTreeSummary } = await import('@dovo/protocol')
  const fact = (id: string, parent: string, extra = {}) => ({
    runtimeId: 'server-id',
    threadId: id,
    title: id,
    parent: { runtimeId: 'server-id', threadId: parent },
    phase: 'completed' as const,
    revision: id,
    attention: [],
    watches: { pipelines: 0, pullRequests: 0, failures: 0 },
    ...extra,
  })
  const remote = watch({
    snapshot: {
      ...watch().snapshot!,
      runtimeId: 'server-id',
      status: 'failed',
      threads: [
        fact('grandchild', 'child', { phase: 'needs-input', attention: ['question'] }),
        fact('child', 'parent', { status: 'failed' }),
        fact('orphan', 'missing'),
        fact('cycle-a', 'cycle-b'),
        fact('cycle-b', 'cycle-a'),
      ],
    },
  })
  const entries = collectTasks([source('desktop', [task('parent', { threadWatches: [remote] })])])
  const tree = buildThreadTree(entries)
  const child = tree.nodes.get(key('server-id', 'child'))!
  expect(child.phase).toBe('failed')
  expect(child.children.map((node) => node.threadId)).toEqual(['grandchild'])
  expect(tree.roots[0].needsInput).toBe(true)
  expect(threadTreeSummary([child])).toMatchObject({ total: 2, failed: 1, attention: 1 })
  expect(
    [...tree.nodes.values()].some(
      (node) => node.threadId === 'orphan' || node.threadId === 'cycle-a',
    ),
  ).toBe(false)
  const stopped = buildThreadTree(
    collectTasks([
      source('desktop', [task('parent', { threadWatches: [{ ...remote, status: 'stopped' }] })]),
    ]),
  )
  expect(stopped.roots[0].needsInput).toBe(false)
  expect(threadTreeSummary(stopped.nodes.get(key('desktop', 'parent'))!.children).attention).toBe(0)
  expect(stopped.nodes.get(key('server-id', 'grandchild'))?.paused).toBe(true)
})

it('retains stopped monitor state even while the peer has a live snapshot', () => {
  const server = source('server', [task('child')])
  server.snapshot = decode(snapshotSchema, {
    revision: 1,
    owner: false,
    workspace: server.workspace,
    questions: [],
    approvals: [{ id: 'q', taskId: 'child', title: 'Choose', detail: '', createdAt: '' }],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
  })
  const tree = buildThreadTree(
    collectTasks([
      source('desktop', [task('parent', { threadWatches: [watch({ status: 'stopped' })] })]),
      server,
    ]),
  )
  expect(tree.nodes.get(key('server', 'child'))).toMatchObject({ paused: true, needsInput: true })
  expect(tree.roots[0].needsInput).toBe(false)
})

it('keeps failed branches until acknowledgement and reveals a new failed attempt', async () => {
  const { visibleThreadChildren, threadTreeSummary } = await import('@dovo/protocol')
  const build = (runAttempt: number) =>
    buildThreadTree(
      collectTasks([
        source('desktop', [
          task('parent'),
          task('child', {
            delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'child' },
            status: 'failed',
            runAttempt: { runId: String(runAttempt), inputMessageIds: [], promptAccepted: true },
            error: 'Provider failed',
          }),
        ]),
      ]),
    ).nodes.get(key('desktop', 'parent'))!.children
  const before = build(1),
    acknowledged = [before[0].failureKey!]
  expect(visibleThreadChildren(before, true)).toHaveLength(1)
  expect(visibleThreadChildren(before, true, acknowledged)).toEqual([])
  expect(threadTreeSummary(before, acknowledged).failed).toBe(0)
  expect(visibleThreadChildren(build(2), true, acknowledged)).toHaveLength(1)
  expect(visibleThreadChildren(before, false, acknowledged)).toHaveLength(1)
})

it('updates and deduplicates an offline cached grandchild from its live background snapshot', () => {
  const server = source(
    'profile',
    [
      task('child'),
      task('grandchild', {
        status: 'done',
        delegation: { parentTaskId: 'child', parentRunId: 'run', key: 'grandchild' },
      }),
    ],
    false,
  )
  server.snapshot = decode(snapshotSchema, {
    runtimeId: 'server-id',
    revision: 1,
    owner: false,
    workspace: server.workspace,
    approvals: [],
    questions: [],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
  })
  const remote = watch({
    snapshot: {
      ...watch().snapshot!,
      runtimeId: 'server-id',
      threads: [
        {
          runtimeId: 'server-id',
          threadId: 'grandchild',
          title: 'Fresh question',
          parent: { runtimeId: 'server-id', threadId: 'child' },
          phase: 'needs-input',
          revision: 'fresh',
          attention: ['question'],
          watches: { pipelines: 0, pullRequests: 0, failures: 0 },
        },
      ],
    },
  })
  const tree = buildThreadTree(
    collectTasks([source('desktop', [task('parent', { threadWatches: [remote] })]), server]),
  )
  const children = tree.nodes.get(key('desktop', 'parent'))!.children
  expect(threadDescendants(children).map((child) => child.threadId)).toEqual([
    'child',
    'grandchild',
  ])
  expect(children[0].children[0]).toMatchObject({
    title: 'Fresh question',
    online: true,
    needsInput: true,
  })
})

it('keeps an out-of-scope parent as context for background children on an empty paired computer', () => {
  const remote = watch({
    snapshot: {
      ...watch().snapshot!,
      runtimeId: 'server-identity',
      repositoryId: 'other-repo',
      projectIdentity: 'git.example/project',
      projectKind: 'project',
    },
  })
  const entries = collectTasks([source('desktop', [task('parent', { threadWatches: [remote] })])])
  const options = {
    runtimeIds: new Map([['server-identity', 'empty-profile']]),
    includeSnapshot: (child: { runtimeId: string | null; repositoryId?: string }) =>
      child.runtimeId === 'empty-profile' && child.repositoryId === 'other-repo',
  }
  const tree = buildThreadTree(
    entries,
    undefined,
    (entry) => entry.source.runtimeId === 'empty-profile',
    options,
  )
  expect([...tree.contextKeys]).toEqual([key('desktop', 'parent')])
  expect(tree.nodes.get(key('empty-profile', 'child'))).toMatchObject({
    repositoryId: 'other-repo',
    projectIdentity: 'git.example/project',
    runtimeIdentity: 'server-identity',
  })
  expect(
    buildThreadTree(entries, undefined, () => false, { ...options, includeSnapshot: () => false })
      .contextKeys.size,
  ).toBe(0)
  expect(
    buildThreadTree(
      collectTasks([
        source('desktop', [task('parent', { archivedAt: 'now', threadWatches: [remote] })]),
      ]),
      undefined,
      () => false,
      options,
    ).contextKeys.size,
  ).toBe(0)
})

it('hides a successful review child consistently with and without a live peer', async () => {
  const { visibleThreadChildren } = await import('@dovo/protocol')
  const parent = source('desktop', [
    task('parent', {
      threadWatches: [
        watch({ snapshot: { ...watch().snapshot!, status: 'review', phase: 'completed' } }),
      ],
    }),
  ])
  for (const sources of [
    [parent],
    [parent, source('server', [task('child', { status: 'review' })])],
  ]) {
    const tree = buildThreadTree(collectTasks(sources))
    const children = tree.nodes.get(key('desktop', 'parent'))!.children
    expect(children).toHaveLength(1)
    expect(visibleThreadChildren(children, true)).toEqual([])
    expect(visibleThreadChildren(children, false)).toHaveLength(1)
  }
})

it('keeps remote native failures visible until acknowledged, including when the owner succeeds', async () => {
  const { visibleThreadChildren, threadTreeSummary } = await import('@dovo/protocol')
  const agent = {
    key: 'a'.repeat(64),
    name: 'Native worker',
    status: 'failed' as const,
    working: false,
  }
  const remote = watch({
    snapshot: { ...watch().snapshot!, phase: 'completed', status: 'review', nativeAgents: [agent] },
  })
  const tree = buildThreadTree(
    collectTasks([source('desktop', [task('parent', { threadWatches: [remote] })])]),
  )
  const children = tree.nodes.get(key('desktop', 'parent'))!.children
  expect(threadTreeSummary(children).failed).toBe(1)
  expect(visibleThreadChildren(children, true)).toHaveLength(1)
  expect(visibleThreadChildren(children, true, [agent.key])).toEqual([])
  expect(threadTreeSummary(children, [agent.key]).failed).toBe(0)
  children[0].nativeAgents = [{ ...agent, key: 'b'.repeat(64) }]
  expect(visibleThreadChildren(children, true, [agent.key])).toHaveLength(1)
  children[0].nativeAgents = [{ ...agent, status: 'working', working: true }]
  expect(visibleThreadChildren(children, true, [agent.key])).toHaveLength(1)
})

it('uses canonical identities and immediate-owner facts regardless of source order or local profile IDs', () => {
  const counts = { pipelines: 0, pullRequests: 0, failures: 0 }
  const ancestor = source('laptop', [
    task('a', {
      threadWatches: [
        watch({
          runtimeId: 'host-local-b',
          threadId: 'b',
          lastSuccessAt: '2026-10-19T12:00:00Z',
          snapshot: {
            runtimeId: 'B',
            title: 'B',
            phase: 'completed',
            revision: 'b',
            attention: [],
            watches: counts,
            threads: [
              {
                runtimeId: 'C',
                threadId: 'c',
                title: 'Old C',
                parent: { runtimeId: 'B', threadId: 'b' },
                phase: 'completed',
                status: 'review',
                revision: 'old',
                attention: [],
                watches: counts,
              },
            ],
          },
        }),
      ],
    }),
  ])
  const owner = source('server-profile', [
    task('b', {
      threadWatches: [
        watch({
          runtimeId: 'server-local-c-profile',
          threadId: 'c',
          lastSuccessAt: '2026-10-19T11:00:00Z',
          snapshot: {
            runtimeId: 'C',
            title: 'Fresh C',
            phase: 'needs-input',
            revision: 'fresh',
            attention: ['q'],
            watches: counts,
          },
        }),
      ],
    }),
  ])
  const entries = collectTasks([ancestor, owner]).map((entry) => ({
    ...entry,
    source: {
      ...entry.source,
      snapshot: {
        runtimeId: entry.source.runtimeId === 'laptop' ? 'A' : 'B',
        questions: [],
        approvals: [],
      },
    },
  }))
  for (const items of [entries, [...entries].reverse()]) {
    for (const alias of ['paired-c', null, undefined]) {
      const tree = buildThreadTree(items, undefined, undefined, {
        runtimeIds: alias === undefined ? undefined : new Map([['C', alias]]),
      })
      const children = [...tree.nodes.values()].filter((node) => node.threadId === 'c')
      expect(children).toHaveLength(1)
      expect(children[0]).toMatchObject({
        runtimeId: alias === undefined ? 'C' : alias,
        title: 'Fresh C',
        phase: 'needs-input',
        needsInput: true,
      })
      expect(tree.nodes.get(key('server-profile', 'b'))?.children).toHaveLength(1)
    }
  }
})

it('uses the freshest equal-authority snapshot but keeps live workspace state authoritative', () => {
  const make = (title: string, lastSuccessAt: string) =>
    source(title, [
      task(title, {
        threadWatches: [
          watch({
            lastSuccessAt,
            snapshot: { ...watch().snapshot!, runtimeId: 'C', title },
          }),
        ],
      }),
    ])
  const entries = collectTasks([make('old', '2026-10-18'), make('new', '2026-10-19')])
  for (const items of [entries, [...entries].reverse()])
    expect(buildThreadTree(items).nodes.get(key('C', 'child'))?.title).toBe('new')
  const live = collectTasks([source('local-c', [task('child', { title: 'Live owner' })])]).map(
    (entry) => ({
      ...entry,
      source: { ...entry.source, snapshot: { runtimeId: 'C', questions: [], approvals: [] } },
    }),
  )
  expect(buildThreadTree([...entries, ...live]).nodes.get(key('local-c', 'child'))?.title).toBe(
    'Live owner',
  )
})

it('retains overflow failures after all detailed agents are acknowledged and clears only the acknowledged group', async () => {
  const {
    threadNativeAgents,
    threadNativeAgentOverflow,
    visibleThreadChildren,
    threadTreeSummary,
  } = await import('@dovo/protocol')
  const task = {
    id: 'owner',
    subagents: Array.from({ length: 41 }, (_, i) => ({
      id: String(i),
      name: String(i),
      provider: 'codex' as const,
      status: 'failed' as const,
      startedAt: 'start',
      updatedAt: 'end',
      finishedAt: 'end',
    })),
  }
  const nativeAgents = threadNativeAgents(task),
    nativeAgentOverflow = threadNativeAgentOverflow(task)
  const remote = watch({
    status: 'completed',
    snapshot: {
      ...watch().snapshot!,
      phase: 'completed',
      status: 'review',
      nativeAgents,
      nativeAgentOverflow,
    },
  })
  const parent = buildThreadTree(collectTasks([source('desktop', [taskFactory()])])).nodes.get(
    key('desktop', 'parent'),
  )!
  const children = parent.children
  expect(threadChildCount(parent)).toBe(42)
  function taskFactory() {
    return {
      ...createTask({ title: 'parent', repositoryId: '', agentId: '', objective: '' }),
      id: 'parent',
      threadWatches: [remote],
    }
  }
  const acknowledged = nativeAgents.map((agent) => agent.key)
  expect(visibleThreadChildren(children, true, acknowledged)).toHaveLength(1)
  expect(threadTreeSummary(children, acknowledged).failed).toBe(1)
  expect(children[0].paused).toBe(false)
  acknowledged.push(nativeAgentOverflow!.failureKey!)
  expect(visibleThreadChildren(children, true, acknowledged)).toEqual([])
  expect(threadTreeSummary(children, acknowledged).failed).toBe(0)
  task.subagents[0].finishedAt = 'new attempt'
  children[0].nativeAgentOverflow = threadNativeAgentOverflow(task)
  expect(visibleThreadChildren(children, true, acknowledged)).toHaveLength(1)
})

it('orders nested subagents and linked threads descending by creation time while preserving memoization', () => {
  const entries = collectTasks([
    source('desktop', [
      task('parent', {
        createdAt: '2026-12-27T10:00:00Z',
        threadWatches: [
          watch({
            threadId: 'linked-old',
            relation: 'linked',
            snapshot: {
              ...watch().snapshot!,
              title: 'Linked old',
              statusAt: '2026-12-27T10:01:00Z',
            },
          }),
          watch({
            threadId: 'linked-new',
            relation: 'linked',
            snapshot: {
              ...watch().snapshot!,
              title: 'Linked new',
              statusAt: '2026-12-27T10:04:00Z',
            },
          }),
        ],
      }),
      task('first', {
        createdAt: '2026-12-27T10:01:00Z',
        delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'first' },
      }),
      task('second', {
        createdAt: '2026-12-27T10:02:00Z',
        delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'second' },
      }),
      task('third', {
        createdAt: '2026-12-27T10:03:00Z',
        delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'third' },
      }),
    ]),
  ])
  const firstTree = buildThreadTree(entries)
  const parent = firstTree.nodes.get(key('desktop', 'parent'))!
  expect(parent.children.map((child) => child.threadId)).toEqual(['third', 'second', 'first'])
  expect(parent.linkedThreads?.map((child) => child.threadId)).toEqual(['linked-new', 'linked-old'])
  const secondTree = buildThreadTree(entries, firstTree.nodes)
  expect(secondTree.nodes.get(key('desktop', 'parent'))).toBe(parent)
})

it('keeps a finished parent with active native workers Working', () => {
  const entries = collectTasks([
    source('desktop', [
      task('parent', {
        status: 'review',
        waitingForFeedback: true,
        subagents: [
          {
            id: 'native',
            name: 'Worker',
            provider: 'codex',
            status: 'working',
            sessionLive: true,
            startedAt: '',
            updatedAt: '',
          },
        ],
      }),
    ]),
  ])
  expect(buildThreadTree(entries).nodes.get(key('desktop', 'parent'))?.phase).toBe('running')
})

it('presents native providers and Studio children as the same rows without changing task ownership', async () => {
  const {
    threadChildRows,
    threadTreeSummary,
    visibleThreadChildren,
    nativeAgentKey,
    nativeFailureKey,
  } = await import('@dovo/protocol')
  const claude = {
    id: 'worker',
    provider: 'claude',
    name: 'Claude review',
    status: 'working' as const,
    sessionLive: true,
    sessionId: 'claude-session',
    startedAt: '2026-10-27T12:00:00Z',
    updatedAt: '',
  }
  const codex = {
    ...claude,
    provider: 'codex',
    name: 'Codex review',
    status: 'failed' as const,
    finishedAt: '2026-10-27T12:01:00Z',
  }
  const tree = buildThreadTree(
    collectTasks([
      source('desktop', [
        task('parent', { subagents: [claude] }),
        task('child', {
          delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'child' },
          subagents: [codex],
          status: 'done',
        }),
      ]),
    ]),
  )
  const parent = tree.nodes.get(key('desktop', 'parent'))!
  const rows = threadChildRows(parent)
  const many = task('many', {
    subagents: Array.from({ length: 45 }, (_, index) => ({ ...claude, id: String(index) })),
  })
  const manyTree = buildThreadTree(collectTasks([source('desktop', [many])]))
  expect(threadChildRows(manyTree.nodes.get(key('desktop', 'many'))!)).toHaveLength(45)
  const timestampTree = buildThreadTree(
    collectTasks([
      source('desktop', [
        task('timestamp', { subagents: [{ ...claude, finishedAt: 'finished' }] }),
      ]),
    ]),
  )
  const timestampRows = threadChildRows(timestampTree.nodes.get(key('desktop', 'timestamp'))!)
  expect(timestampRows[0]).toMatchObject({ phase: 'completed', activity: 'Finished' })
  expect(visibleThreadChildren(timestampRows, true)).toEqual([])
  expect(parent.children).toHaveLength(1)
  expect(tree.nodes.size).toBe(2)
  expect(rows.map((row) => row.title)).toEqual(['child', 'Claude review'])
  expect(rows[1]).toMatchObject({
    runtimeId: 'desktop',
    threadId: 'parent',
    nativeAgentKey: nativeAgentKey('parent', claude),
    computerName: 'desktop',
    phase: 'running',
    online: true,
  })
  const nativeChild = rows[0]!.children[0]!
  expect(nativeChild).toMatchObject({
    threadId: 'child',
    nativeAgentKey: nativeAgentKey('child', codex),
    phase: 'failed',
    failureKey: nativeFailureKey('child', codex),
  })
  expect(threadTreeSummary(rows)).toMatchObject({ total: 3, running: 1, failed: 1 })
  expect(visibleThreadChildren(rows, true)).toHaveLength(2)
  expect(
    visibleThreadChildren(rows, true, [nativeChild.failureKey!]).map((row) => row.title),
  ).toEqual(['Claude review'])
  expect(nativeAgentKey('parent', claude)).toBe(
    nativeAgentKey('parent', { ...claude, status: 'completed', finishedAt: 'later' }),
  )
  expect(nativeAgentKey('parent', claude)).not.toBe(nativeAgentKey('child', claude))
  expect(nativeAgentKey('parent', claude)).not.toBe(
    nativeAgentKey('parent', { ...claude, sessionId: 'other' }),
  )
  expect(threadChildRows({ ...parent, online: false })[1]).toMatchObject({ online: false })
})

it('groups side chats beneath their parent and keeps only the matching branch during search', () => {
  const entries = collectTasks([
    source('desktop', [
      task('parent'),
      task('side', {
        sideThread: {
          parentTaskId: 'parent',
          objective: 'Investigate',
          source: 'head',
          contextMessageCount: 0,
          contextHash: '',
          parentHistoryRevision: 0,
          permissionCeiling: { provider: 'codex', permission: 'read-only' },
        },
      }),
      task('nested', {
        title: 'Needle work',
        delegation: { parentTaskId: 'side', parentRunId: 'run', key: 'nested' },
      }),
      task('unrelated', {
        delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'unrelated' },
      }),
    ]),
  ])
  const tree = buildThreadTree(entries)
  expect(tree.roots.map((entry) => entry.task.id)).toEqual(['parent'])
  const children = tree.nodes.get(key('desktop', 'parent'))!.children
  expect(
    threadDescendants(matchingThreadChildren(children, { query: 'needle', keys: new Set() })).map(
      (child) => child.threadId,
    ),
  ).toEqual(['side', 'nested'])
  expect(
    threadDescendants(
      matchingThreadChildren(children, {
        query: 'history only',
        keys: new Set([key('desktop', 'nested')]),
      }),
    ).map((child) => child.threadId),
  ).toEqual(['side', 'nested'])
  expect(matchingThreadChildren(children, { query: 'missing', keys: new Set() })).toEqual([])
  expect(children).toHaveLength(2)
})

it('hides isolated scheduled Bot workers and their descendants from overview roots while keeping navigation', () => {
  for (const withBot of [true, false]) {
    const entries = collectTasks([
      source('desktop', [
        ...(withBot
          ? [
              task('bot', {
                bot: {
                  role: 'Helper',
                  responsibilities: '',
                  state: 'active',
                  revision: '11111111-1111-4111-8111-111111111111',
                  createdAt: '2026-11-01T00:00:00Z',
                  updatedAt: '2026-11-01T00:00:00Z',
                },
              }),
            ]
          : []),
        task('job', {
          botJob: { botId: 'bot', runId: 'scheduled-run' },
          pinned: true,
          status: 'running',
        }),
        task('child', { delegation: { parentTaskId: 'job', parentRunId: 'run', key: 'child' } }),
        task('normal'),
      ]),
    ])
    const tree = buildThreadTree(entries, undefined, () => true)
    expect(tree.roots.map((entry) => entry.task.id).sort()).toEqual(
      withBot ? ['bot', 'normal'] : ['normal'],
    )
    expect(tree.nodes.has(key('desktop', 'job'))).toBe(true)
    expect(tree.nodes.get(key('desktop', 'job'))?.children[0].threadId).toBe('child')
    expect(
      threadDescendants(tree.nodes.get(key('desktop', 'bot'))?.children ?? []).map(
        (child) => child.threadId,
      ),
    ).toEqual(withBot ? ['job', 'child'] : [])
  }
})

it('nests executed Bot calls under the receiving Bot and leaves mention copies with their callers', () => {
  const bot = task('bot', {
    bot: {
      role: 'Coordinator',
      responsibilities: '',
      state: 'active',
      revision: randomUUID(),
      createdAt: '2026-11-15T08:00:00Z',
      updatedAt: '2026-11-15T08:00:00Z',
    },
  })
  const call = {
    botId: 'bot',
    runtimeId: 'computer',
    sourceTaskId: 'caller',
    sourceMessageId: 'message',
  }
  const computer = source('profile', [
    bot,
    task('caller'),
    task('side-call', { botMention: call }),
    task('local-invocation', { botMention: { ...call, sourceRuntimeId: 'computer' } }),
    task('remote-invocation', { botMention: { ...call, sourceRuntimeId: 'remote' } }),
    task('self-call', { botMention: { ...call, sourceTaskId: 'bot' } }),
    task('thread-child', { spawnParent: { runtimeId: 'computer', threadId: 'caller' } }),
    task('project-work', {
      repositoryId: 'repo',
      spawnParent: { runtimeId: 'computer', threadId: 'bot', steering: true },
    }),
    task('legacy-project-work', {
      repositoryId: 'repo',
      spawnParent: { runtimeId: 'computer', threadId: 'bot' },
    }),
    task('orphan', { botMention: { ...call, sourceTaskId: 'removed' } }),
  ])
  const tree = buildThreadTree(collectTasks([computer]), undefined, undefined, {
    runtimeIds: new Map([['computer', 'profile']]),
  })
  expect(tree.roots.map((entry) => entry.task.id).sort()).toEqual([
    'bot',
    'caller',
    'legacy-project-work',
    'orphan',
    'project-work',
  ])
  expect(tree.nodes.get(key('profile', 'caller'))?.children).toMatchObject([
    { threadId: 'thread-child' },
  ])
  expect(
    tree.nodes
      .get(key('profile', 'bot'))
      ?.children.map((child) => child.threadId)
      .sort(),
  ).toEqual(['local-invocation', 'remote-invocation', 'self-call'])
})

it('leaves Bot work visible when its exact parent is a known ordinary thread', () => {
  const owner = source('owner', [
    task('parent'),
    task('worker', { botJob: { botId: 'parent', runId: 'run' } }),
    task('conversation', { botConversation: { botId: 'parent', requestRevision: '1' } }),
  ])
  const copy = task('copy', {
    botMention: {
      botId: 'parent',
      runtimeId: 'owner',
      sourceTaskId: 'original',
      sourceMessageId: 'message',
    },
  })
  const tree = buildThreadTree(collectTasks([owner, source('sender', [copy])]))
  expect(tree.nodes.get(key('owner', 'parent'))?.children).toEqual([])
  expect(tree.roots.map((entry) => entry.task.id)).toEqual([
    'parent',
    'worker',
    'conversation',
    'copy',
  ])
})

it('keeps unresolved saved spawn ownership instead of attaching a child to a stale watch', () => {
  const entries = collectTasks([
    source('desktop', [task('wrong-parent', { threadWatches: [watch()] })]),
    source('server', [
      task('child', { spawnParent: { runtimeId: 'offline-owner', threadId: 'parent' } }),
    ]),
  ])
  const tree = buildThreadTree(entries)
  expect(tree.nodes.get(key('desktop', 'wrong-parent'))?.children).toEqual([])
  expect(tree.rootKeys.get(key('server', 'child'))).toBe(key('server', 'child'))
})

it('keeps an offline spawned watch separate from a live row whose profile ID matches its identity', () => {
  const remote = source('server', [task('child')])
  const watched = watch({
    offline: true,
    snapshot: { ...watch().snapshot!, runtimeId: 'server' },
  })
  const entries = collectTasks([
    source('desktop', [task('parent', { threadWatches: [watched] })]),
    remote,
  ])
  const options = { runtimeIds: new Map([['actual-server-runtime', 'server']]) }
  const tree = buildThreadTree(entries, undefined, undefined, options)
  expect(tree.rootKeys.get(key('server', 'child'))).toBe(key('server', 'child'))
  expect(tree.nodes.get(key('desktop', 'parent'))?.children).toMatchObject([
    { threadId: 'child', runtimeIdentity: 'server', title: 'Remote work', online: false },
  ])
  const reconnected = buildThreadTree(entries, tree.nodes, undefined, {
    runtimeIds: new Map([['server', 'server']]),
  })
  expect(reconnected.nodes.get(key('desktop', 'parent'))?.children).toMatchObject([
    { key: key('server', 'child'), title: 'child', online: true },
  ])
})

it('collects only active nested subagents for overviews and excludes failed, done, archived, and linked rows', () => {
  expect(OVERVIEW_ACTIVE_SUBAGENTS_MAX_VISIBLE).toBe(4)
  const owner = source('desktop', [
    task('parent', {
      status: 'running',
      subagents: [
        {
          id: 'live-native',
          name: 'Live native',
          provider: 'claude',
          status: 'working',
          sessionLive: true,
          startedAt: '2026-11-15T08:00:00Z',
          updatedAt: '2026-11-15T08:01:00Z',
        },
        {
          id: 'done-native',
          name: 'Done native',
          provider: 'claude',
          status: 'completed',
          finishedAt: '2026-11-15T08:02:00Z',
          startedAt: '2026-11-15T08:00:00Z',
          updatedAt: '2026-11-15T08:02:00Z',
        },
        {
          id: 'failed-native',
          name: 'Failed native',
          provider: 'codex',
          status: 'failed',
          startedAt: '2026-11-15T08:00:00Z',
          updatedAt: '2026-11-15T08:02:00Z',
        },
      ],
      threadWatches: [
        watch({
          threadId: 'remote-running',
          snapshot: {
            ...watch().snapshot!,
            title: 'Remote running',
            phase: 'running',
          },
        }),
        watch({
          threadId: 'remote-stopping',
          stopRequested: true,
          delegated: true,
          snapshot: {
            ...watch().snapshot!,
            title: 'Remote stopping',
            phase: 'running',
          },
        }),
        watch({
          threadId: 'linked-running',
          relation: 'linked',
          snapshot: {
            ...watch().snapshot!,
            title: 'Linked running',
            phase: 'running',
          },
        }),
      ],
    }),
    task('running-child', {
      status: 'running',
      createdAt: '2026-11-15T08:05:00Z',
      delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'running-child' },
    }),
    task('nested-running', {
      status: 'running',
      createdAt: '2026-11-15T08:06:00Z',
      delegation: { parentTaskId: 'running-child', parentRunId: 'run', key: 'nested-running' },
    }),
    task('waiting-child', {
      status: 'done',
      waitingForFeedback: true,
      createdAt: '2026-11-15T08:04:00Z',
      delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'waiting-child' },
    }),
    task('failed-child', {
      status: 'failed',
      createdAt: '2026-11-15T08:03:00Z',
      delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'failed-child' },
    }),
    task('promoted-grandchild', {
      status: 'running',
      createdAt: '2026-11-15T08:07:00Z',
      delegation: { parentTaskId: 'failed-child', parentRunId: 'run', key: 'promoted-grandchild' },
    }),
    task('done-child', {
      status: 'done',
      createdAt: '2026-11-15T08:02:00Z',
      delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'done-child' },
    }),
    task('review-child', {
      status: 'review',
      createdAt: '2026-11-15T08:01:30Z',
      delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'review-child' },
    }),
    task('stopped-child', {
      status: 'cancelled',
      createdAt: '2026-11-15T08:01:20Z',
      delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'stopped-child' },
    }),
    task('draft-child', {
      status: 'draft',
      createdAt: '2026-11-15T08:01:10Z',
      delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'draft-child' },
    }),
    task('settled-child', {
      status: 'running',
      archived: true,
      createdAt: '2026-11-15T08:01:05Z',
      delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'settled-child' },
    }),
    task('archived-child', {
      status: 'running',
      archivedAt: '2026-11-15T08:08:00Z',
      createdAt: '2026-11-15T08:01:00Z',
      delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'archived-child' },
    }),
  ])
  owner.snapshot = decode(snapshotSchema, {
    revision: 1,
    owner: true,
    workspace: owner.workspace,
    approvals: [],
    questions: [],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
  })
  const tree = buildThreadTree(collectTasks([owner]))
  const parentNode = tree.nodes.get(key('desktop', 'parent'))!
  const rows = activeNestedSubagents(parentNode)

  expect(rows.map((row) => [row.thread.title, row.parent.threadId, row.depth])).toEqual([
    ['running-child', 'parent', 0],
    ['nested-running', 'running-child', 1],
    ['waiting-child', 'parent', 0],
    ['promoted-grandchild', 'failed-child', 0],
    ['Remote stopping', 'parent', 0],
    ['Remote running', 'parent', 0],
    ['Live native', 'parent', 0],
  ])
  expect(rows.some((row) => row.thread.title === 'Linked running')).toBe(false)
  expect(isActiveNestedSubagent(tree.nodes.get(key('desktop', 'done-child'))!)).toBe(false)
  expect(isActiveNestedSubagent(tree.nodes.get(key('desktop', 'failed-child'))!)).toBe(false)
  expect(isActiveNestedSubagent(tree.nodes.get(key('desktop', 'archived-child'))!)).toBe(false)
  expect(isActiveNestedSubagent(tree.nodes.get(key('desktop', 'settled-child'))!)).toBe(false)
  expect(isActiveNestedSubagent(tree.nodes.get(key('desktop', 'running-child'))!)).toBe(true)

  // Stale non-live native workers stop showing once their parent finishes.
  const finishedParent = buildThreadTree(
    collectTasks([
      source('desktop', [
        task('finished-parent', {
          status: 'done',
          subagents: [
            {
              id: 'stale-native',
              name: 'Stale native',
              provider: 'codex',
              status: 'working',
              startedAt: '2026-11-15T08:00:00Z',
              updatedAt: '2026-11-15T08:01:00Z',
            },
          ],
        }),
      ]),
    ]),
  ).nodes.get(key('desktop', 'finished-parent'))!
  expect(activeNestedSubagents(finishedParent)).toEqual([])
})
