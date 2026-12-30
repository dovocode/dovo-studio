import { expect, it } from 'vite-plus/test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { StudioView } from '@dovo/studio-core'
import { SidebarHeaderLayout, TooltipProvider } from '@dovo/studio-ui'
import {
  ActivityBar,
  visibleWorkspaceTarget,
  workspaceModeVisible,
  workspaceRailIndicator,
} from './activity-bar'

const view = (id: string, title: string, icon: StudioView['icon']): StudioView => ({
  id,
  title,
  icon,
  order: 0,
  load: async () => ({ default: () => null }),
})
const standalone = [
  view('tasks', 'Threads', 'tasks'),
  view('browser', 'Browser', 'browser'),
  view('terminals', 'Terminals', 'terminal'),
]
/** Navigation groups, top to bottom, as the labels of their items. */
function groups(views: StudioView[]) {
  const html = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(ActivityBar, { views, activeId: 'tasks', onSelect: () => {} }),
    ),
  )
  return html
    .split('class="studio-navigation-group"')
    .slice(1)
    .map((group) => [...group.matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map((item) => item[1]))
}

it('places Workspace at the head of the workspace group instead of an orphan group', () => {
  expect(groups(standalone)).toEqual([['Threads', 'Browser', 'Terminals']])
  expect(
    groups([
      view('workspace', 'Workspace', 'workspace'),
      view('bots', 'Bots', 'agents'),
      view('artifacts', 'Artifacts', 'artifacts'),
    ]),
  ).toEqual([['Workspace', 'Bots', 'Artifacts']])
})

it('shows accessible section dots without changing the navigation label', () => {
  const html = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(ActivityBar, {
        views: standalone,
        activeId: 'browser',
        onSelect: () => {},
        indicators: { tasks: 'attention', browser: 'unread' },
      }),
    ),
  )
  expect(html).toContain(
    'aria-label="Threads" aria-description="Needs input" data-notification="attention"',
  )
  expect(html).toContain('aria-label="Threads: Needs input"')
  expect(html).toContain('aria-label="Browser: Unread notifications"')
  expect(html.match(/class="studio-navigation-notification"/g)).toHaveLength(2)
})

it('aggregates hidden standalone mode indicators onto Workspace with attention precedence', () => {
  const unifiedVisible = new Set(['workspace', 'artifacts'])
  expect(
    workspaceRailIndicator('workspace', { tasks: 'unread', browser: 'attention' }, unifiedVisible),
  ).toBe('attention')
  expect(workspaceRailIndicator('workspace', { terminals: 'unread' }, unifiedVisible)).toBe(
    'unread',
  )
  expect(
    workspaceRailIndicator(
      'workspace',
      { tasks: 'attention' },
      new Set(['workspace', 'tasks', 'browser', 'terminals']),
    ),
  ).toBeUndefined()

  const html = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(ActivityBar, {
        views: [
          view('workspace', 'Workspace', 'workspace'),
          view('artifacts', 'Artifacts', 'artifacts'),
        ],
        activeId: 'artifacts',
        onSelect: () => {},
        indicators: { tasks: 'unread', terminals: 'attention' },
      }),
    ),
  )
  expect(html).toContain(
    'aria-label="Workspace" aria-description="Needs input" data-notification="attention"',
  )
  expect(html).toContain('aria-label="Workspace: Needs input"')
})

it('replaces standalone Threads, Browser, and Terminals with Workspace when unified is on', () => {
  const bots = view('bots', 'Bots', 'agents')
  const artifacts = view('artifacts', 'Artifacts', 'artifacts')
  const all = [view('workspace', 'Workspace', 'workspace'), ...standalone, bots, artifacts]
  const shown = (unifiedWorkspaceEnabled: boolean, browserWorkspaceEnabled = true) =>
    all.filter((item) =>
      workspaceModeVisible(item.id, { unifiedWorkspaceEnabled, browserWorkspaceEnabled }),
    )
  expect(groups(shown(true))).toEqual([['Workspace', 'Bots', 'Artifacts']])
  expect(groups(shown(false))).toEqual([['Threads', 'Browser', 'Terminals', 'Bots', 'Artifacts']])
  expect(groups(shown(false, false))).toEqual([['Threads', 'Terminals', 'Bots', 'Artifacts']])
})

