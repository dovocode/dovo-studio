import { BrowserTabActivity } from './browser-tab-activity'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import {
  Home,
  Pencil,
  X,
  Pin,
  PinOff,
  AlarmClock,
  ExternalLink,
  ArrowUpLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Copy,
  CopyPlus,
  CornerDownRight,
  Check,
  CircleUser,
  Layers,
  Link,
  MessagesSquare,
  Undo2,
  Unlink2,
  Volume2,
  VolumeX,
} from 'lucide-react'
import {
  cn,
  ContextMenu,
  IconButton,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  WorkspaceRowContent,
} from '@dovo/studio-ui'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useWorkspaceRowLayout } from '@dovo/studio-core/preferences'
import { RuntimeIcon } from '@dovo/studio-ui/runtime-icon'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  browserTabBadge,
  browserTabCategory,
  browserTabKeepsAwake,
  isGroupableBrowserTabItem,
  isNestableBrowserTab,
  runtimeComputerName,
  taskDisplayProject,
  type BrowserTabGroupColor,
  type BrowserTabState,
} from '@dovo/protocol'
import { WorkspaceTypeBadge } from '../unified/workspace-type-badge'
import { BrowserFavicon } from './browser-favicon'
import { groupColors } from './browser-groups'
import { useBrowserProfileDetails } from './browser-profile-label'
import type { CSSProperties, DragEventHandler } from 'react'
import type { BrowserTab } from './shared-browser-tabs'
import { formatBrowserMemoryBadge } from './browser-split-helpers'

