import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Archive,
  AlarmClock,
  Bot,
  ChevronDown,
  CircleCheck,
  CircleDashed,
  CircleStop,
  CircleX,
  FilePenLine,
  GitBranch,
  Hourglass,
  Layers,
  MessageCircleDashed,
  MessageCircleQuestion,
  Pause,
  Pin,
  Save,
  SquareTerminal,
  type LucideIcon,
} from 'lucide-react'
import {
  acpHarnessName,
  compareTasks,
  formatThreadAge,
  formatTurnDuration,
  hasUnreadTaskActivity,
  hasUnviewedTaskCompletion,
  isSnoozed,
  orderThreadSections,
  pullStackLabel,
  resolveTaskAgent,
  runtimeComputerName,
  taskBackgroundTerminalCount,
  taskDisplayProject,
  taskIsWorking,
  taskPullLinks,
  taskPullStatusFor,
  threadStatusTimestamp,
  threadWorkingSince,
  type Agent,
  type Repository,
  type RuntimeIcon as RuntimeIconName,
  type Task,
  type TaskGroup,
  type TaskSort,
  type ThreadSection,
  type WorkspaceRowStatusFormat,
} from '@dovo/protocol'
import { providers, type useWorkspace } from '@dovo/studio-core'
type RuntimeEntry = ReturnType<typeof useWorkspace>['runtimes'][number]
import {
  AgentAvatar,
  cn,
  ProjectIcon,
  PullRequestIcon,
  pullRequestIconTone,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  WorkspaceRowContent,
  type WorkspaceRowValues,
} from '@dovo/studio-ui'
import { RuntimeIcon } from '@dovo/studio-ui/runtime-icon'
import type { WorkspaceRowLayout } from '@dovo/protocol'

export type ShareableThreadPresentation = {
  state: string
  tone: 'neutral' | 'active' | 'attention' | 'success' | 'danger'
  age: string
  time: string
  label: string
}

export type ShareableThread = {
  key: string
  runtimeId: string
  taskId: string
  title: string
  computerName: string
  runtimeIcon?: RuntimeIconName
  task: Task
  repository?: Repository
  displayProject?: Repository
  projectKey: string
  projectName: string
  general: boolean
  branch?: string
  branchDisplay: string
  agent?: Agent
  provider?: Agent['provider']
  providerName?: string
  agentName: string
  needsInput: boolean
  terminals: number
  linkedPulls: ReturnType<typeof taskPullLinks>
  unread: boolean
  presentation: ShareableThreadPresentation
  searchText: string
}

export type ShareableThreadGroup = {
  id: string
  name: string
  threads: ShareableThread[]
  open: boolean
  total: number
}

export type ShareableThreadPreferences = {
  taskSort: TaskSort
  taskGrouping: TaskGroup
  workingSection: boolean
  projectGrouping: boolean
  threadSectionOrder?: readonly ThreadSection[]
  collapsedThreadSections: readonly string[]
  threadDensity: 'minimal' | 'compact' | 'comfortable'
}

export const defaultShareableThreadPreferences: ShareableThreadPreferences = {
  taskSort: 'priority',
  taskGrouping: 'none',
  workingSection: false,
  projectGrouping: true,
  threadSectionOrder: undefined,
  collapsedThreadSections: ['waiting', 'snoozed', 'settled'],
  threadDensity: 'compact',
}

const statusIcons: Record<string, LucideIcon> = {
  Draft: FilePenLine,
  Paused: Pause,
  Working: CircleDashed,
  Done: CircleCheck,
  Failed: CircleX,
  Stopped: CircleStop,
  Snoozed: AlarmClock,
  Waiting: Hourglass,
  Settled: CircleCheck,
  Archived: Archive,
  'Needs input': MessageCircleQuestion,
  'Saving changes': Save,
}

