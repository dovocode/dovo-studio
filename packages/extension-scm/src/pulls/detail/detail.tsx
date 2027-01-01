import { usePullRevisionComparison } from '@dovo/studio-core/comparison'
import { PullRevisionComparisonView } from './revision-comparison'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@dovo/studio-ui/tabs'
import { PullReadinessPanel } from './readiness'
import { PullLinkedThreads } from './linked-threads'
import { AutomationSubjectRuns } from '@dovo/studio-ui/automation-subject-runs'
import { AuthorAvatar } from '../author-avatar'
import {
  buildPullReviewObjective,
  canQuickApprovePull,
  prQuickApproveResponseSchema,
  prStackMergeResultSchema,
  pullChangesRevisionPending,
  pullChangesSnapshot,
  pullReadiness,
  pullLinkedTasks,
  type PullReviewSelection,
  type Task,
} from '@dovo/protocol'
import { PullSectionStatus } from './section-status'
import { PullStack } from './stack'
import { CreatePull } from '../list/create'
import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { usePullDetail } from './use-pull-detail'
import {
  useStudioHost,
  pullState,
  pullChecks,
  pullDetailChecks,
  pullDetailReviews,
  pullMergeability,
  latestPullReviews,
  forgeLabels,
  formatDateTime,
  type PullComment,
  type PullSignal,
  type WorkspaceContextValue,
  updateAppPreferences,
  useAppPreferences,
} from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'
import {
  HeaderContent,
  Button,
  MessageResponse,
  ProjectIcon,
  DropdownMenu,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@dovo/studio-ui'
import {
  ArrowDownUp,
  ArrowLeft,
  ArrowUpRight,
  Check,
  CircleAlert,
  Copy,
  FileDiff,
  Layers,
  ListChecks,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { PullArtifactsPanel } from './artifacts'
import { PullComments } from './comments'
import { pullCommentQuote } from './comment-quote'
import { githubMarkdown } from './github-markdown'
import { PullChanges } from './changes'
import { PullStatus, Signal } from './status'
import { StartPullTask } from '../list/start-task'
import { ReviewBadge } from './review-badge'
import { PullActions, PullCommentComposer } from '../list/actions'
import { PullCodeReviewPanel } from './code-review'
import { PullAskAgent } from './ask-agent'
import { PullPipelineRunsContent, usePullPipelineRuns } from './pipeline-runs'
import { pipelineSignal } from '@dovo/protocol'
import { createPullStateCache, useRetainedPullState, usePullStateKey } from '../retained-state'
type PullTab = 'overview' | 'changes' | 'checks' | 'artifacts' | 'review'
const tabCache = createPullStateCache<PullTab>(50)
const scrollCache = createPullStateCache<Record<PullTab, number>>(50)

export function formatPullSummaryLine(
  pull: {
    number: number
    title: string
    head: string
    base: string
    url: string
  },
  checksLabel?: string,
): string {
  const parts = [
    `#${pull.number} ${pull.title}`,
    `${pull.head} -> ${pull.base}`,
    ...(checksLabel ? [checksLabel] : []),
    pull.url,
  ]
  return parts.join(' · ')
}
type PullDetailProps = {
  embedded?: boolean
  repositoryId: string
  connectionId?: string
  number: number
  onBack?: () => void
  backLabel?: string
  onChanged: () => void
  onSelect?: (number: number) => void
  onTabChange?: (tab: Exclude<PullTab, 'review'>) => void
  initialTab?: PullTab
  initialArtifactNumber?: number
  configureInitialReview?: boolean
  initialReviewRun?: () => boolean
  onInitialReviewOpened?: () => void
  initialFragment?: string
  /**
   * The thread showing this PR. Agent feedback goes to it only when it explicitly links this PR;
   * otherwise feedback starts a new task as usual.
   */
  linkedThread?: {
    task: Pick<Task, 'title' | 'pullRequest' | 'linkedPullRequests' | 'example'>
    onAsk: (objective: string) => void
    /** Adds a quoted PR comment to the thread draft and keeps earlier quotes. */
    onQuote?: (quote: string) => void
  }
}
export function PullDetail(props: PullDetailProps) {
  const activeRuntimeId = useSelectedWorkspace(
    (store: WorkspaceContextValue) => store.activeRuntimeId,
  )
  return (
    <PullDetailSelection
      key={JSON.stringify([activeRuntimeId, props.repositoryId, props.number, props.connectionId])}
      {...props}
    />
  )
}
function PullDetailSelection(props: PullDetailProps) {
  const [selectedNumber, setSelectedNumber] = useApplicationState(props.number)
  const number = props.onSelect ? props.number : selectedNumber
  return (
    <PullDetailContent
      key={JSON.stringify([props.repositoryId, number])}
      {...props}
      number={number}
      onSelect={props.onSelect ?? setSelectedNumber}
    />
  )
}
function PullDetailContent({
  repositoryId,
  number,
  connectionId,
  onBack,
  backLabel,
  onChanged,
  onSelect,
  onTabChange,
  embedded = false,
  initialTab,
  initialArtifactNumber,
  configureInitialReview,
  initialReviewRun,
  onInitialReviewOpened,
  initialFragment = '',
  linkedThread,
}: PullDetailProps) {
  const uiText = useInterfaceText()
  const host = useStudioHost()

  const {
    connected,
    request,
    repository,
    activeRuntimeId,
    githubPullRevisionComparisonSupported,
    githubPullArtifactsSupported,
    prStackMergeSupported,
    codeReviewsEnabled,
  } = useSelectedWorkspace((store: WorkspaceContextValue) => ({
    connected: store.connected,
    request: store.request,
    repository: store.workspace.repositories.find((repo) => repo.id === repositoryId),
    activeRuntimeId: store.activeRuntimeId,
    githubPullRevisionComparisonSupported:
      store.snapshot?.githubPullRevisionComparisonSupported === true,
    githubPullArtifactsSupported: store.snapshot?.githubPullArtifactsSupported === true,
    prStackMergeSupported: store.snapshot?.prStackMergeSupported === true,
    codeReviewsEnabled: Boolean(store.snapshot?.codeReviewsEnabled),
  }))
  const changed = () => {
    invalidate()
    onChanged()
  }
  const [stackAction, setStackAction] = useApplicationState<'update' | undefined>(undefined)
  const [creatingStack, setCreatingStack] = useApplicationState(false)
  const selectPull = (next: number) => onSelect?.(next)
  const [starting, setStarting] = useApplicationState(false)
  const stateKey = usePullStateKey(repositoryId, number, connectionId)
  const [tab, setTab] = useRetainedPullState(tabCache, stateKey, initialTab ?? 'overview')
  const {
    detail,
    error,
    busy,
    readConnected,
    refresh,
    invalidate,
    sections,
    compareRevisions,
    artifacts,
  } = usePullDetail(repositoryId, number, connectionId, { tab, discussionInOverview: true })
  const artifactsEnabled = detail?.pull.provider === 'github' && githubPullArtifactsSupported
  const discussionScope = JSON.stringify([stateKey, detail?.pull.connectionId])
  const pipelineRuns = usePullPipelineRuns({
    repositoryId,
    sha: detail?.pull.headSha ?? '',
    active: !!detail,
  })
  const failedRuns = pipelineRuns.runs.filter(
    (run) => pipelineSignal(run.status).tone === 'danger',
  ).length
  const activeRuns = pipelineRuns.runs.filter(
    (run) => pipelineSignal(run.status).phase === 'active',
  ).length
  const pipelineSummary = failedRuns
    ? { label: `Pipeline runs: ${failedRuns} failed`, tone: 'danger' as const }
    : activeRuns
      ? { label: `Pipeline runs: ${activeRuns} running`, tone: 'warning' as const }
      : pipelineRuns.runs.length &&
          pipelineRuns.runs.every((run) => pipelineSignal(run.status).tone === 'success')
        ? { label: `Pipeline runs: ${pipelineRuns.runs.length} passed`, tone: 'positive' as const }
        : { label: `Pipeline runs: ${pipelineRuns.runs.length} loaded`, tone: 'neutral' as const }
  const checksReady = sections.checks.ready
  const checkSummary: PullSignal = sections.checks.error
    ? { label: 'Check reports unavailable', tone: 'warning' }
    : detail && checksReady
      ? {
          ...pullDetailChecks(detail),
          label: `Check reports: ${pullDetailChecks(detail).label}${
            !sections.checks.readConnected
              ? ' · offline'
              : sections.checks.detail?.stale
                ? ' · saved'
                : ''
          }`,
          ...(!sections.checks.readConnected || sections.checks.detail?.stale
            ? { tone: 'warning' as const }
            : {}),
        }
      : {
          label: sections.checks.readConnected ? 'Loading checks…' : 'Check reports offline',
          tone: 'neutral',
        }
  const reviewSummary: PullSignal =
    detail && (sections.status.ready || sections.discussion.ready)
      ? pullDetailReviews(detail)
      : { label: 'Review status not loaded', tone: 'neutral' }
  const reportsFailed =
    checksReady && !sections.checks.error && !!detail && pullDetailChecks(detail).tone === 'danger'
  const checkFailure =
    failedRuns > 0 && reportsFailed
      ? 'CI failed'
      : failedRuns > 0
        ? 'Pipeline failed'
        : reportsFailed
          ? 'Checks failed'
          : undefined
  const ciSummary = detail ? pullChecks(detail.pull) : undefined
  const pipelineStatus: PullSignal = pipelineRuns.runs.length
    ? pipelineSummary
    : {
        label: pipelineRuns.busy ? 'Loading pipeline runs…' : 'No pipeline runs loaded',
        tone: 'neutral',
      }
  const repositorySource = ciSummary
    ? {
        name: 'Repository CI',
        signal: { ...ciSummary, label: ciSummary.label.replace(/^CI status: /, '') },
      }
    : undefined
  const statusSources = [
    ...(repositorySource ? [repositorySource] : []),
    {
      name: 'Check reports',
      signal: { ...checkSummary, label: checkSummary.label.replace(/^Check reports: /, '') },
    },
    {
      name: 'Linked pipeline runs',
      signal: { ...pipelineStatus, label: pipelineStatus.label.replace(/^Pipeline runs: /, '') },
    },
  ]
  const [previousChanges, setPreviousChanges] = useState<typeof detail>(null)
  const revisionPending = pullChangesRevisionPending(detail, previousChanges)
  const changesCurrent = sections.changes.ready && !revisionPending
  const changesDetail = pullChangesSnapshot(detail, sections.changes.ready, previousChanges)
  useEffect(() => {
    if (changesCurrent) setPreviousChanges(detail)
  }, [detail, changesCurrent])
  const comparison = usePullRevisionComparison({
    detail,
    previous: previousChanges,
    supported: githubPullRevisionComparisonSupported,
    scope: JSON.stringify([repositoryId, number, connectionId]),
    load: compareRevisions,
    switchRevision: () => setPreviousChanges(detail),
  })
  const comparisonEnabled = readConnected && sections.changes.ready && !detail?.stale

  const content = useRef<HTMLDivElement>(null)
  const scrollPositions = useRef(
    scrollCache.read(stateKey) ?? { overview: 0, changes: 0, checks: 0, artifacts: 0, review: 0 },
  )
  // Hide the previous panel in the same commit so it cannot shift the restored scroll position.
  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = scrollPositions.current[tab] ?? 0
  }, [tab, !!detail])
  const [changesOpened, setChangesOpened] = useApplicationState(tab === 'changes')
  const [checksOpened, setChecksOpened] = useApplicationState(tab === 'checks')
  const [artifactsOpened, setArtifactsOpened] = useApplicationState(tab === 'artifacts')
  const [artifactsCount, setArtifactsCount] = useApplicationState<number | undefined>(undefined)
  const [reviewConfigurationRequest, setReviewConfigurationRequest] = useApplicationState(0)
  const [rowReviewRun, setRowReviewRun] = useState<(() => boolean) | undefined>()
  const runReview = useRef<(() => void) | null>(null)
  const [reviewStatus, setReviewStatus] = useApplicationState<{
    running: boolean
    findings: number
    stale: boolean
    hasReport: boolean
    canRun: boolean
  }>({ running: false, findings: 0, stale: false, hasReport: false, canRun: false })
  useEffect(() => {
    if (tab === 'review' && !codeReviewsEnabled) setTab('overview')
    if (tab === 'artifacts' && detail && !artifactsEnabled) setTab('overview')
  }, [tab, codeReviewsEnabled, detail, artifactsEnabled])
  const [objectiveBaseline, setObjectiveBaseline] = useApplicationState<
    { headSha: string; expectedDestination?: string } | undefined
  >(undefined)
  const [objective, setObjective] = useApplicationState<string | undefined>(undefined)
  const [discussionFilter, setDiscussionFilter] = useApplicationState<
    'all' | 'review' | 'comment' | 'inline'
  >('all')
  const thread =
    linkedThread && detail && pullLinkedTasks([linkedThread.task], detail.pull.url).length
      ? {
          title: linkedThread.task.title,
          onAsk: linkedThread.onAsk,
          onQuote: linkedThread.onQuote,
        }
      : undefined
  // Without a hosting thread that links this PR, agent questions go through an explicit chooser.
  const [asking, setAsking] = useApplicationState<{ selection?: PullReviewSelection } | null>(null)
  const discussion = detail?.comments ?? []
  const { prCommentSortOrder } = useAppPreferences(['prCommentSortOrder'])
  const quoteComment = (comment: PullComment) => {
    if (!detail) return
    const quote = pullCommentQuote(comment, detail.pull)
    if (thread?.onQuote) thread.onQuote(quote)
    else setAsking({ selection: { question: quote } })
  }
  const reviews = latestPullReviews(discussion)
  const selectTab = (value: typeof tab, updateNavigation = true) => {
    if (value !== 'review') rowReviewRun?.()
    if (content.current) scrollPositions.current[tab] = content.current.scrollTop
    scrollCache.write(stateKey, { ...scrollPositions.current })
    setTab(value)
    if (updateNavigation && value !== tab && value !== 'review') onTabChange?.(value)
    if (value === 'changes') setChangesOpened(true)
    if (value === 'checks') setChecksOpened(true)
    if (value === 'artifacts') setArtifactsOpened(true)
  }
  const [summaryFragment, setSummaryFragment] = useApplicationState('')
  const [summaryTarget, setSummaryTarget] = useApplicationState<string | null>(null)
  const openReadiness = (section: 'checks' | 'comments' | 'approvals') => {
    if (section === 'comments') {
      const inline =
        detail?.comments.find(
          (comment) => comment.kind === 'inline' && comment.resolved === false,
        ) ?? detail?.comments.find((comment) => comment.kind === 'inline')
      if (inline) {
        setSummaryFragment(new URL(inline.url).hash || `#${inline.id}`)
        selectTab('changes')
        return
      }
    }
    setSummaryFragment('')
    setDiscussionFilter(section === 'approvals' ? 'review' : 'all')
    selectTab(section === 'checks' ? 'checks' : 'overview')
    setSummaryTarget(section === 'checks' ? 'pr-panel-checks' : 'pr-panel-discussion')
  }
  useEffect(() => {
    if (!summaryTarget) return
    const frame = requestAnimationFrame(() => {
      const target = content.current?.querySelector<HTMLElement>(`#${summaryTarget}`)
      target?.scrollIntoView({ block: 'start' })
      target?.focus({ preventScroll: true })
      setSummaryTarget(null)
    })
    return () => cancelAnimationFrame(frame)
  }, [summaryTarget, tab])
  useEffect(() => {
    setSummaryFragment('')
    if (initialTab) selectTab(initialTab, false)
    if (initialTab === 'review' && configureInitialReview)
      setReviewConfigurationRequest((request) => request + 1)
    if (initialTab === 'review') {
      setRowReviewRun(() => initialReviewRun)
      onInitialReviewOpened?.()
    }
  }, [initialTab, initialFragment, configureInitialReview, initialReviewRun])
  const scrolledFragment = useRef('')
  useEffect(() => {
    if (!initialFragment || !detail || scrolledFragment.current === initialFragment) return
    const comment = detail.comments.find(
      (item) => item.url.endsWith(initialFragment) || `#${item.id}` === initialFragment,
    )
    if (comment) {
      const destination = comment.kind === 'inline' ? 'changes' : 'overview'
      if (tab !== destination) {
        selectTab(destination, false)
        return
      }
      setDiscussionFilter('all')
    }
    const frame = requestAnimationFrame(() => {
      const target = [
        ...(content.current?.querySelectorAll<HTMLElement>('[id], [data-comment-fragment]') ?? []),
      ].find(
        (element) =>
          `#${element.id}` === initialFragment ||
          element.dataset.commentFragment === initialFragment,
      )
      if (target && target.getClientRects().length) {
        target.scrollIntoView({ block: 'start' })
        scrolledFragment.current = initialFragment
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [initialFragment, detail, tab, discussionFilter, changesOpened])
  const [mergingStack, setMergingStack] = useApplicationState(false)
  const [stackMergeError, setStackMergeError] = useApplicationState('')
  const [copiedSummary, setCopiedSummary] = useState(false)
  const [copiedBranch, setCopiedBranch] = useState<'' | 'branch' | 'checkout'>('')
  const readiness =
    detail &&
    pullReadiness(detail, sections, connected && pipelineRuns.fresh ? pipelineRuns.runs : [])
  const stackControls = detail && repository && (
    <>
      <PullStack
        detail={detail}
        connected={connected}
        stackMergeSupported={prStackMergeSupported}
        mergingStack={mergingStack}
        onSelect={selectPull}
        onCreate={() => setCreatingStack(true)}
        onUpdate={() => {
          setStackAction('update')
          setStarting(true)
        }}
        onMergeStack={
          detail.stack
            ? () => {
                if (!prStackMergeSupported || mergingStack) return
                setMergingStack(true)
                setStackMergeError('')
                const rootMember =
                  detail.stack!.members.find((m) => !m.parentNumber) ?? detail.stack!.members[0]
                const defaultBranch = rootMember?.base ?? detail.pull.base ?? 'main'
                const members = detail.stack!.members.map((m) => ({
                  number: m.number,
                  headBranch: m.head,
                  baseBranch: m.base,
                  state:
                    m.number === detail.pull.number && detail.pull.state !== 'open'
                      ? detail.pull.state
                      : ('open' as const),
                  checksPassing: true,
                  mergeable: !m.draft,
                }))
                void request(
                  '/api/scm/pulls/merge-stack',
                  {
                    cwd: repository.path,
                    targetNumber: detail.pull.number,
                    defaultBranch,
                    members,
                  },
                  prStackMergeResultSchema,
                )
                  .then((result) => {
                    if (result.error) {
                      setStackMergeError(
                        result.failedNumber !== undefined
                          ? `PR #${result.failedNumber}: ${result.error}`
                          : result.error,
                      )
                    }
                    if (
                      !result.error ||
                      result.mergedNumbers.length > 0 ||
                      result.retargetedNumbers.length > 0
                    ) {
                      changed()
                    }
                  })
                  .catch((cause: unknown) => {
                    setStackMergeError(cause instanceof Error ? cause.message : String(cause))
                  })
                  .finally(() => setMergingStack(false))
              }
            : undefined
        }
      />
      {stackMergeError && (
        <p role="alert" className="mt-1.5 text-xs text-destructive">
          {stackMergeError}
        </p>
      )}
    </>
  )
  const resolvedBackLabel = backLabel ?? (embedded ? 'Close preview' : 'Back to PRs')
  return (
    <Tabs
      id="pr"
      render={<aside />}
      value={tab}
      onValueChange={(value) => {
        if (
          value === 'overview' ||
          value === 'changes' ||
          value === 'checks' ||
          value === 'artifacts' ||
          value === 'review'
        )
          selectTab(value)
      }}
      aria-label="Pull request details"
      data-pull-detail-embedded={embedded || undefined}
      className="@container/pr-detail flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <HeaderContent enabled={!embedded}>
        <header
          className={
            embedded
              ? 'studio-thread-tools-header studio-pull-header flex h-[42px] shrink-0 items-center gap-2 border-b border-border-hairline px-3.5 sm:px-5'
              : 'studio-task-thread-header studio-pull-header'
          }
          data-window-edge={!embedded || undefined}
          data-window-right-edge={!embedded || undefined}
          data-embedded={embedded || undefined}
        >
          {onBack && (
            <>
              <Button
                size={embedded ? 'xs' : 'sm'}
                variant="ghost"
                onClick={onBack}
                aria-label={resolvedBackLabel}
                className="-ml-1.5 shrink-0 gap-1.5 px-2 text-ink-secondary hover:text-ink-primary"
              >
                <ArrowLeft className={embedded ? 'size-3.5' : 'size-4'} />
                <span className="hidden @lg/pr-detail:inline">{resolvedBackLabel}</span>
              </Button>
              <span aria-hidden className="h-3.5 w-px shrink-0 bg-border-hairline" />
            </>
          )}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <ProjectIcon
              repository={repository}
              className="size-4 shrink-0 max-sm:hidden @max-sm/pr-detail:hidden"
            />
            <h1 className="studio-titlebar-heading min-w-0 flex-1">
              <span className="studio-titlebar-project">
                {repository?.name ?? detail?.pull.repositoryUrl.split('/').slice(-2).join('/')}
              </span>
              <span className="studio-titlebar-divider">/</span>
              <span className="studio-titlebar-task tabular-nums">{`PR #${number}`}</span>
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {detail && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size={embedded ? 'xs' : 'sm'}
                    variant="ghost"
                    aria-label="Copy PR summary"
                    className={`${embedded ? 'h-7 px-2' : 'h-8 px-2.5'} gap-1.5 text-xs text-ink-secondary hover:text-ink-primary`}
                    onClick={() => {
                      const summary = formatPullSummaryLine(
                        detail.pull,
                        ciSummary?.label.replace(/^CI status:\s*/, ''),
                      )
                      void copyTextToClipboard(summary).then(() => {
                        setCopiedSummary(true)
                        setTimeout(() => setCopiedSummary(false), 1500)
                      })
                    }}
                  >
                    {copiedSummary ? (
                      <Check className="size-3.5 text-status-success" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                    <span className="hidden @lg/pr-detail:inline">
                      {copiedSummary ? 'Copied' : 'Copy summary'}
                    </span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  Copy PR summary (number, title, branches, checks, URL)
                </TooltipContent>
              </Tooltip>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size={embedded ? 'icon-sm' : 'icon'}
                  variant="ghost"
                  aria-label="Refresh details"
                  className={`${embedded ? 'size-7' : 'size-8'} text-ink-secondary hover:text-ink-primary`}
                  disabled={!readConnected || busy}
                  onClick={refresh}
                >
                  <RefreshCw
                    className={`${embedded ? 'size-3.5' : 'size-4'} ${busy ? 'animate-spin' : ''}`}
                  />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Refresh details</TooltipContent>
            </Tooltip>
            {detail && repository && (
              <StartPullTask
                repositoryId={repositoryId}
                compact={embedded}
                pull={
                  objectiveBaseline
                    ? {
                        ...detail.pull,
                        headSha: objectiveBaseline.headSha,
                        destination: objectiveBaseline.expectedDestination,
                      }
                    : detail.pull
                }
                initialObjective={objective}
                stackAction={stackAction}
                open={starting}
                onOpenChange={(open) => {
                  setStarting(open)
                  setObjective(undefined)
                  setObjectiveBaseline(undefined)
                  setStackAction(undefined)
                }}
              />
            )}
          </div>
        </header>
      </HeaderContent>
      <div
        className="studio-page-pane min-h-0 max-h-[calc((100%-var(--studio-header-height,52px))/2)] shrink-0 overflow-y-auto overscroll-contain"
        aria-label="Pull request controls"
      >
        {!detail && (
          <p
            role={error ? 'alert' : 'status'}
            className={`p-6 text-sm ${error ? 'text-destructive' : 'text-muted-foreground'}`}
          >
            {error || (connected ? 'Loading PR details…' : 'Connect to the runtime.')}
          </p>
        )}
        {detail && (
          <>
            <header className={`shrink-0 px-3.5 pb-2 sm:px-5 ${embedded ? 'pt-3' : 'pt-3.5'}`}>
              <div className="mx-auto w-full max-w-6xl space-y-1.5">
                <h2
                  className="text-base font-semibold leading-snug tracking-tight text-ink-primary sm:text-lg [overflow-wrap:anywhere]"
                  data-testid="PR title"
                >
                  {detail.pull.title}
                </h2>
                <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-ink-secondary">
                  <Signal signal={pullState(detail.pull)} />
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-ink-primary">
                    <AuthorAvatar author={detail.pull.author} url={detail.pull.authorAvatarUrl} />
                    <span className="truncate font-medium">{detail.pull.author}</span>
                  </span>
                  <span className="inline-flex min-w-0 max-w-full items-center gap-1 font-mono">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
                          <span className="min-w-0 truncate">{detail.pull.head}</span>
                          <span aria-hidden className="text-ink-tertiary">
                            →
                          </span>
                          <span className="min-w-0 max-w-[50%] shrink-0 truncate">
                            {detail.pull.base}
                          </span>
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>{`${detail.pull.head} → ${detail.pull.base}`}</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          aria-label={
                            copiedBranch === 'checkout'
                              ? 'Copied checkout command'
                              : copiedBranch === 'branch'
                                ? 'Copied head branch'
                                : 'Copy head branch'
                          }
                          className="inline-flex size-5 shrink-0 items-center justify-center rounded text-ink-tertiary transition-colors hover:bg-control-hover hover:text-ink-primary"
                          onClick={(event) => {
                            const mode = event.shiftKey ? 'checkout' : 'branch'
                            const payload = event.shiftKey
                              ? `git fetch origin ${detail.pull.head} && git checkout ${detail.pull.head}`
                              : detail.pull.head
                            void copyTextToClipboard(payload).then(() => {
                              setCopiedBranch(mode)
                              setTimeout(() => setCopiedBranch(''), 1500)
                            })
                          }}
                        >
                          {copiedBranch ? (
                            <Check className="size-3 text-status-success" />
                          ) : (
                            <Copy className="size-3" />
                          )}
                        </button>
                      </TooltipTrigger>
                      <TooltipContent>
                        {copiedBranch === 'checkout'
                          ? 'Copied checkout command'
                          : copiedBranch === 'branch'
                            ? 'Copied branch name'
                            : 'Copy head branch (Shift+Click for git checkout command)'}
                      </TooltipContent>
                    </Tooltip>
                  </span>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="font-mono text-ink-tertiary">
                        {detail.pull.headSha.slice(0, 8)}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>{detail.pull.headSha}</TooltipContent>
                  </Tooltip>
                  <button
                    type="button"
                    onClick={() => selectTab('changes')}
                    className="rounded-[var(--radius-sm)] tabular-nums underline-offset-4 hover:text-ink-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    aria-label="View pull request files"
                  >
                    {detail.pull.changedFiles?.toLocaleString() ?? '…'}{' '}
                    {detail.pull.changedFiles === 1 ? 'file' : 'files'}{' '}
                    <span className="font-mono text-status-success">
                      +{detail.pull.additions?.toLocaleString() ?? '…'}
                    </span>{' '}
                    <span className="font-mono text-status-error">
                      −{detail.pull.deletions?.toLocaleString() ?? '…'}
                    </span>
                  </button>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <time className="text-ink-tertiary" dateTime={detail.pull.updatedAt}>
                        Updated {formatDateTime(detail.pull.updatedAt, { dateStyle: 'medium' })}
                      </time>
                    </TooltipTrigger>
                    <TooltipContent>{formatDateTime(detail.pull.updatedAt)}</TooltipContent>
                  </Tooltip>
                  <a
                    data-dovo-external="true"
                    href={detail.pull.url}
                    target="_blank"
                    rel="noreferrer"
                    className="ml-auto inline-flex shrink-0 items-center gap-1 motion-safe:transition-colors hover:text-ink-primary"
                  >
                    Open on {forgeLabels[detail.pull.provider ?? 'github']}
                    <ArrowUpRight aria-hidden className="size-3.5" />
                  </a>
                </div>
                <PullSectionStatus label={uiText('Status')} section={sections.status} />
              </div>
            </header>
            <div className="border-b border-border-hairline px-3.5 pb-1.5 sm:px-5">
              <div className="mx-auto w-full max-w-6xl">
                <TabsList
                  aria-label="PR detail sections"
                  className="-mx-2.5 flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
                >
                  {(
                    [
                      {
                        id: 'overview',
                        label: 'Overview',
                        count: sections.discussion.ready ? discussion.length : undefined,
                        icon: MessageSquare,
                      },
                      {
                        id: 'changes',
                        label: 'Changes',
                        count: sections.changes.ready
                          ? detail.files.length
                          : (detail.pull.changedFiles ?? undefined),
                        icon: FileDiff,
                      },
                      {
                        id: 'review',
                        label: reviewStatus.running ? 'Reviewing…' : 'Agent review',
                        count: reviewStatus.findings || undefined,
                        icon: ShieldCheck,
                      },
                      {
                        id: 'checks',
                        label: 'Checks',
                        count: sections.checks.ready ? detail.checks.length : undefined,
                        icon: ListChecks,
                      },
                      {
                        id: 'artifacts',
                        label: 'Artifacts',
                        count: artifactsCount,
                        icon: Layers,
                      },
                    ] as const
                  )
                    .filter(
                      (item) =>
                        (item.id !== 'review' || codeReviewsEnabled) &&
                        (item.id !== 'artifacts' || artifactsEnabled),
                    )
                    .map((item) => (
                      <TabsTab
                        key={item.id}
                        value={item.id}
                        id={`pr-tab-${item.id}`}
                        aria-label={
                          item.id === 'overview' || item.count === undefined
                            ? item.label
                            : `${item.label} (${item.count})`
                        }
                        aria-controls={`pr-panel-${item.id}`}
                        title={item.id === 'checks' ? checkFailure : undefined}
                        aria-description={
                          item.id === 'checks'
                            ? [
                                ciSummary?.label,
                                checkSummary.label,
                                pipelineRuns.runs.length ? pipelineSummary.label : '',
                              ]
                                .filter(Boolean)
                                .join('. ') || undefined
                            : undefined
                        }
                        data-active={tab === item.id || undefined}
                        className="studio-pane-tab inline-flex h-7.5 shrink-0 items-center gap-1.5 px-2.5 text-xs text-ink-secondary transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring data-[active]:text-ink-primary forced-colors:data-[active]:outline-1"
                      >
                        <item.icon aria-hidden className="size-3.5" />
                        {item.label}
                        {item.count !== undefined && (
                          <span aria-hidden className="tabular-nums text-ink-tertiary">
                            {item.count}
                          </span>
                        )}
                        {item.id === 'checks' && checkFailure && (
                          <CircleAlert aria-hidden className="size-3.5 text-status-error" />
                        )}
                      </TabsTab>
                    ))}
                </TabsList>
              </div>
            </div>
          </>
        )}
      </div>
      {detail && readiness && (
        <>
          <div
            ref={content}
            onScroll={(event) => {
              scrollPositions.current[tab] = event.currentTarget.scrollTop
              scrollCache.write(stateKey, { ...scrollPositions.current })
            }}
            className="studio-page-pane min-h-0 min-w-0 flex-1 overflow-y-auto px-3.5 py-4 sm:px-5 [container-type:size]"
            aria-label="Pull request content"
          >
            <div className={tab === 'changes' ? 'w-full' : 'mx-auto w-full max-w-6xl'}>
              <PullReadinessPanel
                compact={tab === 'changes'}
                summary={readiness}
                onOpen={openReadiness}
                agentReview={
                  tab === 'overview' && codeReviewsEnabled ? (
                    <>
                      {reviewStatus.stale && (
                        <span className="text-ink-tertiary">{uiText('New changes to review')}</span>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 gap-1.5 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                        onClick={() => {
                          selectTab('review')
                          if (!reviewStatus.running && !reviewStatus.hasReport) {
                            if (runReview.current) runReview.current()
                            else setReviewConfigurationRequest((request) => request + 1)
                          }
                        }}
                      >
                        <ShieldCheck aria-hidden className="size-3.5" />
                        {reviewStatus.running
                          ? uiText('View review run')
                          : reviewStatus.hasReport
                            ? uiText('Open agent review')
                            : reviewStatus.canRun
                              ? uiText('Run agent review')
                              : uiText('Set up agent review')}
                      </Button>
                      {!reviewStatus.running && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                          onClick={() => {
                            selectTab('review')
                            setReviewConfigurationRequest((request) => request + 1)
                          }}
                        >
                          {uiText('Configure this run')}
                        </Button>
                      )}
                    </>
                  ) : undefined
                }
              >
                <PullQuickApproveButton
                  repositoryId={repositoryId}
                  number={detail.pull.number}
                  headSha={detail.pull.headSha}
                  state={detail.pull.state}
                  draft={detail.pull.draft}
                  onApproved={changed}
                />
                <PullActions
                  repositoryId={repositoryId}
                  detail={detail}
                  headline={readiness.headline}
                  mergeStatus={{
                    headSha: detail.pull.headSha,
                    checks: {
                      busy: sections.checks.busy,
                      ready: sections.checks.ready,
                      error: sections.checks.error,
                      readConnected: sections.checks.readConnected,
                      refresh: sections.checks.refresh,
                    },
                    providerReadiness: pullMergeability(detail.pull),
                    sources: [...statusSources, { name: 'Review status', signal: reviewSummary }],
                    signals: [
                      checkSummary,
                      pipelineRuns.runs.length
                        ? pipelineSummary
                        : {
                            label: pipelineRuns.busy
                              ? 'Loading pipeline runs…'
                              : 'No pipeline runs loaded',
                            tone: 'neutral',
                          },
                      reviewSummary,
                      pullMergeability(detail.pull),
                    ],
                    warnings: [
                      ...new Set(
                        [
                          sections.status.error,
                          sections.checks.error,
                          sections.discussion.error,
                          detail.pull.statusError,
                          pipelineRuns.error,
                          pipelineRuns.notice,
                          ...detail.warnings,
                        ].filter((message): message is string => !!message),
                      ),
                    ],
                  }}
                  onDone={changed}
                  extraMenuItems={
                    <>
                      {(thread || repository) && (
                        <DropdownMenu.Item
                          className="cursor-default rounded px-3 py-2 text-xs outline-none data-[highlighted]:bg-accent data-[disabled]:opacity-40"
                          disabled={!thread && !connected}
                          onSelect={() =>
                            thread ? thread.onAsk(buildPullReviewObjective(detail)) : setAsking({})
                          }
                        >
                          {thread
                            ? `Ask in linked thread ${thread.title}`
                            : 'Ask agent about this PR'}
                        </DropdownMenu.Item>
                      )}
                    </>
                  }
                  onStartTask={
                    repository
                      ? () => {
                          setObjective(undefined)
                          setObjectiveBaseline(undefined)
                          setStarting(true)
                        }
                      : undefined
                  }
                />
              </PullReadinessPanel>
              {tab === 'overview' && (
                <AutomationSubjectRuns subject={{ kind: 'url', url: detail.pull.url }} />
              )}
              {error && (
                <p
                  role="alert"
                  className="mb-3 border-l-2 border-l-status-error py-1 pl-3 text-xs text-destructive [overflow-wrap:anywhere]"
                >
                  {error}
                </p>
              )}
              {(!connected || (detail.refreshError && !error)) && (
                <p
                  role="status"
                  className="mb-3 border-l-2 border-l-border-default py-1 pl-3 text-xs text-ink-secondary [overflow-wrap:anywhere]"
                >
                  {!connected
                    ? readConnected
                      ? 'Original computer offline · viewing latest available details.'
                      : 'Offline · reconnect to refresh.'
                    : `Unable to refresh: ${detail.refreshError}`}
                </p>
              )}
              {detail.warnings.map((warning) => (
                <p
                  key={warning}
                  role="alert"
                  className="mb-3 border-l-2 border-l-status-warning py-1 pl-3 text-xs text-status-warning [overflow-wrap:anywhere]"
                >
                  {warning}
                </p>
              ))}
              {codeReviewsEnabled && (
                <TabsPanel
                  value="review"
                  keepMounted
                  render={<section />}
                  id="pr-panel-review"
                  aria-labelledby="pr-tab-review"
                  hidden={tab !== 'review'}
                >
                  <PullCodeReviewPanel
                    key={JSON.stringify([
                      activeRuntimeId,
                      repositoryId,
                      detail.destination ?? detail.pull.destination,
                      detail.pull.connectionId,
                    ])}
                    repositoryId={repositoryId}
                    detail={detail}
                    onAsk={(selection) => setAsking({ selection })}
                    onStatus={setReviewStatus}
                    configurationRequest={reviewConfigurationRequest}
                    runAction={runReview}
                    rowReviewRun={tab === 'review' ? rowReviewRun : undefined}
                    onRefresh={changed}
                    onOpenStackReview={(member, runtimeId) => {
                      if (
                        !host.openPullLink?.(member.url, {
                          runtimeId,
                          repositoryId: member.target.repositoryId,
                        })
                      )
                        selectPull(member.target.number)
                    }}
                  />
                </TabsPanel>
              )}
              <TabsPanel
                value="overview"
                keepMounted
                render={<section />}
                id="pr-panel-overview"
                aria-labelledby="pr-tab-overview"
                className="space-y-4"
                hidden={tab !== 'overview'}
              >
                {detail.stack && stackControls}
                <div className="grid items-start gap-6 @4xl/pr-detail:grid-cols-[minmax(0,1fr)_248px]">
                  <div className="min-w-0 space-y-6">
                    <section aria-label="PR description" className="min-w-0">
                      <h3 className="mb-1.5 text-xs font-medium text-ink-tertiary">
                        {uiText('Description')}
                      </h3>
                      <div className="min-w-0 text-sm leading-relaxed">
                        <MessageResponse
                          baseURL={detail.pull.url}
                          fileBaseURL={
                            detail.fileBaseUrl ??
                            `${detail.pull.repositoryUrl}/blob/${detail.pull.headSha}/`
                          }
                        >
                          {githubMarkdown(detail.pull.body, detail.pull) ||
                            'No description provided.'}
                        </MessageResponse>
                      </div>
                    </section>
                    <section
                      id="pr-panel-discussion"
                      tabIndex={-1}
                      aria-label="Pull request activity"
                    >
                      <PullSectionStatus label="Activity" section={sections.discussion} />
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border-hairline pb-1.5">
                        <h3 className="text-xs font-medium text-ink-tertiary">Activity</h3>
                        <div className="flex min-w-0 flex-wrap items-center gap-0.5">
                          {(
                            [
                              { id: 'all', label: 'All activity', count: discussion.length },
                              {
                                id: 'review',
                                label: 'Reviews',
                                count: discussion.filter((comment) => comment.kind === 'review')
                                  .length,
                              },
                              {
                                id: 'comment',
                                label: 'Comments',
                                count: discussion.filter((comment) => comment.kind === 'comment')
                                  .length,
                              },
                              {
                                id: 'inline',
                                label: uiText('Code comments'),
                                count: discussion.filter((comment) => comment.kind === 'inline')
                                  .length,
                              },
                            ] as const
                          ).map((filter) => (
                            <Button
                              key={filter.id}
                              size="sm"
                              variant="ghost"
                              className="studio-list-quick-filter h-7 gap-1.5 px-2 text-xs text-ink-secondary hover:text-ink-primary"
                              aria-pressed={discussionFilter === filter.id}
                              onClick={() => setDiscussionFilter(filter.id)}
                            >
                              {filter.label}{' '}
                              <span className="studio-list-filter-count">{filter.count}</span>
                            </Button>
                          ))}
                        </div>
                        {discussion.length > 1 && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="ml-auto h-7 gap-1.5 px-2 text-xs text-ink-secondary"
                            title={uiText('Change the comment order for every pull request')}
                            onClick={() =>
                              updateAppPreferences({
                                prCommentSortOrder:
                                  prCommentSortOrder === 'oldest' ? 'newest' : 'oldest',
                              })
                            }
                          >
                            <ArrowDownUp aria-hidden className="size-3.5" />
                            {uiText(
                              prCommentSortOrder === 'oldest' ? 'Oldest first' : 'Newest first',
                            )}
                          </Button>
                        )}
                      </div>
                      {sections.discussion.ready && (
                        <PullComments
                          discussionScope={discussionScope}
                          fragment={initialFragment}
                          fileBaseURL={
                            detail.fileBaseUrl ??
                            `${detail.pull.repositoryUrl}/blob/${detail.pull.headSha}/`
                          }
                          order={prCommentSortOrder}
                          anchorInline={false}
                          actionContext={{
                            repositoryId,
                            detail,
                            onDone: changed,
                            onQuote: thread?.onQuote || repository ? quoteComment : undefined,
                          }}
                          comments={discussion.filter(
                            (comment) =>
                              (discussionFilter === 'all' || comment.kind === discussionFilter) &&
                              // The Changes tab renders these too, so do not keep a hidden copy.
                              (tab === 'overview' || comment.kind !== 'inline'),
                          )}
                        />
                      )}
                    </section>
                    <PullCommentComposer
                      repositoryId={repositoryId}
                      detail={detail}
                      onDone={changed}
                    />
                  </div>
                  <aside
                    aria-label="Pull request metadata"
                    className="min-w-0 divide-y divide-border-hairline border-t border-border-hairline pt-4 text-xs @4xl/pr-detail:border-l @4xl/pr-detail:border-t-0 @4xl/pr-detail:pl-5 @4xl/pr-detail:pt-0"
                  >
                    <div className="pb-4">
                      <h3 className="mb-2 text-xs font-medium text-ink-tertiary">
                        Review decisions
                      </h3>
                      {!sections.discussion.ready ? (
                        <span className="text-ink-tertiary">Review decisions loading…</span>
                      ) : reviews.length ? (
                        <div className="space-y-2.5">
                          {reviews.map((review) => (
                            <div key={review.author} className="flex flex-wrap items-center gap-2">
                              <span className="min-w-0 break-words font-medium text-ink-primary">
                                {review.author}
                              </span>
                              <ReviewBadge comment={review} />
                              {review.commitId && (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span className="font-mono text-micro text-ink-tertiary">
                                      {review.commitId.slice(0, 8)}
                                    </span>
                                  </TooltipTrigger>
                                  <TooltipContent>{`Reviewed commit ${review.commitId}`}</TooltipContent>
                                </Tooltip>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-ink-tertiary">No review decision yet</p>
                      )}
                    </div>
                    <dl className="divide-y divide-border-hairline">
                      <div className="py-3.5">
                        <dt className="text-xs font-medium text-ink-tertiary">
                          Requested reviewers
                        </dt>
                        <dd className="mt-1.5 break-words text-ink-secondary">
                          {detail.pull.reviewers.join(', ') || 'None requested'}
                        </dd>
                      </div>
                      <div className="py-3.5">
                        <dt className="text-xs font-medium text-ink-tertiary">Assignees</dt>
                        <dd className="mt-1.5 break-words text-ink-secondary">
                          {detail.pull.assignees.join(', ') || 'Unassigned'}
                        </dd>
                      </div>
                      <div className="py-3.5">
                        <dt className="text-xs font-medium text-ink-tertiary">Labels</dt>
                        <dd className="mt-2 flex flex-wrap gap-1.5">
                          {detail.pull.labels.length ? (
                            detail.pull.labels.map((label) => (
                              <span
                                key={label}
                                className="max-w-full break-all rounded-[var(--radius-sm)] border border-border-hairline px-1.5 py-0.5 text-micro text-ink-secondary"
                              >
                                {label}
                              </span>
                            ))
                          ) : (
                            <span className="text-ink-tertiary">No labels</span>
                          )}
                        </dd>
                      </div>
                    </dl>
                    <div className="py-3.5">
                      <PullLinkedThreads pull={detail.pull} />
                    </div>
                    {(sections.stack.error ||
                      sections.stack.detail?.warnings?.length ||
                      (!detail.stack && sections.stack.ready && detail.pull.state === 'open') ||
                      !sections.stack.ready) && (
                      <div className="pt-3.5">
                        <PullSectionStatus label="Stack" section={sections.stack} />
                        {!detail.stack && sections.stack.ready && stackControls}
                      </div>
                    )}
                  </aside>
                </div>
              </TabsPanel>
              <TabsPanel
                value="checks"
                keepMounted
                render={<section />}
                id="pr-panel-checks"
                tabIndex={-1}
                aria-labelledby="pr-tab-checks"
                hidden={tab !== 'checks'}
              >
                <PullStatus
                  reviewsReady={sections.discussion.ready}
                  checksReady={sections.checks.ready}
                  detail={detail}
                >
                  {repositorySource && (
                    <section
                      aria-label="Repository CI"
                      className="mb-4 border-b border-border-hairline pb-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-medium text-ink-primary">
                          {repositorySource.name}
                        </h3>
                        <Signal
                          signal={{
                            ...repositorySource.signal,
                            label: repositorySource.signal.label.replace(/^./, (letter) =>
                              letter.toUpperCase(),
                            ),
                          }}
                        />
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                        CI status reported by the repository provider. Check reports and linked
                        pipelines are listed separately.
                      </p>
                    </section>
                  )}
                  {checksOpened && repository && (
                    <PullPipelineRunsContent
                      state={pipelineRuns}
                      sha={detail.pull.headSha}
                      active={tab === 'checks'}
                    />
                  )}
                  <PullSectionStatus label="Check reports" section={sections.checks} />
                  <PullSectionStatus label="Reviews" section={sections.discussion} />
                </PullStatus>
              </TabsPanel>
              <TabsPanel
                value="changes"
                keepMounted
                render={<section />}
                id="pr-panel-changes"
                aria-labelledby="pr-tab-changes"
                hidden={tab !== 'changes'}
              >
                <PullSectionStatus label={uiText('Files')} section={sections.changes} />
                <PullSectionStatus label="Code discussion" section={sections.discussion} />
                {revisionPending && (
                  <div className="mb-3 flex flex-wrap items-center gap-2 border-l-2 border-l-status-warning py-1 pl-3">
                    <p role="status" className="text-xs text-ink-secondary">
                      New revision available. Showing the previous revision read-only. Viewed marks
                      stay for unchanged files. Line drafts stay on their original revision.
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!connected || !sections.changes.ready || detail.stale}
                      onClick={comparison.switchRevision}
                    >
                      Switch revision
                    </Button>
                  </div>
                )}
                {!revisionPending && !changesCurrent && changesDetail && (
                  <p role="status" className="mb-3 text-xs text-ink-secondary">
                    Updating files · showing the previous revision read-only.
                  </p>
                )}
                {comparison.available && (
                  <div className="mb-3 flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      aria-pressed={!comparison.visible}
                      onClick={comparison.close}
                    >
                      {uiText('Full PR diff')}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      aria-pressed={comparison.visible}
                      disabled={!comparisonEnabled || comparison.visible}
                      onClick={comparison.open}
                    >
                      {uiText('Since previous revision')}
                    </Button>
                  </div>
                )}
                {comparison.visible && comparison.state.status === 'loading' && (
                  <p role="status">{uiText('Loading comparison…')}</p>
                )}
                {comparison.visible && comparison.state.status === 'failed' && (
                  <>
                    <p role="alert" className="text-destructive">
                      {comparison.state.error}
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!comparisonEnabled}
                      onClick={comparison.open}
                    >
                      {uiText('Retry')}
                    </Button>
                  </>
                )}
                {comparison.visible && comparison.state.status === 'ready' && (
                  <PullRevisionComparisonView comparison={comparison.state.value} />
                )}
                <div hidden={comparison.visible}>
                  {changesOpened && changesDetail && (
                    <PullChanges
                      discussionScope={discussionScope}
                      active={tab === 'changes' && changesCurrent && !comparison.visible}
                      key={`${repositoryId}:${detail.pull.connectionId ?? ''}:${detail.pull.url}`}
                      detail={changesDetail}
                      embedded={embedded}
                      initialFragment={summaryFragment || initialFragment}
                      repositoryId={repositoryId}
                      onPosted={changed}
                      thread={thread}
                      onAskAgent={repository ? (selection) => setAsking({ selection }) : undefined}
                      onSteer={(value, baseline) => {
                        if (!repository)
                          throw new Error('Connect this project before starting an agent thread.')
                        setObjective(value)
                        setObjectiveBaseline(baseline)
                        setStarting(true)
                      }}
                    />
                  )}
                </div>
              </TabsPanel>
              {artifactsEnabled && (
                <TabsPanel
                  value="artifacts"
                  keepMounted
                  render={<section />}
                  id="pr-panel-artifacts"
                  aria-labelledby="pr-tab-artifacts"
                  hidden={tab !== 'artifacts'}
                >
                  {artifactsOpened && (
                    <PullArtifactsPanel
                      detail={detail}
                      api={artifacts}
                      active={tab === 'artifacts'}
                      readConnected={readConnected}
                      initialArtifactNumber={initialArtifactNumber}
                      onCountChange={setArtifactsCount}
                    />
                  )}
                </TabsPanel>
              )}
            </div>
          </div>
          {asking && (
            <PullAskAgent
              repositoryId={repositoryId}
              detail={detail}
              selection={asking.selection}
              onClose={() => setAsking(null)}
            />
          )}
          {creatingStack && repository && (
            <CreatePull
              initialRepositoryId={repositoryId}
              initialParent={detail.pull}
              onClose={() => setCreatingStack(false)}
              onCreated={(_repo, next) => {
                changed()
                selectPull(next)
              }}
            />
          )}
        </>
      )}
    </Tabs>
  )
}

/** 2-click in-place Pull Request approval pinned to the currently displayed head commit (T3 Code #53235). */
function PullQuickApproveButton({
  repositoryId,
  number,
  headSha,
  state,
  draft,
  onApproved,
}: {
  repositoryId: string
  number: number
  headSha?: string
  state?: string
  draft?: boolean
  onApproved: () => void
}) {
  const uiText = useInterfaceText()

  const { request, connected, prQuickApproveSupported } = useSelectedWorkspace(
    (store: WorkspaceContextValue) => ({
      request: store.request,
      connected: store.connected,
      prQuickApproveSupported: Boolean(store.snapshot?.prQuickApproveSupported),
    }),
  )
  const [armedSha, setArmedSha] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const gate = canQuickApprovePull({ state, draft, headSha })
  if (!prQuickApproveSupported || !gate.allowed || !headSha) return null
  const armed = armedSha !== null && armedSha === headSha

  const submit = () => {
    const expectedHeadSha = armedSha
    if (!expectedHeadSha || expectedHeadSha !== headSha) {
      setArmedSha(null)
      setNotice('New commits were pushed. Review them, then approve again.')
      return
    }
    setBusy(true)
    setNotice('')
    void request(
      '/api/scm/pulls/quick-approve',
      { repositoryId, number, expectedHeadSha },
      prQuickApproveResponseSchema,
    )
      .then((res) => {
        setArmedSha(null)
        if (res.staleHead) {
          setNotice('New commits were pushed. Refresh before you approve.')
        } else if (res.approved) {
          setNotice('Approved')
          onApproved()
        }
      })
      .catch((cause) => {
        setArmedSha(null)
        setNotice(cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => setBusy(false))
  }

  return (
    <span className="inline-flex items-center gap-1.5">
      {armed ? (
        <>
          <Button type="button" size="sm" disabled={!connected || busy} onClick={submit}>
            {busy ? 'Approving…' : 'Confirm approve?'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => setArmedSha(null)}
          >
            {uiText('Cancel')}
          </Button>
        </>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!connected || busy}
          title={`Approve head ${headSha.slice(0, 7)} in two clicks`}
          onClick={() => {
            setNotice('')
            setArmedSha(headSha)
          }}
        >
          Approve
        </Button>
      )}
      {notice && (
        <span role="status" className="text-micro text-muted-foreground">
          {notice}
        </span>
      )}
    </span>
  )
}
