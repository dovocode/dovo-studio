import { useLayoutEffect, useMemo, useRef, useState, useId } from 'react'
import {
  pipelineGraphColumns,
  hasWorkflowGraphStructure,
  pipelineFailureImpact,
  pipelineSignal,
  pipelineDuration,
  type ForgePipelineDetail,
  type ForgePipelineJob,
} from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'
import { AlertCircle, Maximize2, Route, ZoomIn, ZoomOut } from 'lucide-react'
import { PipelineState } from './pipeline-state'
import { PipelineStepProgress } from './pipeline-step-progress'

type GraphColumnNode = ReturnType<typeof pipelineGraphColumns>[number][number]

function jobDurationMs(job: ForgePipelineJob, now: number): number {
  if (!job.startedAt) return 0
  const start = Date.parse(job.startedAt)
  if (!Number.isFinite(start)) return 0
  const end = job.completedAt ? Date.parse(job.completedAt) : now
  if (!Number.isFinite(end)) return 0
  return Math.max(0, end - start)
}

/**
 * Compute the longest-duration dependency path across DAG stages.
 * When timing metadata is unavailable, falls back to the longest dependency hop count.
 */
export function findPipelineCriticalPath(
  columns: readonly (readonly GraphColumnNode[])[],
  jobs: readonly ForgePipelineJob[],
  now: number,
): { nodeIds: Set<string>; edgeKeys: Set<string>; totalMs: number } {
  const nodes = columns.flat()
  if (!nodes.length) return { nodeIds: new Set(), edgeKeys: new Set(), totalMs: 0 }
  const jobById = new Map(jobs.map((job) => [job.id, job]))
  const weightOf = new Map<string, number>()
  let hasTiming = false
  for (const node of nodes) {
    let maxMs = 0
    for (const jobId of node.jobIds) {
      const job = jobById.get(jobId)
      if (!job) continue
      const ms = jobDurationMs(job, now)
      if (ms > maxMs) maxMs = ms
    }
    if (maxMs > 0) hasTiming = true
    weightOf.set(node.id, maxMs)
  }
  const score = new Map<string, number>()
  const prev = new Map<string, string | null>()
  for (const column of columns) {
    for (const node of column) {
      const own = hasTiming ? (weightOf.get(node.id) ?? 0) : 1
      let bestParent: string | null = null
      let bestParentScore = -1
      for (const dep of node.needs) {
        const depScore = score.get(dep)
        if (depScore !== undefined && depScore > bestParentScore) {
          bestParentScore = depScore
          bestParent = dep
        }
      }
      score.set(node.id, own + (bestParentScore > 0 ? bestParentScore : 0))
      prev.set(node.id, bestParent)
    }
  }
  let endNode: string | null = null
  let bestScore = -1
  for (const [id, total] of score) {
    if (total > bestScore) {
      bestScore = total
      endNode = id
    }
  }
  const nodeIds = new Set<string>()
  const edgeKeys = new Set<string>()
  let cursor = endNode
  const seen = new Set<string>()
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor)
    nodeIds.add(cursor)
    const parent = prev.get(cursor) ?? null
    if (parent) edgeKeys.add(`${parent}:${cursor}`)
    cursor = parent
  }
  return { nodeIds, edgeKeys, totalMs: hasTiming ? bestScore : 0 }
}

export function findFirstFailedPipelineJob(
  columns: readonly (readonly GraphColumnNode[])[],
  jobs: readonly ForgePipelineJob[],
): { nodeId: string; jobId: string; jobName: string } | null {
  const jobById = new Map(jobs.map((job) => [job.id, job]))
  for (const column of columns) {
    for (const node of column) {
      for (const jobId of node.jobIds) {
        const job = jobById.get(jobId)
        if (job && pipelineSignal(job.status).tone === 'danger') {
          return { nodeId: node.id, jobId: job.id, jobName: job.name }
        }
      }
    }
  }
  return null
}

