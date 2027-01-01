import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { PipelineState } from './pipeline-state'
import { PipelineGraph } from './pipeline-graph'
import { PipelineStepProgress } from './pipeline-step-progress'
import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ChevronDown,
  ChevronUp,
  Clock3,
  Copy,
  ExternalLink,
  GitBranch,
  RotateCw,
  Sparkles,
  Terminal,
} from 'lucide-react'
import {
  draftSyncStateSchema,
  pipelineFailedLogsResponseSchema,
  randomUUID,
  type PipelineFailedLogsResponse,
} from '@dovo/protocol'
import {
  pipelineDuration,
  pipelineSignal,
  type ForgePipelineDetail,
  type ForgePipelineJob,
  formatDateTime,
  useStudioHost,
  workTaskResponseSchema,
} from '@dovo/studio-core'
import { Button, ChoicePicker, SearchField } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { useSelectedWorkspace } from '../workspace-selector'
import { WorkTaskLinks } from './work-task-links'

const LOG_ERROR_PATTERN =
  /\b(error|failed|fail|exception|assertion|fatal|panic|segfault)\b|[A-Za-z]*Error:|ERR!|Traceback/i

export function findPipelineLogErrorLines(logs: string): number[] {
  if (!logs) return []
  const lines = logs.split(/\r?\n/)
  const matches: number[] = []
  for (let i = 0; i < lines.length; i++) {
    if (LOG_ERROR_PATTERN.test(lines[i]!)) matches.push(i)
  }
  return matches
}

