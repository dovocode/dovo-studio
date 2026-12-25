import { contextMeter, formatQuotaReset, threadPlanLimits } from '@dovo/protocol'
import type { PlanLimit, Task } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { cn } from '@dovo/studio-ui'

const limitTone = { ok: undefined, warn: 'text-status-warning', low: 'text-destructive' }

export function ThreadInfoUsage({
  task,
  planLimits,
  detailed = true,
}: {
  task: Task
  /** Older computers do not report plan limits. */
  planLimits?: readonly PlanLimit[]
  detailed?: boolean
}) {
  const uiText = useInterfaceText()
  const meter = contextMeter(task)
  const limits = threadPlanLimits(task, planLimits ?? [])
  if (!meter && !limits.length) return null
  return (
    <section
      aria-label="Context usage"
      className="studio-project-section border-t border-border/60"
    >
      {limits.length > 0 && (
        <dl className={cn('space-y-1.5 text-xs', meter && 'mb-1.5')} data-thread-plan-limits>
          {limits.map((limit) => (
            <div
              key={limit.key}
              className="flex items-center justify-between gap-3"
              title={formatQuotaReset(limit.resetsAt)}
            >
              <dt className="font-medium text-muted-foreground">{uiText(limit.window)}</dt>
              <dd className={cn('font-medium tabular-nums', limitTone[limit.level])}>
                {uiText('{value0}% left', { value0: limit.left })}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {meter && (
        <div className="flex items-center justify-between gap-3 text-xs" title={meter.label}>
          <h3 className="font-medium text-muted-foreground">{uiText('Context')}</h3>
          <span className="text-xs font-medium tabular-nums">
            {meter.short}
            {meter.percent !== undefined ? uiText(' used') : uiText(' tokens')}
          </span>
        </div>
      )}
      {meter?.percent !== undefined && (
        <div
          role="meter"
          aria-label="Agent context used"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={meter.percent}
          aria-valuetext={meter.label}
          title={meter.label}
          className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted"
        >
          <div
            className={
              meter.level === 'full'
                ? 'h-full bg-destructive'
                : meter.level === 'warn'
                  ? 'h-full bg-status-warning'
                  : 'h-full bg-primary'
            }
            style={{ width: `${meter.percent}%` }}
          />
        </div>
      )}
      {detailed && task.contextUsage?.used !== undefined && (
        <p className="mt-2 text-micro leading-relaxed text-muted-foreground tabular-nums">
          {task.contextUsage.used.toLocaleString()}
          {task.contextUsage.limit ? ` / ${task.contextUsage.limit.toLocaleString()}` : ''} tokens
        </p>
      )}
    </section>
  )
}
