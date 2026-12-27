import type { ContextCategoryBreakdown, ModelFitCheck } from '@dovo/protocol'
import { Button } from '@dovo/studio-ui'

const SLICE_COLORS: Record<string, string> = {
  system: 'bg-chart-1',
  mcpToolSchemas: 'bg-chart-5',
  files: 'bg-chart-2',
  history: 'bg-chart-3',
  other: 'bg-muted-foreground/40',
}

/** Per-category context window meter (System / MCP / Files / History) + model-fit pre-check warning. */
export function ContextBreakdownBar({
  breakdown,
  fit,
  onCompact,
}: {
  breakdown?: ContextCategoryBreakdown
  fit?: ModelFitCheck
  onCompact?: () => void
}) {
  if (!breakdown) return null
  return (
    <section
      aria-label="Context window breakdown"
      className="space-y-2 rounded-lg border border-border p-3 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-foreground">Context usage</span>
        <span className="text-muted-foreground">
          {breakdown.totalTokens.toLocaleString()} tokens
          {breakdown.contextLimit ? ` / ${breakdown.contextLimit.toLocaleString()}` : ''}
          {breakdown.utilizationPercent !== undefined ? ` (${breakdown.utilizationPercent}%)` : ''}
        </span>
      </div>
      <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
        {breakdown.categories.map((slice) => (
          <div
            key={slice.id}
            title={`${slice.label}: ${slice.tokens.toLocaleString()} tokens (${slice.percent}%)`}
            className={SLICE_COLORS[slice.id] ?? 'bg-muted-foreground/40'}
            style={{ width: `${Math.max(1, Math.min(100, slice.percent))}%` }}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-micro text-muted-foreground">
        {breakdown.categories.map((slice) => (
          <span key={slice.id} className="inline-flex items-center gap-1">
            <span
              className={`inline-block h-2 w-2 rounded-full ${SLICE_COLORS[slice.id] ?? 'bg-muted-foreground/40'}`}
            />
            <span>{slice.label}:</span>
            <strong className="font-medium text-foreground">{slice.tokens.toLocaleString()}</strong>
          </span>
        ))}
      </div>
      {(breakdown.savedTranscriptBytes !== undefined ||
        breakdown.nextHandoverBytes !== undefined ||
        breakdown.activeSessionTokens !== undefined) && (
        <dl className="grid grid-cols-3 gap-2 rounded-md border border-border/60 bg-muted/25 px-2.5 py-1.5 text-micro">
          {breakdown.savedTranscriptBytes !== undefined && (
            <div>
              <dt className="text-muted-foreground">Saved transcript</dt>
              <dd className="font-medium tabular-nums text-foreground">
                {Math.round(breakdown.savedTranscriptBytes / 1024)} KiB
              </dd>
            </div>
          )}
          {breakdown.nextHandoverBytes !== undefined && (
            <div>
              <dt className="text-muted-foreground">Next handover</dt>
              <dd className="font-medium tabular-nums text-foreground">
                {Math.round(breakdown.nextHandoverBytes / 1024)} KiB
              </dd>
            </div>
          )}
          {breakdown.activeSessionTokens !== undefined && (
            <div>
              <dt className="text-muted-foreground">Active session</dt>
              <dd className="font-medium tabular-nums text-foreground">
                {breakdown.activeSessionTokens.toLocaleString()} tok
              </dd>
            </div>
          )}
        </dl>
      )}
      {breakdown.compactionNote && (
        <p className="text-micro text-muted-foreground">{breakdown.compactionNote}</p>
      )}
      {fit && fit.recommendation !== 'ok' && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-status-warning/40 bg-status-warning/10 px-2.5 py-1.5 text-micro text-status-warning">
          <span>{fit.reason}</span>
          {onCompact && (
            <Button type="button" size="sm" variant="outline" onClick={onCompact}>
              Compact earlier turns
            </Button>
          )}
        </div>
      )}
    </section>
  )
}