function presentThread(task: Task, needsInput: boolean, now: number): ShareableThreadPresentation {
  const latest = task.turns?.at(-1)
  const working = taskIsWorking(task)
  const date = Date.parse(threadStatusTimestamp(task, latest) ?? '')
  const relativeAge = formatThreadAge(now - date)
  const state = task.archivedAt
    ? 'Archived'
    : task.archived
      ? 'Settled'
      : isSnoozed(task, now)
        ? 'Snoozed'
        : needsInput
          ? 'Needs input'
          : task.bot?.state === 'paused' && !working
            ? 'Paused'
            : working
              ? task.status === 'running' && task.runPhase === 'finalizing'
                ? 'Saving changes'
                : 'Working'
              : task.waitingForFeedback
                ? 'Waiting'
                : hasUnviewedTaskCompletion(task)
                  ? 'Done'
                  : ({
                      draft: 'Draft',
                      running: task.runPhase === 'finalizing' ? 'Saving changes' : 'Working',
                      review: '',
                      done: '',
                      failed: 'Failed',
                      cancelled: 'Stopped',
                    }[task.status] ?? '')
  const started = Date.parse(threadWorkingSince(task, latest) ?? '')
  const showWorkingTime = Number.isFinite(started) && state === 'Working'
  const time =
    Number.isFinite(started) && (task.status === 'running' || showWorkingTime)
      ? formatTurnDuration(now - started)
      : relativeAge === 'now'
        ? 'just now'
        : relativeAge
          ? `${relativeAge} ago`
          : ''
  const age = showWorkingTime ? time : relativeAge
  const tone: ShareableThreadPresentation['tone'] = ['Working', 'Saving changes'].includes(state)
    ? 'active'
    : state === 'Needs input'
      ? 'attention'
      : ['Done', 'Settled'].includes(state)
        ? 'success'
        : state === 'Failed'
          ? 'danger'
          : 'neutral'
  return {
    state,
    tone,
    age,
    time,
    label: [state, time].filter(Boolean).join(' · '),
  }
}

function safeTask(task: Task): Task {
  return {
    ...task,
    messages: task.messages ?? [],
    createdAt: task.createdAt ?? '',
    status: task.status ?? 'review',
  }
}

