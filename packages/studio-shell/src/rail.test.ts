import type { StudioView } from '@dovo/studio-core'
import { expect, it } from 'vite-plus/test'
import { jobsExtension } from '../../extension-jobs/src/index'
import { scmExtension } from '../../extension-scm/src/index'
import { tasksExtension } from '../../extension-tasks/src/index'
import { navigationViewVisible } from './navigation-commands'
import { railGroups, railSectionHideable, swapRailSections, visibleRailGroups } from './rail'

const allViews: StudioView[] = [tasksExtension, scmExtension, jobsExtension]
  .flatMap((extension) => extension.views)
  .sort((left, right) => left.order - right.order)

const viewsFor = (unifiedWorkspaceEnabled: boolean): StudioView[] =>
  allViews.filter((view) =>
    navigationViewVisible(view, {
      botsOverviewEnabled: true,
      browserWorkspaceEnabled: true,
      unifiedWorkspaceEnabled,
      artifactsEnabled: false,
      dashboardsEnabled: false,
      showIssues: true,
      showJira: true,
    }),
  )

const ids = (groups: { id: string }[][]) => groups.map((group) => group.map((view) => view.id))
const separateShipped = [
  ['tasks', 'bots', 'browser', 'terminals'],
  ['activity-inbox', 'issues', 'jira', 'pulls', 'jobs'],
]
const unifiedShipped = [
  ['workspace', 'bots'],
  ['activity-inbox', 'issues', 'jira', 'pulls', 'jobs'],
]

it('draws Separate sections or Unified workspace in one workspace group above tools', () => {
  expect(ids(railGroups(viewsFor(false), []))).toEqual(separateShipped)
  expect(ids(railGroups(viewsFor(true), []))).toEqual(unifiedShipped)
})

it('never hides Threads in Separate mode or Workspace in Unified mode, and keeps the open section', () => {
  expect(railSectionHideable('tasks')).toBe(false)
  expect(railSectionHideable('workspace')).toBe(false)
  expect(railSectionHideable('issues')).toBe(true)

  const preferences = {
    hiddenNavSections: ['workspace', 'tasks', 'issues', 'jira'],
    navSectionOrder: [],
  }
  const separateViews = viewsFor(false)
  expect(visibleRailGroups(separateViews, preferences, 'jira').flat()).toHaveLength(
    separateShipped.flat().length - 1,
  )
  expect(ids(visibleRailGroups(separateViews, preferences, 'jira')).flat()).toContain('tasks')
  expect(ids(visibleRailGroups(separateViews, preferences, 'jira')).flat()).not.toContain('issues')
  expect(ids(visibleRailGroups(separateViews, preferences, 'tasks')).flat()).not.toContain('jira')

  const unifiedViews = viewsFor(true)
  expect(ids(visibleRailGroups(unifiedViews, preferences, 'pulls')).flat()).toContain('workspace')
  expect(ids(visibleRailGroups(unifiedViews, preferences, 'pulls')).flat()).not.toContain('issues')
})

it('moves a section past its neighbour and preserves standalone order across Unified switches', () => {
  const separateViews = viewsFor(false)
  const unifiedViews = viewsFor(true)
  const saved = ['tasks', 'artifacts', 'browser']
  expect(ids(railGroups(separateViews, saved))[0]).toEqual([
    'tasks',
    'browser',
    'bots',
    'terminals',
  ])
  const moved = swapRailSections(separateViews, saved, 'browser', 'tasks')
  expect(moved.slice(0, 3)).toEqual(['browser', 'artifacts', 'tasks'])
  expect(ids(railGroups(separateViews, moved))[0]).toEqual([
    'browser',
    'tasks',
    'bots',
    'terminals',
  ])
  expect(ids(railGroups(unifiedViews, moved))[0]).toEqual(['workspace', 'bots'])
  // Switching back to Separate keeps the user's custom standalone order intact.
  expect(ids(railGroups(separateViews, moved))[0]).toEqual([
    'browser',
    'tasks',
    'bots',
    'terminals',
  ])
  expect(
    ids(railGroups(separateViews, swapRailSections(separateViews, moved, 'browser', 'tasks'))),
  ).toEqual(ids(railGroups(separateViews, saved)))
})
