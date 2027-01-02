import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { memo, useCallback, useEffect, useMemo, useRef, useId, type ReactNode } from 'react'
import {
  Activity,
  AlarmClock,
  Check,
  GitBranch,
  FolderOpen,
  Network,
  Pin,
  SquareTerminal,
} from 'lucide-react'
import type { Task } from '@dovo/studio-core'
import {
  cn,
  ProjectIcon,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  WorkspaceRowContent,
} from '@dovo/studio-ui'
import { useWorkspaceRowLayout } from '@dovo/studio-core/preferences'
import { RuntimeIcon } from '@dovo/studio-ui/runtime-icon'
import { activeNestedSubagents, type Repository, type RuntimeSnapshot } from '@dovo/protocol'
import type { BrowserTabTarget } from '../browser/browser-pane'
import { TaskContextMenu } from '../detail/task-context-menu'
import { ActiveNestedSubagents } from '../list/active-nested-subagents'
import { TaskRow } from '../list/task-row'
import type { TaskOwner } from '../list/task-collection'
import type { NestedThread } from '../list/thread-tree'
import type { BrowserTab } from '../browser/shared-browser-tabs'
import {
  useWorkspaceResourceActions,
  type WorkspaceResourceMenuProps,
} from './workspace-resource-menu'
import { TerminalContextMenu, type TerminalContextActions } from '../terminal/terminal-context-menu'
import type { TerminalStatusTone } from '../terminal/terminal-status'
import { WorkspaceTypeBadge } from './workspace-type-badge'

export type WorkspaceRowStatus = 'active' | 'snoozed' | 'settled'
type RowShell = {
  title: string
  selected: boolean
  disabled: boolean
  status: WorkspaceRowStatus
  onSelect: () => void
  /** The item's direct Pin / Settle / Snooze actions. */
  actions: WorkspaceResourceMenuProps
}

function LifecycleMark({ status }: { status: WorkspaceRowStatus }) {
  if (status === 'settled')
    return <Check className="size-3.5 shrink-0 text-muted-foreground" aria-label="Settled" />
  if (status === 'snoozed')
    return <AlarmClock className="size-3.5 shrink-0 text-muted-foreground" aria-label="Snoozed" />
  return null
}
/** Every kind shares one outer row so the mixed list keeps one rhythm and one actions slot. */
function RowFrame({
  kind,
  title,
  selected,
  children,
  below,
  actions,
  compact = false,
  pinnedPage = false,
  contextMenu,
}: {
  kind: 'Thread' | 'Page' | 'Terminal'
  title: string
  selected: boolean
  children: ReactNode
  below?: ReactNode
  actions: WorkspaceResourceMenuProps
  compact?: boolean
  pinnedPage?: boolean
  contextMenu?: (row: ReactNode, lifecycle: ReactNode) => ReactNode
}) {
  const menus = useWorkspaceResourceActions(actions)
  const primary = (
    <div
      data-compact={compact || undefined}
      data-highlighted={selected || undefined}
      className={cn(
        'studio-workspace-row group/workspace relative min-w-0',
        !pinnedPage &&
          !below &&
          'mb-[2px] [@media(hover:none)]:[&_.studio-thread-row-two-line_.studio-thread-card-title]:pr-20',
        !pinnedPage &&
          !!below &&
          '[@media(hover:none)]:[&_.studio-thread-row-two-line_.studio-thread-card-title]:pr-20',
      )}
    >
      <div
        className={cn(
          'relative min-w-0',
          compact && '[@media(hover:none)]:[&_.studio-thread-card-title]:pr-16',
        )}
      >
        {children}
      </div>
      {kind !== 'Page' && (
        <div
          data-workspace-actions
          className={cn(
            'absolute pointer-events-none opacity-0 transition-opacity group-hover/workspace:pointer-events-auto group-hover/workspace:opacity-100 group-has-[:focus-visible]/workspace:pointer-events-auto group-has-[:focus-visible]/workspace:opacity-100 has-[[data-open]]:pointer-events-auto has-[[data-open]]:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100',
            'right-2 top-0.5 [[data-compact]_&]:top-1.5',
          )}
        >
          {menus.inline}
        </div>
      )}
    </div>
  )
  return (
    <>
      <div
        role="group"
        aria-label={`${kind}: ${title}`}
        data-workspace-kind={kind.toLowerCase()}
        data-workspace-pinned={actions.pinned ? 'true' : undefined}
        data-compact={compact || undefined}
        data-pinned-page={pinnedPage || undefined}
        data-highlighted={selected || undefined}
        className="min-w-0"
      >
        {contextMenu ? contextMenu(primary, menus.context) : primary}
        {below}
      </div>
      {menus.dialog}
    </>
  )
}

