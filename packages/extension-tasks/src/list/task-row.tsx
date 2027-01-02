import { requestLabels, ThreadRowStatus, threadRequest } from './thread-row-status'
import { useWorkspaceRowLayout } from '@dovo/studio-core/preferences'
import { WorkspaceRowContent, type WorkspaceRowValues } from '@dovo/studio-ui'
import { threadInputLabel, useInterfaceText } from '@dovo/studio-core/interface-language'
import { WorkspaceTypeBadge } from '../unified/workspace-type-badge'
import { MiddleTruncate } from './middle-truncate'
import type { NestedThread } from './thread-tree'
import { RuntimeIcon } from '@dovo/studio-ui/runtime-icon'
import {
  DOVO_THREAD_DRAG_MIME,
  builtInAgentDefinition,
  isCaptain,
  prepareRuntimeTask,
  threadChildCount,
  threadInputSummary,
  threadInputText,
  pullStackLabel,
  taskPullStatusFor,
  taskDisplayProject,
  taskBackgroundTerminalCount,
  taskRunningSubagentCount,
} from '@dovo/protocol'
import { taskPullLinks } from '../detail/task-pull-links'
import {
  pullRequestIconTone,
  PullRequestIcon,
  AgentAvatar,
  ProjectIcon,
  useModelLabel,
} from '@dovo/studio-ui'
import { acpHarnessName, resolveTaskAgent, formatDateTime, useStudioHost } from '@dovo/studio-core'
import { directorRowSummary } from '@dovo/studio-core/directors'
import { droppedThread, requestDirectorMove } from '../directors/move-request'
import { TaskLifecycleActions } from '../detail/task-lifecycle-actions'
import { hasUnreadTaskActivity } from '@dovo/protocol'
import { isSnoozed } from './task-priority'
import { taskPresentation } from './task-presentation'
import {
  Bot,
  AlarmClock,
  Compass,
  MessageCircleDashed,
  FolderGit2,
  GitBranch,
  Layers,
  Pin,
  Network,
  SquareTerminal,
  CircleDot,
  Clock,
} from 'lucide-react'
import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { providers, type Task } from '@dovo/studio-core'
import { Button, cn, DropdownMenu, Tooltip, TooltipTrigger, TooltipContent } from '@dovo/studio-ui'
import type { TaskOwner } from './task-collection'
import { useTaskNow } from './task-clock'
function TaskRowView({
  task,
  selected,
  multiSelected = false,
  onSelect,
  owner,
  needsInput,
  terminals,
  editable,
  disabled,
  selectedChildId,
  thread,
  workspaceType,
  showPinBadge = false,
  titleIcon,
  density = 'compact',
  hideProject = false,
  showComputer = true,
}: {
  task: Task
  selected: boolean
  multiSelected?: boolean
  onSelect: () => void
  owner: TaskOwner
  /** A question or approval is waiting on this task itself. */
  needsInput: boolean
  /** Running terminal sessions owned by this task. */
  terminals: number
  editable: boolean
  disabled: boolean
  selectedChildId?: string
  thread?: NestedThread
  workspaceType?: boolean
  showPinBadge?: boolean
  titleIcon?: ReactNode
  density?: 'minimal' | 'compact' | 'comfortable'
  hideProject?: boolean
  showComputer?: boolean
}) {
  const uiText = useInterfaceText()
  const [tooltipOpen, setTooltipOpen] = useState(false)
  const [dropping, setDropping] = useState(false)
  const layout = useWorkspaceRowLayout('thread')
  const prefetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancelPrefetch = () => {
    if (prefetchTimer.current !== null) {
      clearTimeout(prefetchTimer.current)
      prefetchTimer.current = null
    }
  }
  const schedulePrefetch = () => {
    if (
      selected ||
      disabled ||
      !owner.online ||
      !owner.connection ||
      prefetchTimer.current !== null
    )
      return
    const conn = owner.connection
    prefetchTimer.current = setTimeout(() => {
      prefetchTimer.current = null
      prepareRuntimeTask(conn, task.id)
    }, 80)
  }
  const prefetchNow = (event: { button?: number }) => {
    if (
      (event.button !== undefined && event.button !== 0) ||
      selected ||
      disabled ||
      !owner.online ||
      !owner.connection
    )
      return
    cancelPrefetch()
    prepareRuntimeTask(owner.connection, task.id)
  }
  useEffect(() => cancelPrefetch, [])
  const activeTerminals = terminals + taskBackgroundTerminalCount(task)
  const terminalIndicator = activeTerminals > 0 && (
    <SquareTerminal
      className="size-3.5 shrink-0 text-muted-foreground"
      aria-label={`${activeTerminals} active terminal${activeTerminals === 1 ? '' : 's'}`}
    />
  )
  const subthreadCount = thread ? threadChildCount(thread) : 0
  const subthreadLabel = subthreadCount
    ? `${uiText('Subthreads for {value0}', { value0: task.title })}, ${subthreadCount}`
    : undefined
  const subthreadIndicator = subthreadCount > 0 && (
    <span
      className="inline-flex shrink-0 items-center gap-0.5 text-micro tabular-nums text-muted-foreground"
      data-subthread-label={subthreadLabel}
      aria-hidden="true"
    >
      <Network className="size-2.5" aria-hidden="true" />
      <span>{subthreadCount}</span>
    </span>
  )
  const studioHost = useStudioHost()
  const repository = owner.repositories.find((r) => r.id === task.repositoryId)
  const displayProject = taskDisplayProject(task, owner.repositories)
  const general = repository?.kind === 'scratch'
  const projectName =
    displayProject?.kind === 'scratch' ? 'No Project' : (displayProject?.name ?? 'No Project')
  const compact = task.archived || !!task.archivedAt
  const minimal = !compact && density === 'minimal'
  const comfortable = !compact && density === 'comfortable'
  const singleLine = compact || minimal
  const draft = task.status === 'draft' && !compact
  const offline = !owner.online && !!owner.runtimeId
  const now = useTaskNow(task, needsInput, !offline)
  const agent = resolveTaskAgent(task, owner.agents)
  const customIcon =
    task.agentId && agent && !builtInAgentDefinition(agent.id) ? (agent.icon ?? 'bot') : agent?.icon
  const presentation = taskPresentation(task, needsInput, now, !offline)
  const scratchIconClass = needsInput
    ? 'text-status-warning'
    : presentation.tone === 'danger'
      ? 'text-status-error'
      : presentation.tone === 'active'
        ? 'text-primary'
        : presentation.tone === 'success'
          ? 'text-status-success'
          : compact
            ? 'text-status-done/75'
            : 'text-muted-foreground'
  const badgeClass = cn(
    'shrink-0 bg-muted',
    workspaceType
      ? singleLine
        ? 'size-4 rounded-[5px]'
        : comfortable
          ? 'size-7 rounded-[8px]'
          : 'size-6 rounded-[7px]'
      : cn('rounded-full', singleLine ? 'size-4' : comfortable ? 'size-6' : 'size-5'),
  )
  const projectIcon = task.bot ? (
    <Bot className={cn(badgeClass, 'p-0.5')} aria-hidden="true" />
  ) : displayProject?.kind === 'scratch' ? (
    <span
      data-general-badge="true"
      className={cn('inline-flex items-center justify-center', badgeClass)}
      aria-hidden="true"
    >
      <MessageCircleDashed
        className={cn(
          singleLine ? 'size-3.5' : comfortable ? 'size-[18px]' : 'size-4',
          scratchIconClass,
        )}
      />
    </span>
  ) : (
    <ProjectIcon
      repository={displayProject}
      className={cn(badgeClass, singleLine ? 'text-glyph' : 'text-micro')}
    />
  )
  const latest = task.turns?.at(-1)
  const provider =
    task.status === 'running'
      ? (latest?.provider ?? agent?.provider)
      : (agent?.provider ?? latest?.provider)
  const model = latest?.model || task.agentOverrides?.model || agent?.model
  const modelProvider = latest?.model ? (latest.provider ?? agent?.provider) : agent?.provider
  const modelName = useModelLabel(
    owner.address,
    model && modelProvider
      ? {
          provider: modelProvider,
          endpoint: agent?.endpoint ?? '',
          acpInstallationId: agent?.acpInstallationId,
          model,
        }
      : undefined,
  )
  const branch =
    task.checkoutBranch ?? (task.execution === 'worktree' ? latest?.branch : repository?.branch)
  const host = owner.name
  const linkedPulls = taskPullLinks(task).sort(
    (a, b) => Number(b.url === task.pullStatus?.url) - Number(a.url === task.pullStatus?.url),
  )
  const badgeStatus = linkedPulls[0] ? taskPullStatusFor(task, linkedPulls[0].url) : undefined
  const failedChecks = badgeStatus?.state === 'open' && badgeStatus.checks === 'failed'
  const stack = linkedPulls[0]?.url === task.pullStatus?.url ? task.pullStatus?.stack : undefined
  const queue = task.queue?.length ?? 0
  const finished = latest?.finishedAt ? Date.parse(latest.finishedAt) : NaN
  const unread = hasUnreadTaskActivity(task)
  const inputLabel =
    owner.online && !compact
      ? threadInputLabel(thread && threadInputSummary(thread), uiText) ||
        (needsInput ? uiText('Needs input') : '')
      : ''
  const waitingFor = inputLabel && thread ? threadInputText(thread) : undefined
  const request = inputLabel ? threadRequest(thread, needsInput) : undefined
  const status = offline ? 'Offline · Cached' : inputLabel || presentation.label
  const checkpointBadge = task.statusCheckpoint && (
    <span className="inline-flex max-w-36 shrink-0 items-center truncate rounded-full border border-border bg-muted/60 px-1.5 py-0.5 text-micro font-medium text-muted-foreground">
      {task.statusCheckpoint.status}
    </span>
  )
  const statusBadge = (
    <>
      {checkpointBadge}
      <ThreadRowStatus
        state={
          offline
            ? 'Offline'
            : inputLabel
              ? 'Needs input'
              : presentation.state || (layout ? 'Ready' : '')
        }
        label={
          layout
            ? offline
              ? uiText('Offline')
              : inputLabel || presentation.state || uiText('Ready')
            : status
        }
        age={presentation.age}
        request={request}
        tone={offline ? 'neutral' : inputLabel ? 'attention' : presentation.tone}
        format={layout ? (layout.statusFormat ?? 'icon-label-time') : undefined}
      />
    </>
  )
  const statusDetail = [
    status,
    unread ? uiText('Unread') : '',
    Number.isFinite(finished) ? `Finished ${formatDateTime(finished)}` : '',
    queue ? `${queue} queued` : '',
    task.spendPause ? uiText('Paused: spend limit') : '',
    task.decisionDeckPause ? uiText('Paused: Decision Deck') : '',
    task.queuePaused
      ? 'Queue paused'
      : task.queue?.some((message) => message.paused)
        ? `${task.queue.filter((message) => message.paused).length} paused`
        : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const harnessBrand =
    agent && agent.provider === provider ? acpHarnessName(agent, owner.acpInstallations) : undefined
  const providerName = harnessBrand || (provider ? providers[provider].name : undefined)
  const agentName =
    (task.harness && agent ? acpHarnessName(agent, owner.acpInstallations) : undefined) ||
    agent?.name ||
    (provider ? providers[provider].short : 'Unassigned agent')
  const agentDetail =
    providerName && providerName !== agentName ? `${agentName} · ${providerName}` : agentName
  const pullTooltipText = linkedPulls.map((pull) => `#${pull.number} · ${pull.title}`).join(' · ')
  const pullIndicators = !!linkedPulls.length && (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-0.5 rounded-[5px] bg-secondary/55 px-1 py-px font-mono text-micro font-medium leading-none tabular-nums',
        failedChecks
          ? 'text-destructive'
          : pullRequestIconTone(badgeStatus?.state, badgeStatus?.draft),
      )}
      aria-label={`${linkedPulls.length} linked pull ${linkedPulls.length === 1 ? 'request' : 'requests'}`}
    >
      {stack ? (
        <Layers
          className={cn(
            'size-3',
            pullRequestIconTone(task.pullStatus?.state, task.pullStatus?.draft),
          )}
          aria-label={pullStackLabel(stack)}
        />
      ) : (
        <PullRequestIcon
          state={badgeStatus?.state}
          draft={badgeStatus?.draft}
          className={failedChecks ? 'text-destructive' : undefined}
        />
      )}
      {!layout?.iconOnly.includes('pulls') &&
        (linkedPulls.length > 1 ? `${linkedPulls.length} PRs` : `#${linkedPulls[0]!.number}`)}
      {!layout?.iconOnly.includes('pulls') && stack && linkedPulls.length === 1 && (
        <span className="text-micro">
          {stack.complete ? `${stack.position}/${stack.size}` : 'Stack'}
        </span>
      )}
    </span>
  )
  const openPull = (url: string) => {
    if (
      studioHost.openPullLink?.(url, {
        runtimeId: owner.runtimeId ?? undefined,
        repositoryId: task.repositoryId,
      })
    )
      return
    if (studioHost.openExternalLink) void studioHost.openExternalLink(url)
    else window.open(url, '_blank', 'noopener,noreferrer')
  }
  const pullShortcutClass =
    'studio-thread-pr-control inline-flex h-6 items-center justify-center rounded px-0 text-xs hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring'
  const pullShortcut =
    !compact &&
    (!layout || !layout.lines.hidden.includes('pulls')) &&
    pullIndicators &&
    (linkedPulls.length === 1 ? (
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className={pullShortcutClass}
            disabled={disabled}
            aria-label={`#${linkedPulls[0]!.number} · ${linkedPulls[0]!.title}`}
            onClick={() => openPull(linkedPulls[0]!.url)}
          >
            {pullIndicators}
          </button>
        </TooltipTrigger>
        <TooltipContent>{pullTooltipText}</TooltipContent>
      </Tooltip>
    ) : (
      <DropdownMenu.Root>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                className={pullShortcutClass}
                disabled={disabled}
                aria-label={uiText('Linked pull requests')}
              >
                {pullIndicators}
              </button>
            </DropdownMenu.Trigger>
          </TooltipTrigger>
          <TooltipContent>{pullTooltipText}</TooltipContent>
        </Tooltip>
        <DropdownMenu.Content
          sideOffset={4}
          className="studio-menu-surface z-50 max-h-[var(--available-height)] max-w-xs overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1 text-popover-foreground"
        >
          {linkedPulls.map((pull) => (
            <DropdownMenu.Item
              key={pull.url}
              onSelect={() => openPull(pull.url)}
              className="cursor-default rounded px-2 py-1.5 text-xs outline-none data-[highlighted]:bg-accent"
            >
              #{pull.number} · {pull.title}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    ))
  const highlighted = selected || multiSelected || !!selectedChildId
  const executionIcons = (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 transition-opacity duration-150',
        highlighted
          ? 'opacity-55 group-hover/task:opacity-90'
          : 'opacity-0 group-hover/task:opacity-85 group-focus-within/task:opacity-85',
      )}
      data-thread-execution
    >
      {compact && pullIndicators}
      {provider && (
        <AgentAvatar
          provider={provider}
          harness={agent && agent.provider === provider ? agent : undefined}
          className="size-3 shrink-0"
        />
      )}
      {showComputer && (
        <RuntimeIcon
          icon={owner.runtimeIcon}
          className="size-3 shrink-0"
          aria-label={host ?? 'Unknown host'}
        />
      )}
    </span>
  )
  const runningSubagents =
    layout && !layout.lines.hidden.includes('subagents') ? taskRunningSubagentCount(task) : 0
  const subagentsLabel = runningSubagents
    ? uiText('Running subagents, {value0}', { value0: runningSubagents })
    : undefined
  const branchDisplay = branch ? branch.replace(/^dovo\//, '') : 'Local checkout'
  const director = isCaptain(task)
  const directorSummary = director
    ? directorRowSummary(task, thread?.children ?? [], uiText)
    : undefined
  // The runtime checks takeover support. A Director on an older computer watches the thread.
  const acceptsThreads = director && editable && !compact && owner.captainsSupported === true
  const captainIcon = director ? (
    <Compass
      aria-label={uiText('Director')}
      data-row-captain=""
      className="size-3 shrink-0 text-primary"
    />
  ) : null
  const layoutValues: WorkspaceRowValues | undefined = layout && {
    icon: {
      content: (
        <span className="relative inline-flex">
          {projectIcon}
          {workspaceType && <WorkspaceTypeBadge kind="thread" />}
        </span>
      ),
    },
    title: {
      text: task.title,
      icon:
        titleIcon ||
        captainIcon ||
        (task.pinned && <Pin aria-label="Pinned" className="size-3 shrink-0" />),
    },
    status: { content: statusBadge },
    project:
      !hideProject || task.bot || general
        ? { text: task.bot ? task.bot.role : projectName, dimmed: general }
        : undefined,
    branch:
      !task.bot && !general
        ? {
            text: branchDisplay,
            label: branch || 'Local checkout',
            icon: <GitBranch className="size-2.5 shrink-0 opacity-50" />,
          }
        : undefined,
    provider: provider
      ? {
          text: providerName ?? providers[provider].name,
          icon: (
            <AgentAvatar
              provider={provider}
              harness={agent && agent.provider === provider ? agent : undefined}
              className="size-3 shrink-0"
            />
          ),
        }
      : undefined,
    computer: showComputer
      ? {
          text: host ?? 'Unknown host',
          icon: <RuntimeIcon icon={owner.runtimeIcon} className="size-3 shrink-0" />,
        }
      : undefined,
    model: { text: modelName || model },
    pulls: linkedPulls.length
      ? {
          content: (
            <span className={cn(!compact && 'studio-thread-pr-anchor', 'inline-flex shrink-0')}>
              {pullIndicators}
            </span>
          ),
        }
      : undefined,
    terminals: activeTerminals
      ? { text: String(activeTerminals), icon: terminalIndicator }
      : undefined,
    subagents: runningSubagents
      ? {
          text: String(runningSubagents),
          label: subagentsLabel,
          icon: <Bot className="size-3 shrink-0" aria-hidden />,
        }
      : undefined,
    subthreads: subthreadCount
      ? { text: String(subthreadCount), icon: <Network className="size-3 shrink-0" /> }
      : undefined,
    issues:
      task.workItem?.kind === 'issue'
        ? { text: task.workItem.id, icon: <CircleDot className="size-3 shrink-0" /> }
        : undefined,
    time:
      task.updatedAt && Number.isFinite(Date.parse(task.updatedAt))
        ? {
            text: formatDateTime(Date.parse(task.updatedAt)),
            icon: <Clock className="size-3 shrink-0" />,
          }
        : undefined,
  }
  return (
    <div
      data-settled-action={(task.archived && editable && !task.bot) || undefined}
      data-row-actions={editable || undefined}
      data-highlighted={highlighted || undefined}
      data-request={request}
      className="studio-thread-row group/task relative w-full min-w-0"
    >
      <div
        className={cn('relative', dropping && 'rounded-xl ring-2 ring-primary/50')}
        data-director-drop={acceptsThreads || undefined}
        onDragOver={(event) => {
          if (!acceptsThreads || !event.dataTransfer.types.includes(DOVO_THREAD_DRAG_MIME)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
          setDropping(true)
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(event) => {
          setDropping(false)
          const dropped = acceptsThreads
            ? droppedThread(event.dataTransfer.getData(DOVO_THREAD_DRAG_MIME), owner.runtimeId)
            : null
          if (!dropped) return
          event.preventDefault()
          if (dropped.taskId === task.id && dropped.runtimeId === owner.runtimeId) return
          requestDirectorMove({
            director: { runtimeId: owner.runtimeId, taskId: task.id },
            threads: [dropped],
          })
        }}
      >
        <Tooltip
          delayDuration={450}
          disableHoverableContent
          open={tooltipOpen}
          onOpenChange={setTooltipOpen}
        >
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              aria-description={
                [layout && status, unread && uiText('Unread'), subthreadLabel]
                  .filter(Boolean)
                  .join(' · ') || undefined
              }
              aria-current={selected ? 'true' : undefined}
              data-unread={unread || undefined}
              data-read={(!highlighted && !unread) || undefined}
              data-draft={draft || undefined}
              data-compact={compact || undefined}
              data-density={density}
              data-custom-thread-row={!!layout || undefined}
              aria-label={layout ? task.title : undefined}
              className={cn(
                'studio-thread-card mb-0 h-auto w-full min-w-0 flex-row gap-2 whitespace-normal rounded-xl border border-transparent pl-2.5 pr-2 text-left font-normal',
                singleLine
                  ? cn(
                      'items-center gap-2',
                      workspaceType && minimal ? 'min-h-[34px] py-1' : 'min-h-9 py-1.5',
                    )
                  : comfortable
                    ? 'studio-thread-row-two-line studio-thread-row-comfortable items-start gap-2.5 py-2.5'
                    : 'studio-thread-row-two-line items-center',
              )}
              draggable={!disabled}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'copy'
                event.dataTransfer.setData(
                  DOVO_THREAD_DRAG_MIME,
                  JSON.stringify({
                    taskId: task.id,
                    ...(owner.runtimeId ? { runtimeId: owner.runtimeId } : {}),
                    title: task.title || task.id,
                  }),
                )
              }}
              onClick={onSelect}
              onPointerDown={prefetchNow}
              onMouseEnter={schedulePrefetch}
              onMouseLeave={cancelPrefetch}
              onFocus={schedulePrefetch}
              onBlur={cancelPrefetch}
              disabled={disabled}
            >
              {layout && layoutValues ? (
                <WorkspaceRowContent layout={layout} values={layoutValues} />
              ) : (
                <>
                  <span
                    className={cn(
                      'studio-thread-project-icon relative inline-flex shrink-0 items-center justify-center',
                      comfortable && 'mt-0.5',
                    )}
                  >
                    {projectIcon}
                    {workspaceType && <WorkspaceTypeBadge kind="thread" />}
                  </span>
                  <span
                    className={cn(
                      'studio-thread-card-body flex min-w-0 flex-1',
                      singleLine ? 'items-center gap-1.5' : 'flex-col items-stretch',
                      comfortable && 'gap-1',
                      singleLine &&
                        !task.archived &&
                        editable &&
                        !task.bot &&
                        '[@media(hover:none)]:pr-14',
                    )}
                  >
                    <span
                      className={cn(
                        'studio-thread-card-title flex min-w-0 items-center gap-1.5 text-control font-medium leading-[18px] tracking-[-0.01em] text-foreground',
                        singleLine ? 'flex-1' : 'w-full',
                        comfortable && 'items-start text-control leading-[19px]',
                        editable && !singleLine && '[@media(hover:none)]:pr-14',
                      )}
                    >
                      {titleIcon}
                      {captainIcon}
                      <span
                        className={cn('min-w-0 flex-1', comfortable ? 'line-clamp-2' : 'truncate')}
                        data-thread-title
                        data-thread-copy=""
                      >
                        {task.title}
                      </span>
                      {singleLine && subthreadIndicator}
                      {singleLine && terminalIndicator}
                      {minimal && pullIndicators && (
                        <span className="studio-thread-pr-anchor inline-flex shrink-0">
                          {pullIndicators}
                        </span>
                      )}
                      {!singleLine && statusBadge}
                    </span>
                    {singleLine && statusBadge}
                    {!singleLine && (
                      <span className="studio-thread-card-context flex min-w-0 items-center gap-1 text-xs leading-4">
                        {request && (
                          <span className="studio-row-request" data-request-label={request}>
                            {uiText(requestLabels[request])}
                          </span>
                        )}
                        {task.bot?.state === 'paused' && (
                          <span className="shrink-0 text-micro text-muted-foreground">
                            {uiText('Paused')}
                          </span>
                        )}
                        {waitingFor ? (
                          <span
                            className="min-w-0 flex-1 truncate text-left"
                            data-thread-waiting-for
                            data-thread-copy=""
                          >
                            {waitingFor}
                          </span>
                        ) : directorSummary ? (
                          <>
                            <span
                              className={cn(
                                'min-w-0 flex-1 truncate text-left',
                                directorSummary.tone === 'attention' && 'text-status-warning',
                                directorSummary.tone === 'danger' && 'text-destructive',
                              )}
                              data-director-row-status={directorSummary.tone}
                              data-thread-copy=""
                            >
                              {directorSummary.line}
                            </span>
                            {directorSummary.counts && (
                              <span className="shrink-0 text-micro tabular-nums text-muted-foreground">
                                {directorSummary.counts}
                              </span>
                            )}
                          </>
                        ) : (
                          (!hideProject || task.bot || general) && (
                            <span
                              className={cn(
                                'truncate',
                                !task.bot &&
                                  !general &&
                                  'studio-thread-checkout-project font-medium',
                              )}
                              data-thread-copy=""
                            >
                              {task.bot ? task.bot.role : projectName}
                            </span>
                          )
                        )}
                        {!waitingFor && !directorSummary && !task.bot && !general && (
                          <>
                            {!hideProject && (
                              <span
                                className="studio-thread-checkout-project opacity-50"
                                aria-hidden="true"
                              >
                                ·
                              </span>
                            )}
                            <MiddleTruncate
                              value={branchDisplay}
                              className="min-w-0 flex-1 text-left"
                              aria-label={branch || 'Local checkout'}
                              data-thread-branch
                              data-thread-copy=""
                            />
                          </>
                        )}
                        {task.pinned && (!workspaceType || showPinBadge) && (
                          <Pin aria-label="Pinned" className="size-3 shrink-0" />
                        )}
                        <span className="ml-auto inline-flex shrink-0 items-center gap-1">
                          {pullIndicators && (
                            <span className="studio-thread-pr-anchor inline-flex shrink-0">
                              {pullIndicators}
                            </span>
                          )}
                          {subthreadIndicator}
                          {terminalIndicator}
                          {!waitingFor && !directorSummary && !workspaceType && executionIcons}
                          {workspaceType && showComputer && (
                            <RuntimeIcon
                              icon={owner.runtimeIcon}
                              className="size-3 shrink-0"
                              aria-label={host ?? 'Unknown host'}
                            />
                          )}
                        </span>
                      </span>
                    )}
                  </span>
                </>
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent
            side="right"
            align="start"
            sideOffset={8}
            className="studio-menu-surface w-72 rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-3 text-popover-foreground"
          >
            {tooltipOpen && (
              <>
                <p className="mb-3 text-sm font-medium leading-5">{task.title}</p>
                <div className="space-y-2 text-xs text-muted-foreground">
                  <p className="flex items-center gap-2">
                    {task.bot ? (
                      <Bot className="size-3 shrink-0" />
                    ) : general ? (
                      <MessageCircleDashed className="size-3 shrink-0" />
                    ) : (
                      <FolderGit2 className="size-3 shrink-0" />
                    )}
                    {task.bot ? task.bot.role : projectName}
                  </p>
                  <p className="flex items-center gap-2 break-all">
                    <RuntimeIcon icon={owner.runtimeIcon} className="size-3 shrink-0" />
                    {host ?? 'Unknown host'}
                  </p>
                  {!task.bot && !general && (
                    <p className="flex items-center gap-2 break-all">
                      <GitBranch className="size-3 shrink-0" />
                      {branch || 'Unknown branch'}
                    </p>
                  )}
                  <p className="flex items-center gap-2">
                    {provider ? (
                      <AgentAvatar
                        provider={provider}
                        harness={agent && agent.provider === provider ? agent : undefined}
                        customIcon={customIcon}
                        className="size-4"
                      />
                    ) : (
                      <Bot className="size-3 shrink-0" />
                    )}
                    {modelName || model || agentName}
                  </p>
                  <p>{agentDetail}</p>
                  <p>{statusDetail}</p>
                  {task.statusCheckpoint?.summary && (
                    <p className="line-clamp-3 break-words text-foreground">
                      {task.statusCheckpoint.summary}
                    </p>
                  )}
                  {waitingFor && (
                    <p className="line-clamp-4 break-words text-foreground">{waitingFor}</p>
                  )}
                  {linkedPulls.map((pull) => (
                    <p
                      key={pull.url}
                      className={cn(
                        'flex items-center gap-2',
                        pullRequestIconTone(
                          taskPullStatusFor(task, pull.url)?.state,
                          taskPullStatusFor(task, pull.url)?.draft,
                        ),
                      )}
                    >
                      <PullRequestIcon
                        size={14}
                        state={taskPullStatusFor(task, pull.url)?.state}
                        draft={taskPullStatusFor(task, pull.url)?.draft}
                      />
                      <span>
                        #{pull.number} · {pull.title}
                      </span>
                    </p>
                  ))}
                  {isSnoozed(task, now) && (
                    <p className="flex items-center gap-2">
                      <AlarmClock className="size-3 shrink-0" aria-hidden="true" />
                      Snoozed until {formatDateTime(task.snoozedUntil ?? now)}
                    </p>
                  )}
                  <p>
                    {activeTerminals} terminal {activeTerminals === 1 ? 'session' : 'sessions'}{' '}
                    running
                  </p>
                </div>
              </>
            )}
          </TooltipContent>
        </Tooltip>
        {pullShortcut}
      </div>
      {editable && (
        <div
          className={cn(
            'studio-thread-actions pointer-events-none absolute flex h-6 items-center gap-0.5 text-muted-foreground opacity-0 transition-[opacity,transform] duration-150 ease-out group-hover/task:pointer-events-auto group-hover/task:opacity-100 group-has-[:focus-visible]/task:pointer-events-auto group-has-[:focus-visible]/task:opacity-100 has-[[data-open]]:pointer-events-auto has-[[data-open]]:opacity-100 motion-safe:translate-x-0.5 motion-safe:group-hover/task:translate-x-0 motion-safe:group-has-[:focus-visible]/task:translate-x-0 motion-safe:has-[[data-open]]:translate-x-0 motion-reduce:transition-none',
            compact ? 'top-1.5' : 'top-1',
            'end-2',
          )}
        >
          <TaskLifecycleActions key={owner.runtimeId ?? 'local'} task={task} owner={owner} />
        </div>
      )}
    </div>
  )
}
// Rows receive stable owner facts and keep their own clock, so streaming another task or a
// list re-render leaves untouched rows out of work.
export const TaskRow = memo(TaskRowView)
