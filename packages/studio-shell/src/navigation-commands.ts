import type { StudioCommand, StudioNavigation, StudioView } from '@dovo/studio-core'
import { workspaceModeVisible } from './activity-bar'

/** Preferences and runtime capabilities that decide which sections the sidebar shows. */
export type NavigationAvailability = {
  botsOverviewEnabled: boolean
  browserWorkspaceEnabled: boolean
  unifiedWorkspaceEnabled: boolean
  unifiedWorkspaceHideNormalModes?: boolean
  artifactsEnabled: boolean
  dashboardsEnabled?: boolean
  studioExtensionsEnabled?: boolean
  showIssues: boolean
  showJira: boolean
}

export type SidebarPaletteCommand = {
  title?: string
  category?: string
  shortcut?: string
  run: () => void
}

export type UnifiedWorkspaceHandoffTab = {
  kind: 'thread' | 'terminal'
  runtimeId: string
  id: string
}

export const UNIFIED_WORKSPACE_TABS_KEY = 'dovo.unified-workspace.v1'

/** Encodes a shell-to-Unified active tab handoff (or null for Workspace home). */
export function serializeUnifiedWorkspaceHandoff(tab: UnifiedWorkspaceHandoffTab | null): string {
  if (!tab) return JSON.stringify({ tabs: [], active: '' })
  return JSON.stringify({
    tabs: [tab],
    active: JSON.stringify([tab.kind, tab.runtimeId, tab.id]),
  })
}

/** Resolves where palette thread actions (New thread, Go to thread, Search) open. */
export function threadCommandDestination({
  commandId,
  newThreadId,
  unifiedWorkspaceEnabled,
  standaloneWindow = false,
  selectedThreadId,
  runtimeId,
}: {
  commandId: string
  newThreadId: string
  unifiedWorkspaceEnabled: boolean
  standaloneWindow?: boolean
  selectedThreadId?: string
  runtimeId?: string | null
}): {
  navigation: StudioNavigation
  unifiedTab?: UnifiedWorkspaceHandoffTab
} {
  if (!unifiedWorkspaceEnabled || standaloneWindow) {
    return {
      navigation: {
        viewId: 'tasks',
        entityId: commandId === newThreadId ? undefined : selectedThreadId,
      },
    }
  }
  const threadId = commandId === newThreadId ? '' : (selectedThreadId ?? '')
  return {
    navigation: {
      viewId: 'workspace',
      ...(threadId && runtimeId
        ? {
            threadConnection: {
              runtimeId,
              threadId,
              title: 'Thread',
            },
          }
        : {}),
    },
    ...(runtimeId ? { unifiedTab: { kind: 'thread', runtimeId, id: threadId } } : {}),
  }
}

/** Resolves where a chosen federated palette thread opens without leaving Unified Workspace. */
export function paletteThreadDestination({
  unifiedWorkspaceEnabled,
  standaloneWindow = false,
  runtimeId,
  threadId,
  title = 'Thread',
}: {
  unifiedWorkspaceEnabled: boolean
  standaloneWindow?: boolean
  runtimeId: string | null
  threadId: string
  title?: string
}): {
  navigation: StudioNavigation
  unifiedTab?: UnifiedWorkspaceHandoffTab
} {
  if (!unifiedWorkspaceEnabled || standaloneWindow) {
    return { navigation: { viewId: 'tasks', entityId: threadId } }
  }
  return {
    navigation: {
      viewId: 'workspace',
      threadConnection: {
        runtimeId,
        threadId,
        title,
      },
    },
    ...(runtimeId ? { unifiedTab: { kind: 'thread', runtimeId, id: threadId } } : {}),
  }
}

/** One rule for the sidebar and the command palette. */
export function navigationViewVisible(
  view: Pick<StudioView, 'id' | 'navigationGroup'>,
  availability: NavigationAvailability,
) {
  if (view.navigationGroup === 'hidden') return false
  if (!workspaceModeVisible(view.id, availability)) return false
  if (view.id === 'bots') return availability.botsOverviewEnabled
  if (view.id === 'workspace') return availability.unifiedWorkspaceEnabled
  if (view.id === 'browser') return availability.browserWorkspaceEnabled
  if (view.id === 'artifacts') return availability.artifactsEnabled
  if (view.id === 'studio-extensions') return availability.studioExtensionsEnabled === true
  if (view.id === 'dashboards') return availability.dashboardsEnabled === true
  if (view.id === 'issues') return availability.showIssues
  if (view.id === 'jira') return availability.showJira
  return true
}

const workspaceAliases = ['unified workspace', 'threads', 'browser', 'terminals', 'tabs']

/**
 * Palette entries in display order. Sections use the sidebar's availability and `openSection`, the
 * same action as a sidebar click. Thread actions stay available in both Separate and Unified
 * layouts. A command a mounted view registers replaces the entry with the same ID.
 */
export function paletteCommands({
  views,
  availability,
  openSection,
  openWorkspaceHome,
  workspaceHomeTitle,
  toggleSidebar,
  threadCommands,
  openThreadCommand,
  extra,
  registered,
}: {
  views: readonly (StudioView & { extensionId: string })[]
  availability: NavigationAvailability
  openSection: (viewId: string) => void
  openWorkspaceHome?: () => void
  workspaceHomeTitle?: string
  toggleSidebar?: SidebarPaletteCommand
  threadCommands: readonly Omit<StudioCommand, 'run'>[]
  openThreadCommand: (id: string) => void
  extra: readonly StudioCommand[]
  registered: Iterable<StudioCommand>
}): StudioCommand[] {
  const visible = views.filter((view) => navigationViewVisible(view, availability))
  const sections = visible.map((view) => ({
    id: `${view.extensionId}.open.${view.id}`,
    title:
      view.navigationGroup === 'settings' ? `Open ${view.title} settings` : `Open ${view.title}`,
    ...(view.navigationGroup === 'settings' && view.keywords
      ? { aliases: [view.keywords] }
      : view.id === 'workspace'
        ? { aliases: workspaceAliases }
        : {}),
    run: () => openSection(view.id),
  }))
  const workspaceHome: StudioCommand[] =
    openWorkspaceHome && visible.some((view) => view.id === 'workspace')
      ? [
          {
            id: 'workspace.home',
            title: workspaceHomeTitle ?? 'Workspace home',
            aliases: ['home', 'overview', 'work home', 'workspace overview'],
            run: openWorkspaceHome,
          },
        ]
      : []
  const threads = visible.some((view) => view.id === 'tasks' || view.id === 'workspace')
    ? threadCommands.map((command) => ({ ...command, run: () => openThreadCommand(command.id) }))
    : []
  const layout: StudioCommand[] = toggleSidebar
    ? [
        {
          id: 'dovo.layout.toggle-sidebar',
          title: toggleSidebar.title ?? 'Toggle sidebar',
          category: toggleSidebar.category ?? 'Layout',
          ...(toggleSidebar.shortcut ? { shortcut: toggleSidebar.shortcut } : {}),
          aliases: ['show sidebar', 'hide sidebar', 'collapse sidebar', 'expand sidebar'],
          run: toggleSidebar.run,
        },
      ]
    : []
  return [
    ...new Map(
      [...sections, ...workspaceHome, ...threads, ...layout, ...extra, ...registered].map(
        (command) => [command.id, command],
      ),
    ).values(),
  ]
}