export function collectShareableThreads(
  runtimes: readonly RuntimeEntry[],
  now = Date.now(),
): ShareableThread[] {
  const result: ShareableThread[] = []
  for (const entry of runtimes) {
    if (!entry.connected) continue
    const snapshot = entry.snapshot
    const workspace = snapshot?.workspace
    const tasks = workspace?.tasks ?? []
    const repositories = workspace?.repositories ?? []
    const agents = workspace?.agents ?? []
    const acpInstallations = snapshot?.acpInstallations ?? []
    const computerName = runtimeComputerName(entry)
    const runtimeIcon = snapshot?.runtimeIcon
    const inputTaskIds = new Set(
      [...(snapshot?.questions ?? []), ...(snapshot?.approvals ?? [])].map(
        (request) => request.taskId,
      ),
    )
    const activeTerminalsByTask = new Map<string, number>()
    for (const terminal of snapshot?.terminals ?? []) {
      if (!terminal.exited) {
        activeTerminalsByTask.set(
          terminal.taskId,
          (activeTerminalsByTask.get(terminal.taskId) ?? 0) + 1,
        )
      }
    }

    for (const rawTask of tasks) {
      if (rawTask.example || rawTask.archivedAt) continue
      const task = safeTask(rawTask)
      const repository = repositories.find((repo) => repo.id === task.repositoryId)
      const displayProject = taskDisplayProject(task, repositories)
      const general = repository?.kind === 'scratch'
      const projectName =
        displayProject?.kind === 'scratch' ? 'No Project' : (displayProject?.name ?? 'No Project')
      const projectKey = JSON.stringify([entry.profile.id, displayProject?.id ?? task.repositoryId])
      const latest = task.turns?.at(-1)
      const agent = resolveTaskAgent(task, agents)
      const provider =
        task.status === 'running'
          ? (latest?.provider ?? agent?.provider)
          : (agent?.provider ?? latest?.provider)
      const harnessBrand =
        agent && agent.provider === provider ? acpHarnessName(agent, acpInstallations) : undefined
      const providerName = harnessBrand || (provider ? providers[provider]?.name : undefined)
      const agentName =
        (task.harness && agent ? acpHarnessName(agent, acpInstallations) : undefined) ||
        agent?.name ||
        (provider ? providers[provider]?.short : 'Unassigned agent') ||
        'Unassigned agent'
      const branch =
        task.checkoutBranch ?? (task.execution === 'worktree' ? latest?.branch : repository?.branch)
      const branchDisplay = branch ? branch.replace(/^dovo\//, '') : 'Local checkout'
      const needsInput = inputTaskIds.has(task.id)
      const terminals =
        (activeTerminalsByTask.get(task.id) ?? 0) + taskBackgroundTerminalCount(task)
      const linkedPulls = taskPullLinks(task).sort(
        (a, b) => Number(b.url === task.pullStatus?.url) - Number(a.url === task.pullStatus?.url),
      )
      const presentation = presentThread(task, needsInput, now)
      const key = `thread:${entry.profile.id}:${task.id}`
      const searchText = [
        task.title,
        projectName,
        task.bot?.role ?? '',
        branch ?? '',
        agentName,
        providerName ?? '',
        computerName,
        presentation.state,
        ...linkedPulls.map((pull) => `#${pull.number} ${pull.title}`),
        key,
      ]
        .join(' ')
        .toLocaleLowerCase()

      result.push({
        key,
        runtimeId: entry.profile.id,
        taskId: task.id,
        title: task.title,
        computerName,
        runtimeIcon,
        task,
        repository,
        displayProject,
        projectKey,
        projectName,
        general,
        branch,
        branchDisplay,
        agent,
        provider,
        providerName,
        agentName,
        needsInput,
        terminals,
        linkedPulls,
        unread: hasUnreadTaskActivity(task),
        presentation,
        searchText,
      })
    }
  }
  return result
}

export function groupShareableThreads(
  threads: readonly ShareableThread[],
  options: {
    query: string
    now: number
    preferences: ShareableThreadPreferences
    sectionOverrides: Readonly<Record<string, boolean>>
    selectedKey?: string
  },
): ShareableThreadGroup[] {
  const needle = options.query.trim().toLocaleLowerCase()
  const filtered = needle
    ? threads.filter((thread) => thread.searchText.includes(needle))
    : [...threads]

  const needsInputKeys = new Set(
    filtered.filter((thread) => thread.needsInput).map((thread) => thread.key),
  )
  const projects = new Map(filtered.map((thread) => [thread.projectKey, thread.projectName]))
  const sorted = filtered
    .map((thread) => ({
      thread,
      sortTask: { ...thread.task, id: thread.key, repositoryId: thread.projectKey },
    }))
    .sort((a, b) =>
      compareTasks(a.sortTask, b.sortTask, options.preferences.taskSort, needsInputKeys, projects),
    )
    .map(({ thread }) => thread)

  const collapsed = new Set(options.preferences.collapsedThreadSections)
  const sectionOpen = (id: string, groupThreads: readonly ShareableThread[]) => {
    if (id in options.sectionOverrides) return Boolean(options.sectionOverrides[id])
    if (needle) return true
    if (options.selectedKey && groupThreads.some((thread) => thread.key === options.selectedKey))
      return true
    return !collapsed.has(id)
  }

  const ordered = (groups: ShareableThreadGroup[]) =>
    orderThreadSections(
      groups,
      (group) => group.id,
      options.preferences.threadSectionOrder?.length
        ? options.preferences.threadSectionOrder
        : undefined,
    )

  const pinned = sorted.filter((thread) => thread.task.pinned && !thread.task.archivedAt)
  const pinnedGroups: ShareableThreadGroup[] = pinned.length
    ? [{ id: 'pinned', name: 'Pinned', threads: pinned, open: true, total: pinned.length }]
    : []

  const attention = sorted.filter(
    (thread) =>
      !thread.task.pinned && thread.needsInput && !thread.task.archived && !thread.task.archivedAt,
  )
  const attentionGroups: ShareableThreadGroup[] = attention.length
    ? [
        {
          id: 'needs-input',
          name: 'Needs input',
          threads: attention,
          open: sectionOpen('needs-input', attention),
          total: attention.length,
        },
      ]
    : []

  const active = sorted.filter(
    (thread) =>
      !thread.task.pinned &&
      !thread.needsInput &&
      !thread.task.archived &&
      !thread.task.archivedAt &&
      !isSnoozed(thread.task, options.now) &&
      (!thread.task.waitingForFeedback || taskIsWorking(thread.task)),
  )

  const workingThreads = options.preferences.workingSection
    ? active.filter((thread) => !thread.task.pinned && taskIsWorking(thread.task))
    : []
  const visibleActive = options.preferences.workingSection
    ? active.filter((thread) => thread.task.pinned || !taskIsWorking(thread.task))
    : active

  const waitingThreads = sorted.filter(
    (thread) =>
      !thread.task.pinned &&
      thread.task.waitingForFeedback &&
      !taskIsWorking(thread.task) &&
      !thread.needsInput &&
      !thread.task.archived &&
      !thread.task.archivedAt &&
      !isSnoozed(thread.task, options.now),
  )

  const snoozedThreads = sorted.filter(
    (thread) =>
      !thread.task.pinned &&
      !thread.needsInput &&
      !thread.task.archived &&
      !thread.task.archivedAt &&
      isSnoozed(thread.task, options.now),
  )

  const settledThreads = sorted.filter(
    (thread) => !thread.task.pinned && (thread.task.archived || !!thread.task.archivedAt),
  )

  const secondarySections: ShareableThreadGroup[] = [
    ...(options.preferences.workingSection && workingThreads.length
      ? [
          {
            id: 'working',
            name: 'Working',
            threads: workingThreads,
            open: sectionOpen('working', workingThreads),
            total: workingThreads.length,
          },
        ]
      : []),
    ...(waitingThreads.length
      ? [
          {
            id: 'waiting',
            name: 'Waiting',
            threads: waitingThreads,
            open: sectionOpen('waiting', waitingThreads),
            total: waitingThreads.length,
          },
        ]
      : []),
    ...(snoozedThreads.length
      ? [
          {
            id: 'snoozed',
            name: 'Snoozed',
            threads: snoozedThreads,
            open: sectionOpen('snoozed', snoozedThreads),
            total: snoozedThreads.length,
          },
        ]
      : []),
    ...(settledThreads.length
      ? [
          {
            id: 'settled',
            name: 'Settled',
            threads: settledThreads,
            open: sectionOpen('settled', settledThreads),
            total: settledThreads.length,
          },
        ]
      : []),
  ]

  if (options.preferences.taskGrouping === 'project') {
    const byProject = new Map<string, { id: string; name: string; threads: ShareableThread[] }>()
    for (const thread of visibleActive) {
      const key = options.preferences.projectGrouping
        ? thread.repository?.kind === 'scratch'
          ? 'scratch'
          : (thread.repository?.gitIdentity ?? thread.projectKey)
        : thread.projectKey
      const group = byProject.get(key) ?? {
        id: `project:${key}`,
        name: thread.projectName,
        threads: [],
      }
      group.threads.push(thread)
      byProject.set(key, group)
    }
    const projectGroups: ShareableThreadGroup[] = [...byProject.values()].map((group) => ({
      ...group,
      open: sectionOpen(group.id, group.threads),
      total: group.threads.length,
    }))
    return ordered([...pinnedGroups, ...attentionGroups, ...projectGroups, ...secondarySections])
  }

  return ordered([
    ...pinnedGroups,
    ...attentionGroups,
    ...(visibleActive.length
      ? [
          {
            id: 'active',
            name: 'Open',
            threads: visibleActive,
            open: sectionOpen('active', visibleActive),
            total: visibleActive.length,
          },
        ]
      : []),
    ...secondarySections,
  ])
}

export function capShareableThreadGroups(
  groups: readonly ShareableThreadGroup[],
  maxRows = 200,
): {
  groups: ShareableThreadGroup[]
  rendered: number
  totalOpen: number
  truncated: boolean
} {
  let remaining = maxRows
  let rendered = 0
  let totalOpen = 0
  const capped = groups.map((group) => {
    if (!group.open) return group
    totalOpen += group.threads.length
    const visible = remaining > 0 ? group.threads.slice(0, remaining) : []
    remaining = Math.max(0, remaining - visible.length)
    rendered += visible.length
    return { ...group, threads: visible }
  })
  return {
    groups: capped,
    rendered,
    totalOpen,
    truncated: totalOpen > maxRows,
  }
}

function ShareableThreadStatus({
  state,
  label,
  age,
  tone,
  format,
}: {
  state: string
  label: string
  age: string
  tone: ShareableThreadPresentation['tone']
  format?: WorkspaceRowStatusFormat
}) {
  const Icon = state ? statusIcons[state] : undefined
  if (!Icon && !age && !format) return null
  const showLabel = format === 'icon-label-time'
  const description = format ? [label, age].filter(Boolean).join(' · ') : label
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={`studio-thread-status inline-flex items-center gap-1 text-micro font-normal ${format ? 'min-w-0 max-w-full' : 'shrink-0'}`}
          data-thread-copy=""
          data-tone={tone}
          data-thread-state={state}
          aria-label={description}
        >
          {!format && age && <span className="tabular-nums">{age}</span>}
          {Icon && (
            <Icon className="studio-thread-status-icon size-3 shrink-0" aria-hidden="true" />
          )}
          {showLabel && <span className="min-w-0 truncate tabular-nums">{label}</span>}
          {format && age && (
            <span className="shrink-0 whitespace-nowrap tabular-nums">
              {showLabel && label ? `· ${age}` : age}
            </span>
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent>{description}</TooltipContent>
    </Tooltip>
  )
}

function ShareableThreadRow({
  thread,
  groupName,
  selected,
  density,
  layout,
  showComputer,
  onSelect,
}: {
  thread: ShareableThread
  groupName: string
  selected: boolean
  density: 'minimal' | 'compact' | 'comfortable'
  layout?: WorkspaceRowLayout
  showComputer: boolean
  onSelect: () => void
}) {
  const uiText = useInterfaceText()

  const { task, displayProject, projectName, general, branch, branchDisplay, agent, provider } =
    thread
  const compact = Boolean(task.archived || task.archivedAt)
  const minimal = !compact && density === 'minimal'
  const comfortable = !compact && density === 'comfortable'
  const singleLine = compact || minimal
  const scratchIconClass = thread.needsInput
    ? 'text-status-warning'
    : thread.presentation.tone === 'danger'
      ? 'text-status-error'
      : thread.presentation.tone === 'active'
        ? 'text-primary'
        : thread.presentation.tone === 'success'
          ? 'text-status-success'
          : compact
            ? 'text-status-done/60'
            : 'text-muted-foreground'

  const badgeClass = cn(
    'shrink-0 rounded-full bg-muted',
    singleLine ? 'size-4' : comfortable ? 'size-7' : 'size-6',
  )
  const projectIcon = task.bot ? (
    <Bot className={cn(badgeClass, 'p-0.5')} aria-hidden="true" />
  ) : displayProject?.kind === 'scratch' || !displayProject ? (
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
      className={cn(badgeClass, singleLine ? 'text-glyph' : 'text-xs')}
    />
  )

  const badgeStatus = thread.linkedPulls[0]
    ? taskPullStatusFor(task, thread.linkedPulls[0].url)
    : undefined
  const failedChecks = badgeStatus?.state === 'open' && badgeStatus.checks === 'failed'
  const stack =
    thread.linkedPulls[0]?.url === task.pullStatus?.url ? task.pullStatus?.stack : undefined

  const pullIndicators = !!thread.linkedPulls.length && (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            'inline-flex shrink-0 items-center gap-0.5 rounded-[5px] bg-secondary/55 px-1 py-px font-mono text-micro font-medium leading-none tabular-nums',
            failedChecks
              ? 'text-destructive'
              : pullRequestIconTone(badgeStatus?.state, badgeStatus?.draft),
          )}
          aria-label={`${thread.linkedPulls.length} linked pull ${thread.linkedPulls.length === 1 ? 'request' : 'requests'}`}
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
            (thread.linkedPulls.length > 1
              ? `${thread.linkedPulls.length} PRs`
              : `#${thread.linkedPulls[0]!.number}`)}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {thread.linkedPulls.map((pull) => `#${pull.number} · ${pull.title}`).join(' · ')}
      </TooltipContent>
    </Tooltip>
  )

  const terminalIndicator = thread.terminals > 0 && (
    <SquareTerminal
      className="size-3.5 shrink-0 text-muted-foreground"
      aria-label={`${thread.terminals} active terminal${thread.terminals === 1 ? '' : 's'}`}
    />
  )

  const statusBadge = (
    <ShareableThreadStatus
      state={thread.presentation.state || (layout ? 'Ready' : '')}
      label={layout ? thread.presentation.state || uiText('Ready') : thread.presentation.label}
      age={thread.presentation.age}
      tone={thread.presentation.tone}
      format={layout ? (layout.statusFormat ?? 'icon-label-time') : undefined}
    />
  )

  const executionIcons = (
    <span
      className="inline-flex shrink-0 items-center gap-1 opacity-75 transition-opacity group-hover/task:opacity-100"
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
          icon={thread.runtimeIcon}
          className="size-3 shrink-0"
          aria-label={thread.computerName}
        />
      )}
    </span>
  )

  const layoutValues: WorkspaceRowValues | undefined = layout && {
    icon: { content: projectIcon },
    title: {
      text: thread.title,
      icon: task.pinned ? (
        <Pin aria-label={uiText('Pinned')} className="size-3 shrink-0" />
      ) : undefined,
    },
    status: { content: statusBadge },
    project: { text: task.bot ? task.bot.role : projectName },
    branch:
      !task.bot && !general && displayProject
        ? {
            text: branchDisplay,
            label: branch || 'Local checkout',
            icon: <GitBranch className="size-2.5 shrink-0 opacity-70" />,
          }
        : undefined,
    provider: provider
      ? {
          text: thread.providerName ?? providers[provider]?.name ?? provider,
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
          text: thread.computerName,
          icon: <RuntimeIcon icon={thread.runtimeIcon} className="size-3 shrink-0" />,
        }
      : undefined,
    pulls: thread.linkedPulls.length
      ? {
          content: <span className="inline-flex shrink-0">{pullIndicators}</span>,
        }
      : undefined,
    terminals: thread.terminals
      ? { text: String(thread.terminals), icon: terminalIndicator }
      : undefined,
  }

  return (
    <div
      data-highlighted={selected || undefined}
      className="studio-thread-row group/task relative w-full min-w-0"
    >
      <label
        data-unread={thread.unread || undefined}
        data-read={(!selected && !thread.unread) || undefined}
        data-compact={compact || undefined}
        data-density={density}
        data-custom-thread-row={!!layout || undefined}
        className={cn(
          'studio-thread-card flex w-full min-w-0 cursor-pointer flex-row items-center gap-2 whitespace-normal rounded-xl border border-transparent pl-2.5 pr-2 text-left font-normal transition-colors',
          singleLine
            ? 'min-h-9 py-1.5'
            : comfortable
              ? 'studio-thread-row-two-line studio-thread-row-comfortable items-start gap-2.5 py-2.5'
              : 'studio-thread-row-two-line',
          selected ? 'bg-accent/70 hover:bg-accent/80' : 'hover:bg-accent/40',
        )}
      >
        <input
          type="radio"
          name={groupName}
          value={thread.key}
          checked={selected}
          onChange={onSelect}
          className={cn('size-3.5 shrink-0 accent-primary', comfortable && 'mt-1.5')}
        />
        {layout && layoutValues ? (
          <WorkspaceRowContent layout={layout} values={layoutValues} />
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
                  {projectIcon}
                </span>
              </TooltipTrigger>
              <TooltipContent>{projectName}</TooltipContent>
            </Tooltip>
            <span
              className={cn(
                'studio-thread-card-body flex min-w-0 flex-1',
                singleLine ? 'items-center gap-1.5' : 'flex-col items-stretch',
                comfortable && 'gap-1',
              )}
            >
              <span
                className={cn(
                  'studio-thread-card-title flex min-w-0 items-center gap-1.5 text-control font-medium leading-[18px] tracking-[-0.01em] text-foreground',
                  singleLine ? 'flex-1' : 'w-full',
                  comfortable && 'items-start text-control leading-[19px]',
                )}
              >
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      className={cn('min-w-0 flex-1', comfortable ? 'line-clamp-2' : 'truncate')}
                      data-thread-title
                      data-thread-copy=""
                    >
                      {thread.title}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>{thread.title}</TooltipContent>
                </Tooltip>
                {singleLine && terminalIndicator}
                {minimal && pullIndicators && (
                  <span className="inline-flex shrink-0">{pullIndicators}</span>
                )}
                {!singleLine && statusBadge}
              </span>
              {singleLine && statusBadge}
              {singleLine && executionIcons}
              {!singleLine && (
                <span className="studio-thread-card-context flex min-w-0 items-center gap-1 text-xs">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span
                        className={cn(
                          'truncate',
                          !task.bot &&
                            !general &&
                            displayProject &&
                            'studio-thread-checkout-project',
                        )}
                        data-thread-copy=""
                      >
                        {task.bot ? task.bot.role : projectName}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>{task.bot ? task.bot.role : projectName}</TooltipContent>
                  </Tooltip>
                  {!task.bot && !general && displayProject && (
                    <>
                      <span className="studio-thread-checkout-project" aria-hidden="true">
                        ·
                      </span>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span
                            className="min-w-0 flex-1 truncate text-left"
                            data-thread-branch
                            data-thread-copy=""
                          >
                            {branchDisplay}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>{branch || uiText('Local checkout')}</TooltipContent>
                      </Tooltip>
                    </>
                  )}
                  {task.pinned && <Pin aria-label={uiText('Pinned')} className="size-3 shrink-0" />}
                  <span className="ml-auto inline-flex shrink-0 items-center gap-1">
                    {pullIndicators && (
                      <span className="inline-flex shrink-0">{pullIndicators}</span>
                    )}
                    {terminalIndicator}
                    {executionIcons}
                  </span>
                </span>
              )}
            </span>
          </>
        )}
      </label>
    </div>
  )
}

