import { useCallback, useEffect, useState, type ReactElement, type ReactNode } from 'react'
import {
  artifactListSchema,
  botInvocationParent,
  invokedBotId,
  botProjectThread,
  sideThreadAttentionTarget,
  spawnedThreadWatch,
  taskSubagents,
  type Task,
} from '@dovo/protocol'
import {
  sameWorkspaceFields,
  useWorkspaceSelector,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { startLiveRefresh } from './live-refresh'
import { taskPullLinks } from './task-pull-links'
import { useThreadChildren } from './use-thread-children'
import * as sideThreadsPanel from '../chat/thread/side-threads-panel'
import { PanelRightOpen, PanelRightClose } from 'lucide-react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button, Disclosure, Tooltip, TooltipContent, TooltipTrigger, cn } from '@dovo/studio-ui'
import type { TaskSurface } from './task-header'
import { CompletionWatches } from './completion-watches'
import {
  ThreadToolActionItems,
  ThreadToolsPopover,
  ThreadToolsSection,
  ToolsPaneToggle,
  threadToolItemClass,
} from './thread-tools-menu'
import {
  hasActiveThreadState,
  threadToolActions,
  type ThreadWorkspaceActions,
} from './thread-workspace-actions'
import {
  RightPaneTabIcon,
  threadTools,
  toolCatalogue,
  toolGroupLabels,
  toolMenuLabel,
  type ToolGroupId,
  type ToolId,
} from './tool-icons'

const noActions: ThreadWorkspaceActions = {}

const sideAttentionTargetHook =
  'useSideThreadAttentionTarget' in sideThreadsPanel &&
  typeof sideThreadsPanel.useSideThreadAttentionTarget === 'function'
    ? sideThreadsPanel.useSideThreadAttentionTarget
    : undefined

function useSideThreadAttentionKind(taskId: string) {
  if (sideAttentionTargetHook) return sideAttentionTargetHook(taskId).kind
  const attention = sideThreadsPanel.useSideThreadAttention()
  return sideThreadAttentionTarget(attention, taskId, attention.peers)?.kind
}

/** Icon-only navigation needs tooltips. The picker menu shows text labels, so it skips them. */
function OptionalTooltip({
  label,
  enabled,
  children,
}: {
  label: string
  enabled: boolean
  children: ReactElement
}) {
  if (!enabled) return children
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="left" sideOffset={10}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

function ToolsGroup({
  picker,
  label,
  children,
}: {
  picker: boolean
  label: string
  children: ReactNode
}) {
  if (picker) return <ThreadToolsSection label={label}>{children}</ThreadToolsSection>
  return (
    <div className="studio-tools-group" role="group" aria-label={label}>
      {children}
    </div>
  )
}

const artifactPresenceCache = new Map<string, { present: boolean; checkedAt: number }>()
const ARTIFACT_CACHE_TTL_MS = 30_000
const ARTIFACT_CACHE_LIMIT = 128

function readArtifactPresence(key: string): boolean | undefined {
  const cached = artifactPresenceCache.get(key)
  if (!cached) return undefined
  if (Date.now() - cached.checkedAt > ARTIFACT_CACHE_TTL_MS) {
    artifactPresenceCache.delete(key)
    return undefined
  }
  return cached.present
}

function rememberArtifactPresence(key: string, present: boolean) {
  artifactPresenceCache.delete(key)
  artifactPresenceCache.set(key, { present, checkedAt: Date.now() })
  if (artifactPresenceCache.size > ARTIFACT_CACHE_LIMIT) {
    const oldest = artifactPresenceCache.keys().next().value
    if (oldest !== undefined) artifactPresenceCache.delete(oldest)
  }
}

const toolGroupIds = Object.keys(toolGroupLabels) as ToolGroupId[]
const noTabs: readonly ToolId[] = []

export function TaskTools({
  task,
  picker = false,
  surface,
  onSelect,
  hasDiff,
  hasLinkedPulls = taskPullLinks(task).length > 0,
  toolsExpanded = surface !== 'chat' && surface !== 'terminal',
  openTabs = noTabs,
  toolsShortcut,
  onTools,
  bottomTerminalOpen = false,
  terminalDockedRight = false,
  onBottomTerminal,
  artifactsEnabled = false,
  briefsSupported = false,
  sessionDesktopsSupported = false,
  workspaceActions = noActions,
}: {
  task: Task
  picker?: boolean
  surface: TaskSurface
  onSelect: (surface: TaskSurface) => void
  hasDiff: boolean
  hasLinkedPulls?: boolean
  toolsExpanded?: boolean
  /** Tools that already have a tab in the right pane. */
  openTabs?: readonly ToolId[]
  /** The keys that hide or show the pane. Absent when the shortcut is unassigned. */
  toolsShortcut?: string
  onTools?: () => void
  bottomTerminalOpen?: boolean
  terminalDockedRight?: boolean
  onBottomTerminal?: () => void
  artifactsEnabled?: boolean
  briefsSupported?: boolean
  sessionDesktopsSupported?: boolean
  /** Shown only in the picker, beside the pane tools. */
  workspaceActions?: ThreadWorkspaceActions
}) {
  const uiText = useInterfaceText()
  const [open, setOpen] = useState(false)
  const selectToolsState = useCallback(
    (value: WorkspaceContextValue) => {
      const tasks = value.workspace.tasks
      const runtimeId = value.snapshot?.runtimeId
      const agentCount = taskSubagents(task, tasks).length
      const hasAgents =
        agentCount > 0 ||
        !!task.threadWatches?.some((watch) => spawnedThreadWatch(task, watch)) ||
        tasks.some((child) => {
          const call = botInvocationParent(child, runtimeId)
          return (
            (call?.subthread && call.threadId === task.id) ||
            (!!task.bot && invokedBotId(child, runtimeId) === task.id) ||
            child.delegation?.parentTaskId === task.id ||
            (child.spawnParent?.threadId === task.id &&
              !child.spawnParent.steering &&
              !botProjectThread(!!task.bot, child.repositoryId) &&
              [value.activeRuntimeId, runtimeId].includes(child.spawnParent.runtimeId))
          )
        })
      return {
        activeRuntimeId: value.activeRuntimeId,
        request: value.request,
        connected: value.connected,
        agentCount,
        runningAgentCount: taskSubagents(task, tasks, true).length,
        hasAgents,
      }
    },
    [task],
  )
  const { activeRuntimeId, request, connected, agentCount, runningAgentCount, hasAgents } =
    useWorkspaceSelector(selectToolsState, sameWorkspaceFields)
  const childThreads = useThreadChildren(task.id)
  const linkedPullCount = taskPullLinks(task).length
  const sideChatCount = (task.sideChats?.length ?? 0) + childThreads.length
  const sideAttention = useSideThreadAttentionKind(task.id)
  const artifactKey = JSON.stringify([activeRuntimeId, task.id])
  const knownArtifactCount = task.artifactCount
  const cachedPresence = readArtifactPresence(artifactKey)
  const [artifacts, setArtifacts] = useState<{ key: string; present: boolean } | undefined>(() =>
    knownArtifactCount !== undefined
      ? { key: artifactKey, present: knownArtifactCount > 0 }
      : cachedPresence !== undefined
        ? { key: artifactKey, present: cachedPresence }
        : undefined,
  )
  useEffect(() => {
    if (!artifactsEnabled) return
    if (knownArtifactCount !== undefined) {
      const present = knownArtifactCount > 0
      rememberArtifactPresence(artifactKey, present)
      setArtifacts((prev) =>
        prev?.key === artifactKey && prev.present === present
          ? prev
          : { key: artifactKey, present },
      )
      return
    }
    if (!connected) return
    const cached = readArtifactPresence(artifactKey)
    if (cached !== undefined) {
      setArtifacts((prev) =>
        prev?.key === artifactKey && prev.present === cached
          ? prev
          : { key: artifactKey, present: cached },
      )
    }
    let active = true
    // Read the saved library, including artifacts outside the loaded conversation page.
    const stop = startLiveRefresh(
      async () => {
        const result = await request('/api/artifacts/list', { taskId: task.id }, artifactListSchema)
        const present = result.artifacts.length > 0 || !!result.links?.length
        rememberArtifactPresence(artifactKey, present)
        if (active) setArtifacts({ key: artifactKey, present })
      },
      document,
      (cause) => {
        if (!active) return
        console.warn('Could not check thread artifacts', cause)
        // Keep the library accessible when discovery fails; its panel displays the read error.
        setArtifacts((previous) =>
          previous?.key === artifactKey ? previous : { key: artifactKey, present: true },
        )
      },
    )
    return () => {
      active = false
      stop()
    }
  }, [artifactKey, knownArtifactCount, task.id, task.status, artifactsEnabled, connected, request])
  const hasArtifacts = artifactsEnabled && artifacts?.key === artifactKey && artifacts.present
  const terminalActive = terminalDockedRight ? surface === 'terminal' : bottomTerminalOpen
  const terminalLabel = terminalDockedRight
    ? terminalActive
      ? 'Hide right terminal'
      : 'Show right terminal'
    : terminalActive
      ? 'Hide bottom terminal'
      : 'Show bottom terminal'
  const actions = picker ? threadToolActions(workspaceActions, uiText) : []
  const tools = threadTools({
    bot: !!task.bot,
    hasDiff,
    hasLinkedPulls,
    hasArtifacts,
    hasAgents,
    briefsSupported,
    sessionDesktopsSupported,
  })
  const counts: Partial<Record<ToolId, number>> = {
    agents: agentCount,
    'side-chats': sideChatCount,
    changes: task.files?.length ?? 0,
    'linked-pulls': linkedPullCount,
  }
  // The icon rail always shows every tool. The menu keeps panels without content out of the way.
  const isTucked = (id: ToolId) =>
    picker &&
    surface !== id &&
    (id === 'brief' || id === 'devices' || (id === 'projects' && !task.linkedCheckouts?.length))
  const sections = toolGroupIds.map((group) => ({
    label: uiText(toolGroupLabels[group]),
    tools: tools.filter((id) => toolCatalogue[id].group === group && !isTucked(id)),
    actions: actions.filter((action) => action.group === group && action.id !== 'compare'),
  }))
  const tuckedTools = tools.filter(isTucked)
  const tuckedActions = actions.filter(({ id }) => id === 'compare')
  const tuckedCount = tuckedTools.length + tuckedActions.length
  const sideAttentionLabel =
    sideAttention && uiText(sideAttention === 'approval' ? 'Approval required' : 'Needs input')
  const renderTool = (id: ToolId) => {
    const label = id === 'side-chats' && task.bot ? 'Side threads' : toolMenuLabel(id)
    const name = id === 'terminal' ? terminalLabel : label
    const count = counts[id] ?? 0
    const running = id === 'agents' ? runningAgentCount : 0
    const attention = id === 'side-chats' ? sideAttention : undefined
    const pressed = id === 'terminal' ? terminalActive : surface === id
    const hasOpenTab = picker && openTabs.includes(id)
    return (
      <OptionalTooltip
        key={id}
        enabled={!picker}
        label={id !== 'terminal' && count > 0 ? `${label} (${count})` : name}
      >
        <Button
          variant="ghost"
          size="icon"
          aria-label={name}
          aria-description={
            [
              running > 0 && uiText('{value0} running', { value0: running }),
              count > 0 && `${count} ${label.toLowerCase()}`,
              attention && sideAttentionLabel,
              hasOpenTab && uiText('Open'),
            ]
              .filter(Boolean)
              .join(' · ') || undefined
          }
          aria-pressed={pressed}
          className={cn(
            picker ? threadToolItemClass : 'studio-navigation-item',
            pressed && 'is-active',
          )}
          onClick={() => {
            if (picker) setOpen(false)
            if (id === 'terminal' && onBottomTerminal) onBottomTerminal()
            else onSelect(id)
          }}
        >
          <RightPaneTabIcon tab={id} size={18} strokeWidth={1.7} />
          <span
            className={picker ? 'min-w-0 flex-1 truncate text-left' : 'studio-navigation-label'}
          >
            {label}
          </span>
          {picker && running > 0 && (
            <span
              data-tool-running
              aria-hidden="true"
              className="shrink-0 text-micro tabular-nums text-status-success"
            >
              {uiText('{value0} running', { value0: running })}
            </span>
          )}
          {hasOpenTab && (
            <span
              data-tool-open
              aria-hidden="true"
              className="shrink-0 text-micro text-muted-foreground"
            >
              {uiText('Open')}
            </span>
          )}
          {(count > 0 || attention) && (
            <span
              data-tool-count
              data-attention={attention}
              aria-hidden="true"
              className={cn(
                'pointer-events-none tabular-nums',
                picker
                  ? 'min-w-4 shrink-0 rounded px-1 text-center text-micro'
                  : 'absolute right-0.5 top-0.5 min-w-3 rounded px-0.5 text-center text-glyph leading-3',
                attention
                  ? 'bg-status-warning/15 text-status-warning'
                  : cn('text-muted-foreground', !picker && 'bg-background'),
              )}
            >
              {count > 99 ? '99+' : count || '•'}
            </span>
          )}
        </Button>
      </OptionalTooltip>
    )
  }
  const toggleTools = () => {
    if (picker) setOpen(false)
    if (onTools) onTools()
    else onSelect(toolsExpanded ? 'chat' : 'files')
  }
  const navigation = (
    <nav
      className={picker ? 'flex flex-col gap-1' : 'studio-navigation studio-tools-navigation'}
      aria-label="Thread tools"
    >
      <div data-tools-pane-control className={picker ? undefined : 'mb-3 shrink-0'}>
        {picker ? (
          <ToolsPaneToggle
            expanded={toolsExpanded}
            shortcut={toolsShortcut}
            onToggle={toggleTools}
          />
        ) : (
          <OptionalTooltip label={toolsExpanded ? 'Hide tools pane' : 'Show tools pane'} enabled>
            <Button
              variant="ghost"
              size="icon"
              aria-label={toolsExpanded ? 'Hide tools pane' : 'Show tools pane'}
              aria-pressed={toolsExpanded}
              className="studio-navigation-item"
              onClick={toggleTools}
            >
              {toolsExpanded ? (
                <PanelRightClose size={17} strokeWidth={1.7} />
              ) : (
                <PanelRightOpen size={17} strokeWidth={1.7} />
              )}
            </Button>
          </OptionalTooltip>
        )}
      </div>
      {sections
        .filter(({ tools, actions }) => tools.length > 0 || actions.length > 0)
        .map(({ label, tools, actions }) => (
          <ToolsGroup picker={picker} label={label} key={label}>
            {tools.map(renderTool)}
            <ThreadToolActionItems actions={actions} onRun={() => setOpen(false)} />
          </ToolsGroup>
        ))}
      {tuckedCount > 0 && (
        <Disclosure
          className="border-t border-border/70 px-2 pt-1"
          title={uiText('More panels ({count})', { count: tuckedCount })}
        >
          <div className="-mx-2 flex flex-col gap-0.5">
            {tuckedTools.map(renderTool)}
            <ThreadToolActionItems actions={tuckedActions} onRun={() => setOpen(false)} />
          </div>
        </Disclosure>
      )}
      {picker && !!workspaceActions.activeWatches?.length && (
        <CompletionWatches
          watches={workspaceActions.activeWatches}
          onCancel={workspaceActions.onCancelWatch}
          className="border-t border-border/70 px-2 pt-1.5"
        />
      )}
    </nav>
  )
  if (!picker) return navigation
  return (
    <ThreadToolsPopover
      label={uiText('Thread tools')}
      active={hasActiveThreadState(workspaceActions)}
      attention={sideAttentionLabel}
      open={open}
      onOpenChange={setOpen}
    >
      {navigation}
    </ThreadToolsPopover>
  )
}
