import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { BotCall } from '../bots/bot-call'
import { OrchestratorBadges } from '../bots/orchestrator/attach-menu'
import { useThreadChildren } from './use-thread-children'
import * as sideThreadsPanel from '../chat/thread/side-threads-panel'
import { SideThreadAttentionBadge } from '../chat/thread/side-threads-panel'
import { useApplicationState } from '@dovo/studio-core/state'
import { useState, type ReactNode } from 'react'
import {
  runtimeComputerName,
  sideThreadAttentionTarget,
  taskDisplayProject,
  projectDisplayName,
  taskParentReference,
  taskPullStatusFor,
  providerDisplayName,
  countRunningSubagents,
} from '@dovo/protocol'
import { RuntimeIcon } from '@dovo/studio-ui/runtime-icon'
import {
  useStudioHost,
  encodeWorkTarget,
  issueLabel,
  acpHarnessName,
  resolveTaskAgent,
  resolveScopedAgents,
  responses,
  type Task,
  type StudioThreadReference,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useSelectedWorkspace, useWorkspaceLiveRef } from '../workspace-selector'
import {
  Bot,
  Globe,
  Files,
  FileCode2,
  Shapes,
  ShieldCheck,
  GitPullRequest,
  MessageSquare,
  MessagesSquare,
  Monitor,
  Smartphone,
  Terminal,
  FolderSymlink,
  ChevronDown,
  Info,
  GitBranch,
  Plug,
  BookOpen,
  Brain,
  Workflow,
  Phone,
  Check,
} from 'lucide-react'
import {
  HeaderContent,
  Button,
  IconButton,
  Popover,
  ProjectIcon,
  DropdownMenu,
  AgentAvatar,
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  PullRequestIcon,
  cn,
} from '@dovo/studio-ui'
import { retainTaskOwner } from '../list/task-collection'
import { TaskContextMenu } from './task-context-menu'
import { TaskBranchMenu } from './task-branch-menu'
import { TaskPullStatus } from './task-pull-status'
import { taskPullLinks } from './task-pull-links'
import { useThreadInfoContext } from './thread-info-context'
import { BotTitle } from './bot-title'
import {
  threadToolActions,
  type ThreadToolAction,
  type ThreadWorkspaceActions,
} from './thread-workspace-actions'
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

export type TaskSurface =
  | 'bot-settings'
  | 'bot-mcp'
  | 'bot-skills'
  | 'bot-memory'
  | 'bot-routines'
  | 'pull-preview'
  | 'linked-pulls'
  | 'chat'
  | 'changes'
  | 'files'
  | 'terminal'
  | 'browser'
  | 'desktop'
  | 'devices'
  | 'agents'
  | 'side-chats'
  | 'projects'
  | 'artifacts'
  | 'brief'

const noActions: ThreadWorkspaceActions = {}
const compactToolClass =
  'flex cursor-default items-center gap-2 rounded-lg px-2.5 py-2 text-xs outline-none data-[highlighted]:bg-accent/65'
/** A plain accent fill looks the same as hover, so the open state adds the accent color. */
const openThreadInfoClass =
  'border border-primary/35 bg-primary/10 text-foreground hover:bg-primary/15'
const compactToolLabelClass = 'px-2.5 py-1.5 text-micro font-medium text-muted-foreground'

function CompactToolActions({ actions }: { actions: readonly ThreadToolAction[] }) {
  return actions.map(({ id, label, Icon, pressed, run }) => (
    <DropdownMenu.Item key={id} className={compactToolClass} onSelect={run}>
      <Icon aria-hidden="true" className="size-3.5 text-muted-foreground" />
      {label}
      {pressed && <Check aria-hidden="true" className="ml-auto size-3.5" />}
    </DropdownMenu.Item>
  ))
}