/** Unified groups settled terminals under Later. The Terminals view has only Settled. */
export function useTerminalSettleHint(inUnified: boolean) {
  const uiText = useInterfaceText()
  return inUnified
    ? uiText('Moves to Later. Running commands keep running.')
    : uiText('Moves to Settled. Running commands keep running.')
}

/**
 * The thread list's own row, with its existing project, status and terminal identity.
 */
export type WorkspaceThreadCommands = {
  open: (key: string) => void
  pin: (key: string) => void
  settle: (key: string) => void
  snooze: (key: string, until: string | null) => void
  create: (key: string, templateId?: string) => void
  filter: (key: string) => void
  deselect: () => void
  error: (message: string) => void
}

export const WorkspaceThreadRow = memo(function WorkspaceThreadRow({
  rowKey,
  commands,
  task,
  owner,
  needsInput,
  terminals,
  title,
  selected,
  disabled,
  pinned,
  showPinBadge = false,
  settled,
  snoozedUntil,
  actionDisabled,
  settleDisabled,
  thread,
  selectedThreadKey,
  density = 'compact',
  hideProject = false,
  showComputer = true,
}: {
  rowKey: string
  density?: 'minimal' | 'compact' | 'comfortable'
  hideProject?: boolean
  showComputer?: boolean
  commands: WorkspaceThreadCommands
  title: string
  selected: boolean
  disabled: boolean
  pinned: boolean
  showPinBadge?: boolean
  settled: boolean
  snoozedUntil?: string
  actionDisabled: boolean
  settleDisabled?: boolean
  task: Task
  owner: TaskOwner
  needsInput: boolean
  terminals: number
  thread?: NestedThread
  selectedThreadKey?: string
}) {
  const uiText = useInterfaceText()
  const settleHint = settleDisabled
    ? uiText('Available when this run finishes.')
    : uiText('Moves to Later.')
  const onSelect = useCallback(() => commands.open(rowKey), [commands, rowKey])
  const actions = useMemo<WorkspaceResourceMenuProps>(
    () => ({
      title,
      pinned,
      settled,
      snoozedUntil,
      disabled: actionDisabled,
      settleDisabled,
      settleHint,
      onPin: () => commands.pin(rowKey),
      onSettle: () => commands.settle(rowKey),
      onSnooze: (until) => commands.snooze(rowKey, until),
    }),
    [
      commands,
      rowKey,
      title,
      pinned,
      settled,
      snoozedUntil,
      actionDisabled,
      settleDisabled,
      settleHint,
    ],
  )
  const menu = useMemo(
    () => ({
      onCreate: () => commands.create(rowKey),
      onTemplate: (templateId: string) => commands.create(rowKey, templateId),
      onFilter: () => commands.filter(rowKey),
      onDeselect: commands.deselect,
      onError: commands.error,
    }),
    [commands, rowKey],
  )
  const compact = task.archived || !!task.archivedAt
  const hasActiveSubagents = useMemo(
    () => !task.bot && activeNestedSubagents(thread).length > 0,
    [task.bot, thread],
  )
  return (
    <RowFrame
      kind="Thread"
      title={title}
      selected={selected}
      actions={actions}
      compact={compact}
      below={
        hasActiveSubagents ? (
          <ActiveNestedSubagents
            thread={thread}
            selectedKey={selectedThreadKey}
            disabled={disabled}
          />
        ) : undefined
      }
      contextMenu={(row) => (
        <TaskContextMenu
          task={task}
          owner={owner}
          selected={selected}
          busy={disabled || !!actions.disabled}
          onOpen={onSelect}
          {...menu}
        >
          {row}
        </TaskContextMenu>
      )}
    >
      <TaskRow
        workspaceType
        showPinBadge={showPinBadge}
        task={task}
        owner={owner}
        selected={selected}
        onSelect={onSelect}
        needsInput={needsInput}
        terminals={terminals}
        thread={thread}
        editable={false}
        disabled={disabled}
        density={density}
        hideProject={hideProject}
        showComputer={showComputer}
      />
    </RowFrame>
  )
})