it('maps workspace targets bidirectionally while keeping explicit item deep links intact', () => {
  const unified = { unifiedWorkspaceEnabled: true }
  const separate = { unifiedWorkspaceEnabled: false }
  for (const viewId of ['tasks', 'browser', 'terminals'])
    expect(visibleWorkspaceTarget({ viewId }, unified)).toEqual({ viewId: 'workspace' })
  const browserTarget = { runtimeId: 'host', browserId: 'tab-1', title: 'Docs' }
  expect(visibleWorkspaceTarget({ viewId: 'browser', browserTarget }, unified)).toEqual({
    viewId: 'workspace',
    browserTarget,
  })
  const thread = { viewId: 'tasks', entityId: 'thread-1' }
  expect(visibleWorkspaceTarget(thread, unified)).toBe(thread)
  const project = { viewId: 'tasks', projectKey: 'proj-1' }
  expect(visibleWorkspaceTarget(project, unified)).toBe(project)
  const terminal = { viewId: 'terminals', entityId: 'term-1' }
  expect(visibleWorkspaceTarget(terminal, unified)).toBe(terminal)
  const artifacts = { viewId: 'artifacts' }
  expect(visibleWorkspaceTarget(artifacts, unified)).toBe(artifacts)
  expect(visibleWorkspaceTarget({ viewId: 'workspace' }, separate)).toEqual({ viewId: 'tasks' })
  expect(
    visibleWorkspaceTarget(
      { viewId: 'browser' },
      { unifiedWorkspaceEnabled: false, browserWorkspaceEnabled: false },
    ),
  ).toEqual({ viewId: 'tasks' })
})

it('keeps Workspace highlighted for hidden deep-linked modes without arming sidebar collapse', () => {
  const render = (activeId: string) =>
    renderToStaticMarkup(
      createElement(SidebarHeaderLayout, {
        collapsible: true,
        collapsed: false,
        onCollapsedChange: () => {},
        brand: null,
        children: createElement(
          TooltipProvider,
          null,
          createElement(ActivityBar, {
            views: [
              view('workspace', 'Workspace', 'workspace'),
              view('artifacts', 'Artifacts', 'artifacts'),
            ],
            activeId,
            onSelect: () => {},
          }),
        ),
      }),
    )

  const direct = render('workspace')
  expect(direct).toMatch(/aria-label="Workspace"[^>]*aria-current="page"[^>]*aria-expanded="true"/)

  const deepLinked = render('tasks')
  expect(deepLinked).toMatch(/aria-label="Workspace"[^>]*aria-current="page"/)
  expect(deepLinked).not.toContain('aria-expanded=')
  expect(deepLinked.match(/aria-current="page"/g)).toHaveLength(1)
})

it('lists pinned apps below the sections and marks only the open one', () => {
  const page = (entityId: string, title: string) => ({
    viewId: 'sovereign-app-runner',
    entityId,
    title,
  })
  const html = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(ActivityBar, {
        views: standalone,
        activeId: 'sovereign-app-runner',
        onSelect: () => {},
        extensionPages: [page('app-1', 'Releases'), page('app-2', 'Invoices')],
        activeExtensionPage: 'app-2',
      }),
    ),
  )
  const pinned = html.slice(html.indexOf('aria-label="Pinned pages"'))
  expect(pinned.indexOf('aria-label="Releases"')).toBeGreaterThan(0)
  expect(html.match(/aria-current="page"/g)).toHaveLength(1)
  expect(pinned).toMatch(/aria-label="Invoices"[^>]*aria-current="page"/)
})
