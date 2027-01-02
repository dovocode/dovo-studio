import { describe, expect, it } from 'vite-plus/test'
import {
  cloneUnifiedWorkspaceSections,
  decode,
  defaultUnifiedWorkspaceSections,
  taskSchema,
  type Task,
} from '@dovo/protocol'
import type { BrowserTab } from '../browser/shared-browser-tabs'
import {
  isLater,
  pageStatus,
  terminalSectionStatus,
  threadStatus,
  unifiedWorkspaceSections,
  workspaceSections,
  type WorkspaceStatus,
} from './workspace-sections'

const now = Date.parse('2026-12-29T12:00:00Z')
const later = '2026-12-29T13:00:00Z'
const earlier = '2026-12-29T11:00:00Z'
const base = decode(taskSchema, {
  id: 'thread',
  title: 'Ship release',
  repositoryId: 'project',
  agentId: '',
  status: 'draft',
  createdAt: '2026-12-29T10:00:00Z',
  messages: [],
  files: [],
  draft: '',
  example: false,
})
const thread = (facts: Partial<Task>, needsInput = false, groupWorking = true) =>
  threadStatus({ ...base, ...facts }, { needsInput, now, groupWorking })

describe('threads', () => {
  it('keeps quiet threads in Open', () => {
    expect(thread({})).toBe('active')
    expect(thread({ status: 'review' })).toBe('active')
    expect(thread({ snoozedUntil: earlier })).toBe('active')
  })
  it('puts threads that need a decision in Needs you', () => {
    expect(thread({}, true)).toBe('needs-input')
    expect(thread({ status: 'failed' })).toBe('needs-input')
    expect(thread({ status: 'done', waitingForFeedback: true })).toBe('needs-input')
    expect(
      thread({
        pullStatus: { number: 7, state: 'open', checks: 'failed' } as Task['pullStatus'],
      }),
    ).toBe('needs-input')
  })
  it('lets a direct request outrank a snooze, but not a settled thread', () => {
    expect(thread({ status: 'running', snoozedUntil: later }, true)).toBe('needs-input')
    expect(thread({ archived: true, snoozedUntil: later }, true)).toBe('settled')
  })
  it('respects a snooze for every other reason', () => {
    expect(thread({ status: 'failed', snoozedUntil: later })).toBe('snoozed')
    expect(thread({ status: 'running', snoozedUntil: later })).toBe('snoozed')
  })
  it('does not interrupt the user while the agent is still working', () => {
    expect(thread({ status: 'running', waitingForFeedback: true })).toBe('working')
  })
  it('keeps running threads in Open when Group running threads is off', () => {
    expect(thread({ status: 'running' }, false, false)).toBe('active')
    expect(thread({ status: 'running' }, true, false)).toBe('needs-input')
  })
})

describe('terminals', () => {
  const terminal = (
    section: 'needs-input' | 'working' | 'active',
    facts: { settledAt?: string; snoozedUntil?: string } = {},
    groupWorking = true,
  ) => terminalSectionStatus(facts, { section }, { now, groupWorking })
  it('follows the reported activity until the user settles or snoozes the terminal', () => {
    expect(terminal('needs-input')).toBe('needs-input')
    expect(terminal('active')).toBe('active')
    expect(terminal('working')).toBe('working')
    expect(terminal('working', {}, false)).toBe('active')
    expect(terminal('needs-input', { snoozedUntil: later })).toBe('snoozed')
    expect(terminal('needs-input', { snoozedUntil: earlier })).toBe('needs-input')
    expect(terminal('working', { settledAt: earlier, snoozedUntil: later })).toBe('settled')
  })
})

it('reads the page lifecycle', () => {
  const page: BrowserTab = {
    id: 'page',
    kind: 'remote',
    title: 'Docs',
    url: 'http://lan.local:3000/',
    profileId: 'default',
  }
  expect(pageStatus(page, now)).toBe('active')
  expect(pageStatus({ ...page, settledAt: now - 1 }, now)).toBe('settled')
  expect(pageStatus({ ...page, snoozedUntil: now + 1 }, now)).toBe('snoozed')
})

