import { useMemo, useState } from 'react'
import { formatDateTime, type JobRun } from '@dovo/studio-core'
import { cn, Input } from '@dovo/studio-ui'
import {
  filterAutomationRuns,
  isSlowRunOutlier,
  medianRunDurationMs,
  runTriggerDescription,
  type RunStatusFilter,
} from './automation-refinements'
import { elapsed, liveRun, runLabel } from './run-progress'

const STATUS_FILTERS: ReadonlyArray<{ id: RunStatusFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'failed', label: 'Failed' },
  { id: 'waiting', label: 'Waiting' },
  { id: 'running', label: 'Running' },
  { id: 'completed', label: 'Done' },
]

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
  const [statusFilter, setStatusFilter] = useState<RunStatusFilter>('all')
  const [query, setQuery] = useState('')
  const medianMs = useMemo(() => medianRunDurationMs(runs, now), [runs, now])
  const visible = useMemo(
    () => filterAutomationRuns(runs, statusFilter, query),
    [runs, statusFilter, query],
  )
  return (
    <nav
      aria-label="Automation runs"
      className="flex max-h-[min(12rem,34dvh)] shrink-0 flex-col overflow-hidden border-b border-border-hairline @2xl/automation-runs:max-h-none @2xl/automation-runs:w-64 @2xl/automation-runs:border-b-0 @2xl/automation-runs:border-r @2xl/automation-runs:border-border-hairline"
    >
      <div className="shrink-0 space-y-1.5 border-b border-border-hairline p-1.5">
        <Input
          aria-label="Filter automation runs"
          placeholder="Filter runs or trigger…"
          className="h-7 text-xs"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div role="group" aria-label="Filter runs by status" className="flex flex-wrap gap-1">
          {STATUS_FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={statusFilter === item.id}
              onClick={() => setStatusFilter(item.id)}
              className={cn(
                'rounded px-1.5 py-0.5 text-micro font-medium transition-colors',
                statusFilter === item.id
                  ? 'bg-surface-selection text-foreground'
                  : 'text-muted-foreground hover:bg-control-hover hover:text-foreground',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
        {visible.length === 0 ? (
          <p className="px-2 py-3 text-xs text-muted-foreground">No matching runs.</p>
        ) : (
          <ul className="space-y-0.5">
            {visible.map((run) => {
              const selected = run.id === selectedId
              const duration = elapsed(
                run.createdAt,
                run.finishedAt ?? (liveRun(run) ? undefined : run.updatedAt),
                now,
              )
              const slow = isSlowRunOutlier(run, medianMs, now)
              const trigger = runTriggerDescription(run)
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
                    <span className="flex items-center justify-between gap-1.5">
                      <span
                        className={cn(
                          'truncate font-medium',
                          run.status === 'failed' && 'text-destructive',
                          run.status === 'waiting' && 'text-status-warning',
                          run.status === 'running' && 'text-primary',
                        )}
                      >
                        {runLabel(run)}
                      </span>
                      {slow && (
                        <span
                          title="At least 2x slower than this automation's median run"
                          className="shrink-0 rounded bg-status-warning/15 px-1 py-0.25 text-micro font-medium text-status-warning"
                        >
                          Slow
                        </span>
                      )}
                    </span>
                    <span className="text-micro tabular-nums text-muted-foreground">
                      {formatDateTime(run.createdAt)}
                      {duration && ` · ${duration}`}
                    </span>
                    {trigger !== 'Manual / trigger' && (
                      <span className="truncate text-micro text-muted-foreground">{trigger}</span>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </nav>
  )
}
