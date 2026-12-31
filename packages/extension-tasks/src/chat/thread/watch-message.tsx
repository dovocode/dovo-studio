import type { ReactNode } from 'react'
import {
  parsePipelineDetailBlocks,
  parsePipelineJobHighlight,
  pipelineSignal,
  type PipelineSignal,
  type WatchMessage,
} from '@dovo/protocol'
import {
  ArrowUpRight,
  ChevronRight,
  ExternalLink,
  GitPullRequest,
  MessageSquare,
  Monitor,
  Workflow,
} from 'lucide-react'

function toneDotClass(tone: PipelineSignal['tone']) {
  switch (tone) {
    case 'danger':
      return 'bg-status-error'
    case 'warning':
      return 'bg-status-warning'
    case 'success':
      return 'bg-status-success'
    case 'info':
      return 'bg-status-info'
    default:
      return 'bg-muted-foreground/60'
  }
}

function toneTextClass(tone: PipelineSignal['tone']) {
  switch (tone) {
    case 'danger':
      return 'text-status-error'
    case 'warning':
      return 'text-status-warning'
    case 'success':
      return 'text-status-success'
    case 'info':
      return 'text-status-info'
    default:
      return 'text-muted-foreground'
  }
}

function formatSubstatus(value: string) {
  return value ? value[0]!.toUpperCase() + value.slice(1) : value
}

