import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vite-plus/test'
import type { Task } from '@dovo/protocol'
import type { RuntimeSnapshot } from '@dovo/protocol'
import { ActiveSubagentsStrip, remoteChildFacts } from './active-subagents-strip'

const state = vi.hoisted(() => ({
  connected: true,
  tasks: [] as Task[],
  approvals: [] as RuntimeSnapshot['approvals'],
  questions: [] as RuntimeSnapshot['questions'],
  request: vi.fn<() => Promise<{ ok: true }>>(async () => ({ ok: true })),
}))

vi.mock('@dovo/studio-core', () => ({
  useConfirmation: () => async () => true,
  responses: { ok: {} },
  useWorkspaceSelector: (
    select: (
      store: typeof state & { workspace: { tasks: Task[]; agents: [] }; snapshot: unknown },
    ) => unknown,
  ) =>
    select({
      ...state,
      workspace: { tasks: state.tasks, agents: [] },
      snapshot: {
        approvals: state.approvals,
        questions: state.questions,
        subagentPermissionMetadataSupported: true,
      },
    }),
  sameWorkspaceFields: (a: Record<string, unknown>, b: Record<string, unknown>) =>
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((key) => Object.is(a[key], b[key])),
}))

vi.mock('@dovo/studio-ui', () => ({
  Button: ({ children, ...props }: { children?: unknown }) =>
    createElement('button', props, children as never),
}))

function makeTask(id: string, subagents: Task['subagents']): Task {
  return {
    id,
    title: 'Parent thread',
    repositoryId: 'repo',
    agentId: '',
    status: 'running',
    createdAt: '2026-12-08T20:00:00Z',
    messages: [],
    files: [],
    draft: '',
    example: false,
    subagents,
  }
}

beforeEach(() => {
  state.connected = true
  state.tasks = []
  state.approvals = []
  state.questions = []
})

it('renders nothing when subagents have finished', () => {
  const parent = makeTask('parent', [
    {
      id: 'astra',
      name: 'Astra: Clarity',
      provider: 'codex',
      status: 'completed',
      startedAt: '2026-12-08T20:00:00Z',
      updatedAt: '2026-12-08T20:01:00Z',
      finishedAt: '2026-12-08T20:01:00Z',
      result: 'Done',
    },
    {
      id: 'sol',
      name: 'Sol: TS/TSX',
      provider: 'claude',
      status: 'failed',
      startedAt: '2026-12-08T20:00:00Z',
      updatedAt: '2026-12-08T20:02:00Z',
      finishedAt: '2026-12-08T20:02:00Z',
    },
  ])
  state.tasks = [parent]

  const html = renderToStaticMarkup(
    createElement(ActiveSubagentsStrip, { task: parent, onOpenAgents: () => {} }),
  )
  expect(html).toBe('')
})

it('still shows the live indicator while subagents are actively running', () => {
  const parent = makeTask('parent', [
    {
      id: 'astra',
      name: 'Astra: Clarity',
      provider: 'codex',
      status: 'working',
      startedAt: '2026-12-08T20:00:00Z',
      updatedAt: '2026-12-08T20:00:10Z',
    },
  ])
  state.tasks = [parent]

  const html = renderToStaticMarkup(
    createElement(ActiveSubagentsStrip, { task: parent, onOpenAgents: () => {} }),
  )
  expect(html).toContain('1 subagent running')
  expect(html).toContain('Astra: Clarity')
  expect(html).toContain('Details')
  expect(html).not.toContain('>Inspect<')
  expect(html).toContain('Stop all subagents')
  // Status live region wraps only the static summary, not ticking elapsed badges.
  expect(html).toContain('role="region" aria-label="Running subagents"')
  expect(html).toMatch(/<span role="status"[^>]*>1 subagent running<\/span>/)
})

it('shows a static warning icon instead of a spinner when only watched PR checks failed', () => {
  const parent: Task = {
    ...makeTask('parent', []),
    pullStatus: {
      number: 42,
      title: 'Fix login',
      url: 'https://github.com/org/repo/pull/42',
      state: 'open',
      checks: 'failed',
      checkedAt: '2026-12-08T20:05:00Z',
    },
  }
  state.tasks = [parent]
  const html = renderToStaticMarkup(createElement(ActiveSubagentsStrip, { task: parent }))
  expect(html).toContain('PR #42')
  expect(html).not.toContain('animate-spin')
  expect(html).toContain('text-status-warning')
})

