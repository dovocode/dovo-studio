import { useMemo, useState } from 'react'
import { Check, Copy, History } from 'lucide-react'
import type {
  GitBlameLine,
  GitBlameResponse,
  GitGraphCommit,
  GitGraphResponse,
} from '@dovo/protocol'
import { Button, Input, Tooltip, TooltipContent, TooltipTrigger } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'

const LANE_COLORS = ['#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#f87171', '#f472b6']
const LANE_SPACING = 14
const ROW_HEIGHT = 28
const BLAME_WINDOW_SIZE = 150

export interface GitGraphEdge {
  fromRow: number
  fromLane: number
  toRow: number
  toLane: number
  color: string
}

/** Compute parent-to-child rail edges across visible topological commits for SVG rendering. */
export function buildGitGraphEdges(commits: readonly GitGraphCommit[]): GitGraphEdge[] {
  const indexByHash = new Map<string, { row: number; lane: number }>()
  commits.forEach((commit, row) => {
    indexByHash.set(commit.hash, { row, lane: Math.min(commit.lane, 6) })
  })
  const edges: GitGraphEdge[] = []
  commits.forEach((commit, fromRow) => {
    const fromLane = Math.min(commit.lane, 6)
    for (const parentHash of commit.parents) {
      const target = indexByHash.get(parentHash)
      if (!target) continue
      edges.push({
        fromRow,
        fromLane,
        toRow: target.row,
        toLane: target.lane,
        color:
          LANE_COLORS[(target.lane !== fromLane ? target.lane : fromLane) % LANE_COLORS.length]!,
      })
    }
  })
  return edges
}

/** Compute normalized relative age warmth in [0, 1] (1 = newest line in file, 0 = oldest). */
export function blameAgeWarmth(
  authorTime: string | undefined,
  minMs: number,
  maxMs: number,
): number {
  if (!authorTime || maxMs <= minMs) return 0
  const parsed = Date.parse(authorTime)
  if (!Number.isFinite(parsed)) return 0
  return Math.max(0, Math.min(1, (parsed - minMs) / (maxMs - minMs)))
}

