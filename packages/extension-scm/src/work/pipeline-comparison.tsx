import { useMemo, useState } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  pipelineComparisonLog,
  pipelineComparisonRows,
} from '@dovo/studio-core/pipeline-comparison'
import { useComparison } from '@dovo/studio-core/comparison'
import type { ForgePipelineComparison } from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'
import { PipelineState } from './pipeline-state'
import {
  computeJobDurationMs,
  formatDurationCompact,
  formatDurationDelta,
  isPipelineComparisonRegression,
} from './work-refinements'

export function PipelineComparison({
  load,
  connected,
  onInspectJobLog,
}: {
  load: () => Promise<ForgePipelineComparison>
  connected: boolean
  onInspectJobLog?: (jobId: string) => void
}) {
  const text = useInterfaceText()
  const { state, open, close } = useComparison(load)
  const [regressionsOnly, setRegressionsOnly] = useState(false)
  const comparison = state.status === 'ready' ? state.value : undefined
  const enrichedRows = useMemo(() => {
    if (!comparison?.baseline) return []
    return pipelineComparisonRows(comparison).map((row) => {
      const currentMs = computeJobDurationMs(row.job)
      const previousMs = row.previous ? computeJobDurationMs(row.previous) : null
      const deltaMs = currentMs !== null && previousMs !== null ? currentMs - previousMs : null
      const isRegression = isPipelineComparisonRegression({ failed: row.failed, deltaMs })
      return { ...row, currentMs, previousMs, deltaMs, isRegression }
    })
  }, [comparison])
  const regressionCount = enrichedRows.filter((row) => row.isRegression).length
  const visibleRows = regressionsOnly
    ? enrichedRows.filter((row) => row.isRegression)
    : enrichedRows
  if (state.status === 'closed')
    return (
      <Button variant="outline" size="sm" disabled={!connected} onClick={() => void open()}>
        {text('Compare with last success')}
      </Button>
    )
  return (
    <section
      aria-label={text('Compare with last success')}
      className="space-y-3 rounded-xl border bg-card p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{text('Compare with last success')}</h3>
        <div className="flex items-center gap-1.5">
          {comparison?.baseline && enrichedRows.length > 0 && (
            <Button
              type="button"
              variant={regressionsOnly ? 'secondary' : 'outline'}
              size="sm"
              aria-pressed={regressionsOnly}
              onClick={() => setRegressionsOnly((value) => !value)}
            >
              Regressions only ({regressionCount})
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={close}>
            {text('Close comparison')}
          </Button>
        </div>
      </div>
      {state.status === 'loading' && <p role="status">{text('Loading comparison…')}</p>}
      {state.status === 'failed' && (
        <>
          <p role="alert" className="text-sm text-destructive">
            {state.error}
          </p>
          <Button variant="outline" size="sm" disabled={!connected} onClick={() => void open()}>
            {text('Retry')}
          </Button>
        </>
      )}
      {comparison && !comparison.baseline && (
        <p role="status">{text('No earlier successful run for this workflow and branch.')}</p>
      )}
      {comparison?.baseline && (
        <>
          <div className="flex flex-wrap gap-3 text-sm">
            {[comparison.current.run, comparison.baseline.run].map((run) => (
              <a
                key={run.id}
                href={run.url}
                data-dovo-external
                target="_blank"
                rel="noreferrer"
                className="underline"
              >
                {text('Run {value0} · Attempt {value1}', {
                  value0: run.number || run.id,
                  value1: run.attempt ?? 1,
                })}
              </a>
            ))}
          </div>
          {visibleRows.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No failed or slower jobs compared with the last successful run.
            </p>
          ) : (
            <ul className="divide-y text-sm">
              {visibleRows.map(
                ({ job, previous, step, previousStep, currentMs, deltaMs, failed }) => (
                  <li key={job.id} className="grid gap-2 py-2 sm:grid-cols-2">
                    <div>
                      <p className="flex flex-wrap items-center gap-1.5 font-medium">
                        <span>{job.name}</span>
                        <PipelineState status={job.status} />
                        {currentMs !== null && (
                          <span className="font-mono text-xs font-normal tabular-nums text-muted-foreground">
                            {formatDurationCompact(currentMs)}
                          </span>
                        )}
                        {deltaMs !== null && (
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-micro tabular-nums ${
                              Math.round(deltaMs / 1000) > 0
                                ? 'bg-status-error/10 text-status-error'
                                : Math.round(deltaMs / 1000) < 0
                                  ? 'bg-status-success/10 text-status-success'
                                  : 'bg-surface-l2 text-muted-foreground'
                            }`}
                          >
                            {formatDurationDelta(deltaMs)}
                          </span>
                        )}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {onInspectJobLog && failed && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-6 px-1.5 text-xs"
                            onClick={() => onInspectJobLog(job.id)}
                          >
                            Inspect logs in app
                          </Button>
                        )}
                        <a
                          href={pipelineComparisonLog(job, step)}
                          data-dovo-external
                          target="_blank"
                          rel="noreferrer"
                          className="underline"
                        >
                          {step?.name ?? text('Open job logs')}
                        </a>
                      </div>
                    </div>
                    {previous ? (
                      <div>
                        <PipelineState status={previousStep?.status ?? previous.status} />{' '}
                        <a
                          href={pipelineComparisonLog(previous, previousStep)}
                          data-dovo-external
                          target="_blank"
                          rel="noreferrer"
                          className="underline"
                        >
                          {previousStep?.name ?? text('Open previous job logs')}
                        </a>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">
                        {text('No matching job in the successful run.')}
                      </span>
                    )}
                  </li>
                ),
              )}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