function ThreadHeaderIcon({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip disableHoverableContent>
      <TooltipTrigger asChild>
        <span
          role="img"
          aria-label={label}
          tabIndex={0}
          className="studio-thread-header-icon inline-flex shrink-0 items-center rounded-sm p-0.5 focus-visible:outline focus-visible:outline-ring"
        >
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

export function TaskHeader({
  task,
  palette = false,
  parentThread,
  windowRightEdge = true,
  onPullLink,
  surface,
  onSurface,
  compact,
  sidebarVisible,
  hasDiff,
  projectPanelOpen,
  onProjectPanel,
  onCreate,
  addControl,
  toolsControl,
  workspaceActions = noActions,
  botWorkControl,
  onDeselect,
  onProjectDeleted,
  onOpenForkSource,
}: {
  projectPanelOpen: boolean
  onProjectPanel: () => void
  onCreate: () => void
  addControl?: ReactNode
  toolsControl?: ReactNode
  workspaceActions?: ThreadWorkspaceActions
  botWorkControl?: ReactNode
  onDeselect: () => void
  onProjectDeleted?: () => void
  /** Opens the source thread at the message a fork was made from. */
  onOpenForkSource?: (taskId: string, messageId: string) => void
  task: Task
  palette?: boolean
  parentThread?: StudioThreadReference
  windowRightEdge?: boolean
  onPullLink?: (url: string) => boolean
  surface: TaskSurface
  onSurface: (surface: TaskSurface) => void
  compact: boolean
  sidebarVisible: boolean
  hasDiff: boolean
}) {
  const {
    connected,
    connection,
    request,
    activeRuntimeId,
    runtimeIcon,
    executionHost,
    repositories,
    agents,
    defaults,
    acpInstallations,
    artifactsEnabled,
    briefsSupported,
    sessionDesktopsSupported,
    runningSubagents,
    terminals,
    parentKey,
    activeGrants,
  } = useSelectedWorkspace((store: WorkspaceContextValue) => {
    const snap = store.snapshot
    const resolvedParent = !parentThread
      ? taskParentReference(
          task,
          store.activeRuntimeId,
          store.workspace.tasks,
          snap?.runtimeId,
          store.runtimes.map((source) => ({
            runtimeId: source.profile.id,
            runtimeIdentity: source.snapshot?.runtimeId,
            tasks: source.snapshot?.workspace.tasks ?? [],
          })),
        )
      : undefined
    return {
      connected: store.connected,
      connection: store.connection,
      request: store.request,
      activeRuntimeId: store.activeRuntimeId,
      runtimeId: snap?.runtimeId,
      runtimeIcon: snap?.runtimeIcon,
      executionHost: runtimeComputerName({
        profile: store.runtimes.find((entry) => entry.profile.id === store.activeRuntimeId)
          ?.profile,
        snapshot: snap,
      }),
      repositories: store.workspace.repositories,
      agents: store.workspace.agents,
      defaults: snap?.defaults,
      acpInstallations: snap?.acpInstallations,
      artifactsEnabled: snap?.artifactsEnabled === true,
      briefsSupported: snap?.briefsSupported === true,
      sessionDesktopsSupported: snap?.sessionDesktopsSupported === true,
      threadBehaviorSupported: snap?.threadBehaviorSupported === true,
      worktreeDeletionOverrideSupported: snap?.worktreeDeletionOverrideSupported === true,
      threadHandoffsSupported: snap?.threadHandoffsSupported === true,
      linkedCheckoutTemplatesSupported: snap?.linkedCheckoutTemplatesSupported === true,
      runningSubagents: countRunningSubagents(task.id, store.workspace.tasks),
      terminals:
        snap?.terminals.filter((session) => session.taskId === task.id && !session.exited).length ??
        0,
      activeGrants:
        snap?.actionApprovalsSupported === true
          ? (snap.activeSessionGrants ?? []).filter(
              (grant) => !grant.taskId || grant.taskId === task.id,
            )
          : [],
      parentKey: resolvedParent
        ? JSON.stringify([
            resolvedParent.runtimeId,
            resolvedParent.runtimeIdentity,
            resolvedParent.threadId,
            resolvedParent.title,
          ])
        : '',
    }
  })
  const workspaceRef = useWorkspaceLiveRef()
  const childThreads = useThreadChildren(task.id)
  const host = useStudioHost()
  const threadInfo = useThreadInfoContext()
  const [revokingGrantId, setRevokingGrantId] = useState<string | null>(null)
  const revokeGrant = (grantId: string) => {
    if (!connected || revokingGrantId) return
    setRevokingGrantId(grantId)
    void request('/api/approvals/session-grants/revoke', { grantId }, responses.ok)
      .catch(() => {})
      .finally(() => setRevokingGrantId(null))
  }
  const activeGrantsPill = activeGrants.length > 0 && (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          data-header-active-grants=""
          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-status-warning/35 bg-status-warning/10 px-2 text-micro font-medium text-status-warning transition-colors hover:bg-status-warning/20"
          aria-label={`Active session grants (${activeGrants.length})`}
        >
          <ShieldCheck size={12} aria-hidden="true" />
          <span className="tabular-nums">
            {activeGrants.length === 1 ? '1 grant' : `${activeGrants.length} grants`}
          </span>
        </button>
      </Popover.Trigger>
      <Popover.Content
        side="bottom"
        align="end"
        sideOffset={6}
        className="studio-menu-surface z-50 w-72 max-w-[calc(100vw-1rem)] space-y-2 rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-3 text-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-foreground">Active session grants</span>
          {activeGrants.length > 1 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-5 px-1.5 text-micro text-destructive hover:text-destructive"
              disabled={!connected || Boolean(revokingGrantId)}
              onClick={() => {
                for (const grant of activeGrants) {
                  void request(
                    '/api/approvals/session-grants/revoke',
                    { grantId: grant.id },
                    responses.ok,
                  ).catch(() => {})
                }
              }}
            >
              Revoke all
            </Button>
          )}
        </div>
        <ul className="space-y-1.5">
          {activeGrants.map((grant) => (
            <li
              key={grant.id}
              className="flex items-center justify-between gap-2 rounded-md border border-border-hairline bg-surface-inset/50 px-2 py-1"
            >
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="min-w-0 truncate text-foreground">{grant.label}</span>
                </TooltipTrigger>
                <TooltipContent>{grant.label}</TooltipContent>
              </Tooltip>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-5 shrink-0 px-1.5 text-micro text-muted-foreground hover:text-foreground"
                disabled={!connected || revokingGrantId === grant.id}
                onClick={() => revokeGrant(grant.id)}
              >
                Turn off
              </Button>
            </li>
          ))}
        </ul>
      </Popover.Content>
    </Popover.Root>
  )
  const parent: StudioThreadReference | undefined =
    parentThread ??
    (parentKey
      ? (() => {
          const [pRuntimeId, pRuntimeIdentity, pThreadId, pTitle] = JSON.parse(parentKey) as [
            string | null,
            string | undefined,
            string,
            string,
          ]
          return {
            runtimeId: pRuntimeId,
            runtimeIdentity: pRuntimeIdentity,
            threadId: pThreadId,
            title: pTitle,
          }
        })()
      : undefined)
  const parentTitle = Array.from(parent?.title ?? '')
  const parentTitleMiddle = Math.ceil(parentTitle.length / 2)
  const parentCrumb = parent && (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="studio-titlebar-parent"
            aria-label={`Open parent thread ${parent.title}`}
            disabled={!host.openThread}
            onClick={() => host.openThread?.(parent)}
          >
            <span className="studio-titlebar-parent-start">
              {parentTitle.slice(0, parentTitleMiddle).join('')}
            </span>
            <span className="studio-titlebar-parent-end">
              <span>{parentTitle.slice(parentTitleMiddle).join('')}</span>
            </span>
          </button>
        </TooltipTrigger>
        <TooltipContent>{parent.title}</TooltipContent>
      </Tooltip>
      <span hidden={!!task.bot} className="studio-titlebar-divider" aria-hidden="true">
        /
      </span>
    </>
  )
  const forkSource = !task.bot && !parent ? task.forkedFrom : undefined
  const forkSourceButton = forkSource && (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="max-w-48 truncate text-xs text-muted-foreground hover:text-foreground hover:underline"
          onClick={() => {
            if (forkSource.messageId && onOpenForkSource)
              onOpenForkSource(forkSource.taskId, forkSource.messageId)
            else host.navigate({ viewId: 'tasks', entityId: forkSource.taskId })
          }}
        >
          Forked from {forkSource.title}
        </button>
      </TooltipTrigger>
      <TooltipContent>Forked from {forkSource.title}</TooltipContent>
    </Tooltip>
  )
  const repo = repositories.find((r) => r.id === task.repositoryId)
  const displayProject = taskDisplayProject(task, repositories)
  const projectName = projectDisplayName(displayProject, 'Project')
  const hasProject = !task.bot && !!displayProject && displayProject.kind !== 'scratch'
  const projectIcon = (
    <ProjectIcon repository={displayProject} className="size-4 rounded-full bg-muted" />
  )
  const [menuError, setMenuError] = useApplicationState('')
  const linkedPulls = taskPullLinks(task)
  const agent = resolveTaskAgent(
    task,
    resolveScopedAgents(defaults, task.bot ? undefined : repo, agents),
  )
  const provider = task.harnessHandoff?.provider ?? task.turns?.at(-1)?.provider ?? agent?.provider
  const harness =
    (agent && agent.provider === provider
      ? acpHarnessName(agent, acpInstallations ?? [])
      : undefined) ??
    (provider && providerDisplayName(provider))
  const primaryPull = linkedPulls[0]
  const pullStatus = primaryPull && taskPullStatusFor(task, primaryPull.url)
  const failedChecks = pullStatus?.state === 'open' && pullStatus.checks === 'failed'
  const owner = retainTaskOwner(undefined, {
    runtimeId: activeRuntimeId,
    connection: connection ?? undefined,
    address: connection?.address,
    name: executionHost ?? 'Selected computer',
    online: connected,
    workspace: workspaceRef.current.workspace,
    snapshot: workspaceRef.current.snapshot,
  })
  const uiText = useInterfaceText()
  const harnessContext = provider && harness && (
    <ThreadHeaderIcon label={harness}>
      <AgentAvatar
        provider={provider}
        harness={agent && agent.provider === provider ? agent : undefined}
        className="size-3.5 shrink-0"
      />
    </ThreadHeaderIcon>
  )
  const machineContext = (
    <ThreadHeaderIcon label={executionHost ?? uiText('Selected computer')}>
      <RuntimeIcon icon={runtimeIcon} className="size-3.5 shrink-0" />
    </ThreadHeaderIcon>
  )
  const pullContext = primaryPull && (
    <Button
      variant="ghost"
      size="sm"
      className={cn('h-6 shrink-0 gap-1 px-1.5 text-micro', failedChecks && 'text-destructive')}
      aria-label={
        linkedPulls.length > 1 ? uiText('Linked pull requests') : `PR #${primaryPull.number}`
      }
      title={failedChecks ? uiText('Checks failed') : primaryPull.title}
      onClick={() => {
        if (linkedPulls.length > 1) onSurface('linked-pulls')
        else if (
          !onPullLink?.(primaryPull.url) &&
          !host.openPullLink?.(primaryPull.url, {
            runtimeId: activeRuntimeId ?? undefined,
            repositoryId: task.repositoryId,
          })
        ) {
          if (host.openExternalLink) void host.openExternalLink(primaryPull.url)
          else window.open(primaryPull.url, '_blank', 'noopener,noreferrer')
        }
      }}
    >
      <PullRequestIcon size={13} state={pullStatus?.state} draft={pullStatus?.draft} />
      {linkedPulls.length > 1
        ? uiText('{value0} PRs', { value0: linkedPulls.length })
        : `#${primaryPull.number}`}
      {failedChecks && <span>{uiText('Checks failed')}</span>}
    </Button>
  )
  const orchestratorBadges = <OrchestratorBadges task={task} runtimeId={activeRuntimeId} />
  const sideAttention = useSideThreadAttentionKind(task.id)
  const surfaces = [
    ['chat', 'Chat', MessageSquare, 0],
    ['files', 'Files', Files, 0],
    ...(task.bot
      ? [
          ['bot-settings', 'Settings', Bot, 0] as const,
          ['bot-mcp', 'MCP servers', Plug, 0] as const,
          ['bot-skills', 'Skills', BookOpen, 0] as const,
          ['bot-memory', 'Memory', Brain, 0] as const,
          ['bot-routines', 'Routines', Workflow, 0] as const,
        ]
      : [
          [
            'projects',
            'Linked projects',
            FolderSymlink,
            task.linkedCheckouts?.length ?? 0,
          ] as const,
        ]),
    ...(artifactsEnabled ? [['artifacts', 'Artifacts', Shapes, 0] as const] : []),
    ...(briefsSupported ? [['brief', 'Brief', BookOpen, 0] as const] : []),
    ...(hasDiff ? [['changes', 'Diff', FileCode2, task.files.length] as const] : []),
    ...(linkedPulls.length
      ? [['linked-pulls', 'Linked PRs', GitPullRequest, linkedPulls.length] as const]
      : []),
    ['agents', 'Agents', Bot, task.subagents?.length ?? 0],
    ['terminal', 'Terminal', Terminal, terminals],
    ['browser', 'Preview', Globe, 0],
    ...(sessionDesktopsSupported && !task.bot ? [['desktop', 'Desktop', Monitor, 0] as const] : []),
    ['devices', 'Devices', Smartphone, 0],
    [
      'side-chats',
      task.bot ? 'Side threads' : 'Side chats',
      MessagesSquare,
      (task.sideChats?.length ?? 0) + childThreads.length,
    ],
  ] as const
  const toolActions = threadToolActions(workspaceActions, uiText)
  const reviewActions = toolActions.filter(({ group }) => group === 'review')
  const titleMenu = (registerPalette = false) => (
    <TaskContextMenu
      key={task.id}
      dropdown
      palette={registerPalette}
      task={task}
      owner={owner}
      selected
      busy={false}
      onOpen={() => {}}
      onCreate={onCreate}
      onFilter={onCreate}
      onDeselect={onDeselect}
      onProjectDeleted={onProjectDeleted}
      onError={setMenuError}
      workspaceActions={workspaceActions}
      toolsMenu={
        compact && (
          <>
            <DropdownMenu.Label className={compactToolLabelClass}>Tools</DropdownMenu.Label>
            {surfaces.map(([id, label, Icon]) => (
              <DropdownMenu.Item
                key={id}
                className={compactToolClass}
                aria-current={surface === id ? 'page' : undefined}
                onSelect={() => onSurface(id)}
              >
                <Icon className="size-3.5 text-muted-foreground" />
                {label}
                {id === 'side-chats' && sideAttention && (
                  <SideThreadAttentionBadge kind={sideAttention} />
                )}
              </DropdownMenu.Item>
            ))}
            <CompactToolActions
              actions={toolActions.filter(({ group }) => group === 'workspace')}
            />
            {reviewActions.length > 0 && (
              <DropdownMenu.Group aria-label={uiText('Review & checks')}>
                <DropdownMenu.Label aria-hidden="true" className={compactToolLabelClass}>
                  {uiText('Review & checks')}
                </DropdownMenu.Label>
                <CompactToolActions actions={reviewActions} />
              </DropdownMenu.Group>
            )}
            <DropdownMenu.Separator className="my-1 h-px bg-border/70" />
          </>
        )
      }
    >
      <button
        type="button"
        aria-label="Thread actions"
        className={cn(
          'group/title inline-flex max-w-full min-w-0 items-center rounded-[var(--radius-control)] align-middle transition-colors focus-visible:outline-2 focus-visible:outline-primary',
          !task.bot && '-mx-1.5 min-h-6 gap-1 px-1.5 py-0.5 text-left hover:bg-control-hover',
        )}
      >
        {task.bot ? (
          <BotTitle name={task.title} avatar={task.bot.avatar} pinned={task.pinned} />
        ) : (
          <>
            <span className="truncate">{task.title}</span>
            <ChevronDown
              size={14}
              className="shrink-0 text-muted-foreground transition-colors group-hover/title:text-foreground"
            />
          </>
        )}
      </button>
    </TaskContextMenu>
  )
  const branch =
    repo?.kind === 'scratch'
      ? 'No project'
      : task.checkoutBranch ||
        (task.execution === 'worktree' ? 'Worktree' : repo?.branch || 'Local checkout')
  const [calling, setCalling] = useState(false)
  const actions = task.bot ? (
    <Button
      variant="ghost"
      size="sm"
      disabled={!connected || task.bot.state !== 'active' || !!task.replica}
      onClick={() => setCalling(true)}
    >
      <Phone size={15} /> Call
    </Button>
  ) : (
    <>
      {compact ? (
        <IconButton
          label={projectPanelOpen ? 'Hide thread info' : 'Show thread info'}
          aria-pressed={projectPanelOpen}
          aria-expanded={projectPanelOpen}
          aria-controls={threadInfo?.panelId}
          onClick={onProjectPanel}
          className={cn('size-7', projectPanelOpen && openThreadInfoClass)}
        >
          <Info size={15} />
        </IconButton>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          aria-label={projectPanelOpen ? 'Hide thread info' : 'Show thread info'}
          aria-description={branch}
          aria-pressed={projectPanelOpen}
          aria-expanded={projectPanelOpen}
          aria-controls={threadInfo?.panelId}
          onClick={onProjectPanel}
          title={`${branch} · Thread info`}
          data-thread-info-trigger
          className={cn(
            'h-7 min-w-0 shrink-0 gap-2 rounded-full border border-border-hairline bg-control-bg/70 px-3 text-xs font-normal text-muted-foreground hover:bg-control-hover',
            projectPanelOpen && openThreadInfoClass,
          )}
        >
          <GitBranch size={13} className="shrink-0" aria-hidden="true" />
          <span data-thread-info-branch className="max-w-36 truncate">
            {branch}
          </span>
          <ChevronDown size={12} className="shrink-0" aria-hidden="true" />
        </Button>
      )}
    </>
  )
  return (
    <>
      {calling && task.bot && (
        <BotCall
          key={`${activeRuntimeId}:${connection?.address}:${connection?.token}:${task.id}`}
          task={task}
          onClose={() => setCalling(false)}
        />
      )}
      {!compact && (
        <HeaderContent>
          <header
            className="studio-task-thread-header studio-pane-header"
            data-sidebar={sidebarVisible}
            data-window-edge
            data-window-right-edge={windowRightEdge || undefined}
          >
            {!task.bot && projectIcon}
            <nav className="studio-titlebar-heading min-w-0" aria-label="Thread breadcrumb">
              {!task.bot && (
                <span className="studio-titlebar-project" data-thread-project>
                  {projectName}
                </span>
              )}
              <span
                hidden={!!task.bot}
                className="studio-titlebar-divider"
                data-thread-project
                aria-hidden="true"
              >
                /
              </span>
              {parentCrumb}
              {forkSourceButton}
              <Tooltip>
                <TooltipTrigger asChild>
                  <h1 className="studio-titlebar-task min-w-0" aria-current="page">
                    {titleMenu()}
                  </h1>
                </TooltipTrigger>
                <TooltipContent>{task.title}</TooltipContent>
              </Tooltip>
            </nav>
            {addControl}
            <span className="studio-pane-shoulder" aria-hidden="true" />
            {botWorkControl}
            {!task.bot && (
              <div className="studio-thread-header-context items-center gap-2 text-micro text-muted-foreground">
                {runningSubagents > 0 && (
                  <button
                    type="button"
                    data-header-running-agents=""
                    className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full bg-accent/70 px-2 text-micro font-medium text-foreground transition-colors hover:bg-accent"
                    aria-label={uiText('{count} running workers', { count: runningSubagents })}
                    onClick={() => onSurface('agents')}
                  >
                    <span className="size-1.5 animate-pulse rounded-full bg-primary" aria-hidden />
                    <span className="tabular-nums">
                      {runningSubagents === 1
                        ? uiText('1 worker')
                        : uiText('{count} workers', { count: runningSubagents })}
                    </span>
                  </button>
                )}
                {activeGrantsPill}
                {orchestratorBadges}
                {pullContext}
                {harnessContext}
                {machineContext}
                {hasDiff && task.files.length > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 shrink-0 gap-1 px-1.5 text-micro"
                    aria-label={uiText('Review {value0} changed files', {
                      value0: task.files.length,
                    })}
                    onClick={() => onSurface('changes')}
                  >
                    <FileCode2 size={13} />
                    {task.files.length}
                  </Button>
                )}
              </div>
            )}
            {actions}
            {toolsControl}
          </header>
        </HeaderContent>
      )}
      <header
        className={cn(
          '@container min-h-9 shrink-0 flex-wrap items-center gap-2 border-b px-2.5 py-1',
          compact ? 'flex' : 'hidden',
        )}
      >
        <div className="min-w-0 flex-1 basis-full @min-[30rem]:basis-0">
          <nav
            className={cn('studio-titlebar-heading text-xs', task.bot && 'justify-center')}
            aria-label="Thread breadcrumb"
          >
            {hasProject && projectIcon}
            {parentCrumb}
            <span className="studio-titlebar-task min-w-0" aria-current="page">
              {titleMenu(palette)}
            </span>
          </nav>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-micro text-muted-foreground">
            {hasProject && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="max-w-36 truncate">{projectName}</span>
                </TooltipTrigger>
                <TooltipContent>{projectName}</TooltipContent>
              </Tooltip>
            )}
            {runningSubagents > 0 && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent/70 px-1.5 py-0.5 text-micro font-medium text-foreground transition-colors hover:bg-accent"
                    aria-label={uiText('{count} running workers', { count: runningSubagents })}
                    onClick={() => onSurface('agents')}
                  >
                    <span className="size-1.5 animate-pulse rounded-full bg-primary" aria-hidden />
                    {runningSubagents} {runningSubagents === 1 ? 'worker' : 'workers'}
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  {runningSubagents} running {runningSubagents === 1 ? 'worker' : 'workers'}
                </TooltipContent>
              </Tooltip>
            )}
            {activeGrantsPill}
            {!task.bot && !projectPanelOpen && (
              <>
                {forkSourceButton}
                {orchestratorBadges}
                <TaskPullStatus task={task} onPullLink={onPullLink} />
                {harnessContext}
                {!repo?.kind && (
                  <TaskBranchMenu
                    task={task}
                    label={
                      task.checkoutBranch ||
                      (task.execution === 'worktree'
                        ? 'Worktree'
                        : repo?.branch || 'Local checkout')
                    }
                  />
                )}
                {machineContext}
                {!connected && <span className="shrink-0">{uiText('Offline')}</span>}
                {task.workItem && (
                  <Button
                    size="sm"
                    variant="link"
                    className="h-auto p-0 text-micro"
                    title={task.workItem.title}
                    onClick={() => {
                      if (!task.workItem) return
                      host.navigate({
                        viewId:
                          task.workItem.kind === 'issue'
                            ? task.workItem.jiraSourceId
                              ? 'jira'
                              : 'issues'
                            : 'pipelines',
                        entityId: encodeWorkTarget({
                          ...(task.workItem.kind === 'issue' && task.workItem.jiraSourceId
                            ? {
                                jiraSourceId: task.workItem.jiraSourceId,
                              }
                            : {
                                repositoryId: task.repositoryId,
                              }),
                          id: task.workItem.id,
                          url: task.workItem.url,
                        }),
                      })
                    }}
                  >
                    {task.workItem.kind === 'issue' ? 'Issue' : 'Run'}{' '}
                    {issueLabel(task.workItem.id)}
                  </Button>
                )}
                {linkedPulls.length === 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-5 shrink-0 gap-1 px-1.5 text-micro text-muted-foreground hover:text-foreground"
                    aria-label="Manage linked pull requests"
                    onClick={onProjectPanel}
                  >
                    <GitPullRequest size={12} />
                    Link PR
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
        <div className="ml-auto flex min-w-0 max-w-full items-center gap-1">
          {compact && !projectPanelOpen && (
            <div
              role="group"
              aria-label="Thread workspace"
              className="flex min-w-0 items-center overflow-x-auto rounded-[var(--radius-control)] border border-border-hairline bg-surface-inset/75 p-0.5"
            >
              {surfaces
                .filter(([id]) => id !== 'devices' && id !== 'side-chats')
                .map(([id, label, Icon, count]) => (
                  <Button
                    key={id}
                    size="sm"
                    variant="ghost"
                    aria-label={label}
                    title={label}
                    aria-pressed={surface === id}
                    onClick={() => onSurface(id)}
                    className={cn(
                      'gap-1 rounded-[var(--radius-sm)] text-micro',
                      compact ? 'size-7 px-1.5' : 'size-7 sm:h-7 sm:w-auto sm:px-2',
                      surface === id && 'bg-card text-foreground',
                    )}
                  >
                    <Icon className="size-3.5" />
                    {!compact && <span className="hidden sm:inline">{label}</span>}
                    {count > 0 && (
                      <span className="hidden text-micro tabular-nums text-muted-foreground md:inline">
                        {count}
                      </span>
                    )}
                  </Button>
                ))}
            </div>
          )}
          {compact && actions}
        </div>
        {compact && botWorkControl && (
          <div className="flex w-full justify-end">{botWorkControl}</div>
        )}
      </header>
      {menuError && (
        <p role="alert" className="px-3 py-1 text-xs text-destructive">
          {menuError}
        </p>
      )}
    </>
  )
}