function formatCriticalDuration(ms: number): string {
  const totalSeconds = Math.max(1, Math.round(ms / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`
}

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
  const criticalPath = useMemo(
    () => findPipelineCriticalPath(columns, detail.jobs, now),
    [columns, detail.jobs, now],
  )
  const firstFailed = useMemo(
    () => findFirstFailedPipelineJob(columns, detail.jobs),
    [columns, detail.jobs],
  )
  const viewport = useRef<HTMLDivElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const marker = useId()
  const criticalMarker = useId()
  const [edges, setEdges] = useState<{ path: string; key: string }[]>([])
  const [zoom, setZoom] = useState(1)
  const [showCriticalPath, setShowCriticalPath] = useState(false)
  const [dragging, setDragging] = useState(false)
  const dragOrigin = useRef<{ x: number; y: number; left: number; top: number } | null>(null)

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

  const fitToView = () => {
    const box = viewport.current
    const content = surface.current
    if (!box || !content || !content.scrollWidth) {
      setZoom(1)
      return
    }
    const next = Math.max(0.45, Math.min(1, (box.clientWidth - 8) / content.scrollWidth))
    setZoom(Number(next.toFixed(2)))
    box.scrollTo({ left: 0, top: 0, behavior: 'smooth' })
  }

  const jumpToFirstFailed = () => {
    if (!firstFailed) return
    onSelect(firstFailed.jobId)
    const node = surface.current?.querySelector<HTMLElement>(
      `[data-graph-node="${CSS.escape(firstFailed.nodeId)}"]`,
    )
    node?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })
  }

  if (!showGraph || !columns.length)
    return detail.graphNotice ? (
      <p className="text-xs text-muted-foreground">{detail.graphNotice}</p>
    ) : null

  return (
    <section aria-label="Pipeline graph" className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-ink-secondary">Workflow</h3>
        <div className="flex flex-wrap items-center gap-1.5">
          {firstFailed && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 gap-1 border-status-danger/40 px-2 text-xs text-status-danger hover:bg-status-danger-soft/50"
              onClick={jumpToFirstFailed}
            >
              <AlertCircle aria-hidden="true" className="size-3.5" />
              Jump to first failed
            </Button>
          )}
          {criticalPath.nodeIds.size > 1 && (
            <Button
              type="button"
              size="sm"
              variant={showCriticalPath ? 'default' : 'outline'}
              aria-pressed={showCriticalPath}
              className="h-7 gap-1 px-2 text-xs"
              onClick={() => setShowCriticalPath((value) => !value)}
            >
              <Route aria-hidden="true" className="size-3.5" />
              Critical path
              {criticalPath.totalMs > 0 && (
                <span className="tabular-nums opacity-80">
                  ({formatCriticalDuration(criticalPath.totalMs)})
                </span>
              )}
            </Button>
          )}
          <div
            role="group"
            aria-label="Pipeline graph zoom"
            className="inline-flex items-center overflow-hidden rounded-[var(--radius-control)] border border-border-default bg-surface-l2/80"
          >
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label="Zoom out pipeline graph"
              className="h-7 rounded-none px-1.5"
              onClick={() => setZoom((z) => Math.max(0.45, Number((z - 0.15).toFixed(2))))}
            >
              <ZoomOut aria-hidden="true" className="size-3.5" />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label="Reset pipeline zoom to 100%"
              className="h-7 rounded-none px-2 text-xs tabular-nums"
              onClick={() => setZoom(1)}
            >
              {Math.round(zoom * 100)}%
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label="Zoom in pipeline graph"
              className="h-7 rounded-none px-1.5"
              onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.15).toFixed(2))))}
            >
              <ZoomIn aria-hidden="true" className="size-3.5" />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label="Fit pipeline graph to width"
              className="h-7 gap-1 rounded-none border-l border-border-hairline px-2 text-xs"
              onClick={fitToView}
            >
              <Maximize2 aria-hidden="true" className="size-3" />
              Fit
            </Button>
          </div>
        </div>
      </div>
      {detail.graphNotice && <p className="text-xs text-ink-secondary">{detail.graphNotice}</p>}
      <div
        ref={viewport}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          const target = event.target as HTMLElement | null
          if (target?.closest('button, a, input, select')) return
          const box = viewport.current
          if (!box) return
          dragOrigin.current = {
            x: event.clientX,
            y: event.clientY,
            left: box.scrollLeft,
            top: box.scrollTop,
          }
          setDragging(true)
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          const origin = dragOrigin.current
          const box = viewport.current
          if (!origin || !box) return
          box.scrollLeft = origin.left - (event.clientX - origin.x)
          box.scrollTop = origin.top - (event.clientY - origin.y)
        }}
        onPointerUp={() => {
          dragOrigin.current = null
          setDragging(false)
        }}
        onPointerCancel={() => {
          dragOrigin.current = null
          setDragging(false)
        }}
        className={`overflow-auto rounded-[var(--radius-card)] border border-border-hairline bg-surface-inset/50 ${dragging ? 'cursor-grabbing select-none' : 'cursor-grab'}`}
      >
        <div
          ref={surface}
          style={zoom !== 1 ? { zoom } : undefined}
          className="relative flex w-max min-w-full items-start gap-8 p-4"
        >
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full overflow-visible text-ink-tertiary/45"
          >
            <defs>
              <marker id={marker} markerWidth="6" markerHeight="6" refX="6" refY="3" orient="auto">
                <path d="M 0 0 L 6 3 L 0 6 Z" fill="currentColor" />
              </marker>
              <marker
                id={criticalMarker}
                markerWidth="6"
                markerHeight="6"
                refX="6"
                refY="3"
                orient="auto"
              >
                <path d="M 0 0 L 6 3 L 0 6 Z" className="fill-status-warning" />
              </marker>
            </defs>
            {edges.map((edge) => {
              const onCritical = showCriticalPath && criticalPath.edgeKeys.has(edge.key)
              return (
                <path
                  key={edge.key}
                  d={edge.path}
                  fill="none"
                  stroke={onCritical ? 'var(--color-status-warning, currentColor)' : 'currentColor'}
                  strokeWidth={onCritical ? '2.5' : '1.5'}
                  opacity={showCriticalPath && !onCritical ? 0.3 : 1}
                  markerEnd={`url(#${onCritical ? criticalMarker : marker})`}
                />
              )
            })}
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
                const isCritical = showCriticalPath && criticalPath.nodeIds.has(node.id)
                const dimmed = showCriticalPath && !isCritical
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
                          : isCritical
                            ? 'border-status-warning bg-status-warning/10 ring-1 ring-status-warning/40'
                            : isFailed
                              ? 'border-status-danger/40 bg-status-danger-soft/40'
                              : isAffected
                                ? 'border-status-warning/40 bg-surface-l2/90'
                                : 'border-border-hairline bg-surface-l2/90'
                      } ${dimmed ? 'opacity-55' : ''}`}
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
                        {isCritical && (
                          <span className="text-micro font-medium text-status-warning">
                            Critical path
                          </span>
                        )}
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
                      isCritical
                        ? 'border-status-warning bg-status-warning/10 ring-1 ring-status-warning/40'
                        : isFailed
                          ? 'border-status-danger/40 bg-status-danger-soft/40'
                          : isAffected
                            ? 'border-status-warning/40 bg-surface-l2/90'
                            : 'border-border-hairline bg-surface-l2/90'
                    } ${dimmed ? 'opacity-55' : ''}`}
                  >
                    <div className="space-y-1 px-3 py-2.5">
                      <p className="break-words text-control font-medium text-ink-primary">
                        {node.name}
                      </p>
                      {isCritical && (
                        <p className="text-micro font-medium text-status-warning">Critical path</p>
                      )}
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
