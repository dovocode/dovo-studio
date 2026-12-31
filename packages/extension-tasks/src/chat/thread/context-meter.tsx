import { useEffect, useState } from 'react'
import { Schema } from 'effect'
import {
  contextCategoryBreakdownSchema,
  contextMeter,
  modelFitCheckSchema,
  mutableStruct,
  type ContextCategoryBreakdown,
  type ModelFitCheck,
} from '@dovo/protocol'
import { useAppPreferences, type Task, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'
import { Button, cn } from '@dovo/studio-ui'
import { copyTextToClipboard } from '@dovo/studio-ui/clipboard'
import { ContextBreakdownBar } from '../../detail/context-breakdown-bar'

const selectContextMeterWorkspace = (store: WorkspaceContextValue) => ({
  request: store.request,
  connected: store.connected,
  contextCategoriesSupported: Boolean(store.snapshot?.contextCategoriesSupported),
  liveSwarmExecutionSupported: Boolean(store.snapshot?.liveSwarmExecutionSupported),
  threadHandoffSupported: Boolean(store.snapshot?.threadHandoffSupported),
})

const handoffResponseSchema = mutableStruct({
  deepLink: Schema.String,
  studioLink: Schema.String,
})

const checkModelFitResponseSchema = mutableStruct({
  breakdown: contextCategoryBreakdownSchema,
  fit: modelFitCheckSchema,
})
const selectiveCompactApplyResponseSchema = mutableStruct({
  snapshot: mutableStruct({ compactionId: Schema.String, summaryText: Schema.String }),
})
const selectiveCompactRestoreResponseSchema = mutableStruct({ ok: Schema.Boolean })

/** A small ring showing how full the agent's context window is, with a live category breakdown,
 * pre-switch model context-fit warning, and reversible selective compaction. */
export function ContextMeter({ task }: { task: Task }) {
  const { showContextUsage } = useAppPreferences()
  const {
    request,
    connected,
    contextCategoriesSupported,
    liveSwarmExecutionSupported,
    threadHandoffSupported,
  } = useSelectedWorkspace(selectContextMeterWorkspace)
  const [expanded, setExpanded] = useState(false)
  const [handoffNotice, setHandoffNotice] = useState('')
  const [breakdown, setBreakdown] = useState<ContextCategoryBreakdown | undefined>(undefined)
  const [modelFit, setModelFit] = useState<ModelFitCheck | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [compacting, setCompacting] = useState(false)
  const [lastCompactionId, setLastCompactionId] = useState<string | null>(null)
  const meter = contextMeter(task)
  const usedTokens = task.contextUsage?.used ?? 0
  const contextLimit = task.contextUsage?.limit
  const canBreakdown = Boolean(contextCategoriesSupported && meter?.percent !== undefined)

  useEffect(() => {
    if (!expanded || !canBreakdown || !connected) return
    let active = true
    setLoading(true)
    setError('')
    void request(
      '/api/tasks/context-breakdown',
      { taskId: task.id, ...(contextLimit !== undefined ? { contextLimit } : {}) },
      contextCategoryBreakdownSchema,
    )
      .then((result) => {
        if (active) setBreakdown(result)
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    if (contextLimit && usedTokens > 0) {
      void request(
        '/api/tasks/check-model-fit',
        { taskId: task.id, modelContextLimit: contextLimit },
        checkModelFitResponseSchema,
      )
        .then((result) => {
          if (!active) return
          setModelFit(result.fit)
        })
        .catch(() => {})
    }
    return () => {
      active = false
    }
  }, [expanded, canBreakdown, connected, request, task.id, contextLimit, usedTokens])

  if (!showContextUsage || !meter) return null
  const radius = 6
  const circumference = 2 * Math.PI * radius
  const tone =
    meter.level === 'full'
      ? 'text-destructive'
      : meter.level === 'warn'
        ? 'text-status-warning'
        : 'text-muted-foreground'

  const compactAnchor =
    liveSwarmExecutionSupported && task.messages.length >= 4
      ? task.messages[Math.floor(task.messages.length / 2)]
      : undefined

  const handleSelectiveCompact = () => {
    if (!compactAnchor || !connected || compacting) return
    setCompacting(true)
    setError('')
    void request(
      '/api/tasks/selective-compact/apply',
      {
        taskId: task.id,
        direction: 'up_to_here',
        anchorMessageId: compactAnchor.id,
      },
      selectiveCompactApplyResponseSchema,
    )
      .then((res) => {
        setLastCompactionId(res.snapshot.compactionId)
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setCompacting(false))
  }

  const handleUndoCompaction = () => {
    if (!lastCompactionId || !connected || compacting) return
    setCompacting(true)
    setError('')
    void request(
      '/api/tasks/selective-compact/restore',
      { compactionId: lastCompactionId },
      selectiveCompactRestoreResponseSchema,
    )
      .then(() => {
        setLastCompactionId(null)
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setCompacting(false))
  }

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
          'inline-flex items-center gap-1 text-micro tabular-nums',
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
      {threadHandoffSupported && connected && (
        <button
          type="button"
          title="Send thread to phone or copy handoff link"
          className="ml-1.5 rounded border border-border/60 px-1.5 py-0.5 text-micro text-muted-foreground hover:bg-muted/50 hover:text-foreground"
          onClick={() => {
            setHandoffNotice('')
            void request(
              '/api/tasks/device-handoff',
              { taskId: task.id, targetLabel: 'phone' },
              handoffResponseSchema,
            )
              .then((res) => {
                void copyTextToClipboard(res.studioLink).catch(() => {})
                setHandoffNotice('Sent to phone')
              })
              .catch((cause: unknown) =>
                setHandoffNotice(cause instanceof Error ? cause.message : String(cause)),
              )
          }}
        >
          {handoffNotice || 'Send to phone'}
        </button>
      )}
      {expanded && canBreakdown && (
        <div className="studio-menu-surface absolute right-0 top-6 z-40 max-h-[min(28rem,60dvh)] w-80 max-w-[calc(100vw-1rem)] space-y-2 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-2.5">
          {loading && !breakdown ? (
            <p className="text-xs text-muted-foreground">Measuring context slices…</p>
          ) : breakdown ? (
            <ContextBreakdownBar
              breakdown={breakdown}
              fit={modelFit}
              onCompact={compactAnchor ? handleSelectiveCompact : undefined}
            />
          ) : (
            <p className="text-xs text-muted-foreground">
              {error || 'Context breakdown unavailable.'}
            </p>
          )}
          {error && breakdown && (
            <p role="alert" className="text-micro text-destructive">
              {error}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-1.5 border-t pt-2">
            {compactAnchor && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-6 px-2 text-micro"
                disabled={!connected || compacting}
                onClick={handleSelectiveCompact}
              >
                {compacting ? 'Compacting…' : 'Compact older turns'}
              </Button>
            )}
            {lastCompactionId && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-micro"
                disabled={!connected || compacting}
                onClick={handleUndoCompaction}
              >
                Undo compaction
              </Button>
            )}
          </div>
        </div>
      )}
    </span>
  )
}