/** BrowserPane portals its own row here, keeping every native menu action and dialog. */
export function WorkspacePageRow({
  page,
  title,
  selected,
  disabled,
  actions,
  pinnedPage = false,
  nestDepth = 0,
  hasChildren = false,
  childCount = 0,
  childrenCollapsed = false,
  onToggleChildren,
  registerTabTarget,
}: RowShell & {
  page: BrowserTab
  pinnedPage?: boolean
  nestDepth?: number
  hasChildren?: boolean
  childCount?: number
  childrenCollapsed?: boolean
  onToggleChildren?: () => void
  registerTabTarget: (target: BrowserTabTarget | null, element: HTMLDivElement) => void
}) {
  const key = useId()
  const element = useRef<HTMLDivElement | null>(null)
  const attach = useCallback(
    (node: HTMLDivElement | null) => {
      if (element.current) registerTabTarget(null, element.current)
      element.current = node
    },
    [registerTabTarget],
  )
  useEffect(() => {
    const node = element.current
    if (!node) return
    registerTabTarget(
      {
        key,
        tabId: page.id,
        element: node,
        singleLine: pinnedPage,
        active: selected,
        disabled,
        nestDepth,
        hasChildren,
        childCount,
        childrenCollapsed,
        onToggleChildren,
      },
      node,
    )
    return () => registerTabTarget(null, node)
  }, [
    key,
    page.id,
    pinnedPage,
    selected,
    disabled,
    nestDepth,
    hasChildren,
    childCount,
    childrenCollapsed,
    onToggleChildren,
    registerTabTarget,
  ])
  return (
    <RowFrame
      kind="Page"
      title={title}
      selected={selected}
      actions={actions}
      pinnedPage={pinnedPage}
    >
      <div ref={attach} />
    </RowFrame>
  )
}