export function filterPipelineLogLines(
  logs: string,
  query: string,
): Array<{ lineNumber: number; text: string; isError: boolean }> {
  if (!logs) return []
  const needle = query.trim().toLowerCase()
  const lines = logs.split(/\r?\n/)
  const entries: Array<{ lineNumber: number; text: string; isError: boolean }> = []
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i]!
    if (needle && !text.toLowerCase().includes(needle)) continue
    entries.push({
      lineNumber: i + 1,
      text,
      isError: LOG_ERROR_PATTERN.test(text),
    })
  }
  return entries
}
export function PipelineDetail({
  detail,
  notice,
  repositoryId,
  disabled,
  loading,
  onMore,
  jobsReady = true,
  graphReady = true,
  jobsStatus,
  graphStatus,
  comparison,
  renderComparison,
  onRerun,
}: {
  detail: ForgePipelineDetail
  jobsReady?: boolean
  graphReady?: boolean
  jobsStatus?: ReactNode
  graphStatus?: ReactNode
  comparison?: ReactNode
  renderComparison?: (onInspectJobLog?: (jobId: string) => void) => ReactNode
  onRerun?: () => void
  notice?: string
  repositoryId: string
  disabled: boolean
  loading: boolean
  onMore: () => void
}) {
  const uiText = useInterfaceText()
  const { run, jobs } = detail
  const panel = useRef<HTMLElement>(null)
  const [now, setNow] = useApplicationState(Date.now)
  const [selectedJob, setSelectedJob] = useApplicationState<string | null>(null)
  const active = pipelineSignal(run.status).phase === 'active'
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active, run.id])
  const duration = pipelineDuration(run, now)
  const orderedJobs = [...jobs].sort(
    (left, right) =>
      Number(pipelineSignal(right.status).tone === 'danger' || !!right.errors?.length) -
      Number(pipelineSignal(left.status).tone === 'danger' || !!left.errors?.length),
  )
  const failedJobList = orderedJobs.filter(
    (job) => pipelineSignal(job.status).tone === 'danger' || !!job.errors?.length,
  )
  const failedJobs = failedJobList.length
  const runFailed = pipelineSignal(run.status).tone === 'danger' || failedJobs > 0
  const host = useStudioHost()
  const {
    request,
    connected,
    pipelineJobLogsSupported,
    refreshRuntimes,
    activeRuntimeId,
    runtimeRegistry,
    switchRuntime,
  } = useSelectedWorkspace((store) => ({
    request: store.request,
    connected: store.connected,
    pipelineJobLogsSupported: store.snapshot?.pipelineJobLogsSupported === true,
    refreshRuntimes: store.refreshRuntimes,
    activeRuntimeId: store.activeRuntimeId,
    runtimeRegistry: store.runtimeRegistry,
    switchRuntime: store.switchRuntime,
  }))
  const [logsOpen, setLogsOpen] = useState(false)
  const [logsJobId, setLogsJobId] = useState('')
  const [logsBusy, setLogsBusy] = useState(false)
  const [logsError, setLogsError] = useState('')
  const [logsData, setLogsData] = useState<PipelineFailedLogsResponse | null>(null)
  const [logSearch, setLogSearch] = useState('')
  const [errorCursor, setErrorCursor] = useState(0)
  const logsContainerRef = useRef<HTMLDivElement>(null)
  const [copiedLogs, setCopiedLogs] = useState(false)
  const [investigating, setInvestigating] = useState(false)
  const [investigateError, setInvestigateError] = useState('')
  const filteredLogLines = useMemo(
    () => (logsData?.logs ? filterPipelineLogLines(logsData.logs, logSearch) : []),
    [logsData?.logs, logSearch],
  )
  const visibleErrorLineNumbers = useMemo(
    () => filteredLogLines.filter((entry) => entry.isError).map((entry) => entry.lineNumber),
    [filteredLogLines],
  )
  const clampedErrorCursor =
    visibleErrorLineNumbers.length > 0
      ? Math.min(errorCursor, visibleErrorLineNumbers.length - 1)
      : 0
  const activeErrorLineNumber = visibleErrorLineNumbers[clampedErrorCursor]
  const jumpToErrorIndex = (nextIndex: number) => {
    if (!visibleErrorLineNumbers.length) return
    const wrapped = (nextIndex + visibleErrorLineNumbers.length) % visibleErrorLineNumbers.length
    setErrorCursor(wrapped)
    const targetLine = visibleErrorLineNumbers[wrapped]
    requestAnimationFrame(() => {
      const el = logsContainerRef.current?.querySelector<HTMLElement>(
        `[data-log-line="${targetLine}"]`,
      )
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    })
  }
  const loadFailedLogs = async (jobIdOverride?: string) => {
    if (!connected || logsBusy || !pipelineJobLogsSupported) return
    const targetJobId = jobIdOverride ?? (logsJobId || failedJobList[0]?.id || undefined)
    setLogsOpen(true)
    setLogsBusy(true)
    setLogsError('')
    try {
      const response = await request(
        '/api/scm/work/pipelines/failed-logs',
        {
          repositoryId,
          runId: run.id,
          ...(targetJobId ? { jobId: targetJobId } : {}),
        },
        pipelineFailedLogsResponseSchema,
      )
      setLogsData(response)
    } catch (cause) {
      setLogsError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLogsBusy(false)
    }
  }
  const investigateLogsInThread = async () => {
    if (!connected || investigating || disabled || !logsData?.logs) return
    setInvestigating(true)
    setInvestigateError('')
    try {
      const result = await request(
        '/api/scm/work/task',
        {
          repositoryId,
          requestId: randomUUID(),
          id: run.id,
          url: run.url,
          expectedDestination: run.destination,
          kind: 'pipeline',
          sha: run.sha,
        },
        workTaskResponseSchema,
      )
      const excerpt = logsData.logs.slice(-8000)
      const jobHeader = logsData.jobName ? `Failed job: ${logsData.jobName}\n` : ''
      try {
        const currentDraft = await request(
          '/api/tasks/draft-sync',
          { id: result.id },
          draftSyncStateSchema,
        )
        const nextText = [
          currentDraft.text.trim(),
          `${jobHeader}Failed step log excerpt:\n\`\`\`\n${excerpt}\n\`\`\``,
        ]
          .filter(Boolean)
          .join('\n\n')
        await request(
          '/api/tasks/draft-sync',
          { id: result.id, write: { version: currentDraft.version, text: nextText } },
          draftSyncStateSchema,
        )
      } catch {
        // Task draft already carries pipeline metadata if draft sync is unavailable.
      }
      await refreshRuntimes()
      if (activeRuntimeId && activeRuntimeId !== runtimeRegistry.activeId)
        await switchRuntime(activeRuntimeId)
      host.navigate({ viewId: 'tasks', entityId: result.id })
    } catch (cause) {
      setInvestigateError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setInvestigating(false)
    }
  }
  const selectJob = (id: string) => {
    setSelectedJob(id)
    requestAnimationFrame(() => {
      const target = panel.current?.querySelector<HTMLElement>(`#pipeline-job-${CSS.escape(id)}`)
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'nearest' })
    })
  }
  const metadata = [
    ['Workflow', run.workflow || run.definition],
    ['Branch', run.ref],
    ['Triggered by', run.actor],
    ['Trigger', run.event?.replace(/_/g, ' ')],
    ['Attempt', run.attempt?.toString()],
    ['Created', formatPipelineDate(run.createdAt)],
    ['Updated', formatPipelineDate(run.updatedAt)],
    ['Started', formatPipelineDate(run.startedAt)],
    ['Finished', formatPipelineDate(run.completedAt)],
    [active ? 'Elapsed' : 'Duration', duration],
  ]
  return (
    <article ref={panel} className="mx-auto max-w-4xl space-y-4" aria-label="Pipeline details">
      <header className="space-y-3 rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/75 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2.5">
          <PipelineState status={run.status} />
          <span className="font-mono text-xs tabular-nums text-ink-tertiary">
            Run {run.number || run.id}
            {run.attempt ? ` · Attempt ${run.attempt}` : ''}
          </span>
          <a
            data-dovo-external
            href={run.url}
            target="_blank"
            rel="noreferrer"
            className="ml-auto inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] px-2 py-1 text-xs text-ink-secondary transition-colors hover:bg-control-hover hover:text-ink-primary"
          >
            Open run and logs <ExternalLink className="size-3.5 shrink-0" />
          </a>
        </div>
        <div className="space-y-0.5">
          {run.workflow && <p className="text-xs font-medium text-ink-secondary">{run.workflow}</p>}
          <h2 className="break-words text-lg font-semibold tracking-tight text-ink-primary">
            {run.title}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-ink-secondary">
          {run.ref && (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <GitBranch className="size-3.5 shrink-0 text-ink-tertiary" />
              <span className="break-all">{run.ref}</span>
            </span>
          )}
          {run.sha && (
            <span
              className="rounded border border-border-hairline bg-surface-l3 px-1.5 py-0.5 font-mono text-micro text-ink-secondary"
              title={run.sha}
            >
              {run.sha.slice(0, 8)}
            </span>
          )}
          {duration && (
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <Clock3 className="size-3.5 text-ink-tertiary" />
              {active ? 'Running for ' : ''}
              {duration}
            </span>
          )}
          {run.actor && <span>Triggered by {run.actor}</span>}
        </div>
        {((jobsReady && failedJobs > 0) || onRerun) && (
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {jobsReady && failedJobs > 0 && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() => selectJob(orderedJobs[0].id)}
              >
                {uiText('View first failed job')}
              </Button>
            )}
            {onRerun && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 px-2.5 text-xs"
                disabled={disabled || !connected}
                onClick={onRerun}
              >
                <RotateCw aria-hidden="true" className="size-3" />
                Re-run pipeline
              </Button>
            )}
          </div>
        )}
      </header>
      {renderComparison
        ? renderComparison(
            pipelineJobLogsSupported
              ? (jobId) => {
                  setLogsJobId(jobId)
                  void loadFailedLogs(jobId)
                }
              : undefined,
          )
        : comparison}
      <WorkTaskLinks key={run.url} repositoryId={repositoryId} source={run} disabled={disabled} />
      {notice && (
        <p role="status" className="text-xs text-ink-secondary">
          {notice}
        </p>
      )}
      <PipelineErrors errors={run.errors} />
      {runFailed && pipelineJobLogsSupported && (
        <section
          aria-label="Failed step logs"
          className="overflow-hidden rounded-[var(--radius-card)] border border-status-danger/30 bg-surface-l2/75"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
            <button
              type="button"
              aria-expanded={logsOpen}
              className="inline-flex items-center gap-2 text-xs font-medium text-ink-primary"
              onClick={() => {
                if (!logsOpen && !logsData && !logsBusy) void loadFailedLogs()
                else setLogsOpen((open) => !open)
              }}
            >
              <ChevronDown
                aria-hidden="true"
                className={`size-3.5 text-ink-tertiary transition-transform ${logsOpen ? '' : '-rotate-90'}`}
              />
              <Terminal aria-hidden="true" className="size-3.5 text-status-danger" />
              <span>Failed step logs</span>
              {logsData?.jobName && (
                <span className="font-normal text-ink-secondary">· {logsData.jobName}</span>
              )}
            </button>
            <div className="flex flex-wrap items-center gap-1.5">
              {failedJobList.length > 1 && (
                <ChoicePicker
                  aria-label="Failed job"
                  className="h-7 w-auto max-w-48 text-xs"
                  value={logsJobId || failedJobList[0]?.id || ''}
                  disabled={logsBusy || !connected}
                  onValueChange={(value) => {
                    setLogsJobId(value)
                    void loadFailedLogs(value)
                  }}
                >
                  {failedJobList.map((job) => (
                    <option key={job.id} value={job.id}>
                      {job.name}
                    </option>
                  ))}
                </ChoicePicker>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-xs"
                disabled={logsBusy || !connected}
                onClick={() => void loadFailedLogs()}
              >
                {logsBusy ? 'Loading logs…' : logsData ? 'Reload logs' : 'Load failed logs'}
              </Button>
            </div>
          </div>
          {logsOpen && (
            <div className="space-y-2.5 border-t border-border-hairline bg-surface-inset/40 px-3.5 py-3">
              {failedJobList.length > 1 && (
                <div
                  role="tablist"
                  aria-label="Failed jobs"
                  className="flex flex-wrap items-center gap-1"
                >
                  {failedJobList.map((job) => {
                    const activeJobId = logsJobId || failedJobList[0]?.id
                    const isSelected = activeJobId === job.id
                    return (
                      <button
                        key={job.id}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        disabled={logsBusy || !connected}
                        className={`max-w-52 truncate rounded-md border px-2 py-1 text-xs transition-colors ${
                          isSelected
                            ? 'border-status-danger/50 bg-status-danger/10 font-medium text-ink-primary'
                            : 'border-border-hairline bg-surface-l2/60 text-ink-secondary hover:text-ink-primary'
                        }`}
                        onClick={() => {
                          setLogsJobId(job.id)
                          setErrorCursor(0)
                          void loadFailedLogs(job.id)
                        }}
                      >
                        {job.name}
                      </button>
                    )
                  })}
                </div>
              )}
              {logsError && (
                <p role="alert" className="text-xs text-destructive">
                  {logsError}
                </p>
              )}
              {logsData?.message && !logsData.logs && (
                <p role="status" className="text-xs text-ink-secondary">
                  {logsData.message}
                </p>
              )}
              {logsData?.logs && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <SearchField
                        aria-label="Search failed job logs"
                        placeholder="Search logs…"
                        value={logSearch}
                        onValueChange={(value) => {
                          setLogSearch(value)
                          setErrorCursor(0)
                        }}
                        clearLabel="Clear log search"
                        className="h-7 w-44 text-xs"
                      />
                      {visibleErrorLineNumbers.length > 0 && (
                        <div className="inline-flex items-center gap-1 rounded-md border border-border-hairline bg-surface-l2 px-1.5 py-0.5 text-micro">
                          <span className="tabular-nums text-status-danger">
                            {clampedErrorCursor + 1} / {visibleErrorLineNumbers.length} errors
                          </span>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            aria-label="Previous error line"
                            className="size-5"
                            onClick={() => jumpToErrorIndex(clampedErrorCursor - 1)}
                          >
                            <ChevronUp aria-hidden="true" className="size-3" />
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            aria-label="Next error line"
                            className="size-5"
                            onClick={() => jumpToErrorIndex(clampedErrorCursor + 1)}
                          >
                            <ChevronDown aria-hidden="true" className="size-3" />
                          </Button>
                        </div>
                      )}
                      <span className="text-micro text-ink-tertiary">
                        {logsData.truncated ? 'Tail truncated' : `${filteredLogLines.length} lines`}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1.5 px-2 text-xs"
                        onClick={() => {
                          void copyTextToClipboard(logsData.logs)
                            .then(() => {
                              setCopiedLogs(true)
                              setTimeout(() => setCopiedLogs(false), 1800)
                            })
                            .catch(() => {})
                        }}
                      >
                        <Copy aria-hidden="true" className="size-3" />
                        {copiedLogs ? 'Copied logs' : 'Copy logs'}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 gap-1.5 px-2.5 text-xs"
                        disabled={disabled || !connected || investigating}
                        onClick={() => void investigateLogsInThread()}
                      >
                        <Sparkles aria-hidden="true" className="size-3" />
                        {investigating ? uiText('Preparing…') : 'Investigate in thread'}
                      </Button>
                    </div>
                  </div>
                  {investigateError && (
                    <p role="alert" className="text-xs text-destructive">
                      {investigateError}
                    </p>
                  )}
                  <div
                    ref={logsContainerRef}
                    className="max-h-96 overflow-auto rounded-md border border-border-hairline bg-background p-2 font-mono text-micro leading-relaxed text-ink-primary"
                  >
                    {filteredLogLines.length === 0 ? (
                      <p className="p-2 text-ink-tertiary">
                        No log lines match &ldquo;{logSearch}&rdquo;.
                      </p>
                    ) : (
                      filteredLogLines.map((entry) => {
                        const isActiveError = entry.lineNumber === activeErrorLineNumber
                        return (
                          <div
                            key={entry.lineNumber}
                            data-log-line={entry.lineNumber}
                            className={`flex gap-2 whitespace-pre-wrap break-words rounded px-1 ${
                              isActiveError
                                ? 'bg-status-danger/20 text-ink-primary'
                                : entry.isError
                                  ? 'bg-status-danger/8 text-status-danger'
                                  : ''
                            }`}
                          >
                            <span className="w-10 shrink-0 select-none text-right tabular-nums text-ink-tertiary">
                              {entry.lineNumber}
                            </span>
                            <span className="min-w-0 flex-1">{entry.text || ' '}</span>
                          </div>
                        )
                      })
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      )}
      {graphStatus}
      {(graphReady || jobsReady) && (
        <PipelineGraph detail={detail} now={now} selectedJob={selectedJob} onSelect={selectJob} />
      )}
      {jobsStatus}
      {jobsReady && (
        <section aria-label="Pipeline jobs" className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-xs font-semibold text-ink-secondary">
              {failedJobs ? `${failedJobs} failed ${failedJobs === 1 ? 'job' : 'jobs'}` : 'Jobs'}
            </h3>
            <span className="text-xs tabular-nums text-ink-tertiary">
              {jobs.length}
              {detail.next ? '+' : ''} {jobs.length === 1 && !detail.next ? 'job' : 'jobs'}
            </span>
          </div>
          <div className="space-y-2">
            {orderedJobs.map((job) => (
              <PipelineJob key={job.id} job={job} now={now} selected={selectedJob === job.id} />
            ))}
            {!jobs.length && (
              <p className="p-4 text-sm text-ink-secondary">
                {active
                  ? 'Jobs will appear when the runner reports them. Refresh to check for updates.'
                  : 'No jobs were returned for this run.'}
              </p>
            )}
          </div>
          {detail.next && (
            <Button
              disabled={loading}
              variant="outline"
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={onMore}
            >
              More jobs
            </Button>
          )}
        </section>
      )}
      <details className="border-t border-border-hairline pt-3">
        <summary className="cursor-pointer py-1.5 text-xs font-medium text-ink-secondary hover:text-ink-primary">
          Run details
        </summary>
        {run.commitMessage && (
          <p className="my-3 whitespace-pre-wrap break-words text-sm text-ink-secondary">
            {run.commitMessage}
          </p>
        )}
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3.5 py-3 sm:grid-cols-3">
          {metadata.map(([label, value]) =>
            value ? (
              <div key={label} className="min-w-0 space-y-0.5">
                <dt className="text-micro text-ink-tertiary">{label}</dt>
                <dd className="break-words text-xs text-ink-primary">{value}</dd>
              </div>
            ) : null,
          )}
          {run.sha && (
            <div className="col-span-full min-w-0 space-y-0.5">
              <dt className="text-micro text-ink-tertiary">Commit</dt>
              <dd className="break-all font-mono text-xs text-ink-secondary select-text">
                {run.sha}
              </dd>
            </div>
          )}
        </dl>
      </details>
    </article>
  )
}
function PipelineJob({
  job,
  now,
  selected,
}: {
  job: ForgePipelineJob
  now: number
  selected: boolean
}) {
  const uiText = useInterfaceText()

  const failed = pipelineSignal(job.status).tone === 'danger' || !!job.errors?.length
  const [expanded, setExpanded] = useApplicationState(failed)
  useEffect(() => {
    if (failed || selected) setExpanded(true)
  }, [failed, selected])
  const duration = pipelineDuration(job, now)
  return (
    <section
      id={`pipeline-job-${job.id}`}
      tabIndex={-1}
      aria-label={`Job ${job.name}`}
      className={`overflow-hidden rounded-[var(--radius-card)] border bg-surface-l2/75 ${
        selected
          ? 'border-primary/50 ring-1 ring-primary/35'
          : failed
            ? 'border-status-danger/40'
            : 'border-border-hairline'
      }`}
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        className="flex w-full min-w-0 flex-col gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-control-hover/50"
      >
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2.5">
          <ChevronDown
            className={`size-3.5 shrink-0 text-ink-tertiary transition-transform ${expanded ? '' : '-rotate-90'}`}
          />
          <span className="min-w-20 flex-1 break-words text-control font-medium text-ink-primary">
            {job.name}
          </span>
          <span className="ml-auto flex flex-wrap items-center justify-end gap-x-2.5 gap-y-1">
            {duration && <span className="text-xs tabular-nums text-ink-tertiary">{duration}</span>}
            <PipelineState status={job.status} />
          </span>
        </div>
        <div className="w-full pl-6">
          <PipelineStepProgress job={job} />
        </div>
      </button>
      {expanded && (
        <div className="space-y-3 border-t border-border-hairline bg-surface-inset/40 px-3.5 py-3 sm:pl-9">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-tertiary">
            {job.runner && <span className="min-w-0 break-words">Runner · {job.runner}</span>}
            {job.startedAt && <span>Started {formatPipelineDate(job.startedAt)}</span>}
            {job.completedAt && (
              <span>
                {uiText('Finished')} {formatPipelineDate(job.completedAt)}
              </span>
            )}
            <a
              data-dovo-external
              href={job.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-ink-secondary underline-offset-4 hover:text-ink-primary hover:underline"
            >
              Open job logs <ExternalLink className="size-3 shrink-0" />
            </a>
          </div>
          <PipelineErrors errors={job.errors} />
          {job.steps?.length ? (
            <ol aria-label={`${job.name} steps`} className="divide-y divide-border-hairline">
              {job.steps.map((step) => (
                <li key={step.id} className="space-y-1.5 py-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
                    {step.number !== undefined && (
                      <span className="w-4 shrink-0 text-right text-xs tabular-nums text-ink-tertiary">
                        {step.number}
                      </span>
                    )}
                    <span className="min-w-20 flex-1 break-words text-control text-ink-primary">
                      {step.name}
                    </span>
                    <span className="ml-auto flex flex-wrap items-center justify-end gap-x-2.5 gap-y-1">
                      <span className="text-xs tabular-nums text-ink-tertiary">
                        {pipelineDuration(step, now)}
                      </span>
                      <PipelineState status={step.status} />
                    </span>
                  </div>
                  <PipelineErrors errors={step.errors} />
                  {step.url && (
                    <a
                      data-dovo-external
                      href={step.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-ink-secondary underline-offset-4 hover:text-ink-primary hover:underline"
                    >
                      Open step logs <ExternalLink className="size-3" />
                    </a>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-xs text-ink-secondary">
              Step details were not provided for this job. Open its logs for the full output.
            </p>
          )}
        </div>
      )}
    </section>
  )
}
function PipelineErrors({ errors }: { errors?: string[] }) {
  return errors?.length ? (
    <div
      className="space-y-2 rounded-md border border-destructive/20 bg-destructive/5 p-3"
      aria-label="Reported errors"
    >
      {errors.map((message, index) => (
        <p
          key={`${index}:${message}`}
          className="whitespace-pre-wrap break-words text-xs text-destructive"
        >
          {message}
        </p>
      ))}
    </div>
  ) : null
}
function formatPipelineDate(value?: string) {
  if (!value) return undefined
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : formatDateTime(date, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
}
