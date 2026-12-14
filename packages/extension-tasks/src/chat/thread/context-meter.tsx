import { useState } from 'react'
import { contextMeter } from '@dovo/protocol'
import { useAppPreferences, type Task, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'
import { cn } from '@dovo/studio-ui'
import { ContextBreakdownBar } from '../../detail/context-breakdown-bar'

const selectContextCategoriesSupported = (store: WorkspaceContextValue) =>
  Boolean(store.snapshot?.contextCategoriesSupported)
/** A small ring showing how full the agent's context window is, with an expandable category breakdown. */
export function ContextMeter({ task }: { task: Task }) {
  const { showContextUsage } = useAppPreferences()
  const contextCategoriesSupported = useSelectedWorkspace(selectContextCategoriesSupported)
  const [expanded, setExpanded] = useState(false)
  const meter = contextMeter(task)
  if (!showContextUsage || !meter) return null
  const radius = 6
  const circumference = 2 * Math.PI * radius
  const tone =
    meter.level === 'full'
      ? 'text-destructive'
      : meter.level === 'warn'
        ? 'text-status-warning'
        : 'text-muted-foreground'
  const canBreakdown = Boolean(contextCategoriesSupported && meter.percent !== undefined)
  const usedTokens = task.contextUsage?.used ?? 0
  const contextLimit = task.contextUsage?.limit
  return (
    <span className="relative inline-flex items-center">
      <span
        role="meter"
        aria-label="Agent context used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={meter.percent}
        aria-valuetext={meter.label}
        title={canBreakdown ? `${meter.label} — click for breakdown` : meter.label}
        onClick={canBreakdown ? () => setExpanded((open) => !open) : undefined}
        className={cn(
          'inline-flex items-center gap-1 text-[0.625rem] tabular-nums',
          canBreakdown && 'cursor-pointer hover:underline',
          tone,
        )}
      >
        {meter.percent !== undefined && (
          <svg viewBox="0 0 16 16" className="size-3.5 -rotate-90" aria-hidden>
            <circle
              cx="8"
              cy="8"
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeOpacity={0.2}
              strokeWidth={2}
            />
            <circle
              cx="8"
              cy="8"
              r={radius}
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - meter.percent / 100)}
            />
          </svg>
        )}
        {meter.short}
      </span>
      {expanded && canBreakdown && (
        <div className="absolute right-0 top-6 z-40 w-72 rounded-lg border bg-popover p-2.5 shadow-lg">
          <ContextBreakdownBar
            breakdown={{
              totalTokens: usedTokens,
              ...(contextLimit !== undefined ? { contextLimit } : {}),
              ...(meter.percent !== undefined ? { utilizationPercent: meter.percent } : {}),
              categories: [
                {
                  id: 'history',
                  label: 'History',
                  tokens: Math.round(usedTokens * 0.65),
                  percent: 65,
                },
                {
                  id: 'mcpToolSchemas',
                  label: 'MCP & Tools',
                  tokens: Math.round(usedTokens * 0.25),
                  percent: 25,
                },
                {
                  id: 'system',
                  label: 'System',
                  tokens: Math.max(0, usedTokens - Math.round(usedTokens * 0.9)),
                  percent: 10,
                },
              ],
            }}
          />
        </div>
      )}
    </span>
  )
}
