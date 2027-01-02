import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { canToggleCaptain } from '../captains/captain-actions'
import { DirectorPromotion } from '../directors/director-promotion'
import { ThreadInfoSettingsSlot } from './thread-info-panel'
import { ThreadInfoUsage } from './thread-info-usage'
import { ChatTerminalHandoffBanner } from '../bots/usage-roster-and-handoff'
import { ThreadSharing } from '../chat/thread-sharing'
import { useRepositoryOpen } from '@dovo/studio-core/repository-open'
import { ExecutionGraphPanel } from './execution-graph-panel'
import { ProjectMemoryCard } from './project-memory-card'
import { CompletionWatches } from './completion-watches'
import { threadToolActions, type ThreadWorkspaceActions } from './thread-workspace-actions'
import { TaskAgentLineage } from './task-agent-lineage'
import { taskPullStatusFor } from '@dovo/protocol'
import {
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Schema } from 'effect'
import {
  acpHarnessName,
  builtInAgentDefinition,
  canChangeTaskCheckout,
  harnessDisplayName,
  isFastServiceTier,
  runtimeComputerName,
  mutableStruct,
  repositoryOpenTargets,
  type RepositoryOpenTarget,
  type ThreadInfoSectionId,
  orderedThreadInfoSections,
  threadInfoSummarySections,
  resolveTaskAgent,
  isDirector,
  resolveScopedAgents,
  modelDisplayName,
  reasoningShortLabel,
} from '@dovo/protocol'
import { useApplicationState } from '@dovo/studio-core/state'
import {
  providers,
  useAppPreferences,
  updateAppPreferences,
  useStudioHost,
  useRuntimeReleaseCheck,
  runtimeUpdate,
  responses,
  type Task,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import {
  AgentAvatar,
  Button,
  ProjectIcon,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DropdownMenu,
  RepositoryOpenItems,
  IconButton,
  useModelLabel,
} from '@dovo/studio-ui'
import {
  FolderOpen,
  FolderSymlink,
  MessageCircleDashed,
  ChevronDown,
  Download,
  GitCommitHorizontal,
  GitPullRequest,
  FileDiff,
  Terminal,
  MoreHorizontal,
  CheckCircle2,
  ArrowUp,
  Plus,
  Bot,
  Layers,
  Rocket,
  SlidersHorizontal,
  WandSparkles,
  Zap,
} from 'lucide-react'
import { RepositoryActions } from '@dovo/extension-scm/repository-actions'
import { gitPrimaryAction } from './git-primary-action'
import { useLiveRefreshState } from './live-refresh'
import { BackgroundRefreshIssue } from './background-refresh-notice'
import { taskPullLinks } from './task-pull-links'
import { TaskPullLinkDialog } from '../dialogs/task-pull-link-dialog'
import { TaskBranchMenu } from './task-branch-menu'
import { TaskProjectActions } from './task-project-actions'
import { ThreadServers } from './thread-servers'
import { TaskWaitingPanel } from './task-waiting-panel'
import { TaskPullStatus } from './task-pull-status'
import { fileStats, DiffAmounts } from '../files/presentation'
import type { TaskSurface } from './task-header'

function GitActionsScrollArea({
  reviewing,
  children,
}: {
  reviewing: boolean
  children: ReactNode
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const [moreBelow, setMoreBelow] = useState(false)
  useLayoutEffect(() => {
    const frame = viewport.current
    const body = content.current
    if (!frame || !body) return
    const measure = () =>
      setMoreBelow(!reviewing && frame.scrollHeight - frame.scrollTop - frame.clientHeight > 2)
    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    observer.observe(body)
    frame.addEventListener('scroll', measure, { passive: true })
    measure()
    return () => {
      observer.disconnect()
      frame.removeEventListener('scroll', measure)
    }
  }, [reviewing])
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={viewport} data-git-actions-scroll className="min-h-0 flex-1 overflow-y-auto">
        <div ref={content} className={reviewing ? 'h-full min-h-0' : undefined}>
          {children}
        </div>
      </div>
      {moreBelow && (
        <div data-git-scroll-continuation className="studio-scroll-gutter-match shrink-0">
          <div className="flex h-6 items-center justify-center gap-1 border-t text-xs text-muted-foreground">
            <ChevronDown size={14} aria-hidden="true" />
            More Git & project actions below
          </div>
        </div>
      )}
    </div>
  )
}

const noActions: ThreadWorkspaceActions = {}

export function TaskProjectPanel({
  task,
  active = true,
  onPullLink,
  onTerminal,
  onSurface,
  onBrowser,
  workspaceActions = noActions,
  onClose,
}: {
  task: Task
  active?: boolean
  workspaceActions?: ThreadWorkspaceActions
  /** Closes the panel, so that it does not cover the tool it opened. */
  onClose?: () => void
  onPullLink?: (url: string) => boolean
  onTerminal?: (terminalId: string) => void
  onSurface: (surface: TaskSurface) => void
  onBrowser?: (url: string) => void
}) {
  const uiText = useInterfaceText()

  const {
    repositories,
    agents,
    planLimits,
    defaults,
    acpInstallations,
    runtimeHost,
    releaseVersion,
    releaseDistribution,
    desktopApp,
    chatTerminalHandoffSupported,
    gitPushCancelSupported,
    threadExecutionOwner,
    canDirect,
    connected,
    connection,
    request,
    activeRuntimeId,
    activeRuntimeProfile,
  } = useSelectedWorkspace((store) => ({
    repositories: store.workspace.repositories,
    agents: store.workspace.agents,
    planLimits: store.workspace.planLimits,
    defaults: store.snapshot?.defaults,
    acpInstallations: store.snapshot?.acpInstallations,
    runtimeHost: store.snapshot?.runtimeHost,
    releaseVersion: store.snapshot?.releaseVersion,
    releaseDistribution: store.snapshot?.releaseDistribution,
    desktopApp: store.snapshot?.desktopApp,
    chatTerminalHandoffSupported: store.snapshot?.chatTerminalHandoffSupported === true,
    gitPushCancelSupported: store.snapshot?.gitPushCancelSupported === true,
    threadExecutionOwner: store.snapshot?.threadExecutionOwners?.[task.id],
    canDirect: canToggleCaptain(task, store.snapshot),
    connected: store.connected,
    connection: store.connection,
    request: store.request,
    activeRuntimeId: store.activeRuntimeId,
    activeRuntimeProfile: store.runtimes.find((entry) => entry.profile.id === store.activeRuntimeId)
      ?.profile,
  }))
  const updates = useRuntimeReleaseCheck()
  const serverUpdate = runtimeUpdate(
    { releaseVersion, releaseDistribution, desktopApp },
    updates.releases,
  )
  const host = useStudioHost()
  const [commitBusy, setCommitBusy] = useApplicationState(false)
  const [pushInFlight, setPushInFlight] = useState(false)
  const [cancelingPush, setCancelingPush] = useState(false)
  const [commitStatus, setCommitStatus] = useApplicationState('')
  const committing = useRef(false)
  const cancelPush = () => {
    if (!pushInFlight || cancelingPush || !connected || !repo) return
    setCancelingPush(true)
    void request('/api/scm/push/cancel', { repositoryId: repo.id, taskId: task.id }, responses.ok)
      .catch(() => {})
      .finally(() => setCancelingPush(false))
  }
  const commitAndPush = async (push = true) => {
    if (committing.current) return
    committing.current = true
    setCommitBusy(true)
    if (push) setPushInFlight(true)
    setCommitStatus('')
    try {
      const generated = await request(
        '/api/tasks/commit-message',
        { id: task.id },
        mutableStruct({ message: Schema.String }),
      )
      const result = await request(
        '/api/tasks/commit',
        { id: task.id, message: generated.message, push },
        mutableStruct({ commit: Schema.String, pushError: Schema.optional(Schema.String) }),
      )
      setCommitStatus(
        result.pushError
          ? `Committed ${result.commit.slice(0, 8)}; push failed: ${result.pushError}`
          : `${push ? 'Committed and pushed' : 'Committed'} ${result.commit.slice(0, 8)}`,
      )
    } catch (cause) {
      setCommitStatus(cause instanceof Error ? cause.message : String(cause))
    } finally {
      try {
        await refreshGit()
      } catch (cause) {
        setCommitStatus(cause instanceof Error ? cause.message : String(cause))
      } finally {
        committing.current = false
        setCommitBusy(false)
        setPushInFlight(false)
      }
    }
  }
  const [gitOpen, setGitOpen] = useApplicationState(false)
  const [gitReview, setGitReview] = useApplicationState(false)
  const [linking, setLinking] = useApplicationState(false)
  const [openError, setOpenError] = useApplicationState('')
  const [openBusy, setOpenBusy] = useApplicationState(false)
  const { preferredRepositoryOpenTarget, threadInfoSections, threadInfoOrder } = useAppPreferences()
  const show = (id: ThreadInfoSectionId) => threadInfoSections[id] !== false
  const contentId = useId()
  const scope = JSON.stringify([activeRuntimeId, task.id])
  const [detailsScope, setDetailsScope] = useState<string>()
  const details = detailsScope === scope
  const openRepository = useRepositoryOpen()
  const openTarget = (target: RepositoryOpenTarget) => {
    if (openBusy || !repo) return
    setOpenBusy(true)
    setOpenError('')
    void openRepository({ repositoryId: repo.id, taskId: task.id }, target)
      .then(() => updateAppPreferences({ preferredRepositoryOpenTarget: target }))
      .catch((cause: unknown) =>
        setOpenError(cause instanceof Error ? cause.message : String(cause)),
      )
      .finally(() => setOpenBusy(false))
  }

  const linkedPulls = taskPullLinks(task)
  const displayedPulls: { number: number; url: string; title: string }[] = [...linkedPulls]
  if (task.pullStatus && !displayedPulls.some((pull) => pull.url === task.pullStatus?.url))
    displayedPulls.unshift({ ...task.pullStatus, title: task.title })
  const repo = repositories.find((r) => r.id === task.repositoryId)
  const scopedAgents = resolveScopedAgents(defaults, task.bot ? undefined : repo, agents)
  const agent = resolveTaskAgent(task, scopedAgents)
  const displayHarness = task.pendingHarness?.harness ?? agent
  const customAgent =
    !task.pendingHarness && !!agent && !!task.agentId && !builtInAgentDefinition(task.agentId)
  const savedModelName = useModelLabel(connection?.address, displayHarness)
  const modelName = displayHarness ? modelDisplayName(displayHarness.model, savedModelName) : ''
  const harnessName = displayHarness
    ? (acpHarnessName(displayHarness, acpInstallations ?? []) ??
      providers[displayHarness.provider]?.short ??
      harnessDisplayName(displayHarness, acpInstallations ?? []))
    : ''
  const automaticSelection = task.modelSelection === 'auto' || task.modelSelection === 'smart'
  const reasoning = automaticSelection
    ? task.modelSelectionDifficulty || 'auto'
    : task.modelSelection
      ? ''
      : displayHarness?.reasoning || ''
  const reasoningLabel = reasoningShortLabel(reasoning)
  const fastMode =
    !task.modelSelection && !!displayHarness && isFastServiceTier(displayHarness.serviceTier)
  const ModeIcon = task.modelSelection
    ? { inherit: Layers, auto: SlidersHorizontal, smart: WandSparkles }[task.modelSelection]
    : undefined
  const modeLabel = task.modelSelection
    ? { inherit: 'Inherit', auto: 'Tune', smart: 'Maestro' }[task.modelSelection]
    : ''
  const harnessLeadLabel = customAgent
    ? [agent.name, harnessName && harnessName !== agent.name ? harnessName : '']
        .filter(Boolean)
        .join(' · ')
    : harnessName
  const agentTooltip = task.modelSelection
    ? [modeLabel, reasoningLabel].filter(Boolean).join(' · ')
    : displayHarness
      ? [harnessLeadLabel, modelName, reasoningLabel].filter(Boolean).join(' · ')
      : undefined
  const summarySection = (id: ThreadInfoSectionId) =>
    (threadInfoSummarySections.has(id) || id === 'lineage') &&
    (id !== 'pulls' || displayedPulls.length > 0) &&
    (id !== 'changes' || task.files.length > 0)
  const gitKey = JSON.stringify([
    activeRuntimeId,
    connection?.address,
    connection?.token,
    connection?.runtimeId,
    task.id,
    task.repositoryId,
    repo?.path,
    task.execution,
    task.existingWorktreePath,
    task.checkoutBranch,
  ])
  const [gitResult, setGitResult] = useApplicationState<{
    key: string
    state: Schema.Schema.Type<typeof responses.gitActionState>
  } | null>(null)
  const gitState = gitResult?.key === gitKey ? gitResult.state : null
  const gitReady =
    connected &&
    !!repo &&
    !repo.kind &&
    !(task.execution === 'worktree' && !task.existingWorktreePath && canChangeTaskCheckout(task))
  const gitTarget = useRef({ key: gitKey, request })
  gitTarget.current = { key: gitKey, request }
  const gitRead = useRef(0)
  const refreshGit = useCallback(async () => {
    const read = ++gitRead.current
    const state = await request(
      '/api/scm/action-state',
      { repositoryId: task.repositoryId, taskId: task.id },
      responses.gitActionState,
    )
    if (
      gitTarget.current.key === gitKey &&
      gitTarget.current.request === request &&
      gitRead.current === read
    )
      setGitResult({ key: gitKey, state })
  }, [request, task.repositoryId, task.id, gitKey])
  const { error: gitError, retry: retryGit } = useLiveRefreshState(gitReady, refreshGit)
  const mutable = gitReady && !!gitState && !gitError && !commitBusy && task.status !== 'running'
  const pushAvailable =
    !!gitState?.canPush && (gitState.ahead > 0 || !gitState.tracking) && gitState.behind === 0
  const pushBranch = async () => {
    if (committing.current || !repo) return
    committing.current = true
    setCommitBusy(true)
    setPushInFlight(true)
    setCommitStatus('')
    try {
      await request('/api/scm/push', { repositoryId: repo.id, taskId: task.id }, responses.ok)
      setCommitStatus('Branch pushed')
    } catch (cause) {
      setCommitStatus(cause instanceof Error ? cause.message : String(cause))
    } finally {
      try {
        await refreshGit()
      } catch (cause) {
        setCommitStatus(cause instanceof Error ? cause.message : String(cause))
      } finally {
        committing.current = false
        setCommitBusy(false)
        setPushInFlight(false)
      }
    }
  }
  const primary = gitPrimaryAction(gitState, linkedPulls.length > 0)
  const hasPrimaryAction = primary === 'Open PR' || !!gitState?.dirty || pushAvailable
  const gitSummary = gitError
    ? `Git status unavailable: ${gitError}`
    : !connected
      ? 'Connect to refresh Git status'
      : !gitReady
        ? 'Checkout starts with the first message'
        : !gitState
          ? 'Checking Git status…'
          : `${gitState.dirty ? 'Uncommitted changes' : 'Clean'} · ${gitState.upstreamStatus === 'gone' ? 'Missing upstream · ' + gitState.upstream : gitState.upstreamStatus === 'unknown' ? 'Upstream counts unavailable' : !gitState.tracking ? 'No upstream' : gitState.ahead || gitState.behind ? `${gitState.ahead} ahead · ${gitState.behind} behind` : 'Synced'}`
  const linkedProjects = task.pendingLinkedCheckouts ?? task.linkedCheckouts ?? []
  const openPull = (url: string) => {
    if (!onPullLink?.(url) && !host.openPullLink?.(url)) {
      if (host.openExternalLink) void host.openExternalLink(url)
      else window.open(url, '_blank', 'noopener,noreferrer')
    }
  }
  const primaryAction = () => {
    if (primary === 'Commit & push') void commitAndPush()
    else if (primary === 'Commit') void commitAndPush(false)
    else if (primary === 'Push branch') void pushBranch()
    else if (primary === 'Open PR') openPull(linkedPulls[0]!.url)
    else setGitOpen(true)
  }
  const executionHost = runtimeComputerName({
    profile: activeRuntimeProfile,
    snapshot: { runtimeHost: task.turns?.at(-1)?.runtimeHost ?? runtimeHost },
  })
  const stats = useMemo(
    () =>
      task.files.reduce(
        (sum, file) => {
          const stats = fileStats(file)
          return {
            additions: sum.additions + stats.additions,
            deletions: sum.deletions + stats.deletions,
          }
        },
        { additions: 0, deletions: 0 },
      ),
    [task.files],
  )
  const toolActions = threadToolActions(workspaceActions, uiText)
  const gitActions = (
    <div className="grid gap-2">
      {!show('project') && (
        <p className="text-xs text-muted-foreground" role="status">
          {gitSummary}
        </p>
      )}
      {repo && !repo.kind && (
        <div className="flex min-w-0 items-center gap-2" data-thread-git-actions>
          {hasPrimaryAction ? (
            <Button
              size="sm"
              className="studio-thread-primary-action h-9 min-w-0 flex-1 gap-2 text-xs"
              disabled={
                primary === 'Open PR'
                  ? commitBusy
                  : !mutable || (!gitState?.dirty && !pushAvailable)
              }
              onClick={primaryAction}
              title={
                gitError ||
                (commitBusy
                  ? 'Updating Git status…'
                  : !gitState
                    ? 'Checking Git status…'
                    : primary === 'Open PR'
                      ? primary
                      : !gitState.dirty && !pushAvailable
                        ? 'No changes to commit or push'
                        : primary)
              }
            >
              {primary === 'Open PR' ? (
                <GitPullRequest size={15} />
              ) : primary === 'Push branch' ? (
                <ArrowUp size={15} />
              ) : (
                <GitCommitHorizontal size={15} />
              )}
              {commitBusy ? 'Working…' : primary}
            </Button>
          ) : commitBusy || (gitReady && !gitError && !!gitState?.behind) ? (
            <p className="min-w-0 flex-1 text-xs text-muted-foreground" role="status">
              {commitBusy ? 'Updating Git status…' : 'Pull upstream changes before pushing'}
            </p>
          ) : null}
          {pushInFlight && gitPushCancelSupported && (
            <Button
              size="sm"
              variant="outline"
              className="h-9 shrink-0 px-2.5 text-xs"
              disabled={cancelingPush || !connected}
              onClick={cancelPush}
            >
              {cancelingPush ? 'Canceling…' : uiText('Cancel')}
            </Button>
          )}
          <DropdownMenu.Root
            onOpenChange={(open) => {
              if (open && gitReady)
                void refreshGit().catch((cause: unknown) =>
                  setCommitStatus(cause instanceof Error ? cause.message : String(cause)),
                )
            }}
          >
            <DropdownMenu.Trigger asChild>
              {hasPrimaryAction || commitBusy || (gitReady && !gitError && !!gitState?.behind) ? (
                <IconButton label="Git actions" className="size-8 shrink-0">
                  <MoreHorizontal className="size-4" />
                </IconButton>
              ) : (
                <Button variant="ghost" className="studio-project-row w-full">
                  <GitCommitHorizontal className="size-4" />
                  <span className="flex-1 text-left">Git actions</span>
                  <ChevronDown className="size-3.5 text-muted-foreground" />
                </Button>
              )}
            </DropdownMenu.Trigger>
            <DropdownMenu.Content
              align="end"
              sideOffset={6}
              className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-56 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1 text-xs"
            >
              {gitState?.dirty && (
                <>
                  {gitState.canPush && !gitState.behind && (
                    <DropdownMenu.Item
                      disabled={!mutable}
                      className="rounded px-2 py-1.5 outline-none focus:bg-[var(--studio-selected-fill)] focus:[background-image:var(--studio-selected-gradient)] data-[disabled]:opacity-50"
                      onSelect={() => void commitAndPush()}
                    >
                      Commit & push
                    </DropdownMenu.Item>
                  )}
                  <DropdownMenu.Item
                    disabled={!mutable}
                    className="rounded px-2 py-1.5 outline-none focus:bg-[var(--studio-selected-fill)] focus:[background-image:var(--studio-selected-gradient)] data-[disabled]:opacity-50"
                    onSelect={() => void commitAndPush(false)}
                  >
                    Commit only
                  </DropdownMenu.Item>
                </>
              )}
              {pushAvailable && (
                <DropdownMenu.Item
                  disabled={!mutable}
                  className="rounded px-2 py-1.5 outline-none focus:bg-[var(--studio-selected-fill)] focus:[background-image:var(--studio-selected-gradient)] data-[disabled]:opacity-50"
                  onSelect={() => void pushBranch()}
                >
                  Push branch
                </DropdownMenu.Item>
              )}
              <DropdownMenu.Item
                className="rounded px-2 py-1.5 outline-none focus:bg-[var(--studio-selected-fill)] focus:[background-image:var(--studio-selected-gradient)]"
                onSelect={() => setGitOpen(true)}
              >
                Stage, commit & push…
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        </div>
      )}
      {commitStatus && (
        <span role="status" className="text-xs text-muted-foreground">
          {commitStatus}
        </span>
      )}
    </div>
  )
  const sections = {
    sharing: !task.example && <ThreadSharing key={task.id} taskId={task.id} title={task.title} />,
    settings: (
      <>
        {show('settings') && !details && (
          <Button
            variant="ghost"
            className="studio-project-row"
            aria-label="Agent & model"
            title={agentTooltip}
            onClick={() => setDetailsScope(scope)}
          >
            {ModeIcon ? (
              <>
                <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">
                  <ModeIcon className="size-3.5" aria-hidden="true" />
                </span>
                <span className="shrink-0 text-muted-foreground">Agent & model</span>
                <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
                  <span className="truncate">{modeLabel}</span>
                  {reasoningLabel && (
                    <span className="shrink-0 font-light text-muted-foreground">
                      {reasoningLabel}
                    </span>
                  )}
                </span>
              </>
            ) : displayHarness ? (
              <>
                <span className="flex size-4 shrink-0 items-center justify-center text-foreground">
                  <AgentAvatar
                    provider={displayHarness.provider}
                    harness={displayHarness}
                    customIcon={customAgent ? (agent.icon ?? 'bot') : agent?.icon}
                    className="size-3.5"
                  />
                </span>
                <span className="max-w-[45%] shrink-0 truncate text-muted-foreground">
                  {harnessLeadLabel}
                </span>
                <span className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
                  <span className="truncate">{modelName || uiText('Default')}</span>
                  {(fastMode || reasoningLabel) && (
                    <span className="flex shrink-0 items-center gap-1 font-light text-muted-foreground">
                      {fastMode && <Zap className="size-3 fill-current" aria-hidden="true" />}
                      {reasoning === 'ultra' && <Rocket className="size-3" aria-hidden="true" />}
                      {reasoningLabel || null}
                    </span>
                  )}
                </span>
              </>
            ) : (
              <>
                <Bot className="size-4 shrink-0 text-muted-foreground" />
                <span className="shrink-0 text-muted-foreground">Agent & model</span>
                <span className="min-w-0 flex-1 truncate text-right">Choose agent</span>
              </>
            )}
            <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
          </Button>
        )}
        <ThreadInfoSettingsSlot visible={show('settings') && details} />
        {show('settings') && (canDirect || isDirector(task)) && (
          <DirectorPromotion
            task={task}
            request={request}
            connected={connected}
            onOpenDirector={() => onSurface('agents')}
          />
        )}
      </>
    ),
    project: (
      <>
        <div className="studio-project-section">
          {show('project') && (
            <div
              className="flex min-w-0 items-center gap-2.5"
              title={[executionHost ?? 'Selected computer', releaseVersion, !connected && 'Offline']
                .filter(Boolean)
                .join(' · ')}
            >
              {repo?.kind === 'scratch' ? (
                <MessageCircleDashed className="size-7 shrink-0 text-muted-foreground" />
              ) : (
                <ProjectIcon repository={repo} className="size-7 shrink-0 rounded-lg" />
              )}
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-sm font-semibold text-foreground">
                  {repo?.kind === 'scratch' ? 'No Project' : (repo?.name ?? uiText('Project'))}
                </h2>
                <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span
                    className={`size-1.5 shrink-0 rounded-full ${connected ? 'bg-status-success' : 'bg-muted-foreground'}`}
                    aria-hidden="true"
                  />
                  {executionHost ?? 'Selected computer'}
                  {!connected && ' · Offline'}
                </p>
              </div>
            </div>
          )}
          {show('project') && repo && !repo.kind && (
            <div className="studio-thread-checkout-summary mt-2 min-w-0">
              <h3 className="sr-only">
                {task.execution === 'worktree' ? 'Active worktree' : 'Local checkout'}
              </h3>
              <TaskBranchMenu
                panel
                task={task}
                verifiedBranch={gitState ? gitState.branch || null : undefined}
                label={repo.branch || 'Local checkout'}
              />
              <p
                className="mt-1 flex items-center gap-1.5 text-micro text-muted-foreground"
                role="status"
                hidden={!details && !gitError && connected && !gitState?.ahead && !gitState?.behind}
              >
                {gitState && !gitError && connected && !gitState.dirty && (
                  <CheckCircle2 className="size-3 shrink-0 text-status-success" />
                )}
                {gitSummary}
              </p>
              <p
                className="studio-project-path mt-1 truncate text-micro text-muted-foreground"
                title={task.existingWorktreePath || repo.path}
                hidden={!details}
              >
                {task.existingWorktreePath || repo.path}
              </p>
            </div>
          )}
          {show('project') && repo && !repo.kind && (
            <ProjectMemoryCard key={repo.id} repositoryId={repo.id} />
          )}
        </div>
      </>
    ),
    openIn: (
      <>
        <div className="studio-project-section">
          {show('openIn') && repo && (
            <div className="flex min-w-0 items-center gap-2" data-thread-checkout-tools>
              <div className="studio-project-split-row min-w-0 flex-1">
                {preferredRepositoryOpenTarget && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="studio-project-row min-w-0 flex-1"
                    disabled={!connected || openBusy}
                    onClick={() => openTarget(preferredRepositoryOpenTarget)}
                  >
                    <FolderOpen size={18} />
                    Open in{' '}
                    {repositoryOpenTargets().find(
                      ([id]) => id === preferredRepositoryOpenTarget,
                    )?.[1] ?? preferredRepositoryOpenTarget}
                  </Button>
                )}
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger asChild>
                    <Button
                      size="sm"
                      variant="ghost"
                      className={
                        preferredRepositoryOpenTarget
                          ? 'studio-project-chevron'
                          : 'studio-project-row w-full'
                      }
                      aria-label={
                        preferredRepositoryOpenTarget ? 'Choose editor or file manager' : undefined
                      }
                      disabled={!connected || openBusy}
                      title={openError || 'Open this thread checkout on its computer'}
                    >
                      {!preferredRepositoryOpenTarget && (
                        <>
                          <FolderOpen className="size-3.5" /> Open in…
                        </>
                      )}{' '}
                      <ChevronDown className="ml-auto size-3" />
                    </Button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Content
                    align="end"
                    sideOffset={6}
                    className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-40 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1 text-xs"
                  >
                    <RepositoryOpenItems
                      itemClass="flex cursor-default items-center gap-2 rounded px-2 py-1.5 outline-none focus:bg-[var(--studio-selected-fill)] focus:[background-image:var(--studio-selected-gradient)]"
                      disabled={openBusy}
                      onSelect={openTarget}
                    />
                  </DropdownMenu.Content>
                </DropdownMenu.Root>
              </div>
              {onTerminal && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-9 shrink-0 gap-1.5 px-2 text-xs"
                  disabled={!connected}
                  onClick={() => onSurface('terminal')}
                >
                  <Terminal className="size-3.5" /> {uiText('Terminal')}
                </Button>
              )}
            </div>
          )}
          {openError && (
            <span
              role="alert"
              className="max-w-32 truncate text-micro text-destructive"
              title={openError}
            >
              {openError}
            </span>
          )}
        </div>
      </>
    ),
    scripts: (
      <>
        {show('scripts') && onTerminal && (
          <div className="studio-project-section">
            <TaskProjectActions panel task={task} onTerminal={onTerminal} />
          </div>
        )}
      </>
    ),
    usage: (
      <>
        <ThreadInfoUsage task={task} planLimits={planLimits} detailed={details} />
        {chatTerminalHandoffSupported && details && (
          <div className="studio-project-section pt-2">
            <ChatTerminalHandoffBanner
              owner={threadExecutionOwner ?? { kind: 'structured-chat' }}
              computerName={runtimeHost || 'This computer'}
              disabled={!connected}
              onHandoffToTerminal={() => {
                void request(
                  '/api/tasks/handoff-to-terminal',
                  { taskId: task.id },
                  Schema.Struct({ terminalId: Schema.String }),
                ).then((res) => onTerminal?.(res.terminalId))
              }}
              onOpenTerminal={(terminalId) => onTerminal?.(terminalId)}
              onReturnToChat={() => {
                void request('/api/tasks/return-from-terminal', { taskId: task.id }, Schema.Unknown)
              }}
            />
          </div>
        )}
      </>
    ),
    servers: onBrowser && <ThreadServers taskId={task.id} onOpen={onBrowser} />,
    pulls: (
      <>
        {show('pulls') && (
          <section aria-label={uiText('Pull requests')} className="studio-project-section">
            {!!displayedPulls.length && (
              <div hidden={!details} className="mb-1 flex items-center justify-between gap-2">
                <h3 className="text-xs font-medium text-muted-foreground">
                  {uiText('Pull requests')}
                </h3>
                <IconButton
                  label="Link pull request"
                  className="size-6"
                  onClick={() => setLinking(true)}
                  disabled={!connected}
                >
                  <Plus className="size-3.5" />
                </IconButton>
              </div>
            )}
            {!!displayedPulls.length && (
              <div
                aria-label="Linked pull requests"
                className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs"
              >
                {displayedPulls.map((pull) =>
                  taskPullStatusFor(task, pull.url) ? (
                    <TaskPullStatus
                      key={pull.url}
                      title={pull.title}
                      task={task}
                      url={pull.url}
                      onPullLink={onPullLink}
                    />
                  ) : (
                    <Button
                      key={pull.url}
                      variant="ghost"
                      size="sm"
                      className="h-7 min-w-0 gap-1.5 px-1.5 text-xs"
                      onClick={() => openPull(pull.url)}
                      title={pull.title}
                      aria-label={`Open PR #${pull.number}: ${pull.title}`}
                    >
                      <GitPullRequest size={14} className="shrink-0 text-muted-foreground" />#
                      {pull.number}
                    </Button>
                  ),
                )}
              </div>
            )}
            {!displayedPulls.length && (
              <Button
                variant="ghost"
                className="studio-project-row"
                onClick={() => setLinking(true)}
                disabled={!connected}
              >
                <GitPullRequest size={18} /> Link pull request
              </Button>
            )}
          </section>
        )}
      </>
    ),
    projects: (
      <>
        {show('projects') && (
          <div className="studio-project-section">
            {!!linkedProjects.length && (
              <>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <h3 className="text-xs font-medium text-muted-foreground">Linked projects</h3>
                  <IconButton
                    label="Manage linked projects"
                    className="size-6"
                    onClick={() => onSurface('projects')}
                  >
                    <Plus className="size-3.5" />
                  </IconButton>
                </div>
                {linkedProjects.map((link) => {
                  const project = repositories.find((item) => item.id === link.repositoryId)
                  return (
                    <Button
                      key={link.id}
                      variant="ghost"
                      size="sm"
                      className="studio-project-row w-full"
                      onClick={() => onSurface('projects')}
                      title={link.existingWorktreePath || project?.path}
                    >
                      <FolderSymlink size={16} />
                      <span className="min-w-0 flex-1 truncate text-left">
                        {project?.name ?? link.repositoryId}
                      </span>
                      <span className="shrink-0 text-micro text-muted-foreground">
                        {link.access === 'read-only' ? 'Read only' : uiText('Edit')}
                      </span>
                    </Button>
                  )
                })}
                {task.pendingLinkedCheckouts && (
                  <p className="mt-1 text-micro text-muted-foreground">
                    Changes apply on the next turn.
                  </p>
                )}
              </>
            )}
            {!linkedProjects.length && (
              <Button
                variant="ghost"
                className="studio-project-row w-full justify-start"
                onClick={() => onSurface('projects')}
              >
                <FolderSymlink size={18} />
                Link projects
              </Button>
            )}
          </div>
        )}
      </>
    ),
    activity: (
      <>
        {show('activity') && (
          <TaskWaitingPanel
            active={active}
            onPullLink={onPullLink}
            panel
            key={`${activeRuntimeId}:${task.id}`}
            taskId={task.id}
          />
        )}
      </>
    ),
    git: (
      <>
        {repo && !repo.kind && (
          <div className="studio-project-section">
            <h3 className="sr-only">Version control</h3>
            {gitActions}
          </div>
        )}
      </>
    ),
    changes: (
      <>
        <div className="studio-project-section">
          {show('changes') && (
            <Button
              variant="ghost"
              className="studio-project-row studio-project-changes w-full justify-between"
              onClick={() => onSurface('changes')}
            >
              <span className="flex items-center gap-2.5">
                <FileDiff className="size-4 shrink-0" />
                {task.files.length === 1
                  ? uiText('Review 1 changed file')
                  : task.files.length > 1
                    ? uiText('Review {value0} changed files', { value0: task.files.length })
                    : uiText('Changes')}
              </span>
              {!!(stats.additions || stats.deletions) && (
                <span className="studio-project-diff">
                  <DiffAmounts stats={stats} />
                </span>
              )}
            </Button>
          )}
          {show('changes') && toolActions.length > 0 && (
            <div
              role="group"
              aria-label={uiText('Review & checks')}
              className="flex flex-wrap gap-1 pt-1"
            >
              {toolActions.map(({ id, label, shortLabel, Icon, pressed, run }) => (
                <Button
                  key={id}
                  variant="ghost"
                  size="sm"
                  className="h-6 gap-1 px-1.5 text-micro text-muted-foreground hover:text-foreground aria-pressed:bg-accent"
                  title={label}
                  aria-pressed={pressed}
                  onClick={() => {
                    onClose?.()
                    run()
                  }}
                >
                  <Icon className="size-3" aria-hidden="true" />
                  {shortLabel}
                </Button>
              ))}
            </div>
          )}
        </div>
      </>
    ),
    lineage: show('lineage') && (
      <>
        <TaskAgentLineage task={task} onManageAgents={() => onSurface('agents')} />
        <ExecutionGraphPanel task={task} />
        {!!workspaceActions.activeWatches?.length && (
          <div className="pt-1.5">
            <CompletionWatches
              watches={workspaceActions.activeWatches}
              onCancel={workspaceActions.onCancelWatch}
            />
          </div>
        )}
      </>
    ),
  } satisfies Record<ThreadInfoSectionId, ReactNode>
  const compactSections = new Set<ThreadInfoSectionId>([
    'pulls',
    'git',
    'changes',
    'servers',
    'projects',
  ])
  const actionSections = new Set<ThreadInfoSectionId>(['openIn', 'scripts'])
  const groups: ThreadInfoSectionId[][] = []
  for (const { id } of orderedThreadInfoSections(threadInfoOrder)) {
    if (id !== 'settings' && !show(id)) continue
    const previous = groups.at(-1)
    if (
      previous &&
      ((compactSections.has(id) && compactSections.has(previous[0])) ||
        (actionSections.has(id) && actionSections.has(previous[0])))
    )
      previous.push(id)
    else groups.push([id])
  }
  return (
    <section aria-label="Thread info" className="studio-project-panel flex min-h-0 flex-col">
      <BackgroundRefreshIssue label="Git status" error={gitError} retry={retryGit} />
      <div id={contentId} className="studio-thread-info-content" data-expanded={details}>
        {details && releaseDistribution !== 'desktop' && serverUpdate.available && (
          <div className="studio-thread-info-section">
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1 px-2 text-micro"
              title={`Server ${serverUpdate.latest?.version} available. Open Devices & runtime for release notes.`}
              onClick={() => host.navigate({ viewId: 'runtime' })}
            >
              <Download className="size-3.5" /> Server update
            </Button>
          </div>
        )}
        {groups.map((ids) =>
          compactSections.has(ids[0]) || actionSections.has(ids[0]) ? (
            <div
              key={ids[0]}
              className={
                actionSections.has(ids[0])
                  ? 'studio-thread-info-actions'
                  : 'studio-thread-info-links'
              }
            >
              {ids.map((id) => (
                <div
                  key={id}
                  data-thread-info-section={id}
                  hidden={!show(id) || (!details && !summarySection(id))}
                >
                  {sections[id]}
                </div>
              ))}
            </div>
          ) : (
            <div
              key={ids[0]}
              data-thread-info-section={ids[0]}
              hidden={!show(ids[0]) || (!details && !summarySection(ids[0]))}
            >
              {sections[ids[0]]}
            </div>
          ),
        )}
      </div>
      <Button
        variant="ghost"
        className="studio-thread-info-disclosure h-8 w-full justify-between rounded-none border-t border-border-hairline px-4 text-xs font-normal text-muted-foreground hover:bg-accent/50 hover:text-foreground"
        aria-expanded={details}
        aria-controls={contentId}
        onClick={() => setDetailsScope(details ? undefined : scope)}
      >
        {details ? uiText('Hide details') : uiText('More details')}
        <ChevronDown className={`size-3.5 transition-transform ${details ? 'rotate-180' : ''}`} />
      </Button>
      {gitOpen && repo && (
        <Dialog open onOpenChange={setGitOpen}>
          <DialogContent
            className={`flex max-h-[85dvh] flex-col overflow-hidden has-[[data-git-changes=true]]:h-[min(48rem,85dvh)] ${gitReview ? 'h-[min(48rem,85dvh)] max-w-6xl' : 'max-w-2xl'}`}
          >
            <DialogTitle className="shrink-0">Git &amp; project actions</DialogTitle>
            <DialogDescription className="shrink-0">
              Review, stage and commit changes in this thread’s working folder.
            </DialogDescription>
            <GitActionsScrollArea reviewing={gitReview}>
              <RepositoryActions repo={repo} taskId={task.id} onReviewChange={setGitReview} />
            </GitActionsScrollArea>
          </DialogContent>
        </Dialog>
      )}
      {linking && (
        <TaskPullLinkDialog key={task.id} task={task} onClose={() => setLinking(false)} />
      )}
    </section>
  )
}
