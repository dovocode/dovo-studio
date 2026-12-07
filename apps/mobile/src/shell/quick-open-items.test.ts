import { expect, it } from 'vite-plus/test'
import {
  buildQuickOpenProjects,
  buildQuickOpenTerminals,
  buildQuickOpenThreads,
  filterQuickOpenItems,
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

it('filters by scope prefix (# threads, @ projects, $ terminals, > actions/navigation)', () => {
  const items: QuickOpenItem[] = [
    { id: 't1', kind: 'thread', title: 'Fix cache' },
    { id: 'p1', kind: 'project', title: 'dovo-studio' },
    { id: 'term1', kind: 'terminal', title: 'dev server' },
    { id: 'a1', kind: 'action', title: 'New thread' },
    { id: 'n1', kind: 'navigation', title: 'Settings' },
  ]
  expect(filterQuickOpenItems(items, '#').map((i) => i.id)).toEqual(['t1'])
  expect(filterQuickOpenItems(items, '@dovo').map((i) => i.id)).toEqual(['p1'])
  expect(filterQuickOpenItems(items, '$dev').map((i) => i.id)).toEqual(['term1'])
  expect(filterQuickOpenItems(items, '>').map((i) => i.id)).toEqual(['a1', 'n1'])
})
