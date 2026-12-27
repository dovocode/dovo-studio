export const collectionPaths = {
  tasks: '/',
  bots: '/bots',
  issues: '/issues',
  pulls: '/pulls',
  artifacts: '/artifacts',
  dashboards: '/dashboards',
  browser: '/browser',
  terminal: '/terminal',
  workspace: '/workspace',
  settings: '/settings',
} as const

export type WorkbenchTab = keyof typeof collectionPaths

/** The path for a navigation view. An unknown view and the retired workspace open Threads. */
export function collectionPath(view: string) {
  const tab = (Object.keys(collectionPaths) as WorkbenchTab[]).find((id) => id === view)
  return !tab || tab === 'workspace' ? collectionPaths.tasks : collectionPaths[tab]
}

/** True when settings or car mode hide this tab. Old workspace routes redirect by themselves. */
export function hiddenWorkbenchTab(
  tab: WorkbenchTab,
  settings: {
    browserWorkspaceEnabled: boolean
    terminalWorkspaceEnabled: boolean
    car: boolean
  },
) {
  if (tab === 'browser') return settings.car || !settings.browserWorkspaceEnabled
  if (tab === 'terminal') return settings.car || !settings.terminalWorkspaceEnabled
  return false
}

/** Match entire path segments so a detail keeps its owning native tab's focus and chrome. */
export function workbenchRoute(pathname: string) {
  const path = pathname.replace(/\/+$/, '') || '/'
  if (path === '/jobs' || path.startsWith('/jobs/'))
    return { tab: 'settings' as const, detail: true }
  const tab: WorkbenchTab =
    (
      [
        'bots',
        'issues',
        'pulls',
        'artifacts',
        'dashboards',
        'browser',
        'terminal',
        'workspace',
        'settings',
      ] as const
    ).find((tab) => path === collectionPaths[tab] || path.startsWith(`${collectionPaths[tab]}/`)) ??
    'tasks'
  return { tab, detail: path !== collectionPaths[tab] }
}
