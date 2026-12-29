/** Settings groups in display order. Desktop, web and mobile all read their headings from here. */
export const settingsGroups = [
  { id: 'app', title: 'App' },
  { id: 'conversation', title: 'Conversation & input' },
  { id: 'tasks', title: 'Threads' },
  { id: 'agents', title: 'Agents & tools' },
  { id: 'coding', title: 'Git & reviews' },
  { id: 'computers', title: 'Computers' },
  { id: 'support', title: 'Updates & diagnostics' },
] as const

export type SettingsGroupId = (typeof settingsGroups)[number]['id']
export type SettingsStorageKind = 'device' | 'computer' | 'inherited' | 'mixed' | 'aggregate'

export interface SharedSettingsPage {
  readonly semanticId: string
  readonly group: SettingsGroupId
  readonly desktopViewId?: string
  readonly mobilePath?: string
  readonly storage: SettingsStorageKind
}

/**
 * Canonical cross-platform identity map linking Desktop/Web view IDs and Mobile routes.
 * Pages appear in Settings in this order within their group.
 * Note: Desktop `task-behavior` is Thread lifecycle while Mobile `/settings/task-behavior`
 * is Running threads — semantic IDs prevent cross-platform deep-link ambiguity.
 */
export const sharedSettingsCatalog: readonly SharedSettingsPage[] = [
  {
    semanticId: 'app.general',
    group: 'app',
    desktopViewId: 'general',
    mobilePath: '/settings/general',
    storage: 'device',
  },
  {
    semanticId: 'app.appearance',
    group: 'app',
    desktopViewId: 'appearance',
    mobilePath: '/settings/appearance',
    storage: 'device',
  },
  {
    semanticId: 'app.notifications',
    group: 'app',
    desktopViewId: 'notifications',
    mobilePath: '/settings/notifications',
    storage: 'device',
  },
  {
    semanticId: 'app.browser',
    group: 'app',
    desktopViewId: 'browser-settings',
    mobilePath: '/settings/general',
    storage: 'mixed',
  },
  {
    semanticId: 'app.launcher',
    group: 'app',
    desktopViewId: 'launcher-settings',
    storage: 'device',
  },
  { semanticId: 'app.battery', group: 'app', mobilePath: '/settings/battery', storage: 'device' },

  {
    semanticId: 'app.conversation',
    group: 'conversation',
    desktopViewId: 'conversation-settings',
    mobilePath: '/settings/conversation',
    storage: 'device',
  },
  {
    semanticId: 'app.speech',
    group: 'conversation',
    desktopViewId: 'speech-settings',
    mobilePath: '/settings/speech',
    storage: 'device',
  },
  {
    semanticId: 'app.shortcuts',
    group: 'conversation',
    desktopViewId: 'shortcuts',
    storage: 'device',
  },
  {
    semanticId: 'app.keyboard',
    group: 'conversation',
    mobilePath: '/settings/keyboard',
    storage: 'device',
  },

  {
    semanticId: 'threads.defaults',
    group: 'tasks',
    desktopViewId: 'task-defaults',
    mobilePath: '/settings/task-defaults',
    storage: 'inherited',
  },
  {
    semanticId: 'threads.running',
    group: 'tasks',
    desktopViewId: 'running-tasks',
    mobilePath: '/settings/task-behavior',
    storage: 'computer',
  },
  {
    semanticId: 'threads.lifecycle',
    group: 'tasks',
    desktopViewId: 'task-behavior',
    mobilePath: '/settings/task-lifecycle',
    storage: 'inherited',
  },
  {
    semanticId: 'threads.list',
    group: 'tasks',
    desktopViewId: 'task-list-settings',
    mobilePath: '/settings/task-preferences',
    storage: 'device',
  },
  {
    semanticId: 'threads.artifacts',
    group: 'tasks',
    desktopViewId: 'artifact-settings',
    mobilePath: '/settings/artifacts',
    storage: 'computer',
  },
  {
    semanticId: 'threads.automations',
    group: 'tasks',
    mobilePath: '/settings/automations',
    storage: 'computer',
  },
  {
    semanticId: 'history.archived',
    group: 'tasks',
    desktopViewId: 'archived-tasks',
    mobilePath: '/settings/archived',
    storage: 'aggregate',
  },

  {
    semanticId: 'agents.models',
    group: 'agents',
    desktopViewId: 'agents',
    mobilePath: '/settings/agents',
    storage: 'inherited',
  },
  {
    semanticId: 'agents.resources',
    group: 'agents',
    desktopViewId: 'resources',
    mobilePath: '/settings/resources',
    storage: 'inherited',
  },
  {
    semanticId: 'agents.titlesCleanup',
    group: 'agents',
    desktopViewId: 'text-generation',
    storage: 'computer',
  },
  {
    semanticId: 'agents.memory',
    group: 'agents',
    desktopViewId: 'memory',
    mobilePath: '/settings/memory',
    storage: 'computer',
  },
  {
    semanticId: 'agents.studioTools',
    group: 'agents',
    desktopViewId: 'studio-tools-settings',
    mobilePath: '/settings/runtime-tools',
    storage: 'computer',
  },
  {
    semanticId: 'agents.extensions',
    group: 'agents',
    desktopViewId: 'studio-extensions',
    mobilePath: '/settings/studio-extensions',
    storage: 'computer',
  },
  {
    semanticId: 'agents.usage',
    group: 'agents',
    desktopViewId: 'usage',
    mobilePath: '/settings/usage',
    storage: 'aggregate',
  },
  {
    semanticId: 'agents.governanceTools',
    group: 'agents',
    desktopViewId: 'governance-tools',
    storage: 'computer',
  },

  {
    semanticId: 'git.projects',
    group: 'coding',
    desktopViewId: 'projects',
    storage: 'computer',
  },
  {
    semanticId: 'git.sourceControl',
    group: 'coding',
    desktopViewId: 'source-control',
    mobilePath: '/settings/source-control',
    storage: 'computer',
  },
  {
    semanticId: 'git.pullRequests',
    group: 'coding',
    desktopViewId: 'pull-request-monitoring-settings',
    mobilePath: '/settings/pull-requests',
    storage: 'mixed',
  },
  { semanticId: 'git.diffs', group: 'coding', desktopViewId: 'diffs', storage: 'device' },
  {
    semanticId: 'git.worktrees',
    group: 'coding',
    desktopViewId: 'worktrees',
    mobilePath: '/settings/worktrees',
    storage: 'computer',
  },

  {
    semanticId: 'computers.devices',
    group: 'computers',
    desktopViewId: 'runtime',
    mobilePath: '/settings/devices',
    storage: 'mixed',
  },
  {
    semanticId: 'computers.commands',
    group: 'computers',
    desktopViewId: 'commands',
    storage: 'computer',
  },
  {
    semanticId: 'computers.computerUse',
    group: 'computers',
    desktopViewId: 'computer-use',
    storage: 'computer',
  },
  {
    semanticId: 'computers.remoteDesktop',
    group: 'computers',
    desktopViewId: 'remote-desktop',
    mobilePath: '/settings/runtime-tools',
    storage: 'computer',
  },
  {
    semanticId: 'computers.devicePreviews',
    group: 'computers',
    desktopViewId: 'device-previews',
    mobilePath: '/settings/device-hosts',
    storage: 'computer',
  },
  {
    semanticId: 'computers.sharingAccess',
    group: 'computers',
    desktopViewId: 'sharing-access',
    storage: 'aggregate',
  },

  {
    semanticId: 'app.updates',
    group: 'support',
    desktopViewId: 'updates-settings',
    mobilePath: '/settings/updates',
    storage: 'device',
  },
  {
    semanticId: 'history.activity',
    group: 'support',
    desktopViewId: 'activity',
    mobilePath: '/settings/activity-retention',
    storage: 'computer',
  },
  {
    semanticId: 'history.storage',
    group: 'support',
    desktopViewId: 'storage',
    storage: 'computer',
  },
  {
    semanticId: 'app.reportProblem',
    group: 'support',
    mobilePath: '/settings/report-problem',
    storage: 'device',
  },
] as const

export function settingsPageBySemanticId(semanticId: string) {
  return sharedSettingsCatalog.find((entry) => entry.semanticId === semanticId)
}

export function desktopSettingsViewId(semanticId: string) {
  return settingsPageBySemanticId(semanticId)?.desktopViewId
}

export function mobileSettingsPath(semanticId: string) {
  return settingsPageBySemanticId(semanticId)?.mobilePath
}

/** Position in the shared order. Pages outside the catalog sort after it. */
export function desktopSettingsRank(viewId: string) {
  const index = sharedSettingsCatalog.findIndex((page) => page.desktopViewId === viewId)
  return index < 0 ? sharedSettingsCatalog.length : index
}

/** Mobile pages under one heading, in the shared order. */
export function mobileSettingsPathsInGroup(group: SettingsGroupId): readonly string[] {
  const firstPlacement = sharedSettingsCatalog.filter(
    (page, index, pages) =>
      page.mobilePath && pages.findIndex((other) => other.mobilePath === page.mobilePath) === index,
  )
  return firstPlacement.flatMap((page) =>
    page.group === group && page.mobilePath ? [page.mobilePath] : [],
  )
}
