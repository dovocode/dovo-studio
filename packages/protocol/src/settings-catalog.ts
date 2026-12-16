export type SettingsGroupId = 'app' | 'tasks' | 'agents' | 'coding' | 'computers' | 'archived'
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
    semanticId: 'app.conversation',
    group: 'app',
    desktopViewId: 'conversation-settings',
    mobilePath: '/settings/conversation',
    storage: 'device',
  },
  {
    semanticId: 'app.speech',
    group: 'app',
    desktopViewId: 'speech-settings',
    mobilePath: '/settings/speech',
    storage: 'device',
  },
  {
    semanticId: 'app.launcher',
    group: 'app',
    desktopViewId: 'launcher-settings',
    storage: 'device',
  },
  { semanticId: 'app.shortcuts', group: 'app', desktopViewId: 'shortcuts', storage: 'device' },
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
  { semanticId: 'app.battery', group: 'app', mobilePath: '/settings/battery', storage: 'device' },
  {
    semanticId: 'app.updates',
    group: 'app',
    desktopViewId: 'updates-settings',
    mobilePath: '/settings/updates',
    storage: 'device',
  },
  {
    semanticId: 'app.reportProblem',
    group: 'app',
    mobilePath: '/settings/report-problem',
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
    semanticId: 'agents.models',
    group: 'agents',
    desktopViewId: 'agents',
    mobilePath: '/settings/agents',
    storage: 'inherited',
  },
  {
    semanticId: 'agents.titlesCleanup',
    group: 'agents',
    desktopViewId: 'text-generation',
    storage: 'computer',
  },
  {
    semanticId: 'agents.resources',
    group: 'agents',
    desktopViewId: 'resources',
    mobilePath: '/settings/resources',
    storage: 'inherited',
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
    semanticId: 'history.activity',
    group: 'archived',
    desktopViewId: 'activity',
    mobilePath: '/settings/activity-retention',
    storage: 'computer',
  },
  {
    semanticId: 'history.archived',
    group: 'archived',
    desktopViewId: 'archived-tasks',
    mobilePath: '/settings/archived',
    storage: 'aggregate',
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
