import { describe, expect, it } from 'vite-plus/test'
import { decode, taskSchema } from '@dovo/protocol'
import {
  matchesWorkspaceFocus,
  matchesWorkspaceScope,
  resolveWorkspaceProject,
  workspaceFocusCounts,
  workspaceProjectKey,
} from './workspace-filters'
import {
  laterSummary,
  terminalSectionStatus,
  threadStatus,
  workspaceSections,
} from './workspace-sections'

const identity = 'github.com/team/app'
const app = { id: 'repo', name: 'App', gitIdentity: identity, path: '/app', branch: 'main' }
const scratch = {
  id: 'general',
  name: 'General',
  kind: 'scratch',
  path: '/tmp',
  branch: '',
} as const
const computers = [
  {
    profile: { id: 'desk' },
    snapshot: {
      workspace: {
        repositories: [app, scratch],
        tasks: [
          { id: 'work', repositoryId: 'repo' },
          { id: 'notes', repositoryId: 'general' },
        ],
      },
    },
  },
  {
    profile: { id: 'laptop' },
    snapshot: {
      workspace: {
        repositories: [
          { id: 'repo', name: 'Other', path: '/other', branch: 'main' },
          { ...app, id: 'clone', name: 'Local copy', sharedName: 'Team app' },
          { ...scratch, id: 'scratch' },
        ],
        tasks: [{ id: 'work', repositoryId: 'clone' }],
      },
    },
  },
  { profile: { id: 'offline' }, snapshot: null },
]

const thread = (runtimeId: string, repositoryId: string) => ({
  tab: { runtimeId },
  row: { kind: 'thread' as const, task: { repositoryId } },
})
const terminal = (runtimeId: string, repositoryId?: string) => ({
  tab: { runtimeId },
  row: { kind: 'terminal' as const, session: { repositoryId } },
})
const page = (link?: { runtimeId: string | null; id: string }, runtimeId?: string) => ({
  tab: { runtimeId: '' },
  row: { kind: 'browser' as const, page: { runtimeId, thread: link } },
})
const matches = (value: string, computer = '') => {
  const project = resolveWorkspaceProject(value, computers)
  return (item: Parameters<typeof matchesWorkspaceScope>[0]) =>
    matchesWorkspaceScope(item, { computers, computer, project })
}

describe('workspace project scope', () => {
  it('distinguishes identical repository IDs on two computers for threads and terminals', () => {
    const key = workspaceProjectKey('desk', app, false)
    expect(key).toBe('["desk","repo"]')
    const includes = matches(key)
    expect(includes(thread('desk', 'repo'))).toBe(true)
    expect(includes(terminal('desk', 'repo'))).toBe(true)
    expect(includes(thread('laptop', 'repo'))).toBe(false)
    expect(includes(terminal('laptop', 'repo'))).toBe(false)
    expect(includes(thread('laptop', 'clone'))).toBe(false)
  })

  it('groups Git copies by identity and intersects the group with the computer filter', () => {
    const key = workspaceProjectKey('desk', app, true)
    expect(key).toBe('git:github.com/team/app')
    const includes = matches(key)
    expect(includes(thread('desk', 'repo'))).toBe(true)
    expect(includes(terminal('laptop', 'clone'))).toBe(true)
    expect(includes(terminal('laptop', 'repo'))).toBe(false)
    expect(includes(page({ runtimeId: 'laptop', id: 'work' }))).toBe(true)
    expect(matches(key, 'desk')(thread('laptop', 'clone'))).toBe(false)
    expect(matches(key, 'desk')(terminal('desk', 'repo'))).toBe(true)
    expect(resolveWorkspaceProject(key, computers)?.name).toBe('Team app')
    expect(resolveWorkspaceProject(key, [...computers].reverse())?.name).toBe('Team app')
  })

  it('groups explicit scratch repositories as No Project and supports a single scratch copy', () => {
    expect(workspaceProjectKey('desk', scratch, true)).toBe('scratch')
    expect(resolveWorkspaceProject('scratch', computers)?.name).toBe('No Project')
    const includes = matches('scratch')
    expect(includes(thread('desk', 'general'))).toBe(true)
    expect(includes(terminal('laptop', 'scratch'))).toBe(true)
    expect(includes(page({ runtimeId: 'desk', id: 'notes' }))).toBe(true)
    expect(includes(terminal('desk'))).toBe(false)
    expect(includes(page())).toBe(false)
    expect(includes(thread('desk', 'missing'))).toBe(false)
    expect(matches('["desk","general"]')(thread('laptop', 'scratch'))).toBe(false)
  })

  it('looks up the linked thread on its own computer even when the page runs elsewhere', () => {
    const local = matches('["desk","repo"]')
    const remote = matches('["laptop","clone"]')
    const linked = page({ runtimeId: 'laptop', id: 'work' }, 'desk')
    expect(local(linked)).toBe(false)
    expect(remote(linked)).toBe(true)
    expect(matches('', 'desk')(linked)).toBe(true)
    expect(matches('', 'laptop')(page({ runtimeId: 'laptop', id: 'work' }))).toBe(true)
    expect(local(page(undefined, 'desk'))).toBe(false)
    expect(matches('', 'desk')(page(undefined, 'desk'))).toBe(true)
    expect(matches('', 'desk')(page(undefined, 'laptop'))).toBe(false)
    expect(matches('')(page())).toBe(true)
  })

  it('never guesses the project from another copy when owner, snapshot or thread is absent', () => {
    for (const link of [
      { runtimeId: 'missing', id: 'work' },
      { runtimeId: 'offline', id: 'work' },
      { runtimeId: null, id: 'work' },
      { runtimeId: 'desk', id: 'missing' },
    ]) {
      expect(matches('git:' + identity)(page(link, 'desk'))).toBe(false)
      expect(matches('scratch')(page(link, 'desk'))).toBe(false)
      expect(matches('')(page(link, 'desk'))).toBe(true)
    }
    expect(matches('["offline","repo"]')(thread('desk', 'repo'))).toBe(false)
    expect(matches('unknown')(thread('desk', 'repo'))).toBe(false)
  })
})