/** Visual Git Graph commit rail list with SVG connectors, search, ref filter, copy SHA, and pagination. */
export function GitGraphView({
  graph,
  onSelectCommit,
  onLoadMore,
  loadingMore = false,
}: {
  graph?: GitGraphResponse
  onSelectCommit?: (hash: string) => void
  onLoadMore?: () => void
  loadingMore?: boolean
}) {
  const [query, setQuery] = useState('')
  const [refFilter, setRefFilter] = useState('')
  const [copiedSha, setCopiedSha] = useState('')

  const availableRefs = useMemo(() => {
    if (!graph) return []
    const refs = new Set<string>()
    for (const commit of graph.commits) {
      for (const ref of commit.refs) refs.add(ref)
    }
    return [...refs].slice(0, 12)
  }, [graph])

  const filteredCommits = useMemo(() => {
    if (!graph) return []
    const needle = query.trim().toLowerCase()
    return graph.commits.filter((commit) => {
      if (refFilter && !commit.refs.includes(refFilter)) return false
      if (!needle) return true
      return (
        commit.subject.toLowerCase().includes(needle) ||
        commit.authorName.toLowerCase().includes(needle) ||
        commit.hash.toLowerCase().startsWith(needle) ||
        commit.refs.some((ref) => ref.toLowerCase().includes(needle))
      )
    })
  }, [graph, query, refFilter])

  const maxLane = useMemo(
    () =>
      Math.min(
        6,
        filteredCommits.reduce((acc, commit) => Math.max(acc, commit.lane), 0),
      ),
    [filteredCommits],
  )
  const railWidth = (maxLane + 1) * LANE_SPACING + 12
  const edges = useMemo(() => buildGitGraphEdges(filteredCommits), [filteredCommits])

  if (!graph) return null

  const copySha = (hash: string) => {
    void copyTextToClipboard(hash)
    setCopiedSha(hash)
    window.setTimeout(() => {
      setCopiedSha((current) => (current === hash ? '' : current))
    }, 1500)
  }

  return (
    <section
      aria-label="Git commit graph"
      className="space-y-2 rounded-lg border border-border p-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-foreground">
          Git graph{graph.branch ? ` · ${graph.branch}` : ''}
        </span>
        <span className="text-micro tabular-nums text-muted-foreground">
          {filteredCommits.length} of {graph.commits.length}{' '}
          {graph.commits.length === 1 ? 'commit' : 'commits'}
          {graph.truncated ? ' (more available)' : ''}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Input
          type="search"
          aria-label="Filter commits"
          placeholder="Search subject, author, SHA, or ref…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="h-7 max-w-xs flex-1 text-xs"
        />
        {availableRefs.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {refFilter && (
              <button
                type="button"
                onClick={() => setRefFilter('')}
                className="rounded border border-border px-1.5 py-0.5 text-micro text-muted-foreground hover:text-foreground"
              >
                All refs
              </button>
            )}
            {availableRefs.slice(0, 6).map((ref) => (
              <button
                key={ref}
                type="button"
                aria-pressed={refFilter === ref}
                onClick={() => setRefFilter((prev) => (prev === ref ? '' : ref))}
                className={`rounded border px-1.5 py-0.5 text-micro font-medium ${
                  refFilter === ref
                    ? 'border-primary/60 bg-primary/10 text-foreground'
                    : 'border-border bg-muted/40 text-muted-foreground hover:text-foreground'
                }`}
              >
                {ref}
              </button>
            ))}
          </div>
        )}
      </div>

      {filteredCommits.length === 0 ? (
        <p className="py-2 text-muted-foreground">No commits match this filter.</p>
      ) : (
        <div className="relative">
          <svg
            aria-hidden="true"
            width={railWidth}
            height={filteredCommits.length * ROW_HEIGHT}
            className="pointer-events-none absolute left-0 top-0"
          >
            {edges.map((edge, idx) => {
              const x1 = edge.fromLane * LANE_SPACING + 8
              const y1 = edge.fromRow * ROW_HEIGHT + ROW_HEIGHT / 2
              const x2 = edge.toLane * LANE_SPACING + 8
              const y2 = edge.toRow * ROW_HEIGHT + ROW_HEIGHT / 2
              const midY = (y1 + y2) / 2
              const d =
                x1 === x2
                  ? `M ${x1} ${y1} L ${x2} ${y2}`
                  : `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`
              return (
                <path
                  key={idx}
                  d={d}
                  fill="none"
                  stroke={edge.color}
                  strokeWidth={1.75}
                  strokeOpacity={0.7}
                />
              )
            })}
            {filteredCommits.map((commit, row) => {
              const lane = Math.min(commit.lane, 6)
              const cx = lane * LANE_SPACING + 8
              const cy = row * ROW_HEIGHT + ROW_HEIGHT / 2
              const color = LANE_COLORS[lane % LANE_COLORS.length]!
              return (
                <circle
                  key={commit.hash}
                  cx={cx}
                  cy={cy}
                  r={commit.parents.length > 1 ? 4.2 : 3.4}
                  fill={color}
                />
              )
            })}
          </svg>
          <ul className="divide-y divide-border/50">
            {filteredCommits.map((commit) => (
              <li
                key={commit.hash}
                className="flex items-center gap-2"
                style={{ height: `${ROW_HEIGHT}px`, paddingLeft: `${railWidth + 4}px` }}
              >
                <button
                  type="button"
                  className="min-w-0 flex-1 truncate text-left text-foreground hover:underline"
                  onClick={() => onSelectCommit?.(commit.hash)}
                >
                  <span className="mr-1.5 font-mono text-micro text-muted-foreground">
                    {commit.shortHash}
                  </span>
                  <span>{commit.subject}</span>
                </button>
                {commit.refs.length > 0 && (
                  <span className="flex shrink-0 gap-1">
                    {commit.refs.slice(0, 2).map((ref) => (
                      <span
                        key={ref}
                        className="rounded border border-border bg-muted/50 px-1.5 py-0.5 text-micro font-medium"
                      >
                        {ref}
                      </span>
                    ))}
                  </span>
                )}
                <span className="shrink-0 text-micro text-muted-foreground">
                  {commit.authorName}
                </span>
                <button
                  type="button"
                  aria-label={`Copy SHA ${commit.shortHash}`}
                  onClick={() => copySha(commit.hash)}
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  {copiedSha === commit.hash ? (
                    <Check aria-hidden="true" className="size-3 text-status-success" />
                  ) : (
                    <Copy aria-hidden="true" className="size-3" />
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {graph.truncated && onLoadMore && (
        <div className="pt-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-xs"
            disabled={loadingMore}
            onClick={onLoadMore}
          >
            {loadingMore ? 'Loading more commits…' : 'Load more commits'}
          </Button>
        </div>
      )}
    </section>
  )
}

/** Inline `git blame` viewer with age heatmap, commit drilldown, prior-commit blame, windowing, and Tooltips. */
export function GitBlameView({
  blame,
  activeRev,
  onSelectCommit,
  onBlameParent,
  onResetRev,
}: {
  blame?: GitBlameResponse
  activeRev?: string
  onSelectCommit?: (commit: { sha: string; subject: string }) => void
  onBlameParent?: (commitHash: string) => void
  onResetRev?: () => void
}) {
  const [windowStart, setWindowStart] = useState(0)
  const [selectedLine, setSelectedLine] = useState<GitBlameLine | null>(null)

  const { minMs, maxMs } = useMemo(() => {
    if (!blame) return { minMs: 0, maxMs: 0 }
    let min = Number.POSITIVE_INFINITY
    let max = Number.NEGATIVE_INFINITY
    for (const line of blame.lines) {
      if (!line.authorTime) continue
      const ms = Date.parse(line.authorTime)
      if (!Number.isFinite(ms)) continue
      if (ms < min) min = ms
      if (ms > max) max = ms
    }
    return Number.isFinite(min) && Number.isFinite(max)
      ? { minMs: min, maxMs: max }
      : { minMs: 0, maxMs: 0 }
  }, [blame])

  if (!blame) return null

  const total = blame.lines.length
  const safeStart = Math.min(windowStart, Math.max(0, total - BLAME_WINDOW_SIZE))
  const visibleLines = blame.lines.slice(safeStart, safeStart + BLAME_WINDOW_SIZE)
  const showingWindowed = total > BLAME_WINDOW_SIZE

  return (
    <section
      aria-label="Git blame"
      className="overflow-hidden rounded-lg border border-border text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-1.5">
        <div className="flex items-center gap-2">
          <span className="font-mono font-medium text-foreground">{blame.path}</span>
          {activeRev && (
            <span className="inline-flex items-center gap-1 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-micro text-muted-foreground">
              @ {activeRev}
              {onResetRev && (
                <button
                  type="button"
                  onClick={onResetRev}
                  className="ml-1 text-foreground underline"
                >
                  HEAD
                </button>
              )}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 text-micro tabular-nums text-muted-foreground">
          <span>
            {showingWindowed
              ? `Lines ${safeStart + 1}-${Math.min(total, safeStart + BLAME_WINDOW_SIZE)} of ${total}`
              : `${total} lines`}
          </span>
          {showingWindowed && (
            <>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 px-1.5 text-micro"
                disabled={safeStart === 0}
                onClick={() => setWindowStart(Math.max(0, safeStart - BLAME_WINDOW_SIZE))}
              >
                Prev
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 px-1.5 text-micro"
                disabled={safeStart + BLAME_WINDOW_SIZE >= total}
                onClick={() => setWindowStart(safeStart + BLAME_WINDOW_SIZE)}
              >
                Next
              </Button>
            </>
          )}
        </div>
      </div>

      {selectedLine && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/20 px-3 py-1.5 text-micro">
          <div className="min-w-0 flex-1 truncate">
            <span className="font-mono font-medium text-foreground">{selectedLine.shortHash}</span>{' '}
            <span className="text-foreground">{selectedLine.summary}</span>{' '}
            <span className="text-muted-foreground">
              by {selectedLine.author}
              {selectedLine.authorTime
                ? ` (${new Date(selectedLine.authorTime).toLocaleDateString()})`
                : ''}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onSelectCommit && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-6 px-2 text-micro"
                onClick={() =>
                  onSelectCommit({ sha: selectedLine.commitHash, subject: selectedLine.summary })
                }
              >
                Open commit diff
              </Button>
            )}
            {onBlameParent && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 gap-1 px-2 text-micro"
                onClick={() => onBlameParent(selectedLine.commitHash)}
              >
                <History aria-hidden="true" className="size-3" />
                Blame prior commit
              </Button>
            )}
          </div>
        </div>
      )}

      <div className="overflow-x-auto font-mono text-micro">
        {visibleLines.map((line) => {
          const warmth = blameAgeWarmth(line.authorTime, minMs, maxMs)
          const heatAlpha = (0.04 + warmth * 0.22).toFixed(3)
          return (
            <div
              key={line.lineNumber}
              className="grid grid-cols-[6px_68px_120px_42px_1fr] gap-2 border-b border-border/40 px-2 py-0.5 hover:bg-muted/30"
            >
              <span
                aria-hidden="true"
                className="my-0.5 rounded-full"
                style={{ backgroundColor: `rgba(56, 189, 248, ${heatAlpha})` }}
              />
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className="truncate text-left text-muted-foreground hover:text-foreground hover:underline"
                    onClick={() => {
                      setSelectedLine(line)
                      onSelectCommit?.({ sha: line.commitHash, subject: line.summary })
                    }}
                  >
                    {line.shortHash}
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  {line.shortHash}: {line.summary} ({line.author})
                </TooltipContent>
              </Tooltip>
              <span className="truncate text-muted-foreground">{line.author}</span>
              <span className="text-right tabular-nums text-muted-foreground">
                {line.lineNumber}
              </span>
              <span className="whitespace-pre text-foreground">{line.text}</span>
            </div>
          )
        })}
      </div>
    </section>
  )
}