export function BrowserTabRow({
  tab,
  active,
  busy,
  windows,
  onSelect,
  onPin,
  onHome,
  onEditHome,
  onSettle,
  onSnooze,
  onCustomSnooze,
  onClose,
  onDuplicate,
  onCloseOthers,
  onCloseToRight,
  onReopenClosed,
  onMove,
  onMenuOpen,
  onKeepAwake,
  state,
  memoryKiB,
  onMute,
  reorder,
  studioId,
  onError,
  disabled = false,
  singleLine = false,
  workspaceType,
  pinnedRow = false,
  density: listDensity = 'compact',
  nestDepth = 0,
  hasChildren = false,
  childCount = 0,
  childrenCollapsed = false,
  onToggleChildren,
  nestedTabsEnabled = false,
  onNewNestedTab,
  onNestUnder,
  onUnnest,
  onCloseWithChildren,
  nestTargets,
  tabGroupsEnabled = false,
  existingGroups,
  onAssignGroup,
  onUngroupTab,
  onManageGroups,
}: {
  tab: BrowserTab
  active: boolean
  busy: boolean
  windows: { id: number; title: string }[]
  onSelect: () => void
  onPin: () => void
  onHome?: () => void
  onEditHome?: () => void
  onSettle: () => void
  onSnooze: () => void
  onCustomSnooze?: () => void
  onClose: () => void
  onDuplicate?: () => void
  onCloseOthers?: () => void
  onCloseToRight?: () => void
  onReopenClosed?: () => void
  onMove?: (windowId?: number, pageOnly?: boolean) => void
  onMenuOpen: () => void
  onKeepAwake?: () => void
  state?: BrowserTabState
  memoryKiB?: number
  onMute?: () => void
  /** Unified Studio reference an agent can be handed for this exact tab. */
  studioId?: string
  onError: (message: string) => void
  /** An owner can block selection while changing computers. */
  disabled?: boolean
  /** One labelled line at every density, without the saved row layout. */
  singleLine?: boolean
  /** Set in the mixed Unified list, where pinned tabs are labelled rows instead of icon tiles. */
  workspaceType?: boolean
  /** Render a pinned tab as a labelled row inside a regular section when Keep pinned items on top is off. */
  pinnedRow?: boolean
  density?: 'minimal' | 'compact' | 'comfortable'
  nestDepth?: number
  hasChildren?: boolean
  childCount?: number
  childrenCollapsed?: boolean
  onToggleChildren?: () => void
  nestedTabsEnabled?: boolean
  onNewNestedTab?: () => void
  onNestUnder?: (parentTabId: string) => void
  onUnnest?: () => void
  onCloseWithChildren?: () => void
  nestTargets?: readonly { id: string; title: string }[]
  tabGroupsEnabled?: boolean
  existingGroups?: readonly { name: string; color: BrowserTabGroupColor }[]
  onAssignGroup?: (name: string, color: BrowserTabGroupColor) => void
  onUngroupTab?: () => void
  onManageGroups?: () => void
  reorder?: {
    dragging: boolean
    edge?: 'before' | 'after'
    onDragStart: DragEventHandler<HTMLDivElement>
    onDragOver: DragEventHandler<HTMLDivElement>
    onDrop: DragEventHandler<HTMLDivElement>
    onDragEnd: DragEventHandler<HTMLDivElement>
    onMove: (direction: 'previous' | 'next') => void
  }
}) {
  const { ownerConnected, ownerName, ownerIcon, projectName, linkedThreadTitle } =
    useSelectedWorkspace((store: WorkspaceContextValue) => {
      const owner =
        tab.kind === 'remote'
          ? store.runtimes?.find((entry) => entry.profile.id === tab.runtimeId)
          : undefined
      const linked = tab.thread
      const threadWorkspace = linked
        ? linked.runtimeId === store.activeRuntimeId
          ? store.workspace
          : store.runtimes?.find((runtime) => runtime.profile.id === linked.runtimeId)?.snapshot
              ?.workspace
        : undefined
      const linkedThread = linked
        ? threadWorkspace?.tasks.find((task) => task.id === linked.id)
        : undefined
      const project = linkedThread
        ? taskDisplayProject(linkedThread, threadWorkspace?.repositories ?? [])
        : undefined
      return {
        ownerConnected: owner?.connected === true,
        ownerName: owner ? runtimeComputerName(owner) : '',
        ownerIcon: owner?.snapshot?.runtimeIcon,
        projectName: project && project.kind !== 'scratch' ? project.name : '',
        linkedThreadTitle: linkedThread?.title,
      }
    })
  const uiText = useInterfaceText()
  // Unified groups settled pages under Later. A settled local page releases its live page.
  const releasesPage = tab.kind === 'web'
  const settleHint = workspaceType
    ? releasesPage
      ? uiText('Moves to Later. Reloads when reopened.')
      : uiText('Moves to Later.')
    : releasesPage
      ? uiText('Moves to Settled. Reloads when reopened.')
      : uiText('Moves to Settled.')
  const savedLayout = useWorkspaceRowLayout('website')
  const pinnedTile = !!tab.pinned && !workspaceType && !singleLine && !pinnedRow
  const density = singleLine ? 'minimal' : listDensity
  const layout = pinnedTile || singleLine ? undefined : savedLayout
  const { name: profile, emoji } = useBrowserProfileDetails(tab)
  const showProfile = tab.profileId !== 'default'
  const computer = tab.kind === 'web' ? 'This computer' : ownerName || 'Unavailable computer'
  const title = state?.title || tab.title || tab.url.replace(/^https?:\/\//, '') || 'New tab'
  const badge = state?.badge ?? browserTabBadge(title)
  const memoryBadge = formatBrowserMemoryBadge(memoryKiB)
  const category = browserTabCategory(tab)
  const keepsAwake = category === 'active' && tab.kind === 'web' && browserTabKeepsAwake(tab)
  const pageLoaded = tab.kind === 'web' && !!state
  const loading = state?.loading === true
  const lifecycle = [
    tab.kind === 'remote' && !ownerConnected && 'Offline',
    category === 'settled' && 'Settled',
    category === 'snoozed' && 'Snoozed',
    badge === 'unread' ? 'Unread' : badge ? `${badge} unread` : '',
    tab.detached && 'Detached',
  ]
    .filter(Boolean)
    .join(' · ')
  const live = keepsAwake
    ? 'Kept awake'
    : pageLoaded
      ? 'Page loaded'
      : tab.kind === 'remote' && ownerConnected
        ? 'Computer online'
        : undefined
  const statusValue =
    lifecycle || keepsAwake
      ? {
          text: lifecycle || undefined,
          label: [lifecycle, keepsAwake && 'Kept awake'].filter(Boolean).join(' · '),
          content: keepsAwake ? (
            <span className="inline-flex shrink-0 items-center gap-1.5">
              {lifecycle && <span className="truncate">{lifecycle}</span>}
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    aria-label="Kept awake"
                    className="inline-block size-1.5 shrink-0 rounded-full bg-status-success"
                  />
                </TooltipTrigger>
                <TooltipContent>Keep awake is on</TooltipContent>
              </Tooltip>
            </span>
          ) : undefined,
        }
      : undefined
  const menuItem =
    'flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs outline-none focus:bg-accent data-[disabled]:opacity-50'
  const site = URL.parse(tab.url)?.host.replace(/^www\./, '') || tab.url
  const context = projectName || (showProfile ? profile : '')
  const identity = (
    <span className="studio-browser-tab-profile flex min-w-0 items-center gap-1 text-muted-foreground">
      <span className={cn('min-w-0 truncate', context && 'max-w-[65%] shrink-0')}>{site}</span>
      {context && (
        <>
          {site && <span aria-hidden="true">·</span>}
          {!projectName && emoji && <span aria-hidden="true">{emoji}</span>}
          <span className="min-w-0 truncate">{context}</span>
        </>
      )}
      {tab.kind === 'remote' && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="ml-auto shrink-0" aria-label={computer}>
              <RuntimeIcon icon={ownerIcon} className="size-3" aria-hidden="true" />
            </span>
          </TooltipTrigger>
          <TooltipContent>{computer}</TooltipContent>
        </Tooltip>
      )}
    </span>
  )
  const source = (
    <span
      className={cn(
        'studio-browser-tab-source inline-flex shrink-0 items-center justify-center',
        !pinnedTile && !workspaceType && 'relative size-6',
      )}
    >
      <span
        className={cn(
          'studio-browser-tab-favicon relative inline-flex items-center justify-center',
          '[&>:is(img,svg)]:transition-transform motion-reduce:[&>:is(img,svg)]:transition-none',
          loading && '[&>:is(img,svg)]:scale-[0.65]',
        )}
      >
        <BrowserFavicon tab={tab} />
        {loading && (
          <span
            data-browser-tab-loading
            aria-hidden
            className="pointer-events-none absolute inset-0 m-auto size-full max-h-6 max-w-6 rounded-full border-[1.5px] border-primary/25 border-t-primary motion-safe:animate-spin"
          />
        )}
        {workspaceType && <WorkspaceTypeBadge kind="browser" />}
        {badge !== undefined && (
          <span
            aria-label={badge === 'unread' ? 'Unread activity' : `${badge} unread`}
            className={cn(
              'studio-browser-tab-badge absolute -right-1 -top-1 rounded-full bg-primary text-primary-foreground ring-2 ring-sidebar',
              badge === 'unread'
                ? 'size-2'
                : 'min-w-3.5 px-1 text-center text-glyph font-semibold leading-3.5',
            )}
          >
            {badge === 'unread' ? null : badge > 99 ? '99+' : badge}
          </span>
        )}
        {category !== 'active' && (
          <span className="absolute -right-1 -top-0.5 rounded-full bg-sidebar">
            {category === 'settled' ? (
              <Check className="size-3.5 text-muted-foreground" aria-label="Settled" />
            ) : (
              <AlarmClock className="size-3.5 text-muted-foreground" aria-label="Snoozed" />
            )}
          </span>
        )}
        {keepsAwake && !workspaceType && !pinnedTile && !layout && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                aria-label="Kept awake"
                className="absolute -left-1 top-1 size-1.5 rounded-full bg-status-success ring-2 ring-sidebar"
              />
            </TooltipTrigger>
            <TooltipContent>Keep awake is on</TooltipContent>
          </Tooltip>
        )}
      </span>
    </span>
  )
  const nestStyle =
    !pinnedTile && nestDepth > 0
      ? ({ '--browser-nest-depth': nestDepth } as CSSProperties)
      : undefined
  const canNest = nestedTabsEnabled && isNestableBrowserTab(tab)
  const canGroup = tabGroupsEnabled && isGroupableBrowserTabItem(tab)
  return (
    <ContextMenu.Root
      onOpenChange={(open) => {
        if (open) onMenuOpen()
      }}
    >
      <ContextMenu.Trigger asChild>
        <div
          data-browser-tab-id={tab.id}
          data-custom-tab={!!layout || undefined}
          data-active={active || undefined}
          data-pinned={tab.pinned && !workspaceType ? (pinnedTile ? 'tile' : 'row') : undefined}
          data-detached={!!tab.detached || undefined}
          data-density={pinnedTile ? undefined : density}
          data-nested-depth={!pinnedTile && nestDepth > 0 ? nestDepth : undefined}
          data-has-children={!pinnedTile && hasChildren ? 'true' : undefined}
          style={nestStyle}
          draggable={!!reorder}
          onDragStart={reorder?.onDragStart}
          onDragOver={reorder?.onDragOver}
          onDrop={reorder?.onDrop}
          onDragEnd={reorder?.onDragEnd}
          onClick={(event) => {
            // Portaled menus still bubble through React. Their actions must not select or wake a tab.
            if (
              event.defaultPrevented ||
              (event.target instanceof Element &&
                (!event.currentTarget.contains(event.target) ||
                  event.target.closest('button, .studio-browser-tab-actions')))
            )
              return
            if (!disabled) onSelect()
          }}
          className={cn(
            'studio-browser-tab group relative cursor-pointer min-w-0 items-center transition-colors',
            reorder?.dragging && 'opacity-40',
            reorder?.edge &&
              (pinnedTile
                ? reorder.edge === 'before'
                  ? 'before:pointer-events-none before:absolute before:inset-y-1 before:left-0 before:border-l-2 before:border-primary'
                  : 'after:pointer-events-none after:absolute after:inset-y-1 after:right-0 after:border-r-2 after:border-primary'
                : reorder.edge === 'before'
                  ? 'before:pointer-events-none before:absolute before:inset-x-1 before:top-0 before:border-t-2 before:border-primary'
                  : 'after:pointer-events-none after:absolute after:inset-x-1 after:bottom-0 after:border-b-2 after:border-primary'),

            active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {!pinnedTile && hasChildren && onToggleChildren && (
            <button
              type="button"
              className="studio-browser-tab-twist focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-expanded={!childrenCollapsed}
              aria-label={
                childrenCollapsed
                  ? uiText('Expand nested tabs under {value0}', { value0: title })
                  : uiText('Collapse nested tabs under {value0}', { value0: title })
              }
              onClick={(event) => {
                event.stopPropagation()
                onToggleChildren()
              }}
            >
              {childrenCollapsed ? (
                <ChevronRight size={11} aria-hidden="true" />
              ) : (
                <ChevronDown size={11} aria-hidden="true" />
              )}
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            data-browser-tab-select
            aria-keyshortcuts={
              reorder ? 'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight' : undefined
            }
            onKeyDown={(event) => {
              if (
                !reorder ||
                !event.altKey ||
                event.ctrlKey ||
                event.metaKey ||
                !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)
              )
                return
              event.preventDefault()
              reorder.onMove(
                event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? 'previous' : 'next',
              )
            }}
            aria-current={active ? 'page' : undefined}
            aria-label={`${title} ${tab.kind === 'web' ? 'Local' : 'Remote'} · ${computer} · ${profile}${projectName ? ` · ${projectName}` : ''}${tab.detached ? ' · Open in detached window' : ''}`}
            onClick={onSelect}
            title={`${title}\n${tab.url}\n${computer} · ${profile}${tab.detached ? '\nOpen in detached window' : ''}${studioId ? `\nStudio ID: ${studioId}` : ''}${tab.snoozedUntil && category === 'snoozed' ? `\nWakes ${new Date(tab.snoozedUntil).toLocaleString()}` : ''}`}
            className="studio-browser-tab-select min-w-0 text-left text-xs"
          >
            {layout ? (
              <WorkspaceRowContent
                layout={layout}
                values={{
                  icon: { content: source },
                  title: { text: title, icon: tab.pinned && <Pin size={12} aria-label="Pinned" /> },
                  status: statusValue,
                  site: site ? { text: site } : undefined,
                  url: { text: tab.url, icon: tab.url && <Link size={12} className="shrink-0" /> },
                  project: { text: projectName },
                  profile: {
                    text: profile,
                    icon: emoji ? (
                      <span
                        className="shrink-0 text-micro leading-none opacity-80"
                        aria-hidden="true"
                      >
                        {emoji}
                      </span>
                    ) : (
                      <CircleUser size={12} className="shrink-0" aria-hidden="true" />
                    ),
                  },
                  computer:
                    tab.kind === 'remote'
                      ? {
                          text: computer,
                          icon: <RuntimeIcon icon={ownerIcon} className="size-3 shrink-0" />,
                        }
                      : undefined,
                  thread:
                    linkedThreadTitle !== undefined
                      ? {
                          text: linkedThreadTitle,
                          icon: <MessagesSquare size={12} className="shrink-0" />,
                        }
                      : undefined,
                }}
              />
            ) : (
              source
            )}
            {pinnedTile && (
              <>
                <span className="studio-browser-tab-title min-w-0 truncate">{title}</span>
                {live && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="studio-row-live" aria-label={live} />
                    </TooltipTrigger>
                    <TooltipContent>{live}</TooltipContent>
                  </Tooltip>
                )}
              </>
            )}
            {!pinnedTile && !layout && (
              <>
                <span
                  className={cn(
                    'studio-browser-tab-title inline-flex min-w-0 items-center gap-1',
                    density === 'comfortable' ? 'line-clamp-2' : 'truncate',
                  )}
                >
                  {tab.pinned && pinnedRow && (
                    <Pin size={11} aria-label="Pinned" className="shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 truncate">{title}</span>
                  {hasChildren && childrenCollapsed && childCount > 0 && (
                    <span
                      aria-label={uiText('{value0} nested tabs', { value0: childCount })}
                      className="shrink-0 rounded bg-surface-l3 px-1 py-px text-glyph font-medium tabular-nums text-ink-tertiary"
                    >
                      +{childCount}
                    </span>
                  )}
                </span>
                {density !== 'minimal' && identity}
                {workspaceType && live && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="studio-row-live" aria-label={live} />
                    </TooltipTrigger>
                    <TooltipContent>{live}</TooltipContent>
                  </Tooltip>
                )}
              </>
            )}
          </button>
          {tab.detached && (
            <ExternalLink
              size={10}
              aria-hidden
              className="pointer-events-none absolute bottom-1 right-1 text-muted-foreground"
            />
          )}
          <BrowserTabActivity
            state={state}
            title={title}
            pinned={pinnedTile || (!!tab.pinned && !!workspaceType)}
            onMute={onMute}
          />
          {memoryBadge && !pinnedTile && !workspaceType && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  className={cn(
                    'shrink-0 rounded px-1 py-px font-mono text-glyph tabular-nums',
                    memoryBadge.level === 'high'
                      ? 'bg-status-error/15 text-status-error'
                      : memoryBadge.level === 'warn'
                        ? 'bg-status-warning/15 text-status-warning'
                        : 'bg-surface-l3 text-ink-tertiary',
                  )}
                >
                  {memoryBadge.label}
                </span>
              </TooltipTrigger>
              <TooltipContent>{`Renderer memory: ${memoryBadge.label}`}</TooltipContent>
            </Tooltip>
          )}
          {!tab.pinned && !pinnedTile && (
            <div className="studio-browser-tab-actions shrink-0 items-center gap-0.5 rounded opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100">
              {category === 'active' && (
                <IconButton
                  type="button"
                  label={`Settle tab ${title}`}
                  title={settleHint}
                  className="size-6"
                  disabled={busy}
                  onClick={onSettle}
                >
                  <Check size={12} />
                </IconButton>
              )}
              <IconButton
                type="button"
                label={`Close tab ${title}`}
                className="studio-browser-tab-close size-6"
                disabled={busy}
                onClick={onClose}
              >
                <X size={12} />
              </IconButton>
            </div>
          )}
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Content className="studio-menu-surface studio-row-menu studio-browser-tab-menu z-50 max-h-[var(--available-height)] min-w-48 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1">
        <ContextMenu.Label className="max-w-64 truncate px-2 py-1.5 text-xs text-muted-foreground">
          {title}
        </ContextMenu.Label>
        <ContextMenu.Label
          className="max-w-64 truncate px-2 pb-1.5 text-micro text-muted-foreground"
          title={`${computer} · ${profile}`}
        >
          {computer} · {profile}
        </ContextMenu.Label>
        {studioId && (
          <>
            <ContextMenu.Label className="max-w-64 truncate px-2 pb-1.5 text-micro text-muted-foreground">
              {studioId}
            </ContextMenu.Label>
            <ContextMenu.Item
              className={menuItem}
              onSelect={() =>
                void copyTextToClipboard(studioId).catch((cause: unknown) => onError(String(cause)))
              }
            >
              <Copy size={13} />
              Copy Studio ID (for agents)
            </ContextMenu.Item>
          </>
        )}
        <ContextMenu.Item className={menuItem} disabled={busy} onSelect={onPin}>
          {tab.pinned ? <PinOff size={13} /> : <Pin size={13} />}
          {tab.pinned ? 'Unpin tab' : 'Pin tab'}
        </ContextMenu.Item>
        {onMute && (
          <ContextMenu.Item className={menuItem} disabled={busy} onSelect={onMute}>
            {state?.muted ? <Volume2 size={13} /> : <VolumeX size={13} />}
            {state?.muted ? 'Unmute tab' : 'Mute tab'}
          </ContextMenu.Item>
        )}
        {onDuplicate && (
          <ContextMenu.Item className={menuItem} disabled={busy} onSelect={onDuplicate}>
            <CopyPlus size={13} />
            Duplicate tab
          </ContextMenu.Item>
        )}
        {canNest &&
          (onNewNestedTab ||
            (onNestUnder && nestTargets?.length) ||
            (tab.parentTabId && onUnnest)) && (
            <>
              <ContextMenu.Separator className="my-1 h-px bg-border" />
              {onNewNestedTab && (
                <ContextMenu.Item className={menuItem} disabled={busy} onSelect={onNewNestedTab}>
                  <CornerDownRight size={13} />
                  {uiText('New nested tab')}
                </ContextMenu.Item>
              )}
              {onNestUnder && !!nestTargets?.length && (
                <ContextMenu.Sub>
                  <ContextMenu.SubTrigger className={menuItem} disabled={busy}>
                    <CornerDownRight size={13} />
                    {uiText('Nest under tab')}
                    <ArrowUpRight size={13} className="ml-auto" />
                  </ContextMenu.SubTrigger>
                  <ContextMenu.SubContent className="studio-menu-surface studio-row-menu studio-browser-tab-menu z-50 max-h-[var(--available-height)] min-w-44 max-w-64 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1">
                    {nestTargets.map((target) => (
                      <ContextMenu.Item
                        key={target.id}
                        className={menuItem}
                        disabled={busy}
                        onSelect={() => onNestUnder(target.id)}
                      >
                        <span className="min-w-0 flex-1 truncate">{target.title}</span>
                      </ContextMenu.Item>
                    ))}
                  </ContextMenu.SubContent>
                </ContextMenu.Sub>
              )}
              {tab.parentTabId && onUnnest && (
                <ContextMenu.Item className={menuItem} disabled={busy} onSelect={onUnnest}>
                  <ArrowUpLeft size={13} />
                  {uiText('Move to top level')}
                </ContextMenu.Item>
              )}
            </>
          )}
        {canGroup && (onAssignGroup || onManageGroups || (tab.groupName && onUngroupTab)) && (
          <>
            <ContextMenu.Separator className="my-1 h-px bg-border" />
            <ContextMenu.Sub>
              <ContextMenu.SubTrigger className={menuItem} disabled={busy}>
                <Layers size={13} />
                {uiText('Tab group')}
                <ArrowUpRight size={13} className="ml-auto" />
              </ContextMenu.SubTrigger>
              <ContextMenu.SubContent className="studio-menu-surface studio-row-menu studio-browser-tab-menu z-50 max-h-[var(--available-height)] min-w-44 max-w-64 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1">
                {onAssignGroup &&
                  existingGroups?.map((group) => (
                    <ContextMenu.Item
                      key={group.name}
                      className={menuItem}
                      disabled={busy}
                      onSelect={() => onAssignGroup(group.name, group.color)}
                    >
                      <span
                        className={cn('size-2 shrink-0 rounded-full', groupColors[group.color])}
                      />
                      <span className="min-w-0 flex-1 truncate">{group.name}</span>
                      {tab.groupName === group.name && <Check size={12} className="shrink-0" />}
                    </ContextMenu.Item>
                  ))}
                {!!existingGroups?.length && onManageGroups && (
                  <ContextMenu.Separator className="my-1 h-px bg-border" />
                )}
                {onManageGroups && (
                  <ContextMenu.Item className={menuItem} disabled={busy} onSelect={onManageGroups}>
                    <Layers size={13} />
                    {uiText('Organize tab groups…')}
                  </ContextMenu.Item>
                )}
                {tab.groupName && onUngroupTab && (
                  <ContextMenu.Item className={menuItem} disabled={busy} onSelect={onUngroupTab}>
                    <Unlink2 size={13} />
                    {uiText('Remove from group')}
                  </ContextMenu.Item>
                )}
              </ContextMenu.SubContent>
            </ContextMenu.Sub>
          </>
        )}
        {tab.pinned && (
          <>
            {onHome && (
              <ContextMenu.Item className={menuItem} disabled={busy} onSelect={onHome}>
                <Home size={13} /> Return to home
              </ContextMenu.Item>
            )}
            {onEditHome && (
              <ContextMenu.Item className={menuItem} disabled={busy} onSelect={onEditHome}>
                <Pencil size={13} /> Edit home URL
              </ContextMenu.Item>
            )}
          </>
        )}
        {onKeepAwake && (
          <ContextMenu.CheckboxItem
            className={menuItem}
            checked={keepsAwake}
            disabled={busy}
            onCheckedChange={onKeepAwake}
          >
            Keep awake
          </ContextMenu.CheckboxItem>
        )}
        {category !== 'active' && (
          <ContextMenu.Item className={menuItem} disabled={busy} onSelect={onSelect}>
            <Undo2 size={13} />
            {category === 'snoozed' ? uiText('Unsnooze') : uiText('Reopen')}
          </ContextMenu.Item>
        )}
        <ContextMenu.Item
          className={menuItem}
          title={settleHint}
          disabled={busy || tab.pinned || category === 'settled'}
          onSelect={onSettle}
        >
          <Check size={13} />
          Settle tab
        </ContextMenu.Item>
        <ContextMenu.Item className={menuItem} disabled={busy || tab.pinned} onSelect={onSnooze}>
          <AlarmClock size={13} />
          Snooze until tomorrow
        </ContextMenu.Item>
        {onCustomSnooze && (
          <ContextMenu.Item
            className={menuItem}
            disabled={busy || tab.pinned}
            onSelect={onCustomSnooze}
          >
            <AlarmClock size={13} />
            Choose date and time…
          </ContextMenu.Item>
        )}
        {onMove && (
          <>
            <ContextMenu.Separator className="my-1 h-px bg-border" />
            <ContextMenu.Item className={menuItem} disabled={busy} onSelect={() => onMove()}>
              <ExternalLink size={13} />
              {tab.pinned ? 'Detach to new window' : 'Move to new window'}
            </ContextMenu.Item>
            {tab.pinned && (
              <ContextMenu.Item
                className={menuItem}
                disabled={busy}
                onSelect={() => onMove(undefined, true)}
              >
                <ExternalLink size={13} />
                Detach without sidebars
              </ContextMenu.Item>
            )}
            {windows.length > 0 && (
              <ContextMenu.Sub>
                <ContextMenu.SubTrigger className={menuItem}>
                  Move to another window
                  <ArrowUpRight size={13} className="ml-auto" />
                </ContextMenu.SubTrigger>
                <ContextMenu.SubContent className="studio-menu-surface studio-row-menu studio-browser-tab-menu z-50 max-h-[var(--available-height)] min-w-44 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1">
                  {windows.map((window) => (
                    <ContextMenu.Item
                      key={window.id}
                      className={menuItem}
                      disabled={busy}
                      onSelect={() => onMove(window.id)}
                    >
                      {window.title}
                    </ContextMenu.Item>
                  ))}
                </ContextMenu.SubContent>
              </ContextMenu.Sub>
            )}
          </>
        )}
        <ContextMenu.Separator className="my-1 h-px bg-border" />
        {onReopenClosed && (
          <ContextMenu.Item className={menuItem} disabled={busy} onSelect={onReopenClosed}>
            <Undo2 size={13} />
            Reopen closed tab
          </ContextMenu.Item>
        )}
        {onCloseOthers && (
          <ContextMenu.Item className={menuItem} disabled={busy} onSelect={onCloseOthers}>
            <X size={13} />
            Close other tabs
          </ContextMenu.Item>
        )}
        {onCloseToRight && (
          <ContextMenu.Item className={menuItem} disabled={busy} onSelect={onCloseToRight}>
            <X size={13} />
            Close tabs to the right
          </ContextMenu.Item>
        )}
        {hasChildren && onCloseWithChildren && (
          <ContextMenu.Item
            className={menuItem}
            disabled={busy || tab.pinned}
            onSelect={onCloseWithChildren}
          >
            <X size={13} />
            {uiText('Close with nested tabs ({value0})', { value0: childCount + 1 })}
          </ContextMenu.Item>
        )}
        <ContextMenu.Item className={menuItem} disabled={busy || tab.pinned} onSelect={onClose}>
          <X size={13} />
          Close tab
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu.Root>
  )
}
