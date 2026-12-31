import { formatDateTime, type JobRun } from '@dovo/studio-core'
import { cn } from '@dovo/studio-ui'
import { elapsed, liveRun, runLabel } from './run-progress'

/** Every run of one automation, newest first, beside the details of the selected one. */
export function RunList({
  runs,
  selectedId,
  now,
  onSelect,
}: {
  runs: JobRun[]
  selectedId: string
  now: number
  onSelect: (id: string) => void
}) {
  return (
    <nav
      aria-label="Automation runs"
      className="max-h-[min(10rem,30dvh)] shrink-0 overflow-y-auto overscroll-contain border-b border-border-hairline p-1.5 @2xl/automation-runs:max-h-none @2xl/automation-runs:w-60 @2xl/automation-runs:border-b-0 @2xl/automation-runs:border-r @2xl/automation-runs:border-border-hairline"
    >
      <ul className="space-y-0.5">
        {runs.map((run) => {
          const selected = run.id === selectedId
          const duration = elapsed(
            run.createdAt,
            run.finishedAt ?? (liveRun(run) ? undefined : run.updatedAt),
            now,
          )
          return (
            <li key={run.id}>
              <button
                type="button"
                aria-current={selected || undefined}
                onClick={() => onSelect(run.id)}
                className={cn(
                  'grid w-full gap-0.5 rounded-[var(--radius-control)] border border-transparent px-2.5 py-1.5 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
                  selected ? 'studio-nav-selected' : 'hover:bg-control-hover',
                )}
              >
                <span
                  className={cn(
                    'font-medium',
                    run.status === 'failed' && 'text-destructive',
                    run.status === 'waiting' && 'text-status-warning',
                    run.status === 'running' && 'text-primary',
                  )}
                >
                  {runLabel(run)}
                </span>
                <span className="text-micro tabular-nums text-muted-foreground">
                  {formatDateTime(run.createdAt)}
                  {duration && ` · ${duration}`}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
