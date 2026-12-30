import type { ReactNode } from 'react'
import type { PullReadiness, PullReadinessMetric, PullTone } from '@dovo/protocol'
import { Check, CircleDashed, Clock3, GitMerge, X } from 'lucide-react'

const headlineTones: Record<PullTone, { icon: typeof Check; color: string }> = {
  positive: { icon: Check, color: 'text-status-success' },
  danger: { icon: X, color: 'text-status-error' },
  warning: { icon: Clock3, color: 'text-status-warning' },
  accent: { icon: GitMerge, color: 'text-status-done' },
  neutral: { icon: CircleDashed, color: 'text-ink-tertiary' },
}
/** Only a metric that needs attention gets a tint, so it stands out in the line. */
const metricColors: Record<PullTone, string> = {
  positive: 'text-ink-primary',
  danger: 'text-status-error',
  warning: 'text-status-warning',
  accent: 'text-ink-primary',
  neutral: 'text-ink-primary',
}
export function PullReadinessPanel({
  summary,
  onOpen,
  compact = false,
  agentReview,
  children,
}: {
  summary: PullReadiness
  onOpen: (section: PullReadinessMetric['id']) => void
  compact?: boolean
  /** Agent review controls, shown at the end of the metric line. */
  agentReview?: ReactNode
  children?: ReactNode
}) {
  const { icon: Icon, color } = headlineTones[summary.headline.tone]
  return (
    <section
      aria-label="Pull request status"
      className="mb-4 border-b border-border-hairline pb-3 text-xs"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-56 flex-wrap items-center gap-x-2 gap-y-0.5">
          <Icon aria-hidden className={`size-4 shrink-0 ${color}`} />
          <h3 className="min-w-0 text-sm font-semibold text-ink-primary [overflow-wrap:anywhere]">
            {summary.headline.label}
          </h3>
          <p className="min-w-0 leading-relaxed text-ink-secondary [overflow-wrap:anywhere]">
            {summary.description}
          </p>
        </div>
        {children && <div className="flex max-w-full flex-wrap items-center gap-2">{children}</div>}
      </div>
      {!compact && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-5 gap-y-1">
          {summary.metrics.map((metric) => (
            <button
              key={metric.id}
              type="button"
              aria-label={`View pull request ${metric.id}`}
              aria-description={`${metric.signal.label}. ${metric.description}`}
              onClick={() => onOpen(metric.id)}
              className="group inline-flex min-w-0 max-w-full flex-wrap items-baseline gap-x-1.5 rounded-[var(--radius-sm)] py-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <span className="text-ink-tertiary">{metric.title}</span>
              <span
                className={`min-w-0 tabular-nums underline-offset-4 [overflow-wrap:anywhere] group-hover:underline ${metricColors[metric.signal.tone]}`}
              >
                {metric.signal.label}
              </span>
            </button>
          ))}
          {agentReview && (
            <div className="-mr-2 flex max-w-full flex-wrap items-center gap-x-1 @2xl/pr-detail:ml-auto max-sm:-ml-2">
              {agentReview}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
