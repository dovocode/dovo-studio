import { useEffect, useMemo, useRef, useState } from 'react'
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
import { Button, ChoicePicker, cn } from '@dovo/studio-ui'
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
  const containerRef = useRef<HTMLSpanElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [handoffNotice, setHandoffNotice] = useState('')
  const [breakdown, setBreakdown] = useState<ContextCategoryBreakdown | undefined>(undefined)
  const [modelFit, setModelFit] = useState<ModelFitCheck | undefined>(undefined)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [compacting, setCompacting] = useState(false)
  const [selectedAnchorId, setSelectedAnchorId] = useState<string>('')
  const [lastCompactionId, setLastCompactionId] = useState<string | null>(null)
  const meter = contextMeter(task)
  const usedTokens = task.contextUsage?.used ?? 0
  const contextLimit = task.contextUsage?.limit
  const canBreakdown = Boolean(contextCategoriesSupported && meter?.percent !== undefined)

  const compactCandidates = useMemo(() => {
    if (!liveSwarmExecutionSupported || task.messages.length < 3) return []
    return task.messages.slice(1, -1).map((message, index) => {
      const preview = message.text.trim().replace(/\s+/g, ' ').slice(0, 48)
      const speaker = message.role === 'user' ? 'You' : 'Agent'
      return {
        id: message.id,
        label: `#${index + 2} ${speaker}: ${preview || '(attachment)'}`,
      }
    })
  }, [liveSwarmExecutionSupported, task.messages])

  const defaultAnchorId = useMemo(() => {
    if (!compactCandidates.length) return ''
    return compactCandidates[Math.floor(compactCandidates.length / 2)]?.id ?? ''
  }, [compactCandidates])

  const activeAnchorId = compactCandidates.some((item) => item.id === selectedAnchorId)
    ? selectedAnchorId
    : defaultAnchorId

  useEffect(() => {
    if (!expanded) return
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setExpanded(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setExpanded(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [expanded])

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

  const handleSelectiveCompact = () => {
    if (!activeAnchorId || !connected || compacting) return
    setCompacting(true)
    setError('')
    void request(
      '/api/tasks/selective-compact/apply',
      {
        taskId: task.id,
        direction: 'up_to_here',
        anchorMessageId: activeAnchorId,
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

  const meterRing = (
    <>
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
    </>
  )

  return (
    <span ref={containerRef} className="relative inline-flex items-center">
      {canBreakdown ? (
        <button
          ref={triggerRef}
          type="button"
          aria-label={`Agent context used: ${meter.label}`}
          aria-expanded={expanded}
          aria-haspopup="dialog"
          title={`${meter.label} (click for breakdown)`}
          onClick={() => setExpanded((open) => !open)}
          className={cn(
            'inline-flex cursor-pointer items-center gap-1 rounded px-0.5 text-micro tabular-nums hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring',
            tone,
          )}
        >
          {meterRing}
        </button>
      ) : (
        <span
          role="meter"
          aria-label="Agent context used"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={meter.percent}
          aria-valuetext={meter.label}
          title={meter.label}
          className={cn('inline-flex items-center gap-1 text-micro tabular-nums', tone)}
        >
          {meterRing}
        </span>
      )}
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
        <div
          role="dialog"
          aria-label="Context usage breakdown"
          className="studio-menu-surface absolute right-0 top-6 z-40 max-h-[min(28rem,60dvh)] w-80 max-w-[calc(100vw-1rem)] space-y-2 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-2.5"
        >
          {loading && !breakdown ? (
            <p className="text-xs text-muted-foreground">Measuring context slices…</p>
          ) : breakdown ? (
            <ContextBreakdownBar
              breakdown={breakdown}
              fit={modelFit}
              onCompact={activeAnchorId ? handleSelectiveCompact : undefined}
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
          {compactCandidates.length > 0 && (
            <div className="space-y-1.5 border-t pt-2">
              <label className="block text-micro text-muted-foreground">
                Compact older turns up to:
              </label>
              <ChoicePicker
                aria-label="Compact turns up to message"
                className="h-7 w-full text-micro"
                value={activeAnchorId}
                onValueChange={setSelectedAnchorId}
                disabled={!connected || compacting}
              >
                {compactCandidates.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.label}
                  </option>
                ))}
              </ChoicePicker>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-1.5 border-t pt-2">
            {activeAnchorId && (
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
