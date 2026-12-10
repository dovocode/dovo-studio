import { useCallback } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { taskWaitingSchema, pipelineSignal, type taskWaitingRequestSchema } from '@dovo/protocol'
import { useTaskWaiting, useWorkspace } from '@dovo/studio-core'
import { Card } from '@dovo/studio-ui'

/** Read the watcher's saved snapshot. The client never polls the forge. */
export function TaskPipelineProgress({ taskId, active }: { taskId: string; active: boolean }) {
  const { request, connected, activeRuntimeId, connection } = useWorkspace()
  const read = useCallback(
    (input: typeof taskWaitingRequestSchema.Type) =>
      request('/api/tasks/waiting', input, taskWaitingSchema),
    [request],
  )
  const { data, error } = useTaskWaiting(
    taskId,
    connected,
    read,
    JSON.stringify([activeRuntimeId, connection]),
    active,
  )
  const pipelines = data?.dependencies.filter((item) => item.kind === 'pipeline') ?? []
  if (!pipelines.length) return null
  return (
    <Card
      aria-label="Pipeline progress"
      className="studio-pipeline-progress overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/80 text-xs shadow-none"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border-hairline px-3.5 py-2">
        <p className="text-[11px] font-medium text-ink-secondary">Watching pipelines</p>
        {pipelines.length > 1 && (
          <span className="tabular-nums text-[11px] text-ink-tertiary">{pipelines.length}</span>
        )}
      </div>
      <div className="divide-y divide-border-hairline">
        {pipelines.map((item) => {
          const progress = item.progress
          const measured = progress && progress.total > 0 && !progress.partial
          const signal = pipelineSignal(item.status)
          const dotColor = {
            success: 'bg-status-success',
            danger: 'bg-status-danger',
            warning: 'bg-status-warning',
            info: 'bg-status-info',
            neutral: 'bg-ink-tertiary',
          }[signal.tone]
          const textColor = {
            success: 'text-status-success',
            danger: 'text-status-danger',
            warning: 'text-status-warning',
            info: 'text-status-info',
            neutral: 'text-ink-secondary',
          }[signal.tone]
          const barColor = {
            success:
              '[&::-webkit-progress-value]:bg-status-success [&::-moz-progress-bar]:bg-status-success',
            danger:
              '[&::-webkit-progress-value]:bg-status-danger [&::-moz-progress-bar]:bg-status-danger',
            warning:
              '[&::-webkit-progress-value]:bg-status-warning [&::-moz-progress-bar]:bg-status-warning',
            info: '[&::-webkit-progress-value]:bg-primary [&::-moz-progress-bar]:bg-primary',
            neutral:
              '[&::-webkit-progress-value]:bg-ink-tertiary [&::-moz-progress-bar]:bg-ink-tertiary',
          }[signal.tone]
          return (
            <div
              key={JSON.stringify([item.repositoryId, item.target])}
              className="space-y-1.5 px-3.5 py-2.5 transition-colors hover:bg-control-hover/35"
            >
              <div className="flex min-w-0 items-center justify-between gap-3">
                <a
                  className="group flex min-w-0 flex-1 items-center gap-2 font-medium text-ink-primary hover:underline"
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  title={`${item.project} · ${item.label}`}
                >
                  <span
                    aria-hidden="true"
                    className={`size-2 shrink-0 rounded-full ${dotColor} ${
                      signal.phase === 'active' ? 'animate-pulse motion-reduce:animate-none' : ''
                    }`}
                  />
                  <span className="truncate">
                    {item.project} · {item.label}
                  </span>
                  <ArrowUpRight
                    aria-hidden="true"
                    className="size-3 shrink-0 text-ink-tertiary opacity-60 transition-opacity group-hover:opacity-100"
                  />
                </a>
                <span className={`shrink-0 font-medium tabular-nums ${textColor}`}>
                  {measured ? `${progress.completed}/${progress.total} jobs · ` : ''}
                  {signal.label}
                </span>
              </div>
              {(item.revision || item.attempt) && (
                <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 pl-4 text-[11px] text-ink-tertiary">
                  {item.revision && (
                    <span title={item.revision}>
                      Commit{' '}
                      <span className="font-mono text-ink-secondary">
                        {item.revision.slice(0, 8)}
                      </span>
                    </span>
                  )}
                  {item.attempt && <span className="tabular-nums">Attempt {item.attempt}</span>}
                </p>
              )}
              <progress
                className={`block h-1 w-full appearance-none overflow-hidden rounded-full bg-surface-inset [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-surface-inset [&::-webkit-progress-value]:rounded-full [&::-moz-progress-bar]:rounded-full ${barColor}`}
                aria-label={`${item.label} jobs`}
                max={measured ? progress.total : undefined}
                value={measured ? progress.completed : undefined}
              />
              {(!connected || error || item.error || item.pausedReason) && (
                <p className="text-[11px] text-ink-tertiary">
                  {!connected
                    ? 'Offline · Last known progress'
                    : error || item.pausedReason || item.error}
                </p>
              )}
            </div>
          )
        })}
      </div>
    </Card>
  )
}
