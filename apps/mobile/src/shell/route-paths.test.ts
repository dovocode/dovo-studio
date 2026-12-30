import { describe, expect, it } from 'vite-plus/test'
import { collectionPath, hiddenWorkbenchTab, workbenchRoute } from './route-paths'

describe('mobile workbench route context', () => {
  it.each([
    ['/', 'tasks', false],
    ['/thread/http%3A%2F%2Fhost%3A51464/task', 'tasks', true],
    ['/projects', 'tasks', true],
    ['/issues/', 'issues', false],
    ['/issues/item/host/project/DOVO-24', 'issues', true],
    ['/issues/jira/host/source/TEAM-42', 'issues', true],
    ['/pulls', 'pulls', false],
    ['/pulls/pr/host/project/7', 'pulls', true],
    ['/pulls/pipeline/host/project/103', 'pulls', true],
    ['/pulls/runs/host/project', 'pulls', true],
    ['/jobs/automation/host/release', 'settings', true],
    ['/jobs', 'settings', true],
    ['/settings/automations', 'settings', true],
    ['/settings/automations/host/release', 'settings', true],
    ['/settings', 'settings', false],
    ['/artifacts', 'artifacts', false],
    ['/dashboards', 'dashboards', false],
    ['/bots', 'bots', false],
    ['/bots-other', 'tasks', true],
    ['/browser', 'browser', false],
    ['/terminal', 'terminal', false],
    ['/terminal/new', 'terminal', true],
    ['/terminal/computer/session', 'terminal', true],
    ['/workspace', 'workspace', false],
    ['/workspace/new', 'workspace', true],
    ['/terminal-other', 'tasks', true],
    ['/workspace-other', 'tasks', true],
    ['/browser-other', 'tasks', true],
    ['/artifacts-other', 'tasks', true],
    ['/issues-other', 'tasks', true],
  ] as const)('keeps %s in %s with detail=%s', (path, tab, detail) => {
    expect(workbenchRoute(path)).toEqual({ tab, detail })
  })
})

it('opens Dashboards and every other destination, and Threads for one it does not know', () => {
  expect(collectionPath('dashboards')).toBe('/dashboards')
  expect(collectionPath('bots')).toBe('/bots')
  expect(collectionPath('workspace')).toBe('/workspace')
  expect(collectionPath('toString')).toBe('/')
})

it('leaves workspace links to their own redirects when Browser and Terminal are off', () => {
  const off = { browserWorkspaceEnabled: false, terminalWorkspaceEnabled: false, car: false }
  expect(hiddenWorkbenchTab('workspace', off)).toBe(false)
  expect(hiddenWorkbenchTab('browser', off)).toBe(true)
  expect(hiddenWorkbenchTab('terminal', off)).toBe(true)
  expect(hiddenWorkbenchTab('browser', { ...off, browserWorkspaceEnabled: true })).toBe(false)
  expect(
    hiddenWorkbenchTab('terminal', { ...off, terminalWorkspaceEnabled: true, car: true }),
  ).toBe(true)
})
