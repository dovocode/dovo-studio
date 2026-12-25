import type { GitBlameResponse, GitGraphResponse } from '@dovo/protocol'

const LANE_COLORS = ['#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#f87171', '#f472b6']

/** Visual Git Graph commit rail list. */
export function GitGraphView({
  graph,
  onSelectCommit,
}: {
  graph?: GitGraphResponse
  onSelectCommit?: (hash: string) => void
}) {
  if (!graph) return null
  return (
    <section
      aria-label="Git commit graph"
      className="space-y-1.5 rounded-lg border border-border p-3 text-xs"
    >
      <div className="flex items-center justify-between">
        <span className="font-medium text-foreground">
          Git graph{graph.branch ? ` · ${graph.branch}` : ''}
        </span>
        <span className="text-micro text-muted-foreground">
          {graph.commits.length} {graph.commits.length === 1 ? 'commit' : 'commits'}
          {graph.truncated ? ' (truncated)' : ''}
        </span>
      </div>
      <ul className="divide-y divide-border/60">
        {graph.commits.map((commit) => {
          const color = LANE_COLORS[commit.lane % LANE_COLORS.length]
          return (
            <li key={commit.hash} className="flex items-center gap-2 py-1.5">
              <span
                className="inline-flex shrink-0 items-center"
                style={{ paddingLeft: `${Math.min(commit.lane, 6) * 12}px` }}
              >
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: color }}
                />
              </span>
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
              <span className="shrink-0 text-micro text-muted-foreground">{commit.authorName}</span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Inline `git blame` viewer pairing commit hash/author with source lines. */
export function GitBlameView({ blame }: { blame?: GitBlameResponse }) {
  if (!blame) return null
  return (
    <section
      aria-label="Git blame"
      className="overflow-hidden rounded-lg border border-border text-xs"
    >
      <div className="flex items-center justify-between border-b border-border bg-muted/40 px-3 py-1.5">
        <span className="font-mono font-medium text-foreground">{blame.path}</span>
        <span className="text-micro text-muted-foreground">{blame.lines.length} lines</span>
      </div>
      <div className="max-h-96 overflow-auto font-mono text-micro">
        {blame.lines.map((line) => (
          <div
            key={line.lineNumber}
            className="grid grid-cols-[64px_120px_42px_1fr] gap-2 border-b border-border/40 px-2 py-0.5 hover:bg-muted/30"
          >
            <span className="truncate text-muted-foreground" title={line.summary}>
              {line.shortHash}
            </span>
            <span className="truncate text-muted-foreground">{line.author}</span>
            <span className="text-right text-muted-foreground">{line.lineNumber}</span>
            <span className="whitespace-pre text-foreground">{line.text}</span>
          </div>
        ))}
      </div>
    </section>
  )
}