export function WatchMessageCard({
  update,
  renderTitle,
  unboundedDetails = false,
}: {
  update: WatchMessage
  renderTitle?: (content: ReactNode) => ReactNode
  unboundedDetails?: boolean
}) {
  const Icon =
    update.kind === 'pipeline'
      ? Workflow
      : update.kind === 'thread'
        ? MessageSquare
        : GitPullRequest
  const tone: PipelineSignal['tone'] =
    update.tone ?? (update.status ? pipelineSignal(update.status).tone : 'neutral')
  const thread = update.kind === 'thread' ? update.thread : undefined
  const showSubstatus =
    thread?.substatus && thread.substatus.toLowerCase() !== thread.phase.toLowerCase()
  const visibleHighlights = update.highlights.slice(0, 4)
  const parsedJobs =
    update.kind === 'pipeline'
      ? visibleHighlights.map((item) => parsePipelineJobHighlight(item))
      : []
  const showJobList =
    update.kind === 'pipeline' && parsedJobs.length > 0 && parsedJobs.every(Boolean)
  const detailBlocks =
    update.details && update.kind === 'pipeline'
      ? parsePipelineDetailBlocks(update.details, update.title)
      : []
  const detailsLabel =
    update.kind === 'pipeline'
      ? 'job results'
      : update.kind === 'thread'
        ? 'child details'
        : 'feedback'
  return (
    <section
      aria-label={update.label}
      className="w-full min-w-0 overflow-hidden rounded-xl border border-border-hairline bg-surface-l1 text-sm"
    >
      <div className="space-y-2.5 p-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span
            aria-hidden="true"
            className={`size-2 shrink-0 rounded-full ${toneDotClass(tone)}`}
          />
          <Icon size={13} aria-hidden="true" className="shrink-0 opacity-80" />
          <span
            className={`font-semibold ${tone === 'danger' || tone === 'warning' ? toneTextClass(tone) : 'text-ink-secondary'}`}
          >
            {update.label}
          </span>
          <span
            className={`ml-auto rounded-full border px-2 py-0.5 text-micro font-medium ${
              update.watching
                ? 'border-status-info-border bg-status-info-soft text-status-info'
                : 'border-border-hairline bg-surface-l2 text-muted-foreground'
            }`}
          >
            {update.watching ? 'Watching' : 'Watch ended'}
          </span>
        </div>
        {update.url ? (
          <a
            href={update.url}
            target="_blank"
            rel="noreferrer"
            className="group flex min-w-0 items-start justify-between gap-2 text-control leading-snug font-semibold text-foreground hover:text-primary"
          >
            <span className="min-w-0 break-words group-hover:underline">{update.title}</span>
            <ExternalLink
              size={13}
              className="mt-0.5 shrink-0 text-muted-foreground transition-colors group-hover:text-primary"
              aria-hidden="true"
            />
          </a>
        ) : renderTitle ? (
          renderTitle(
            <>
              <span className="min-w-0 break-words group-hover:underline">{update.title}</span>
              <ArrowUpRight
                size={14}
                className="mt-0.5 shrink-0 text-muted-foreground transition-colors group-hover:text-primary"
                aria-hidden="true"
              />
            </>,
          )
        ) : (
          <p className="min-w-0 break-words text-control leading-snug font-semibold text-foreground">
            {update.title}
          </p>
        )}
        {thread &&
          (thread.computerName ||
            showSubstatus ||
            thread.model ||
            thread.failedChecks > 0 ||
            thread.activePipelines > 0 ||
            thread.activePullRequests > 0) && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
              {thread.computerName && (
                <span className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border-hairline bg-surface-l2 px-2 py-0.5 text-micro font-medium text-foreground/85">
                  <Monitor
                    size={11}
                    aria-hidden="true"
                    className="shrink-0 text-muted-foreground"
                  />
                  <span className="truncate">{thread.computerName}</span>
                </span>
              )}
              {showSubstatus && thread.substatus && (
                <span className="rounded-md border border-border-hairline bg-surface-l2 px-1.5 py-0.5 text-micro">
                  {formatSubstatus(thread.substatus)}
                </span>
              )}
              {thread.model && (
                <span className="rounded-md border border-border-hairline bg-surface-l2 px-1.5 py-0.5 font-mono text-micro">
                  {thread.model}
                </span>
              )}
              {thread.failedChecks > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-status-danger-border bg-status-danger-soft px-2 py-0.5 text-micro font-medium text-status-error">
                  <span
                    aria-hidden="true"
                    className="size-1.5 shrink-0 rounded-full bg-status-error"
                  />
                  {thread.failedChecks === 1
                    ? '1 failed check'
                    : `${thread.failedChecks} failed checks`}
                </span>
              )}
              {thread.activePipelines > 0 && (
                <span className="rounded-md border border-status-info-border bg-status-info-soft px-2 py-0.5 text-micro font-medium text-status-info">
                  {thread.activePipelines === 1
                    ? '1 pipeline watch'
                    : `${thread.activePipelines} pipeline watches`}
                </span>
              )}
              {thread.activePullRequests > 0 && (
                <span className="rounded-md border border-status-info-border bg-status-info-soft px-2 py-0.5 text-micro font-medium text-status-info">
                  {thread.activePullRequests === 1
                    ? '1 PR watch'
                    : `${thread.activePullRequests} PR watches`}
                </span>
              )}
            </div>
          )}
        {update.attempts && <p className="text-xs">{update.attempts}</p>}
        {update.retryStatus && <p className="text-xs">{update.retryStatus}</p>}
        {(update.commit || update.attempt) && (
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
            {update.commit && (
              <span
                title={update.commit}
                className="rounded-md border border-border-hairline bg-surface-l2 px-1.5 py-0.5 font-mono text-micro"
              >
                {update.kind === 'pipeline' && 'Commit '}
                {update.commit.slice(0, 8)}
              </span>
            )}
            {update.attempt && <span className="text-xs">Attempt {update.attempt}</span>}
          </p>
        )}
        {update.failedStep && (
          <a
            href={update.failedStep.url}
            target="_blank"
            rel="noreferrer"
            className="flex min-w-0 items-center gap-2 rounded-lg border border-status-danger-border bg-status-danger-soft px-2.5 py-1.5 text-xs font-medium text-status-error transition-opacity hover:opacity-90"
          >
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-status-error" />
            <span className="min-w-0 flex-1 break-words">
              Open failed step: {update.failedStep.name}
            </span>
            <ExternalLink size={12} className="shrink-0" aria-hidden="true" />
          </a>
        )}
        {showJobList ? (
          <ul className="divide-y divide-border-hairline overflow-hidden rounded-lg border border-border-hairline bg-surface-l2 text-xs">
            {parsedJobs.map((job, index) => {
              if (!job) return null
              return (
                <li
                  key={`${job.name}-${index}`}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={`size-1.5 shrink-0 rounded-full ${toneDotClass(job.signal.tone)}`}
                    />
                    <span className="truncate font-medium text-foreground">{job.name}</span>
                  </span>
                  <span
                    className={`shrink-0 text-micro font-semibold ${toneTextClass(job.signal.tone)}`}
                  >
                    {job.signal.label}
                  </span>
                </li>
              )
            })}
          </ul>
        ) : visibleHighlights.length > 0 ? (
          <ul className="space-y-1 rounded-lg border border-border-hairline bg-surface-l2 px-2.5 py-2 text-xs">
            {visibleHighlights.map((item, index) => (
              <li key={index} className="break-words text-foreground">
                {item}
              </li>
            ))}
          </ul>
        ) : null}
        {update.highlights.length > 4 && (
          <p className="text-xs text-muted-foreground">+{update.highlights.length - 4} more</p>
        )}
      </div>
      {!!update.details && (
        <details className="group border-t border-border-hairline">
          <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-l2/60 hover:text-foreground [&::-webkit-details-marker]:hidden">
            <span>View {detailsLabel}</span>
            <ChevronRight
              size={13}
              aria-hidden="true"
              className="shrink-0 transition-transform group-open:rotate-90"
            />
          </summary>
          <div
            className={
              unboundedDetails
                ? 'space-y-2 px-3 pb-3 text-xs'
                : 'max-h-[min(24rem,50dvh)] space-y-2 overflow-y-auto overscroll-contain px-3 pb-3 text-xs'
            }
          >
            {update.kind === 'pipeline' && detailBlocks.length > 0
              ? detailBlocks.map((block, index) =>
                  block.kind === 'job' ? (
                    <div
                      key={index}
                      className="space-y-1 rounded-lg border border-border-hairline bg-surface-l2 px-2.5 py-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            aria-hidden="true"
                            className={`size-1.5 shrink-0 rounded-full ${toneDotClass(block.job.signal.tone)}`}
                          />
                          <span className="truncate font-medium text-foreground">
                            {block.job.name}
                          </span>
                        </span>
                        <span
                          className={`shrink-0 text-micro font-semibold ${toneTextClass(block.job.signal.tone)}`}
                        >
                          {block.job.signal.label}
                        </span>
                      </div>
                      {block.notes.map((note, noteIndex) => (
                        <p
                          key={noteIndex}
                          className="whitespace-pre-wrap break-words font-mono text-xs text-muted-foreground"
                        >
                          {note}
                        </p>
                      ))}
                    </div>
                  ) : (
                    <p key={index} className="whitespace-pre-wrap break-words">
                      {block.text}
                    </p>
                  ),
                )
              : update.details.split('\n\n').map((block, index) => (
                  <p key={index} className="whitespace-pre-wrap break-words">
                    {block}
                  </p>
                ))}
          </div>
        </details>
      )}
    </section>
  )
}
