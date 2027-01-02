import type { DirectorGoal } from '@dovo/protocol'

type Metric = Pick<DirectorGoal, 'kind' | 'baseline' | 'current' | 'target' | 'targetOperator'>

/**
 * How far a metric moved from its baseline to its target, from 0 to 100. A goal that is not met
 * never shows 100. Undefined means the saved numbers cannot show progress.
 */
export function goalProgress({
  kind,
  baseline,
  current,
  target,
  targetOperator = 'gte',
}: Metric): number | undefined {
  if (kind !== 'metric' || current === undefined || target === undefined) return undefined
  const met = targetOperator === 'gte' ? current >= target : current <= target
  if (met) return 100
  // A count that must rise starts at zero. A number that must fall has no natural start.
  const start = baseline ?? (targetOperator === 'gte' ? 0 : undefined)
  if (start === undefined || start === target) return undefined
  const share = Math.round(((current - start) / (target - start)) * 100)
  return Math.min(99, Math.max(0, share))
}
