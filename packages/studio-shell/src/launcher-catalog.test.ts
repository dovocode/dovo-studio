import { expect, it, vi } from 'vite-plus/test'
import { decode, runtimeProfile, snapshotSchema, type RuntimeOverview } from '@dovo/protocol'
import type { StudioNavigation } from '@dovo/studio-core'
import { catalogRows } from './launcher-catalog'
function fixture(name: string): RuntimeOverview {
  const profile = runtimeProfile({
    address: 'http://' + name + ':8787',
    token: 'test-token-at-least-twenty-characters',
  })
  const snapshot = decode(snapshotSchema, {
    revision: 1,
    owner: true,
    workspace: {
      version: 1,
      runtimeAddress: '',
      agents: [],
      automations: [],
      repositories: [{ id: 'repo', name: 'Project', path: '/repo', branch: 'main' }],
      tasks: [
        {
          id: 'same',
          repositoryId: 'repo',
          title: 'Checkout ' + name,
          agentId: '',
          status: 'running',
          createdAt: '2026-12-01T10:00:00Z',
          messages: [],
          files: [],
          draft: '',
          example: false,
        },
      ],
    },
    approvals: [],
    questions: [],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
  })
  return {
    profile,
    connected: true,
    snapshot,
    lastSeen: null,
    error: null,
    pulls: null,
    pullError: null,
  }
}
it('routes two same-ID threads to their own paired computers and drops revoked results', () => {
  const first = fixture('alpha'),
    second = fixture('beta')
  const query = { key: '1', text: 'checkout', mode: 'search' as const }
  const open = vi.fn<(id: string, target: StudioNavigation) => void>()
  const rows = catalogRows(query, [first, second], [], open)
  expect(rows).toHaveLength(2)
  expect(rows[0]!.id).not.toEqual(rows[1]!.id)
  rows[1]!.run()
  expect(open).toHaveBeenCalledExactlyOnceWith(second.profile.id, {
    viewId: 'tasks',
    entityId: 'same',
  })
  expect(catalogRows(query, [{ ...second, unauthorized: true }], [], open)).toEqual([])
  expect(catalogRows({ ...query, text: '' }, [first], [], open)[0]?.reason).toBe('Running')
})
it('searches registered extension commands without running them while typing', () => {
  const run = vi.fn<() => void>()
  const rows = catalogRows(
    { mode: 'search', text: 'billing', key: 'test' },
    [],
    [{ id: 'test', title: 'Open invoice', aliases: ['billing'], run }],
    () => {},
  )
  expect(run).not.toHaveBeenCalled()
  rows[0]!.run()
  expect(run).toHaveBeenCalledOnce()
})
it('indexes integration work on the selected computer and opens its real thread', () => {
  const first = fixture('alpha'),
    second = fixture('beta')
  for (const entry of [first, second]) {
    const task = entry.snapshot!.workspace.tasks[0]!
    task.workItem = {
      kind: 'pipeline',
      provider: 'github',
      title: 'Payment regression',
      ref: 'main',
      sha: 'abcd',
      url: 'https://example.test/work',
      id: '72',
    }
    entry.snapshot!.workspace.jiraIssueLinks = [
      { repositoryId: 'repo', sourceId: 'acme', issueId: 'ENG-99' },
    ]
    entry.snapshot!.workspace.tasks.push({
      ...task,
      id: 'ticket',
      workItem: {
        kind: 'issue',
        provider: 'jira',
        id: 'ENG-42',
        jiraSourceId: 'acme',
        url: 'https://example.test/ENG-42',
        title: 'Checkout',
        revision: '1',
      },
    })
  }
  const open = vi.fn<(id: string, target: StudioNavigation) => void>()
  const rows = catalogRows(
    { mode: 'related', key: '1', text: second.profile.id },
    [first, second],
    [],
    open,
  )
  expect(rows.map((r) => r.category)).toEqual(['Pipeline', 'Jira'])
  rows[0]!.run()
  expect(open).toHaveBeenCalledExactlyOnceWith(second.profile.id, {
    viewId: 'tasks',
    entityId: 'same',
  })
  rows[1]!.run()
  expect(open).toHaveBeenLastCalledWith(second.profile.id, {
    viewId: 'tasks',
    entityId: 'ticket',
  })
  const project = catalogRows({ mode: 'search', key: '3', text: 'eng-99' }, [first], [], open)
  expect(project).toHaveLength(1)
  project[0]!.run()
  expect(open).toHaveBeenLastCalledWith(first.profile.id, {
    viewId: 'tasks',
    projectKey: JSON.stringify([first.profile.id, 'repo']),
  })
  expect(
    catalogRows({ mode: 'search', key: '2', text: 'eng-42' }, [first], [], open)[0]?.category,
  ).toBe('Jira')
})
it('suggests a failed open pull until checks pass and respects snooze', () => {
  const runtime = fixture('alpha')
  const task = runtime.snapshot!.workspace.tasks[0]!
  task.status = 'review'
  const url = 'https://github.com/x/y/pull/42'
  task.linkedPullRequests = [
    { number: 42, url, title: 'Pay', repositoryUrl: 'https://github.com/x/y' },
  ]
  task.pullStatus = {
    number: 42,
    url,
    state: 'open',
    checks: 'failed',
    checkedAt: '2026-01-01T00:00:00Z',
  }
  const suggestions = () =>
    catalogRows({ mode: 'search', text: '', key: 'test' }, [runtime], [], () => {})
  expect(suggestions()[0]?.reason).toBe('PR #42 · Checks failed')
  expect(
    catalogRows({ mode: 'search', text: 'pr failed', key: 'test' }, [runtime], [], vi.fn())[0]
      ?.taskId,
  ).toBe(task.id)
  task.snoozedUntil = '9999-12-01T00:00:00Z'
  expect(suggestions()).toEqual([])
  task.snoozedUntil = undefined
  task.pullStatuses = [{ ...task.pullStatus, checks: 'passed', checkedAt: '2026-02-01T00:00:00Z' }]
  expect(suggestions()).toEqual([])
})
it('suggests the latest failure and unsnoozed terminal on their computer, then clears both after recovery', () => {
  const computer = fixture('alpha')
  const s = computer.snapshot!
  const open = vi.fn<(id: string, target: StudioNavigation) => void>()
  const rows = () => catalogRows({ mode: 'search', text: '', key: 'test' }, [computer], [], open)
  s.workspace.automations.push({ id: 'job', name: 'Release checks', nodes: [], edges: [] })
  const run = {
    id: 'broken',
    automationId: 'job',
    status: 'failed' as const,
    createdAt: new Date(Date.now() - 10000).toISOString(),
    taskIds: [],
    completedNodes: [],
  }
  s.runs.push(run)
  const terminal = { id: 'pty', taskId: 'same', exited: true, exitCode: 1, title: 'Dev server' }
  s.terminals.push(terminal)
  expect(rows().map((t) => t.reason)).toEqual([
    'Latest run failed',
    'Running',
    'Exited with code 1',
  ])
  rows()[0]!.run()
  expect(open).toHaveBeenCalledExactlyOnceWith(computer.profile.id, {
    viewId: 'jobs',
    entityId: 'broken',
  })
  s.runs.unshift({ ...run, id: 'fixed', status: 'completed', createdAt: new Date().toISOString() })
  s.terminals[0] = { ...terminal, snoozedUntil: new Date(Date.now() + 3600000).toISOString() }
  expect(rows().map((t) => t.reason)).toEqual(['Running'])
})

