import type { StudioView } from '@dovo/studio-core'
import { expect, it } from 'vite-plus/test'
import { jobsExtension } from '../../extension-jobs/src/index'
import { scmExtension } from '../../extension-scm/src/index'
import { tasksExtension } from '../../extension-tasks/src/index'
import { navigationViewVisible } from './navigation-commands'
import { railGroups, swapRailSections, visibleRailGroups } from './rail'

const views: StudioView[] = [tasksExtension, scmExtension, jobsExtension]
  .flatMap((extension) => extension.views)
  .sort((left, right) => left.order - right.order)
  .filter((view) =>
    navigationViewVisible(view, {
      botsOverviewEnabled: true,
      browserWorkspaceEnabled: true,
      unifiedWorkspaceEnabled: true,
      unifiedWorkspaceHideNormalModes: false,
      artifactsEnabled: false,
      dashboardsEnabled: false,
      showIssues: true,
      showJira: true,
    }),
  )
const ids = (groups: { id: string }[][]) => groups.map((group) => group.map((view) => view.id))
const shipped = [
  ['workspace'],
  ['tasks', 'bots', 'browser', 'terminals'],
  ['activity-inbox', 'issues', 'jira', 'pulls', 'jobs'],
]

it('offers every section the rail can draw, and none it cannot', () => {
  // The rail editor used its own list: it missed Inbox, Bots and Jira and offered Pipelines.
  expect(ids(railGroups(views, []))).toEqual(shipped)
})

it('hides a section except Threads and the open one', () => {
  const preferences = { hiddenNavSections: ['tasks', 'issues', 'jira'], navSectionOrder: [] }
  expect(visibleRailGroups(views, preferences, 'jira').flat()).toHaveLength(
    shipped.flat().length - 1,
  )
  expect(ids(visibleRailGroups(views, preferences, 'jira')).flat()).not.toContain('issues')
  expect(ids(visibleRailGroups(views, preferences, 'tasks')).flat()).not.toContain('jira')
})

it('moves a section past its neighbour and keeps the place of unavailable sections', () => {
  const saved = ['tasks', 'artifacts', 'browser']
  expect(ids(railGroups(views, saved))[1]).toEqual(['tasks', 'browser', 'bots', 'terminals'])
  const moved = swapRailSections(views, saved, 'browser', 'tasks')
  expect(moved.slice(0, 3)).toEqual(['browser', 'artifacts', 'tasks'])
  expect(ids(railGroups(views, moved))[1]).toEqual(['browser', 'tasks', 'bots', 'terminals'])
  // Moving it back restores the drawn order.
  expect(ids(railGroups(views, swapRailSections(views, moved, 'browser', 'tasks')))).toEqual(
    ids(railGroups(views, saved)),
  )
})
