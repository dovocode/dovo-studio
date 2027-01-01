import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import {
  automationReviewLink,
  automationRunNeedsReview,
  explainAutomationDraftSchema,
  randomUUID,
} from '@dovo/protocol'
import { RestoreDefinition } from './restore-definition'
import { RunAudit } from './run-audit'
import { RunList } from './run-list'
import { RunRoutineSource, type RoutineProvenanceState } from './routine-provenance'
import {
  ArrowUpRight,
  Check,
  Circle,
  Clock3,
  Copy,
  FlaskConical,
  GitCompareArrows,
  LoaderCircle,
  OctagonX,
  RotateCw,
  X,
} from 'lucide-react'
import {
  clientScopeKey,
  useStudioHost,
  type Automation,
  type JobRun,
  type WorkspaceContextValue,
  formatDateTime,
} from '@dovo/studio-core'
import { Button, ChoicePicker, Textarea, cn } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import {
  compareAutomationRuns,
  formatDurationDelta,
  formatRunSummaryMarkdown,
  stepDurationMs,
} from './automation-refinements'
import {
  elapsed,
  liveRun,
  pendingTaskInput,
  runLabel,
  runSteps,
  stepLabels,
  type RunStep,
} from './run-progress'
import { useSelectedWorkspace } from './workspace-selector'
import type { JobActions } from './use-job-actions'
const stepIcons = {
  pending: Circle,
  running: LoaderCircle,
  waiting: Clock3,
  completed: Check,
  failed: OctagonX,
  cancelled: X,
}
export function StepStatus({
  step,
  needsInput = false,
}: {
  step: Pick<RunStep, 'status'> &
    Partial<Pick<RunStep, 'kind' | 'queuedAt' | 'workStartedAt' | 'waitsForCi'>>
  needsInput?: boolean
}) {
  const Icon = needsInput ? Clock3 : stepIcons[step.status]
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-micro',
        step.status === 'failed'
          ? 'text-destructive'
          : step.status === 'waiting' || needsInput
            ? 'text-status-warning'
            : step.status === 'running'
              ? 'text-primary'
              : 'text-muted-foreground',
      )}
    >
      <Icon
        className={cn('size-3.5', step.status === 'running' && !needsInput && 'animate-spin')}
        aria-hidden="true"
      />
      {needsInput
        ? 'Needs input'
        : step.status === 'running' && step.queuedAt && !step.workStartedAt
          ? 'Waiting for worker'
          : step.status === 'waiting' && step.kind === 'task'
            ? 'Waiting for provider'
            : step.status === 'waiting' && step.waitsForCi
              ? 'Waiting for CI'
              : stepLabels[step.status]}
    </span>
  )
}
export function RunDetails({
  flow,
  runs,
  run,
  provenance,
  selectRun,
  actions,
  onStep,
  onDryRunFromRun,
}: {
  flow: Automation
  runs: JobRun[]
  run: JobRun | undefined
  provenance: RoutineProvenanceState
  selectRun: (id: string) => void
  actions: JobActions
  onStep: (id: string) => void
  onDryRunFromRun?: (run: JobRun) => void
}) {
  const { workspace, connected, connection, syncError, snapshot, activeRuntimeId, request } =
    useSelectedWorkspace((store: WorkspaceContextValue) => ({
      workspace: store.workspace,
      connected: store.connected,
      connection: store.connection,
      syncError: store.syncError,
      snapshot: store.snapshot,
      activeRuntimeId: store.activeRuntimeId,
      request: store.request,
    }))
  const host = useStudioHost()
  const [now, setNow] = useApplicationState(Date.now)
  const [explaining, setExplaining] = useState(false)
  const [explainError, setExplainError] = useState('')
  const [reviewInput, setReviewInput] = useState<{ key: string; text: string }>()
  const [copiedSummary, setCopiedSummary] = useState(false)
  const [compareOpen, setCompareOpen] = useState(false)
  const [compareRunId, setCompareRunId] = useState('')
  const attemptRequests = useRef(new Map<string, string>())
  const pairing = clientScopeKey(connection)
  const explainScope = useRef(0)
  useEffect(() => {
    setExplainError('')
    setExplaining(false)
    return () => {
      explainScope.current++
    }
  }, [pairing, run?.id])
  const active = !!run && liveRun(run)
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active, run?.id])
  if (!run)
    return (
      <div className="p-5 text-sm">
        <h2 className="font-medium">Ready when you are</h2>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          Run this automation to follow each step here. Thread results and review decisions stay
          attached to the run.
        </p>
      </div>
    )
  const steps = runSteps(run, flow)
  const subject = run.subject
  const inputStep = steps.find(
    (step) => step.status === 'running' && pendingTaskInput(snapshot, step.taskId),
  )
  const inputTaskId = inputStep?.taskId
  const completed = steps.filter((step) => step.status === 'completed').length
  const disabled = !connected || actions.busy || !!syncError
  const canRetry = run.status === 'failed' || run.status === 'cancelled'
  const anotherActive = runs.some((item) => item.id !== run.id && liveRun(item))
  const waiting = steps.find(
    (step) => step.nodeId === run.waitingNodeId || step.status === 'waiting',
  )
  const reviewKey = JSON.stringify([pairing, run.id, waiting?.nodeId, waiting?.attempt])
  const reason = reviewInput?.key === reviewKey ? reviewInput.text : ''
  const prompt = waiting?.reviewPrompt
  const link = automationReviewLink(prompt?.link)
  const reviewDisabled = disabled || (!!prompt?.requireReason && !reason.trim())
  const tasks = run.taskIds.flatMap((id) => {
    const task = workspace.tasks.find((item) => item.id === id)
    return task ? [task] : []
  })
  const stepTaskIds = new Set(
    steps.flatMap((step) =>
      step.taskId && workspace.tasks.some((item) => item.id === step.taskId) ? [step.taskId] : [],
    ),
  )
  const showThreadsFooter = tasks.length > 0 && tasks.some((task) => !stepTaskIds.has(task.id))
  const duration = elapsed(
    run.createdAt,
    run.finishedAt ?? (!active ? run.updatedAt : undefined),
    now,
  )
  const openTask = (id: string) =>
    host.navigate({
      viewId: workspace.tasks.find((task) => task.id === id)?.bot ? 'bots' : 'tasks',
      entityId: id,
    })
  const explain = async (attempt: number, fork = false) => {
    const key = JSON.stringify([pairing, run.id, attempt])
    const taskId = attemptRequests.current.get(key) ?? randomUUID()
    attemptRequests.current.set(key, taskId)
    const current = host.taskNavigationGuard?.()
    const scope = explainScope.current
    setExplainError('')
    setExplaining(true)
    try {
      const result = await request(
        fork ? '/api/jobs/failure-draft' : '/api/jobs/explain',
        fork ? { id: run.id, attempt } : { id: run.id, attempt, taskId },
        explainAutomationDraftSchema,
      )
      if (scope === explainScope.current && (!current || current())) openTask(result.taskId)
    } catch (cause) {
      if (scope === explainScope.current)
        setExplainError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (scope === explainScope.current) setExplaining(false)
    }
  }
  // A recognized pull request or pipeline opens in Studio; any other address keeps its normal link.
  const openInApp = (event: MouseEvent, url: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return
    const origin = { runtimeId: activeRuntimeId ?? undefined }
    if (host.openPullLink?.(url, origin) || host.openPipelineLink?.(url, origin))
      event.preventDefault()
  }
  const otherRuns = useMemo(() => runs.filter((item) => item.id !== run.id), [runs, run.id])
  const baselineRun = useMemo(() => {
    if (!otherRuns.length) return undefined
    if (compareRunId) {
      const explicit = otherRuns.find((item) => item.id === compareRunId)
      if (explicit) return explicit
    }
    return otherRuns.find((item) => item.status === 'completed') ?? otherRuns[0]
  }, [otherRuns, compareRunId])
  const comparison = useMemo(
    () => (compareOpen && baselineRun ? compareAutomationRuns(run, baselineRun, flow, now) : null),
    [compareOpen, baselineRun, run, flow, now],
  )
  const stepDurationsMs = steps.map((step) => stepDurationMs(step, now) ?? 0)
  const maxStepMs = Math.max(0, ...stepDurationsMs)
  const copySummary = () => {
    const markdown = formatRunSummaryMarkdown(flow, run, steps, tasks, now)
    void copyTextToClipboard(markdown).then(() => {
      setCopiedSummary(true)
      setTimeout(() => setCopiedSummary(false), 1800)
    })
  }
  const details = (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
      <RestoreDefinition key={`${activeRuntimeId}:${run.id}`} runId={run.id} />
      <RunRoutineSource state={provenance} runCreatedAt={run.createdAt} />
      {snapshot?.runAuditSupported && (
        <RunAudit
          replayEnabled={!active && !!snapshot.automationReplaySupported}
          key={`${activeRuntimeId}:${run.id}`}
          runId={run.id}
        />
      )}
      <div className="space-y-3 border-b border-border-hairline p-4">
        {subject?.kind === 'url' && (
          <a
            className="block truncate text-xs text-primary underline"
            href={subject.url}
            onClick={(event) => openInApp(event, subject.url)}
            target="_blank"
            rel="noreferrer"
          >
            {subject.url}
          </a>
        )}
        {subject?.kind === 'thread' && (
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0 text-xs"
            onClick={() =>
              host.openThread?.({
                runtimeId: activeRuntimeId,
                threadId: subject.threadId,
                title:
                  workspace.tasks.find(({ id }) => id === subject.threadId)?.title ??
                  'Subject thread',
              })
            }
            disabled={!host.openThread}
          >
            Open subject thread
          </Button>
        )}
        {run.mcpEvent && (
          <p className="text-xs text-muted-foreground">
            MCP event · {run.mcpEvent.name} · {run.mcpEvent.server}
          </p>
        )}
        {run.scheduledFor && (
          <p className="text-xs tabular-nums text-muted-foreground">
            Due {formatDateTime(run.scheduledFor)} · Enqueued {formatDateTime(run.createdAt)}
            {' · '}
            {run.scheduleTimezone ?? 'UTC'}
            {' · '}
            {Math.max(
              0,
              Math.floor((Date.parse(run.createdAt) - Date.parse(run.scheduledFor)) / 1000),
            )}
            s late
          </p>
        )}
        <div className="flex items-center justify-between gap-2 text-xs">
          <strong
            className={cn(
              'font-medium',
              run.status === 'failed' && 'text-destructive',
              run.status === 'waiting' && 'text-status-warning',
            )}
          >
            {inputStep ? 'Needs input' : runLabel(run)}
          </strong>
          <span className="tabular-nums text-muted-foreground">
            {completed}/{steps.length} {steps.length === 1 ? 'step' : 'steps'}
            {duration && (active || run.finishedAt || run.updatedAt) ? ` · ${duration}` : ''}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="Automation progress"
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-valuenow={completed}
          className="h-1 overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full origin-left bg-primary transition-transform motion-reduce:transition-none"
            style={{ transform: `scaleX(${steps.length ? completed / steps.length : 0})` }}
          />
        </div>
        {(run.attempt ?? 1) > 1 && (
          <p className="text-xs text-muted-foreground">
            Attempt {run.attempt} · completed steps retained
          </p>
        )}
        {run.interrupted && (
          <p className="text-xs text-muted-foreground">
            The computer stopped before this run finished. Retry to continue from the interrupted
            step.
          </p>
        )}
        {run.error && (
          <p role="alert" className="break-words text-xs leading-relaxed text-destructive">
            {run.error}
          </p>
        )}
        {run.status === 'failed' && snapshot && !snapshot.deadLetterReplaySupported && (
          <p className="text-micro text-muted-foreground">
            Update Dovo on this computer to replay dead-letter automation runs.
          </p>
        )}
        {!run.steps && (
          <p className="text-xs text-muted-foreground">
            This older run has limited step history. Its threads are listed below.
          </p>
        )}
        {inputTaskId && (
          <div className="rounded-lg border border-status-warning/25 bg-status-warning/5 p-3">
            <p className="text-xs font-medium">{inputStep.label} needs your input</p>
            <p className="mt-1 break-words text-xs text-muted-foreground">
              {pendingTaskInput(snapshot, inputTaskId)}
            </p>
            <Button size="sm" className="mt-3" onClick={() => openTask(inputTaskId)}>
              {workspace.tasks.find((task) => task.id === inputTaskId)?.bot
                ? 'Open Bot'
                : 'Open thread'}
            </Button>
          </div>
        )}
        {run.retryAt && run.pause?.phase !== 'paused' && (
          <p className="text-xs">
            Provider startup retry {run.startupRetryCount}/3 at {formatDateTime(run.retryAt)}. No
            input was accepted. Cancel stops this retry.
          </p>
        )}
        {run.pipelineWait && run.pause?.phase !== 'paused' && (
          <p className="text-xs">
            Waiting until {formatDateTime(run.pipelineWait.until)} for the{' '}
            <a
              className="underline"
              href={run.pipelineWait.url}
              onClick={(event) => openInApp(event, run.pipelineWait?.url ?? '')}
              target="_blank"
              rel="noreferrer"
            >
              selected GitHub Actions attempt
            </a>
            .
          </p>
        )}
        {automationRunNeedsReview(run) && (
          <div className="rounded-lg border border-status-warning/25 bg-status-warning/5 p-3">
            <p className="text-xs font-medium">{waiting?.label ?? 'Review needed'}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {prompt?.instructions?.trim() ||
                'Open the completed threads below and review their changes before continuing.'}
            </p>
            {link && (
              <a
                className="text-xs underline"
                href={link}
                onClick={(event) => openInApp(event, link)}
                target="_blank"
                rel="noreferrer"
              >
                Open review link
              </a>
            )}
            {prompt && (
              <Textarea
                aria-label={prompt.requireReason ? 'Reason (required)' : 'Reason (optional)'}
                placeholder={prompt.requireReason ? 'Reason (required)' : 'Reason (optional)'}
                maxLength={4000}
                value={reason}
                disabled={disabled}
                onChange={(event) => setReviewInput({ key: reviewKey, text: event.target.value })}
              />
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={reviewDisabled}
                data-studio-human-only
                onClick={() => void actions.review(run, true, reason.trim() || undefined)}
              >
                Approve & continue
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={reviewDisabled}
                data-studio-human-only
                onClick={() => void actions.review(run, false, reason.trim() || undefined)}
              >
                Reject
              </Button>
            </div>
          </div>
        )}
        {run.reviewDecisions?.some(({ answeredAt }) => !!answeredAt) && (
          <ul className="space-y-1 text-xs text-muted-foreground">
            {run.reviewDecisions.map(
              (decision) =>
                decision.answeredAt && (
                  <li key={`${decision.nodeId}:${decision.attempt}`}>
                    {steps.find(({ nodeId }) => nodeId === decision.nodeId)?.label} ·{' '}
                    {decision.allow ? 'Approved' : 'Rejected'} · {decision.answeredBy ?? 'Reviewer'}{' '}
                    · {formatDateTime(decision.answeredAt)}
                    {decision.reason && <p className="whitespace-pre-wrap">{decision.reason}</p>}
                  </li>
                ),
            )}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          {canRetry && (
            <Button
              size="sm"
              disabled={disabled || anotherActive}
              onClick={() => void actions.retry(run.id, selectRun)}
            >
              <RotateCw />
              {run.status === 'cancelled' ? 'Retry cancelled run' : 'Retry failed step'}
            </Button>
          )}
          {active && snapshot?.automationPauseSupported && (
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => void actions.control(run.id, run.pause ? 'resume' : 'pause')}
            >
              {run.pause?.phase === 'afterStep'
                ? 'Keep running'
                : run.pause
                  ? 'Resume run'
                  : 'Pause run'}
            </Button>
          )}
          {active && (
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() => void actions.control(run.id, 'cancel')}
            >
              Cancel run
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={copySummary}>
            <Copy className="size-3.5" aria-hidden="true" />
            {copiedSummary ? 'Copied summary' : 'Copy summary'}
          </Button>
          {onDryRunFromRun && snapshot?.automationDryRunSupported && (
            <Button
              size="sm"
              variant="ghost"
              disabled={!connected}
              onClick={() => onDryRunFromRun(run)}
            >
              <FlaskConical className="size-3.5" aria-hidden="true" />
              Test in dry run
            </Button>
          )}
          {otherRuns.length > 0 && (
            <Button
              size="sm"
              variant={compareOpen ? 'secondary' : 'ghost'}
              aria-pressed={compareOpen}
              onClick={() => setCompareOpen((open) => !open)}
            >
              <GitCompareArrows className="size-3.5" aria-hidden="true" />
              {compareOpen ? 'Hide comparison' : 'Compare run'}
            </Button>
          )}
        </div>
        {compareOpen && baselineRun && comparison && (
          <section
            aria-label="Run comparison"
            className="space-y-2 rounded-lg border border-border-hairline bg-surface-l2/60 p-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">Compare against</span>
                <ChoicePicker
                  aria-label="Baseline run"
                  className="h-7 w-auto text-xs"
                  value={baselineRun.id}
                  onValueChange={setCompareRunId}
                >
                  {otherRuns.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {runLabel(candidate)} · {formatDateTime(candidate.createdAt)}
                    </option>
                  ))}
                </ChoicePicker>
              </div>
              {comparison.totalDeltaMs !== null && (
                <span
                  className={cn(
                    'font-mono text-micro tabular-nums',
                    comparison.totalDeltaMs > 0 ? 'text-status-warning' : 'text-status-success',
                  )}
                >
                  Total {formatDurationDelta(comparison.totalDeltaMs)}
                </span>
              )}
            </div>
            <ul className="divide-y divide-border-hairline">
              {comparison.rows.map((row) => (
                <li
                  key={row.nodeId}
                  className="flex flex-wrap items-center justify-between gap-2 py-1"
                >
                  <span
                    className={cn(
                      'min-w-0 flex-1 truncate',
                      row.regressed && 'font-medium text-destructive',
                    )}
                  >
                    {row.label}
                  </span>
                  <span className="text-micro text-muted-foreground">
                    {row.baselineStatus === 'missing' ? 'new' : stepLabels[row.baselineStatus]}{' '}
                    {'->'}{' '}
                    {row.currentStatus === 'missing' ? 'removed' : stepLabels[row.currentStatus]}
                  </span>
                  {row.deltaMs !== null && (
                    <span
                      className={cn(
                        'font-mono text-micro tabular-nums',
                        row.deltaMs > 0 ? 'text-status-warning' : 'text-status-success',
                      )}
                    >
                      {formatDurationDelta(row.deltaMs)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        {canRetry && (
          <p className="text-micro leading-relaxed text-muted-foreground">
            {anotherActive
              ? 'Wait for the current run to finish before retrying.'
              : 'Continues this run. Completed threads will not run again.'}
          </p>
        )}
        {!!run.failures?.length && snapshot?.automationExplainSupported && (
          <div className="space-y-2">
            <p className="text-xs font-medium">Failed attempts</p>
            {run.failures.map(({ attempt, failedAt }) => (
              <Button
                key={attempt}
                size="sm"
                variant="outline"
                disabled={disabled || explaining}
                onClick={() => void explain(attempt)}
              >
                Explain attempt {attempt} · {formatDateTime(failedAt)}
              </Button>
            ))}
            {snapshot.automationFailureForkSupported &&
              run.failures
                .filter((failure) => failure.turnId && failure.taskId)
                .map(({ attempt }) => (
                  <Button
                    key={'fork' + attempt}
                    size="sm"
                    variant="outline"
                    disabled={disabled || explaining}
                    onClick={() => void explain(attempt, true)}
                  >
                    Open worktree draft for attempt {attempt}
                  </Button>
                ))}
            {explainError && (
              <p role="alert" className="text-xs text-destructive">
                {explainError}
              </p>
            )}
          </div>
        )}
      </div>
      <ol aria-label="Run steps" className="divide-y divide-border-hairline">
        {steps.map((step, index) => {
          const task = workspace.tasks.find((task) => task.id === step.taskId)
          const duration =
            step.finishedAt || step.status === 'running' || step.status === 'waiting'
              ? elapsed(step.queuedAt ? step.workStartedAt : step.startedAt, step.finishedAt, now)
              : null
          const present = flow.nodes.some((node) => node.id === step.nodeId)
          const needsInput = step.status === 'running' && !!pendingTaskInput(snapshot, step.taskId)
          const edgeClass =
            step.status === 'failed'
              ? 'border-l-destructive bg-status-danger-soft/35'
              : step.status === 'waiting' || needsInput
                ? 'border-l-status-warning bg-status-warning-soft/35'
                : step.status === 'running'
                  ? 'border-l-primary bg-surface-selection/50'
                  : step.status === 'completed'
                    ? 'border-l-status-success'
                    : 'border-l-transparent'
          return (
            <li key={step.nodeId} className={cn('border-l-2 px-4 py-2.5', edgeClass)}>
              <div className="flex items-start gap-2.5">
                <span className="mt-0.5 w-4 shrink-0 text-micro tabular-nums text-muted-foreground">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <button
                    className="text-left text-xs font-medium enabled:hover:underline disabled:cursor-default"
                    disabled={!present}
                    onClick={() => onStep(step.nodeId)}
                  >
                    {step.label}
                  </button>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                    {task?.bot && (
                      <span className="text-micro text-muted-foreground">
                        Bot job · {task.title}
                      </span>
                    )}
                    <StepStatus step={step} needsInput={needsInput} />
                    {step.queuedAt && (
                      <span className="text-micro tabular-nums text-muted-foreground">
                        Queue {elapsed(step.queuedAt, step.workStartedAt ?? step.finishedAt, now)}
                      </span>
                    )}
                    {duration && (
                      <span className="text-micro tabular-nums text-muted-foreground">
                        Work {duration}
                      </span>
                    )}
                    {step.attempt > 1 && (
                      <span className="text-micro tabular-nums text-muted-foreground">
                        Attempt {step.attempt}
                      </span>
                    )}
                  </div>
                  {maxStepMs > 0 && stepDurationsMs[index]! > 0 && (
                    <div
                      aria-hidden="true"
                      className="mt-1.5 h-1 w-full max-w-xs overflow-hidden rounded-full bg-muted"
                    >
                      <div
                        className={cn(
                          'h-full rounded-full',
                          step.status === 'failed'
                            ? 'bg-destructive'
                            : step.status === 'running'
                              ? 'bg-primary'
                              : 'bg-status-success/80',
                        )}
                        style={{
                          width: `${Math.max(4, Math.round((stepDurationsMs[index]! / maxStepMs) * 100))}%`,
                        }}
                      />
                    </div>
                  )}
                  {task && (
                    <button
                      className="mt-1.5 flex max-w-full items-center gap-1 text-left text-xs text-primary hover:underline"
                      onClick={() => openTask(task.id)}
                    >
                      <ArrowUpRight className="size-3.5 shrink-0" />
                      <span className="truncate">{task.title}</span>
                    </button>
                  )}
                  {step.error && step.error !== run.error && (
                    <p className="mt-1.5 break-words text-xs text-destructive">{step.error}</p>
                  )}
                </div>
              </div>
            </li>
          )
        })}
      </ol>
      {showThreadsFooter && (
        <div className="space-y-2 border-t border-border-hairline p-4">
          <h3 className="text-xs font-medium">Threads in this run</h3>
          {tasks.map((task) => (
            <button
              key={task.id}
              className="flex w-full min-w-0 items-center justify-between gap-2 text-left text-xs hover:text-primary"
              onClick={() => openTask(task.id)}
            >
              <span className="min-w-0 truncate">
                {task.bot ? 'Bot job · ' : ''}
                {task.title}
              </span>
              <span className="shrink-0 text-micro text-muted-foreground">{task.status}</span>
              <ArrowUpRight className="size-3.5 shrink-0" />
            </button>
          ))}
        </div>
      )}
    </div>
  )
  if (runs.length < 2) return details
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col @2xl/automation-runs:flex-row">
      <RunList runs={runs} selectedId={run.id} now={now} onSelect={selectRun} />
      {details}
    </div>
  )
}