/** The thread row structure for a standalone shell. */
export function WorkspaceTerminalRow({
  project,
  repository,
  workspaceType,
  checkout,
  checkoutIsBranch,
  state,
  stateTone = 'muted',
  stateDetail,
  childAttention,
  computer,
  runtimeIcon,
  pinned,
  showPinBadge = false,
  offline,
  title,
  selected,
  disabled,
  status,
  onSelect,
  actions,
  menu,
  density = 'compact',
  hideProject = false,
  showComputer = true,
}: RowShell & {
  menu: TerminalContextActions
  project: string
  repository?: Repository
  workspaceType?: boolean
  checkout: string
  checkoutIsBranch: boolean
  /** Program-reported activity or the shared fallback label. */
  state: string
  stateTone?: TerminalStatusTone
  stateDetail?: string
  childAttention?: string
  computer: string
  runtimeIcon?: RuntimeSnapshot['runtimeIcon']
  pinned: boolean
  showPinBadge?: boolean
  offline: boolean
  density?: 'minimal' | 'compact' | 'comfortable'
  hideProject?: boolean
  showComputer?: boolean
}) {
  const uiText = useInterfaceText()

  const settleHint = useTerminalSettleHint(!!workspaceType)
  const layout = useWorkspaceRowLayout('terminal')
  const minimal = density === 'minimal'
  const comfortable = density === 'comfortable'
  const toneClass = {
    muted: 'text-muted-foreground',
    working: 'text-primary',
    warning: 'text-status-warning',
    success: 'text-status-success',
    error: 'text-destructive',
  }[offline ? 'muted' : stateTone]
  const { activity, exited, dormant } = menu.session
  const minimalChildAttention = minimal && !offline && !!childAttention && stateTone === 'muted'
  /** A running shell with nothing to report needs no visible status text. */
  const quiet =
    !!workspaceType &&
    !offline &&
    !exited &&
    !dormant &&
    stateTone === 'muted' &&
    !minimalChildAttention
  /** Settled and snoozed shells stay quiet. */
  const request =
    offline || status !== 'active'
      ? undefined
      : activity?.state === 'blocked' && activity.kind === 'permission'
        ? 'approval'
        : activity?.state === 'blocked' && activity.kind === 'question'
          ? 'question'
          : childAttention || stateTone === 'warning'
            ? 'input'
            : undefined
  return (
    <RowFrame
      kind="Terminal"
      title={title}
      selected={selected}
      actions={{ ...actions, settleHint }}
      contextMenu={(row, lifecycle) => (
        <TerminalContextMenu
          {...menu}
          selected={selected}
          disabled={disabled || !!actions.disabled}
          onOpen={onSelect}
          lifecycle={lifecycle}
        >
          {row}
        </TerminalContextMenu>
      )}
    >
      <div
        className="studio-thread-row relative w-full min-w-0"
        data-request={request}
        data-highlighted={selected || undefined}
      >
        <button
          type="button"
          disabled={disabled}
          aria-label={layout ? title : undefined}
          data-custom-terminal-row={!!layout || undefined}
          data-density={density}
          aria-current={selected ? 'true' : undefined}
          onClick={onSelect}
          className={cn(
            'studio-thread-card mb-0 flex w-full min-w-0 rounded-xl border border-transparent text-left',
            minimal
              ? 'min-h-[34px] items-center gap-2 px-2.5 py-1'
              : comfortable
                ? 'studio-thread-row-two-line studio-thread-row-comfortable items-start gap-2.5 py-2.5 pl-2.5 pr-2'
                : 'studio-thread-row-two-line items-center gap-2 pl-2.5 pr-2',
          )}
        >
          {layout ? (
            <WorkspaceRowContent
              layout={layout}
              values={{
                title: {
                  text: title,
                  icon: pinned && <Pin aria-label="Pinned" className="size-3 shrink-0" />,
                },
                icon: {
                  content: (
                    <span className="relative inline-flex">
                      {repository ? (
                        <ProjectIcon
                          repository={repository}
                          className="size-6 shrink-0 rounded-[7px] text-xs"
                        />
                      ) : (
                        <SquareTerminal className="size-4 shrink-0 text-muted-foreground/80" />
                      )}
                      {workspaceType && <WorkspaceTypeBadge kind="terminal" />}
                    </span>
                  ),
                },
                status: {
                  content: (
                    <>
                      <LifecycleMark status={status} />
                      <span
                        className={cn(
                          'truncate',
                          toneClass,
                          !offline && state === 'Idle' && 'opacity-65',
                        )}
                      >
                        {offline ? uiText('Offline') : state}
                      </span>
                    </>
                  ),
                },
                project: hideProject ? undefined : { text: project },
                branch: {
                  text: checkout,
                  keepIcon: !checkoutIsBranch,
                  icon: checkoutIsBranch ? (
                    <GitBranch className="size-3 shrink-0" />
                  ) : (
                    <FolderOpen className="size-3 shrink-0" />
                  ),
                },
                computer: showComputer
                  ? {
                      text: computer,
                      icon: <RuntimeIcon icon={runtimeIcon} className="size-3 shrink-0" />,
                    }
                  : undefined,
                directory: {
                  text: menu.session.directory,
                  icon: menu.session.directory && <FolderOpen className="size-3 shrink-0" />,
                },
                activity: stateDetail
                  ? { text: stateDetail, icon: <Activity className="size-3 shrink-0" /> }
                  : undefined,
                children: childAttention
                  ? { text: childAttention, icon: <Network className="size-3 shrink-0" /> }
                  : undefined,
              }}
            />
          ) : (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    className={cn(
                      'studio-thread-project-icon relative inline-flex shrink-0 items-center justify-center',
                      comfortable && 'mt-0.5',
                    )}
                  >
                    {repository && !(workspaceType && minimal) ? (
                      <ProjectIcon
                        repository={repository}
                        className={cn(
                          minimal
                            ? 'size-4 rounded-[5px] text-glyph'
                            : comfortable
                              ? 'size-7 rounded-[8px] text-xs'
                              : 'size-6 rounded-[7px] text-xs',
                          'shrink-0',
                        )}
                      />
                    ) : (
                      <span
                        className={cn(
                          'inline-flex shrink-0 items-center justify-center text-muted-foreground/80',
                          minimal ? 'size-4' : comfortable ? 'size-7' : 'size-6',
                        )}
                        aria-hidden="true"
                      >
                        <SquareTerminal className={minimal ? 'size-3.5' : 'size-4'} />
                      </span>
                    )}
                    {workspaceType && <WorkspaceTypeBadge kind="terminal" />}
                  </span>
                </TooltipTrigger>
                <TooltipContent>{project}</TooltipContent>
              </Tooltip>
              <span
                className={cn(
                  'studio-thread-card-body flex min-w-0 flex-1',
                  minimal ? 'items-center gap-2' : 'flex-col items-stretch',
                  comfortable && 'gap-1',
                )}
              >
                <span
                  className={cn(
                    'studio-thread-card-title flex min-w-0 items-center gap-1.5 text-control font-medium leading-[18px] tracking-[-0.01em] text-foreground',
                    minimal ? 'flex-1' : 'w-full',
                    comfortable && 'items-start text-control leading-[19px]',
                  )}
                >
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span
                        className={cn('min-w-0 flex-1', comfortable ? 'line-clamp-2' : 'truncate')}
                      >
                        {title}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>{title}</TooltipContent>
                  </Tooltip>
                  <LifecycleMark status={status} />
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span
                        data-terminal-status=""
                        data-terminal-status-detail={
                          minimalChildAttention ? childAttention : (stateDetail ?? state)
                        }
                        className={cn(
                          quiet ? 'sr-only' : 'min-w-0 max-w-[56%] shrink-0 truncate font-normal',
                          quiet
                            ? undefined
                            : comfortable
                              ? 'rounded-full bg-secondary/75 px-2 py-0.5 text-micro font-medium leading-tight'
                              : 'text-micro',
                          minimalChildAttention ? 'text-status-warning' : toneClass,
                          !offline && !minimalChildAttention && state === 'Idle' && 'opacity-65',
                        )}
                      >
                        {offline
                          ? uiText('Offline')
                          : minimalChildAttention
                            ? childAttention
                            : state}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      {minimalChildAttention ? childAttention : (stateDetail ?? state)}
                    </TooltipContent>
                  </Tooltip>
                  {quiet && !request && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="studio-row-live" aria-hidden="true" />
                      </TooltipTrigger>
                      <TooltipContent>{state}</TooltipContent>
                    </Tooltip>
                  )}
                  {minimal && showComputer && (
                    <RuntimeIcon
                      icon={runtimeIcon}
                      className="size-3 shrink-0 text-muted-foreground"
                      aria-label={computer}
                    />
                  )}
                </span>
                {!minimal && childAttention && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span
                        className={cn(
                          'truncate text-xs text-status-warning',
                          comfortable && 'rounded-md bg-status-warning/10 px-2 py-0.5 text-micro',
                        )}
                      >
                        {childAttention}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>{childAttention}</TooltipContent>
                  </Tooltip>
                )}
                {!minimal && (
                  <span
                    className={cn(
                      'studio-thread-card-context flex min-w-0 items-center text-xs',
                      comfortable ? 'gap-1.5' : 'gap-1',
                    )}
                  >
                    {!hideProject && project !== checkout && (
                      <>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="studio-thread-checkout-project truncate">
                              {project}
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>{project}</TooltipContent>
                        </Tooltip>
                        <span
                          className="studio-thread-checkout-project opacity-50"
                          aria-hidden="true"
                        >
                          ·
                        </span>
                      </>
                    )}
                    {!checkoutIsBranch && <FolderOpen className="size-3 shrink-0 opacity-65" />}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="min-w-0 flex-1 truncate">{checkout}</span>
                      </TooltipTrigger>
                      <TooltipContent>{checkout}</TooltipContent>
                    </Tooltip>
                    {pinned && (!workspaceType || showPinBadge) && (
                      <Pin aria-label="Pinned" className="size-3 shrink-0" />
                    )}
                    {showComputer && (
                      <RuntimeIcon
                        icon={runtimeIcon}
                        className="size-3 shrink-0 opacity-70"
                        aria-label={computer}
                      />
                    )}
                  </span>
                )}
              </span>
            </>
          )}
        </button>
      </div>
    </RowFrame>
  )
}