const now = Date.parse('2026-12-29T12:00:00Z')
const running = decode(taskSchema, {
  id: 'work',
  title: 'Build',
  repositoryId: 'repo',
  agentId: '',
  status: 'running',
  createdAt: '2026-12-29T10:00:00Z',
  messages: [],
  files: [],
  draft: '',
  example: false,
})
const later = '2026-12-29T13:00:00Z'
const rule = { now, groupWorking: true }

describe('live workspace focus', () => {
  it('counts pinned work, respects lifecycle precedence and never counts a request twice', () => {
    const request = { ...running, snoozedUntil: later }
    const items = [
      { pinned: true, status: threadStatus(request, { ...rule, needsInput: true }) },
      { pinned: false, status: threadStatus(request, { ...rule, needsInput: false }) },
      {
        pinned: true,
        status: threadStatus({ ...request, archived: true }, { ...rule, needsInput: true }),
      },
      {
        pinned: false,
        status: threadStatus(
          { ...running, waitingForFeedback: true },
          { ...rule, needsInput: false },
        ),
      },
      { pinned: false, status: terminalSectionStatus({}, { section: 'needs-input' }, rule) },
      { pinned: true, status: terminalSectionStatus({}, { section: 'working' }, rule) },
      {
        pinned: false,
        status: terminalSectionStatus({ snoozedUntil: later }, { section: 'working' }, rule),
      },
      { pinned: false, status: 'active' as const },
    ]
    expect(workspaceFocusCounts(items)).toEqual({ 'needs-you': 2, working: 2 })
    expect(items.filter((item) => matchesWorkspaceFocus(item, 'needs-you'))).toEqual([
      items[0],
      items[4],
    ])
    expect(items.filter((item) => matchesWorkspaceFocus(item, 'working'))).toEqual([
      items[3],
      items[5],
    ])
    expect(items.every((item) => matchesWorkspaceFocus(item, 'all'))).toBe(true)
    expect(workspaceFocusCounts([])).toEqual({ 'needs-you': 0, working: 0 })
  })

  it('still finds working rows when the Working section is disabled', () => {
    const work = { pinned: false, status: 'working' as const }
    expect(workspaceSections([work], undefined, false).main[0].id).toBe('active')
    expect(workspaceFocusCounts([work]).working).toBe(1)
  })
})

describe('Later', () => {
  const snoozed = { pinned: false, status: 'snoozed' as const }
  const settled = { pinned: false, status: 'settled' as const }
  it('flattens just one category and counts settled rows not loaded yet', () => {
    for (const item of [snoozed, settled]) {
      const { later } = workspaceSections([item])
      const summary = laterSummary(later, 3)
      expect(summary.single).toBe(later[0])
      expect(summary.total).toBe(item === settled ? 4 : 1)
      expect(summary.breakdown).toBe('')
    }
  })
  it('keeps both disclosures with a concise breakdown', () => {
    const { later } = workspaceSections([snoozed, settled])
    expect(laterSummary(later, 0)).toEqual({
      total: 2,
      breakdown: '1 snoozed · 1 settled',
      single: undefined,
    })
    expect(laterSummary(later, 2).breakdown).toBe('1 snoozed · 3 settled')
  })
})