it('renders running subagents newest-first while keeping attention items ahead', () => {
  const parent = makeTask('parent', [
    {
      id: 'first',
      taskId: 'first',
      source: 'dovo',
      name: 'First worker',
      provider: 'codex',
      status: 'working',
      startedAt: '2026-12-08T20:00:00Z',
      updatedAt: '2026-12-08T20:00:00Z',
    },
    {
      id: 'second',
      taskId: 'second',
      source: 'dovo',
      name: 'Second worker',
      provider: 'codex',
      status: 'working',
      startedAt: '2026-12-08T20:01:00Z',
      updatedAt: '2026-12-08T20:01:00Z',
    },
    {
      id: 'third',
      taskId: 'third',
      source: 'dovo',
      name: 'Third worker',
      provider: 'codex',
      status: 'working',
      startedAt: '2026-12-08T20:02:00Z',
      updatedAt: '2026-12-08T20:02:00Z',
    },
    {
      id: 'fourth',
      taskId: 'fourth',
      source: 'dovo',
      name: 'Fourth worker',
      provider: 'codex',
      status: 'working',
      startedAt: '2026-12-08T20:03:00Z',
      updatedAt: '2026-12-08T20:03:00Z',
    },
  ])
  const child = (id: string): Task => ({
    ...makeTask(id, []),
    delegation: { parentTaskId: 'parent', parentRunId: 'run', key: id },
  })
  state.tasks = [parent, child('first'), child('second'), child('third'), child('fourth')]

  const html = renderToStaticMarkup(
    createElement(ActiveSubagentsStrip, { task: parent, onOpenAgents: () => {} }),
  )
  expect(html.indexOf('Fourth worker')).toBeGreaterThan(-1)
  expect(html.indexOf('Third worker')).toBeGreaterThan(html.indexOf('Fourth worker'))
  expect(html.indexOf('Second worker')).toBeGreaterThan(html.indexOf('Third worker'))
  expect(html).not.toContain('First worker')
  expect(html).toContain('+1 more')
})

const createdAt = '2026-12-08T20:00:00Z'
const question = {
  id: 'question',
  taskId: 'child',
  createdAt,
  prompt: { title: 'Which API?', questions: [] },
}

function renderStrip(threadWatches?: Task['threadWatches'], localChild = true) {
  const parent: Task = {
    ...makeTask(
      'parent',
      localChild
        ? [
            {
              id: 'child',
              taskId: 'child',
              source: 'dovo',
              name: 'Review',
              provider: 'codex',
              status: 'working',
              startedAt: createdAt,
              updatedAt: createdAt,
            },
          ]
        : [],
    ),
    threadWatches,
  }
  const child: Task = {
    ...makeTask('child', []),
    harness: {
      provider: 'codex',
      model: '',
      reasoning: '',
      instructions: '',
      permission: 'read-only',
      endpoint: '',
    },
    delegation: { parentTaskId: 'parent', parentRunId: 'run', key: 'review' },
  }
  state.tasks = localChild ? [parent, child] : [parent]
  return renderToStaticMarkup(createElement(ActiveSubagentsStrip, { task: parent }))
}

const remoteWatch: NonNullable<Task['threadWatches']>[number] = {
  runtimeId: 'profile',
  threadId: 'remote',
  computerName: 'Laptop',
  relation: 'spawned',
  status: 'watching',
  offline: false,
  delegated: true,
  snapshot: {
    runtimeId: 'laptop',
    title: 'Remote build',
    permission: 'full-access',
    phase: 'needs-input',
    revision: '1',
    attention: ['approval'],
    watches: { pipelines: 0, pullRequests: 0, failures: 0 },
    humanInputs: [
      {
        id: 'approval',
        runtimeId: 'laptop',
        taskId: 'remote',
        title: 'Run tests',
        threadTitle: 'Remote build',
        kind: 'approval',
      },
    ],
  },
}

it('shows a pending approval and the access of a local child', () => {
  state.approvals = [
    { id: 'approval', taskId: 'child', title: 'Run tests', detail: 'pnpm test', createdAt },
  ]
  state.questions = [question]
  const html = renderStrip()
  expect(html).toContain('Review · Needs approval · Read only')
  expect(html).not.toContain('Needs input')
})

it('nudges the user only for questions the parent agent does not handle', () => {
  state.questions = [question]
  expect(renderStrip()).toContain('Needs input')
  state.questions = [{ ...question, routing: 'parent' }]
  expect(renderStrip()).not.toContain('Needs input')
})

it('shows a remote approval without a local child and hides it while paused', () => {
  const html = renderStrip([remoteWatch], false)
  expect(html).toContain('1 remote subagent waiting')
  expect(html).toContain('Remote build · Needs approval · Full access')
  expect(renderStrip([{ ...remoteWatch, paused: true }], false)).toBe('')
})

it('reports remote access and pause reasons only when the runtime sends them', () => {
  const factsFor = (watch: typeof remoteWatch) => [
    ...remoteChildFacts([{ ...makeTask('parent', []), threadWatches: [watch] }], 'here').values(),
  ]
  expect(
    factsFor({ ...remoteWatch, paused: true, pauseReason: 'parent-permissions-changed' }),
  ).toEqual([{ access: 'Full access', pauseReason: 'Parent permissions changed' }])
  expect(
    factsFor({
      ...remoteWatch,
      paused: true,
      snapshot: { ...remoteWatch.snapshot!, permission: undefined },
    }),
  ).toEqual([{ access: undefined, pauseReason: undefined }])
  expect([
    ...remoteChildFacts(
      [{ ...makeTask('parent', []), threadWatches: [{ ...remoteWatch, paused: true }] }],
      'here',
      false,
    ).values(),
  ]).toEqual([])
})
