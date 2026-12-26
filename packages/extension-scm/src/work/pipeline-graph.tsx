import { useLayoutEffect, useMemo, useRef, useState, useId } from 'react'
import {
  pipelineGraphColumns,
  hasWorkflowGraphStructure,
  pipelineFailureImpact,
  pipelineSignal,
  pipelineDuration,
  type ForgePipelineDetail,
} from '@dovo/protocol'
import { PipelineState } from './pipeline-state'
import { PipelineStepProgress } from './pipeline-step-progress'

export function PipelineGraph({
  detail,
  now,
  onSelect,
  selectedJob,
}: {
  detail: ForgePipelineDetail
  now: number
  onSelect: (id: string) => void
  selectedJob?: string | null
}) {
  const showGraph = useMemo(
    () => hasWorkflowGraphStructure(detail.graph, detail.jobs),
    [detail.graph, detail.jobs],
  )
  const columns = useMemo(
    () => (showGraph ? pipelineGraphColumns(detail.graph, detail.jobs) : []),
    [showGraph, detail.graph, detail.jobs],
  )
  const impact = useMemo(
    () => pipelineFailureImpact(detail.graph, detail.jobs),
    [detail.graph, detail.jobs],
  )
  const surface = useRef<HTMLDivElement>(null)
  const marker = useId()
  const [edges, setEdges] = useState<{ path: string; key: string }[]>([])
  useLayoutEffect(() => {
    const element = surface.current
    if (!element) return
    const update = () => {
      const nodes = new Map(
        [...element.querySelectorAll<HTMLElement>('[data-graph-node]')].map((node) => [
          node.dataset.graphNode,
          node,
        ]),
      )
      const paths = columns.flat().flatMap((node) =>
        node.needs.flatMap((id) => {
          const from = nodes.get(id),
            to = nodes.get(node.id)
          if (!from || !to) return []
          const x1 = from.offsetLeft + from.offsetWidth,
            y1 = from.offsetTop + from.offsetHeight / 2
          const x2 = to.offsetLeft,
            y2 = to.offsetTop + to.offsetHeight / 2
          const middle = (x1 + x2) / 2
          return [
            {
              key: `${id}:${node.id}`,
              path: `M ${x1} ${y1} C ${middle} ${y1}, ${middle} ${y2}, ${x2} ${y2}`,
            },
          ]
        }),
      )
      setEdges(paths)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    for (const node of element.querySelectorAll('[data-graph-node]')) observer.observe(node)
    return () => observer.disconnect()
  }, [columns])
  if (!showGraph || !columns.length)
    return detail.graphNotice ? (
      <p className="text-xs text-muted-foreground">{detail.graphNotice}</p>
    ) : null
  return (
    <section aria-label="Pipeline graph" className="space-y-2.5">
      <h3 className="text-xs font-semibold text-ink-secondary">Workflow</h3>
      {detail.graphNotice && <p className="text-xs text-ink-secondary">{detail.graphNotice}</p>}
      <div className="overflow-x-auto rounded-[var(--radius-card)] border border-border-hairline bg-surface-inset/50">
        <div ref={surface} className="relative flex w-max min-w-full items-start gap-8 p-4">
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full overflow-visible text-ink-tertiary/45"
          >
            <defs>
              <marker id={marker} markerWidth="6" markerHeight="6" refX="6" refY="3" orient="auto">
                <path d="M 0 0 L 6 3 L 0 6 Z" fill="currentColor" />
              </marker>
            </defs>
            {edges.map((edge) => (
              <path
                key={edge.key}
                d={edge.path}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                markerEnd={`url(#${marker})`}
              />
            ))}
          </svg>
          {columns.map((column, index) => (
            <div key={index} className="w-56 shrink-0 space-y-2.5">
              {columns.length > 1 && (
                <p className="text-xs font-medium text-ink-tertiary">Stage {index + 1}</p>
              )}
              {column.map((node) => {
                const nodeJobs = node.jobIds
                  .map((id) => detail.jobs.find((job) => job.id === id))
                  .filter((job): job is NonNullable<typeof job> => !!job)
                const singleJob =
                  nodeJobs.length === 1 && nodeJobs[0]!.name === node.name ? nodeJobs[0] : undefined
                const isFailed = impact.failed.has(node.id)
                const isAffected = impact.affected.has(node.id)
                if (singleJob) {
                  const isSelected = selectedJob === singleJob.id
                  const duration = pipelineDuration(singleJob, now)
                  return (
                    <button
                      key={node.id}
                      type="button"
                      data-graph-node={node.id}
                      onClick={() => onSelect(singleJob.id)}
                      aria-label={`View job ${singleJob.name}`}
                      aria-pressed={isSelected}
                      className={`relative flex w-full flex-col gap-2 rounded-[var(--radius-control)] border p-3 text-left transition-colors hover:bg-control-hover/60 ${
                        isSelected
                          ? 'border-primary/50 bg-primary/5 ring-1 ring-primary/30'
                          : isFailed
                            ? 'border-status-danger/40 bg-status-danger-soft/40'
                            : isAffected
                              ? 'border-status-warning/40 bg-surface-l2/90'
                              : 'border-border-hairline bg-surface-l2/90'
                      }`}
                    >
                      <span className="flex w-full min-w-0 items-center justify-between gap-2">
                        <span className="min-w-0 truncate text-control font-medium text-ink-primary">
                          {node.name}
                        </span>
                        {duration && (
                          <span className="shrink-0 text-micro tabular-nums text-ink-tertiary">
                            {duration}
                          </span>
                        )}
                      </span>
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                        <PipelineState status={singleJob.status} plain />
                        {isFailed ? (
                          <span className="text-micro text-status-danger">Failed stage</span>
                        ) : isAffected ? (
                          <span className="text-micro text-status-warning">
                            Depends on failed stage
                          </span>
                        ) : null}
                      </span>
                      {!!node.needs.length && (
                        <span className="block text-micro text-ink-tertiary">
                          After {node.needs.join(', ')}
                        </span>
                      )}
                      <PipelineStepProgress job={singleJob} />
                    </button>
                  )
                }
                return (
                  <div
                    key={node.id}
                    data-graph-node={node.id}
                    className={`relative overflow-hidden rounded-[var(--radius-control)] border ${
                      isFailed
                        ? 'border-status-danger/40 bg-status-danger-soft/40'
                        : isAffected
                          ? 'border-status-warning/40 bg-surface-l2/90'
                          : 'border-border-hairline bg-surface-l2/90'
                    }`}
                  >
                    <div className="space-y-1 px-3 py-2.5">
                      <p className="break-words text-control font-medium text-ink-primary">
                        {node.name}
                      </p>
                      {isFailed ? (
                        <p className="text-micro text-status-danger">Failed stage</p>
                      ) : isAffected ? (
                        <p className="text-micro text-status-warning">Depends on failed stage</p>
                      ) : null}
                      {!!node.needs.length && (
                        <p className="text-micro text-ink-tertiary">
                          After {node.needs.join(', ')}
                        </p>
                      )}
                    </div>
                    {nodeJobs.length > 0 ? (
                      <div className="divide-y divide-border-hairline border-t border-border-hairline">
                        {nodeJobs.map((job) => (
                          <button
                            key={job.id}
                            type="button"
                            onClick={() => onSelect(job.id)}
                            aria-label={`View job ${job.name}`}
                            aria-pressed={selectedJob === job.id}
                            className={`flex w-full flex-col gap-1.5 px-3 py-2 text-left transition-colors hover:bg-control-hover/60 ${
                              selectedJob === job.id
                                ? 'bg-primary/5'
                                : pipelineSignal(job.status).tone === 'danger'
                                  ? 'bg-status-danger-soft/30'
                                  : ''
                            }`}
                          >
                            <span className="flex w-full min-w-0 items-center justify-between gap-2 text-xs">
                              <span className="min-w-0 space-y-1">
                                {job.name !== node.name && (
                                  <span className="block break-words font-medium text-ink-primary">
                                    {job.name}
                                  </span>
                                )}
                                <PipelineState status={job.status} plain />
                              </span>
                              <span className="shrink-0 text-micro tabular-nums text-ink-tertiary">
                                {pipelineDuration(job, now)}
                              </span>
                            </span>
                            <PipelineStepProgress job={job} />
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="border-t border-border-hairline px-3 py-2 text-micro text-ink-tertiary">
                        Not reported
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>
      {detail.next && (
        <p className="text-xs text-ink-tertiary">Load more jobs to complete the live statuses.</p>
      )}
    </section>
  )
}
