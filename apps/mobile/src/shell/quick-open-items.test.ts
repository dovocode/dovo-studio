import type { RuntimeOverview } from '@dovo/protocol'
import { expect, it } from 'vite-plus/test'
import {
  appendTypedCompanionActions,
  buildCompanionThreadsFromOverviews,
  buildQuickOpenAiCommands,
  buildQuickOpenProjects,
  buildQuickOpenSovereignApps,
  buildQuickOpenTerminals,
  buildQuickOpenThreads,
  filterQuickOpenItems,
  summarizeCompanionFleetStatus,
  type QuickOpenItem,
} from './quick-open-items'

it('builds non-archived threads sorted by most recently updated', () => {
  const items = buildQuickOpenThreads([
    {
      runtimeId: 'r1',
      runtimeName: 'MacBook',
      tasks: [
        { id: 't1', title: 'Older thread', updatedAt: '2026-01-01T10:00:00Z' },
        { id: 't2', title: 'Archived thread', archived: true, updatedAt: '2026-01-03T10:00:00Z' },
        { id: 't3', title: 'Newest thread', updatedAt: '2026-01-02T10:00:00Z' },
      ],
    },
    {
      runtimeId: 'r2',
      runtimeName: 'Server',
      tasks: [{ id: 't4', title: 'Server thread', updatedAt: '2026-01-04T10:00:00Z' }],
    },
  ])
  expect(items.map((item) => item.taskId)).toEqual(['t4', 't3', 't1'])
  expect(items[0]?.subtitle).toBe('Server')
})

it('builds terminal and non-scratch project items across computers', () => {
  const terminals = buildQuickOpenTerminals([
    {
      runtimeId: 'r1',
      runtimeName: 'MacBook',
      terminals: [
        { id: 'term-1', title: 'dev server', cwd: '/repo' },
        { id: 'term-2', title: '', cwd: '/workspace/api' },
      ],
    },
  ])
  expect(terminals.map((item) => [item.terminalId, item.title])).toEqual([
    ['term-1', 'dev server'],
    ['term-2', '/workspace/api'],
  ])

  const projects = buildQuickOpenProjects([
    {
      runtimeId: 'r1',
      runtimeName: 'MacBook',
      repositories: [
        { id: 'scratch', name: 'General', kind: 'scratch' },
        { id: 'repo-1', name: 'dovo-studio' },
      ],
    },
  ])
  expect(projects.map((item) => [item.repositoryId, item.title])).toEqual([
    ['repo-1', 'dovo-studio'],
  ])
})

it('ranks exact and prefix title matches ahead of substring and subtitle matches', () => {
  const items: QuickOpenItem[] = [
    { id: '1', kind: 'thread', title: 'Fix login bug', subtitle: 'Settings app' },
    { id: '2', kind: 'navigation', title: 'Settings' },
    { id: '3', kind: 'thread', title: 'Settings migration' },
    { id: '4', kind: 'thread', title: 'Update user settings' },
  ]
  expect(filterQuickOpenItems(items, 'settings').map((item) => item.id)).toEqual([
    '2',
    '3',
    '4',
    '1',
  ])
})

it('filters by scope prefix (# threads, @ projects, $ terminals, > actions/navigation, ? AI)', () => {
  const items: QuickOpenItem[] = [
    { id: 't1', kind: 'thread', title: 'Fix cache' },
    { id: 'p1', kind: 'project', title: 'dovo-studio' },
    { id: 'term1', kind: 'terminal', title: 'dev server' },
    { id: 'a1', kind: 'action', title: 'New thread' },
    { id: 'n1', kind: 'navigation', title: 'Settings' },
    { id: 'ai1', kind: 'ai', title: 'Summarize' },
  ]
  expect(filterQuickOpenItems(items, '#').map((i) => i.id)).toEqual(['t1'])
  expect(filterQuickOpenItems(items, '@dovo').map((i) => i.id)).toEqual(['p1'])
  expect(filterQuickOpenItems(items, '$dev').map((i) => i.id)).toEqual(['term1'])
  expect(filterQuickOpenItems(items, '>').map((i) => i.id)).toEqual(['a1', 'n1'])
  expect(filterQuickOpenItems(items, '?sum').map((i) => i.id)).toEqual(['ai1'])
})

