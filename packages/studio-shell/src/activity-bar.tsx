import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Settings,
  Bot,
  CircleDot,
  GitBranch,
  GitPullRequest,
  Inbox,
  ListChecks,
  MonitorSmartphone,
  MessagesSquare,
  Workflow,
  Download,
  RefreshCw,
  PanelsTopLeft,
  LayoutDashboard,
  Shapes,
  SquareKanban,
  Globe2,
  ExternalLink,
  Terminal,
} from 'lucide-react'
import type { DesktopUpdateState } from '@dovo/protocol'
import { useEffect, useState } from 'react'
import {
  useAppPreferences,
  type StudioIcon,
  type StudioNavigation,
  type StudioView,
} from '@dovo/studio-core'
import {
  useNavigationSidebar,
  Button,
  MessageResponse,
  Popover,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
  ContextMenu,
} from '@dovo/studio-ui'

import { visibleRailGroups } from './rail'
import { UpdateProgress } from './update-progress'

const icons: Record<StudioIcon, typeof Bot> = {
  tasks: MessagesSquare,
  inbox: Inbox,
  artifacts: Shapes,
  browser: Globe2,
  terminal: Terminal,
  workspace: PanelsTopLeft,
  dashboards: LayoutDashboard,
  issues: CircleDot,
  jira: SquareKanban,
  scm: GitBranch,
  pulls: GitPullRequest,
  pipelines: ListChecks,
  agents: Bot,
  jobs: Workflow,
  runtime: MonitorSmartphone,
}

export type RailIndicator = 'unread' | 'attention'

/** Standalone workspace modes replaced by the unified workspace in the rail. */
export const normalWorkspaceModes = new Set(['tasks', 'browser', 'terminals'])
export type WorkspaceModePreferences = {
  unifiedWorkspaceEnabled: boolean
  browserWorkspaceEnabled?: boolean
}
/** Unified replaces Threads, Browser, and Terminals with a single Workspace section. */
export function workspaceModeVisible(viewId: string, preferences: WorkspaceModePreferences) {
  if (viewId === 'workspace') return preferences.unifiedWorkspaceEnabled
  if (normalWorkspaceModes.has(viewId)) {
    if (preferences.unifiedWorkspaceEnabled) return false
    if (viewId === 'browser' && preferences.browserWorkspaceEnabled === false) return false
  }
  return true
}
/**
 * Maps a navigation target onto a currently visible workspace mode. Explicit links to an item
 * (`entityId` or `projectKey`) still open so notifications and deep links keep working.
 */
export function visibleWorkspaceTarget(
  target: StudioNavigation,
  preferences: WorkspaceModePreferences,
): StudioNavigation {
  if (target.viewId === 'workspace' && !preferences.unifiedWorkspaceEnabled)
    return { viewId: 'tasks' }
  if (preferences.unifiedWorkspaceEnabled && normalWorkspaceModes.has(target.viewId)) {
    if (target.browserTarget) return { ...target, viewId: 'workspace' }
    if (target.entityId || target.projectKey) return target
    return { viewId: 'workspace' }
  }
  if (
    !preferences.unifiedWorkspaceEnabled &&
    target.viewId === 'browser' &&
    preferences.browserWorkspaceEnabled === false &&
    !target.entityId &&
    !target.browserTarget
  )
    return { viewId: 'tasks' }
  return target
}
/**
 * Aggregates hidden standalone mode indicators ('tasks', 'browser', 'terminals') onto 'workspace'
 * with strict 'attention' > 'unread' precedence.
 */