it('matches tokens across visible and hidden fields and supports fuzzy titles', () => {
  const runtime = fixture('beta')
  runtime.snapshot!.workspace.tasks[0]!.checkoutBranch = 'feature/ENG-42'
  const search = (text: string) =>
    catalogRows({ mode: 'search', key: '1', text }, [runtime], [], vi.fn())
  for (const text of ['checkout beta', 'eng 42', 'checkout eng', 'chkout'])
    expect(search(text)[0]?.title).toBe('Checkout beta')
  expect(search('checkout missing')).toEqual([])
})

it('ranks an exact result ahead of 100 earlier matches before truncating', () => {
  const commands = Array.from({ length: 100 }, (_, i) => ({
    id: String(i),
    title: 'Checkout ' + i,
    run: vi.fn<() => void>(),
  }))
  commands.push({ id: 'last', title: 'Checkout', run: vi.fn<() => void>() })
  const rows = catalogRows({ mode: 'search', key: '1', text: 'checkout' }, [], commands, vi.fn())
  expect(rows).toHaveLength(100)
  expect(rows[0]?.id).toBe('studio:last')
})

it('populates structured thread overview metadata and semantic status tones', () => {
  const runtime = fixture('studio')
  const task = runtime.snapshot!.workspace.tasks[0]!
  task.checkoutBranch = 'feat/launcher-polish'
  task.agentName = 'Codex'
  task.files = [
    { path: 'src/app.tsx', before: '', after: 'x', viewed: false },
    { path: 'src/app.test.tsx', before: '', after: 'y', viewed: false },
  ]
  const activeRows = catalogRows({ mode: 'agents', key: '1', text: '' }, [runtime], [], vi.fn())
  expect(activeRows[0]).toMatchObject({
    category: 'Thread',
    status: 'Working',
    tone: 'active',
    projectName: 'Project',
    branch: 'feat/launcher-polish',
    computerName: runtime.profile.name,
    agentName: 'Codex',
    changedFiles: 2,
  })
  runtime.snapshot!.approvals.push({
    id: 'app-1',
    taskId: task.id,
    title: 'Run tests',
    detail: 'pnpm test',
    createdAt: '2026-12-01T10:01:00Z',
  })
  const needsRows = catalogRows({ mode: 'agents', key: '2', text: '' }, [runtime], [], vi.fn())
  expect(needsRows[0]).toMatchObject({
    status: 'Needs input',
    tone: 'attention',
    reason: 'Waiting for you',
    approvalId: 'app-1',
    approvalTitle: 'Run tests',
    approvalCanApprove: true,
  })
  task.activeRunId = 'run-123'
  task.queuePaused = true
  task.queue = [{ id: 'q1', role: 'user', text: 'Next step', createdAt: '2026-12-01T10:02:00Z' }]
  const queuedRows = catalogRows({ mode: 'agents', key: '3', text: '' }, [runtime], [], vi.fn())
  expect(queuedRows[0]).toMatchObject({
    canStop: true,
    runId: 'run-123',
    queuePaused: true,
    queueCount: 1,
  })
})

it('orders pinned favorite computers first in launcher catalog rows (096-b3)', () => {
  const alpha = fixture('alpha')
  const beta = fixture('beta')
  beta.profile = { ...beta.profile, pinned: true }
  const rows = catalogRows(
    { mode: 'search', key: 'pins', text: 'computer' },
    [alpha, beta],
    [],
    vi.fn(),
  )
  const computerRows = rows.filter((row) => row.category === 'Computer')
  expect(computerRows.map((row) => row.title)).toEqual([beta.profile.name, alpha.profile.name])
  expect(computerRows[0]?.detail).toBe('Pinned · Switch computer')
  expect(computerRows[1]?.detail).toBe('Switch computer')
})
