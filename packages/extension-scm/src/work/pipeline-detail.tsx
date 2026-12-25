import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { PipelineState } from './pipeline-state'
import { PipelineGraph } from './pipeline-graph'
import { PipelineStepProgress } from './pipeline-step-progress'
import { useApplicationState } from '@dovo/studio-core/state'
import { useEffect, useRef, type ReactNode } from 'react'
import { ChevronDown, Clock3, ExternalLink, GitBranch } from 'lucide-react'
import {
  pipelineDuration,
  pipelineSignal,
  type ForgePipelineDetail,
  type ForgePipelineJob,
  formatDateTime,
} from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { WorkTaskLinks } from './work-task-links'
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
}: {
  detail: ForgePipelineDetail
  jobsReady?: boolean
  graphReady?: boolean
  jobsStatus?: ReactNode
  graphStatus?: ReactNode
  comparison?: ReactNode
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
  const failedJobs = orderedJobs.filter(
    (job) => pipelineSignal(job.status).tone === 'danger' || !!job.errors?.length,
  ).length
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
        {jobsReady && failedJobs > 0 && (
          <div className="pt-0.5">
            <Button
              variant="outline"
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={() => selectJob(orderedJobs[0].id)}
            >
              {uiText('View first failed job')}
            </Button>
          </div>
        )}
      </header>
      {comparison}
      <WorkTaskLinks key={run.url} repositoryId={repositoryId} source={run} disabled={disabled} />
      {notice && (
        <p role="status" className="text-xs text-ink-secondary">
          {notice}
        </p>
      )}
      <PipelineErrors errors={run.errors} />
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
