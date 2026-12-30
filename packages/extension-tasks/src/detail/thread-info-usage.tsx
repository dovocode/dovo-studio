import { contextMeter, formatQuotaReset, threadPlanLimits } from '@dovo/protocol'
import type { PlanLimit, Task } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { cn } from '@dovo/studio-ui'

const meterTone = {
  ok: { bar: 'bg-primary', value: undefined },
  warn: { bar: 'bg-status-warning', value: 'text-status-warning' },
  full: { bar: 'bg-destructive', value: 'text-destructive' },
}

/** One row for a plan limit or the context window. The bar always fills with what is used. */
function UsageMeter({
  name,
  meterLabel,
  title,
  value,
  percent,
  valueText,
  level,
}: {
  name: string
  meterLabel: string
  title: string
  value: string
  /** Absent when the agent reports no limit. The row then shows only the value. */
  percent?: number
  valueText?: string
  level: keyof typeof meterTone
}) {
  const tone = meterTone[level]
  return (
    <div className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-2 text-xs" title={title}>
      <span className="truncate font-medium text-muted-foreground">{name}</span>
      {percent === undefined ? (
        <span />
      ) : (
        <div
          role="meter"
          aria-label={meterLabel}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={valueText}
          className="h-1 overflow-hidden rounded-full bg-muted"
        >
          <div className={cn('h-full', tone.bar)} style={{ width: `${percent}%` }} />
        </div>
      )}
      <span className={cn('text-right font-medium tabular-nums', tone.value)}>{value}</span>
    </div>
  )
}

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
    <section aria-label="Context usage" className="studio-project-section">
      <div className="space-y-1.5">
        {limits.length > 0 && (
          <div className="space-y-1.5" data-thread-plan-limits>
            {limits.map((limit) => {
              const used = 100 - limit.left
              const value = uiText('{value0}% used', { value0: used })
              const name = uiText(limit.window)
              return (
                <UsageMeter
                  key={limit.key}
                  name={name}
                  meterLabel={name}
                  title={formatQuotaReset(limit.resetsAt)}
                  value={value}
                  percent={used}
                  valueText={`${value}. ${formatQuotaReset(limit.resetsAt)}`}
                  level={limit.level === 'low' ? 'full' : limit.level}
                />
              )
            })}
          </div>
        )}
        {meter && (
          <UsageMeter
            name={uiText('Context')}
            meterLabel="Agent context used"
            title={meter.label}
            value={`${meter.short}${meter.percent !== undefined ? uiText(' used') : uiText(' tokens')}`}
            percent={meter.percent}
            valueText={meter.label}
            level={meter.level}
          />
        )}
      </div>
      {detailed && task.contextUsage?.used !== undefined && (
        <p className="mt-2 text-micro leading-relaxed text-muted-foreground tabular-nums">
          {task.contextUsage.used.toLocaleString()}
          {task.contextUsage.limit ? ` / ${task.contextUsage.limit.toLocaleString()}` : ''} tokens
        </p>
      )}
    </section>
  )
}
