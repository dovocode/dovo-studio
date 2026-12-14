import { useCallback } from 'react'
import { Activity, ArrowUpRight, GitCommitHorizontal } from 'lucide-react'
import { taskWaitingSchema, pipelineSignal, type taskWaitingRequestSchema } from '@dovo/protocol'
import { useTaskWaiting, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { Card } from '@dovo/studio-ui'

const selectTaskPipelineWorkspace = (store: WorkspaceContextValue) => ({
  request: store.request,
  connected: store.connected,
  activeRuntimeId: store.activeRuntimeId,
  connection: store.connection,
})
/** Read the watcher's saved snapshot. The client never polls the forge. */
export function TaskPipelineProgress({ taskId, active }: { taskId: string; active: boolean }) {
  const { request, connected, activeRuntimeId, connection } = useSelectedWorkspace(
    selectTaskPipelineWorkspace,
  )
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
  const activeCount = pipelines.filter(
    (item) => pipelineSignal(item.status).phase === 'active',
  ).length
  return (
    <Card
      padding="none"
      aria-label="Pipeline progress"
      className="studio-pipeline-progress overflow-hidden rounded-[var(--radius-card)] border border-border-hairline bg-surface-l2/80 text-xs shadow-none"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border-hairline bg-surface-l3/35 px-3 py-2">
        <p className="flex items-center gap-1.5 text-[11px] font-medium text-ink-secondary">
          <Activity
            aria-hidden="true"
            className={`size-3.5 shrink-0 ${activeCount > 0 ? 'text-primary' : 'text-ink-tertiary'}`}
          />
          Watching pipelines
        </p>
        <span className="inline-flex items-center gap-1 rounded-full bg-surface-l3 px-2 py-0.5 text-[10px] font-medium tabular-nums text-ink-secondary">
          {activeCount > 0 ? `${activeCount} running` : pipelines.length}
        </span>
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
          const pillTone = {
            success: 'border-status-success/25 bg-status-success/10 text-status-success',
            danger: 'border-status-danger/25 bg-status-danger/10 text-status-danger',
            warning: 'border-status-warning/25 bg-status-warning/10 text-status-warning',
            info: 'border-status-info/25 bg-status-info/10 text-status-info',
            neutral: 'border-border-hairline bg-surface-l3 text-ink-secondary',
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
              className="space-y-2 px-3 py-2.5 transition-colors hover:bg-control-hover/35"
            >
              <div className="flex min-w-0 items-center justify-between gap-2.5">
                <a
                  className="group flex min-w-0 flex-1 items-center gap-2 font-medium text-ink-primary"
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
                  <span className="truncate group-hover:underline">
                    <span className="text-ink-secondary">{item.project}</span>
                    <span className="px-1 text-ink-tertiary">·</span>
                    <span>{item.label}</span>
                  </span>
                  <ArrowUpRight
                    aria-hidden="true"
                    className="size-3 shrink-0 text-ink-tertiary opacity-60 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink-primary group-hover:opacity-100"
                  />
                </a>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums ${pillTone}`}
                >
                  {measured ? `${progress.completed}/${progress.total} jobs · ` : ''}
                  {signal.label}
                </span>
              </div>
              {(item.revision || item.attempt) && (
                <div className="flex flex-wrap items-center gap-2 pl-4 text-[11px] text-ink-tertiary">
                  {item.revision && (
                    <span
                      title={item.revision}
                      className="inline-flex items-center gap-1 rounded-md bg-surface-l3/75 px-1.5 py-0.5 font-mono text-[10.5px] text-ink-secondary"
                    >
                      <GitCommitHorizontal
                        aria-hidden="true"
                        className="size-3 text-ink-tertiary"
                      />
                      <span>Commit {item.revision.slice(0, 8)}</span>
                    </span>
                  )}
                  {item.attempt && (
                    <span className="tabular-nums text-ink-tertiary">Attempt {item.attempt}</span>
                  )}
                </div>
              )}
              <progress
                className={`block h-1.5 w-full appearance-none overflow-hidden rounded-full bg-surface-inset [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-surface-inset [&::-webkit-progress-value]:rounded-full [&::-moz-progress-bar]:rounded-full ${barColor}`}
                aria-label={`${item.label} jobs`}
                max={measured ? progress.total : undefined}
                value={measured ? progress.completed : undefined}
              />
              {(!connected || error || item.error || item.pausedReason) && (
                <p className="pl-4 text-[11px] text-ink-tertiary">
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