export function workspaceRailIndicator(
  id: string,
  indicators: Readonly<Record<string, RailIndicator | undefined>> | undefined,
  visibleViewIds: ReadonlySet<string>,
): RailIndicator | undefined {
  if (!indicators) return undefined
  if (id !== 'workspace') return indicators[id]
  let result: RailIndicator | undefined = indicators.workspace
  if (result === 'attention') return 'attention'
  for (const mode of normalWorkspaceModes) {
    if (visibleViewIds.has(mode)) continue
    const next = indicators[mode]
    if (next === 'attention') return 'attention'
    if (next === 'unread') result = 'unread'
  }
  return result
}
export function ActivityBar({
  views,
  activeId,
  onSelect,
  update,
  onUpdate,
  onCheckUpdates,
  onDetachBrowser,
  indicators,
  extensionPages,
  activeExtensionPage,
  onOpenExtensionPage,
}: {
  extensionPages?: readonly (StudioNavigation & { entityId: string; title: string })[]
  activeExtensionPage?: string
  onOpenExtensionPage?: (page: StudioNavigation) => void
  views: readonly StudioView[]
  activeId: string
  onSelect: (id: string) => void
  update?: DesktopUpdateState
  onUpdate?: () => void
  onCheckUpdates?: () => void
  onDetachBrowser?: () => void
  indicators?: Readonly<Record<string, RailIndicator | undefined>>
}) {
  const uiText = useInterfaceText()
  const sidebar = useNavigationSidebar()
  const groups = visibleRailGroups(views, useAppPreferences(), activeId)
  const visibleViewIds = new Set(groups.flat().map((view) => view.id))
  const [updateOpen, setUpdateOpen] = useState(false)
  useEffect(() => {
    if (
      update?.status === 'downloading' ||
      update?.status === 'downloaded' ||
      update?.status === 'restarting'
    )
      setUpdateOpen(true)
  }, [update?.status])
  const settings = views.filter((view) => view.navigationGroup === 'settings')
  const settingsActive = settings.some((view) => view.id === activeId)
  const item = (
    id: string,
    label: string,
    Icon: typeof Bot,
    selected: boolean,
    select: () => void,
    directActive = selected,
  ) => {
    const canToggleSidebar =
      directActive &&
      sidebar?.setCollapsed &&
      (sidebar.collapsible || (sidebar.compact && id === 'tasks') || sidebar.brand === null)
    const indicator = workspaceRailIndicator(id, indicators, visibleViewIds)
    const notice = indicator === 'attention' ? 'Needs input' : 'Unread notifications'
    const button = (
      <Button
        variant="ghost"
        size="icon"
        aria-label={label}
        aria-description={indicator ? notice : undefined}
        data-notification={indicator}
        aria-current={selected ? 'page' : undefined}
        aria-expanded={canToggleSidebar ? !sidebar.collapsed : undefined}
        className={cn('studio-navigation-item', selected && 'is-active')}
        onClick={() =>
          canToggleSidebar && sidebar.setCollapsed
            ? sidebar.setCollapsed((value) => !value)
            : select()
        }
      >
        <Icon size={18} strokeWidth={1.7} aria-hidden="true" />
        <span className="studio-navigation-label">{label}</span>
        {indicator && (
          <span
            className="studio-navigation-notification"
            role="status"
            aria-label={`${label}: ${notice}`}
          />
        )}
      </Button>
    )
    return (
      <Tooltip key={id}>
        <TooltipTrigger asChild>
          {id === 'browser' && onDetachBrowser ? (
            <ContextMenu.Trigger asChild>{button}</ContextMenu.Trigger>
          ) : (
            button
          )}
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={10}>
          {canToggleSidebar ? `${label} · ${sidebar.collapsed ? 'Show' : 'Hide'} sidebar` : label}
          {indicator && ` · ${notice}`}
        </TooltipContent>
      </Tooltip>
    )
  }
  return (
    <nav className="studio-navigation" aria-label="Main navigation">
      {groups.map((group) => (
        <div className="studio-navigation-group" key={group[0].id}>
          {group.map((view) => {
            const directActive = activeId === view.id
            const coversHiddenMode =
              view.id === 'workspace' &&
              normalWorkspaceModes.has(activeId) &&
              !visibleViewIds.has(activeId)
            const button = item(
              view.id,
              uiText(view.title),
              icons[view.icon],
              directActive || coversHiddenMode,
              () => onSelect(view.id),
              directActive,
            )
            return view.id === 'browser' && onDetachBrowser ? (
              <ContextMenu.Root key={view.id}>
                {button}
                <ContextMenu.Content className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-44 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1">
                  <ContextMenu.Item
                    className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm outline-none focus:bg-accent"
                    onSelect={onDetachBrowser}
                  >
                    <ExternalLink size={14} /> Detach browser
                  </ContextMenu.Item>
                </ContextMenu.Content>
              </ContextMenu.Root>
            ) : (
              button
            )
          })}
        </div>
      ))}
      {!!extensionPages?.length && (
        <div className="studio-navigation-group" role="group" aria-label={uiText('Pinned pages')}>
          {extensionPages.map((page) =>
            item(
              page.entityId,
              page.title,
              PanelsTopLeft,
              activeExtensionPage === page.entityId,
              () => onOpenExtensionPage?.({ viewId: page.viewId, entityId: page.entityId }),
            ),
          )}
        </div>
      )}
      <div className="studio-navigation-settings">
        {(onCheckUpdates || onUpdate) && (
          <Popover.Root open={updateOpen} onOpenChange={setUpdateOpen}>
            <Popover.Trigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={
                  !update || ['idle', 'error'].includes(update.status)
                    ? 'Check for Updates'
                    : `Update ${update?.version ?? ''}: ${update?.status === 'downloading' ? `downloading ${Math.round(update?.progress ?? 0)}%` : update?.status === 'downloaded' ? 'ready to install' : update?.status === 'restarting' ? 'restarting' : 'available'}`
                }
                className="studio-navigation-item studio-update-item"
                data-update-available={
                  (update && !['idle', 'error'].includes(update.status)) || undefined
                }
              >
                {update && !['idle', 'error'].includes(update.status) ? (
                  <Download size={18} strokeWidth={1.7} aria-hidden="true" />
                ) : (
                  <RefreshCw size={18} strokeWidth={1.7} aria-hidden="true" />
                )}
                {update && !['idle', 'error'].includes(update.status) && (
                  <span className="studio-update-dot" />
                )}
                {update?.status === 'downloading' && (
                  <span
                    className="studio-update-progress"
                    style={{ width: `${Math.min(100, Math.max(0, update?.progress ?? 0))}%` }}
                  />
                )}
              </Button>
            </Popover.Trigger>
            <Popover.Content
              side="right"
              sideOffset={10}
              className="studio-menu-surface z-50 flex max-h-[min(32rem,var(--available-height))] w-80 max-w-[calc(100vw-4rem)] flex-col overflow-hidden rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-4"
              aria-label="Desktop update"
              initialFocus={
                update?.status === 'downloading' || update?.status === 'restarting'
                  ? 'none'
                  : 'auto'
              }
            >
              <h2 className="shrink-0 text-sm font-semibold">Dovo Studio {update?.version}</h2>
              <UpdateProgress state={update} />
              <p className="mt-3 shrink-0 text-xs text-muted-foreground">
                {update?.version
                  ? 'What’s new in this update'
                  : `Check the ${update?.channel === 'nightly' ? 'Nightly' : 'Stable'} channel. Change it in Settings → General → Updates.`}
              </p>
              {update?.version && (
                <div className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1 text-xs leading-5">
                  <MessageResponse
                    baseURL={`https://github.com/dovocode/dovo-studio/releases/tag/v${update?.version}`}
                  >
                    {update?.notes ?? uiText('Release notes are unavailable.')}
                  </MessageResponse>
                </div>
              )}
              {update?.error && (
                <p role="alert" className="mt-2 shrink-0 text-xs text-destructive">
                  {update.error}
                </p>
              )}
              {(!update ||
                ['idle', 'error', 'available', 'downloaded'].includes(update.status)) && (
                <Button
                  className="mt-4 w-full shrink-0"
                  size="sm"
                  onClick={
                    update?.status === 'available' || update?.status === 'downloaded'
                      ? onUpdate
                      : onCheckUpdates
                  }
                >
                  {update?.status === 'downloaded'
                    ? uiText('Restart and install')
                    : update?.status === 'available'
                      ? uiText('Download update')
                      : uiText('Check updates')}
                </Button>
              )}
            </Popover.Content>
          </Popover.Root>
        )}
        {!!settings.length &&
          item('settings', uiText('Settings'), Settings, settingsActive, () =>
            onSelect(settings[0].id),
          )}
      </div>
    </nav>
  )
}