it('enriches companion threads with live agent status, prioritizes attention, and summarizes fleet state', () => {
  const now = Date.parse('2026-06-01T12:00:00Z')
  const overview = {
    profile: {
      id: 'r1',
      name: 'MacBook',
      connection: {
        address: 'http://127.0.0.1:51464',
        token: 'tok',
        deviceId: 'dev',
        runtimeId: 'rt-1',
      },
    },
    connected: true,
    connecting: false,
    error: '',
    snapshot: {
      runtimeId: 'rt-1',
      revision: 1,
      quickAiSupported: true,
      approvals: [{ id: 'ap-1', taskId: 't-needs', title: 'Run tests' }],
      questions: [],
      terminals: [],
      workspace: {
        repositories: [{ id: 'repo-1', name: 'dovo-studio', path: '/repo' }],
        agents: [{ id: 'ag-1', name: 'Claude Code', harness: { provider: 'claude' } }],
        tasks: [
          {
            id: 't-idle',
            title: 'Idle thread',
            raceId: 'race-1',
            raceLabel: 'B · Claude',
            workItem: {
              kind: 'issue',
              provider: 'jira',
              id: 'PAY-418',
              title: 'Checkout',
              url: 'https://example.test/work',
              revision: '1',
            },
            repositoryId: 'repo-1',
            agentId: 'ag-1',
            status: 'completed',
            updatedAt: '2026-06-01T11:59:00Z',
            messages: [],
            files: [],
            draft: '',
          },
          {
            id: 't-working',
            title: 'Working thread',
            repositoryId: 'repo-1',
            agentId: 'ag-1',
            status: 'running',
            updatedAt: '2026-06-01T11:58:00Z',
            messages: [],
            files: [],
            draft: '',
          },
          {
            id: 't-needs',
            title: 'Approval thread',
            repositoryId: 'repo-1',
            agentId: 'ag-1',
            status: 'running',
            updatedAt: '2026-06-01T11:50:00Z',
            messages: [],
            files: [],
            draft: '',
          },
          {
            id: 't-waiting',
            title: 'Waiting thread',
            repositoryId: 'repo-1',
            agentId: 'ag-1',
            status: 'completed',
            waitingForFeedback: true,
            updatedAt: '2026-06-01T11:55:00Z',
            messages: [],
            files: [],
            draft: '',
          },
        ],
      },
    },
  } as unknown as RuntimeOverview

  const summary = summarizeCompanionFleetStatus([overview], now)
  expect(summary).toEqual({
    needsInput: 1,
    working: 1,
    waiting: 1,
    onlineComputers: 1,
    totalComputers: 1,
    quickAiSupportedComputers: 1,
  })

  const threads = buildCompanionThreadsFromOverviews([overview], now)
  // Needs input -> Working -> Waiting -> Idle
  expect(threads.map((item) => item.taskId)).toEqual([
    't-needs',
    't-working',
    't-waiting',
    't-idle',
  ])
  expect(threads[0]?.statusBucket).toBe('needs-input')
  expect(threads[0]?.statusTone).toBe('warning')
  expect(threads[0]?.subtitle).toContain('dovo-studio')
  expect(threads[0]?.subtitle).toContain('Claude Code')
  expect(threads[0]?.runtimeIdentity).toBe('rt-1')
  expect(threads[1]?.statusBucket).toBe('working')
  expect(threads[2]?.statusBucket).toBe('waiting')

  expect(filterQuickOpenItems(threads, 'pay-418').map((i) => i.taskId)).toEqual(['t-idle'])
  expect(filterQuickOpenItems(threads, 'compare fixes').map((i) => i.taskId)).toEqual(['t-idle'])
  // Status chip filtering narrows to matching thread bucket.
  expect(filterQuickOpenItems(threads, '', 'needs-input').map((i) => i.taskId)).toEqual(['t-needs'])
  expect(filterQuickOpenItems(threads, '', 'working').map((i) => i.taskId)).toEqual(['t-working'])
  // Status keywords are searchable directly.
  expect(filterQuickOpenItems(threads, 'working').map((i) => i.taskId)).toEqual(['t-working'])
})

it('appends explicit Quick AI and new-thread handoff actions for freeform queries only', () => {
  const base = buildQuickOpenAiCommands()
  expect(base[0]?.id).toBe('ai:open')
  expect(base.length).toBeGreaterThan(1)

  const withTyped = appendTypedCompanionActions([], 'Explain why tests failed', {
    canStartThread: true,
  })
  expect(withTyped.map((item) => item.id)).toEqual(['typed:quick-ai', 'typed:new-thread'])
  expect(withTyped[0]?.aiInstruction).toBe('Explain why tests failed')
  expect(withTyped[1]?.draftText).toBe('Explain why tests failed')

  // Scoped prefix searches do not append freeform handoff rows.
  expect(
    appendTypedCompanionActions([], '#deploy', { canStartThread: true }).map((item) => item.id),
  ).toEqual([])
  // Without a computer snapshot, Quick AI still appears (showing connect guidance) while new thread is omitted.
  expect(
    appendTypedCompanionActions([], 'Hello', { canStartThread: false }).map((item) => item.id),
  ).toEqual(['typed:quick-ai'])
})

it('builds Quick Open entries for mobile-pinned SovereignApps only', () => {
  const overview = {
    profile: { id: 'r1', name: 'Studio Mac' },
    connected: true,
    snapshot: {
      pinnedSovereignApps: [
        {
          id: 'app-1',
          slug: 'deploy-board',
          name: 'Deploy Board',
          activeVersion: 2,
          status: 'running',
          pinnedDesktop: true,
          pinnedMobile: true,
        },
        {
          id: 'app-2',
          slug: 'desktop-only',
          name: 'Desktop Only',
          activeVersion: 1,
          status: 'running',
          pinnedDesktop: true,
          pinnedMobile: false,
        },
      ],
    },
  } as unknown as RuntimeOverview

  const items = buildQuickOpenSovereignApps([overview])
  expect(items).toHaveLength(1)
  expect(items[0]).toMatchObject({
    id: 'sovereign-app:r1:app-1',
    title: 'Deploy Board',
    appId: 'app-1',
    destination: '/sovereign-app',
  })
  expect(filterQuickOpenItems(items, 'deploy').map((i) => i.appId)).toEqual(['app-1'])
})