export function ShareableThreadSectionList({
  groups,
  groupName,
  selectedKey,
  density,
  layout,
  showComputer,
  onSelect,
  onToggleSection,
}: {
  groups: readonly ShareableThreadGroup[]
  groupName: string
  selectedKey: string
  density: 'minimal' | 'compact' | 'comfortable'
  layout?: WorkspaceRowLayout
  showComputer: boolean
  onSelect: (key: string) => void
  onToggleSection: (id: string, nextOpen: boolean) => void
}) {
  return (
    <div className="studio-media-thread-list flex min-w-0 flex-col" data-thread-density={density}>
      {groups.map((group) => {
        const rows =
          group.open &&
          group.threads.map((thread) => (
            <ShareableThreadRow
              key={thread.key}
              thread={thread}
              groupName={groupName}
              selected={selectedKey === thread.key}
              density={density}
              layout={layout}
              showComputer={showComputer}
              onSelect={() => onSelect(thread.key)}
            />
          ))
        if (groups[0]?.id === 'active' && group.id === 'active' && group.open) {
          return (
            <div
              key={group.id}
              data-section={group.id}
              className="studio-thread-section-card mb-1 shrink-0"
            >
              {rows}
            </div>
          )
        }
        return (
          <details
            key={group.id}
            data-section={group.id}
            open={group.open}
            className="group studio-list-section mb-1.5 shrink-0"
          >
            <summary
              onClick={(event) => {
                event.preventDefault()
                onToggleSection(group.id, !group.open)
              }}
              className="studio-list-section-header"
            >
              <ChevronDown size={11} className="studio-list-section-chevron" aria-hidden="true" />
              {['needs-input', 'working', 'waiting', 'snoozed', 'settled'].includes(group.id) && (
                <span className="studio-thread-section-dot" aria-hidden="true" />
              )}
              <span className="min-w-0 truncate">{group.name}</span>
              <span className="tabular-nums opacity-60">{group.total}</span>
            </summary>
            {rows && <div className="studio-thread-section-card mt-0.5">{rows}</div>}
          </details>
        )
      })}
    </div>
  )
}