const item = (id: string, status: WorkspaceStatus, pinned = false) => ({ id, status, pinned })
const layout = (...args: Parameters<typeof workspaceSections<ReturnType<typeof item>>>) => {
  const { main, later } = workspaceSections(...args)
  const names = (sections: typeof main | typeof later) =>
    sections.map((section) => [section.name, section.items.map(({ id }) => id)])
  return { main: names(main), later: names(later) }
}
describe('sidebar sections', () => {
  const items = [
    item('settled', 'settled'),
    item('working', 'working'),
    item('pinned-settled', 'settled', true),
    item('open', 'active'),
    item('request', 'needs-input'),
    item('snoozed', 'snoozed'),
    item('pinned-request', 'needs-input', true),
  ]
  it('shows Pinned, Needs you, Open, then Working, with the rest under Later', () => {
    expect(layout(items)).toEqual({
      main: [
        ['Pinned', ['pinned-settled', 'pinned-request']],
        ['Needs you', ['request']],
        ['Open', ['open']],
        ['Working', ['working']],
      ],
      later: [
        ['Snoozed', ['snoozed']],
        ['Settled', ['settled']],
      ],
    })
  })
  it('hides empty sections', () => {
    expect(layout([item('open', 'active')])).toEqual({ main: [['Open', ['open']]], later: [] })
  })
  it('follows the saved order, which cannot move Pinned, Needs you or Later', () => {
    const { main, later } = layout(items, [
      'settled',
      'snoozed',
      'waiting',
      'working',
      'active',
      'pinned',
    ])
    expect(main.map(([name]) => name)).toEqual(['Pinned', 'Needs you', 'Working', 'Open'])
    expect(later.map(([name]) => name)).toEqual(['Settled', 'Snoozed'])
  })
  it('never hides a pinned item under Later', () => {
    expect(items.filter(isLater).map(({ id }) => id)).toEqual(['settled', 'snoozed'])
  })
})

describe('custom unified sections', () => {
  const captainTask: Task = {
    ...base,
    id: 'cap-1',
    title: 'Release Captain',
    captain: { enabled: true, revision: '1', updatedAt: '2026-12-29T10:00:00Z' },
  }
  const threadTask: Task = { ...base, id: 'thr-1', title: 'Normal thread' }
  const pinnedCaptain: Task = {
    ...captainTask,
    id: 'cap-pin',
    title: 'Pinned Captain',
    pinned: true,
  }
  const resources = [
    {
      id: 'cap-pin',
      pinned: true,
      status: 'active' as const,
      row: { kind: 'thread' as const, task: pinnedCaptain },
    },
    {
      id: 'cap-1',
      pinned: false,
      status: 'working' as const,
      row: { kind: 'thread' as const, task: captainTask },
    },
    {
      id: 'thr-1',
      pinned: false,
      status: 'active' as const,
      row: { kind: 'thread' as const, task: threadTask },
    },
    { id: 'page-1', pinned: false, status: 'active' as const, row: { kind: 'browser' as const } },
    { id: 'term-1', pinned: false, status: 'working' as const, row: { kind: 'terminal' as const } },
  ]

  it('separates Captains, Threads, Browser, and Terminals with Pinned on top by default', () => {
    const grouped = unifiedWorkspaceSections(resources, defaultUnifiedWorkspaceSections)
    expect(
      grouped.main.map((section) => [section.id, section.items.map((item) => item.id)]),
    ).toEqual([
      ['pinned', ['cap-pin']],
      ['captains', ['cap-1']],
      ['threads', ['thr-1']],
      ['browser', ['page-1']],
      ['terminals', ['term-1']],
    ])
  })

  it('keeps pinned Captains inside Captains when pinAllOnTop is off', () => {
    const config = {
      ...cloneUnifiedWorkspaceSections(defaultUnifiedWorkspaceSections),
      pinAllOnTop: false,
    }
    const grouped = unifiedWorkspaceSections(resources, config)
    expect(
      grouped.main.map((section) => [section.id, section.items.map((item) => item.id)]),
    ).toEqual([
      ['captains', ['cap-pin', 'cap-1']],
      ['threads', ['thr-1']],
      ['browser', ['page-1']],
      ['terminals', ['term-1']],
    ])
  })
})
