import { useEffect, useState } from 'react'
import {
  AlertCircle,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  PanelRight,
  Square,
  Terminal,
} from 'lucide-react'
import {
  checkpointFileCount,
  formatWorkerStatusLabel,
  nativeAgentWorking,
  subagentElapsed,
  terminalScreenSchema,
  type LinkedAgentRun,
  type Subagent,
  type Task,
  type TerminalInfo,
} from '@dovo/protocol'
import { sameWorkspaceFields, useWorkspaceSelector } from '@dovo/studio-core'
import { selectConversationConnection } from './workspace-selection'
import { TaskActivity, useTaskActivity } from './task-activity'

function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 1000) return ''
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60)
    const remMinutes = minutes % 60
    return `${hours}h ${remMinutes}m`
  }
  if (minutes > 0) return `${minutes}m ${seconds}s`
  return `${seconds}s`
}

function formatRunElapsed(startedAt?: string, finishedAt?: string, now?: number): string {
  if (!startedAt) return ''
  const start = Date.parse(startedAt)
  if (!Number.isFinite(start)) return ''
  const end = finishedAt ? Date.parse(finishedAt) : (now ?? Date.now())
  if (!Number.isFinite(end) || end <= start) return ''
  return formatDurationMs(end - start)
}

/**
 * Depth 0 + Depth 1 inline live execution block anchored at the active tip of Main Thread.
 * Shows 1 calm living line by default, unfolds live tools / terminal tails / helpers inline on
 * click with zero layout jump, and pins the Depth-2 docked drawer on demand.
 */
export function LiveLinkedWorkBlock({
  agentSubthread,
  activeRun,
  subagents,
  activeTerminals,
  needsApproval,
  needsInput,
  drawerOpen,
  onPinDrawer,
  onTerminal,
  onFocusSubagent,
  onStopSubagent,
}: {
  agentSubthread: Pick<Task, 'id' | 'status' | 'activity' | 'files' | 'queue' | 'runPhase'>
  activeRun?: LinkedAgentRun
  subagents?: readonly Subagent[]
  activeTerminals?: readonly TerminalInfo[]
  needsApproval?: boolean
  needsInput?: boolean
  drawerOpen?: boolean
  onPinDrawer?: (runId?: string) => void
  onTerminal?: (terminalId: string) => void
  onFocusSubagent?: (subagentTaskId: string, title: string) => void
  onStopSubagent?: (subagentTaskId: string) => void
}) {
  const { request, connected } = useWorkspaceSelector(
    selectConversationConnection,
    sameWorkspaceFields,
  )
  const terminalScreenSupported = useWorkspaceSelector(
    (store) => store.snapshot?.terminalScreenSupported === true,
  )
  const [expanded, setExpanded] = useState(false)
  const [now, setNow] = useState(Date.now)
  const [tails, setTails] = useState<Record<string, string>>({})
  const [stoppingId, setStoppingId] = useState<string | null>(null)
  const running = agentSubthread.status === 'running'
  const activity = useTaskActivity(agentSubthread.id, running && expanded)

  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])

  useEffect(() => {
    if (!expanded || !connected || !terminalScreenSupported || !activeTerminals?.length) return
    let alive = true
    const loadTails = () => {
      for (const term of activeTerminals.slice(0, 3)) {
        void request('/api/terminals/screen', { id: term.id, lines: 16 }, terminalScreenSchema)
          .then((screen) => {
            if (!alive) return
            const lines = screen.text
              .split('\n')
              .map((line) => line.trimEnd())
              .filter((line) => line.length > 0)
              .slice(-8)
              .join('\n')
            setTails((prev) => (prev[term.id] === lines ? prev : { ...prev, [term.id]: lines }))
          })
          .catch(() => {})
      }
    }
    loadTails()
    const timer = setInterval(loadTails, 3000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [expanded, connected, terminalScreenSupported, activeTerminals, request])

  if (!running && !needsApproval && !needsInput) return null

  const activeHelpers = (subagents ?? []).filter(
    (worker) => nativeAgentWorking(worker) || worker.status === 'working',
  )
  const fileCount = agentSubthread.files?.length ?? 0
  const elapsed = formatRunElapsed(activeRun?.startedAt, undefined, now)
  const headline = needsApproval
    ? 'Approval needed'
    : needsInput
      ? 'Input needed'
      : agentSubthread.activity ||
        (agentSubthread.runPhase === 'preparing' ? 'Starting work…' : 'Working…')

  const metaParts: string[] = []
  if (fileCount > 0) metaParts.push(`${fileCount} ${fileCount === 1 ? 'file' : 'files'}`)
  if (activeHelpers.length > 0) {
    metaParts.push(`${activeHelpers.length} ${activeHelpers.length === 1 ? 'helper' : 'helpers'}`)
  }
  if ((activeTerminals?.length ?? 0) > 0) {
    const count = activeTerminals!.length
    metaParts.push(`${count} ${count === 1 ? 'terminal' : 'terminals'}`)
  }
  if (elapsed) metaParts.push(elapsed)

  const dotClass =
    needsApproval || needsInput
      ? 'bg-amber-400'
      : 'animate-pulse bg-sky-400 motion-reduce:animate-none'

  return (
    <div
      data-live-work-block={expanded ? 'expanded' : 'collapsed'}
      className="flex flex-col gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-xs"
    >
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
          className="group flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${dotClass}`} />
          <span className="truncate font-medium text-foreground">{headline}</span>
          {metaParts.length > 0 && (
            <span className="shrink-0 truncate font-mono text-[11px] tabular-nums text-muted-foreground">
              · {metaParts.join(' · ')}
            </span>
          )}
          <span className="ml-auto inline-flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground group-hover:text-foreground">
            {expanded ? (
              <ChevronDown className="size-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-3.5" aria-hidden="true" />
            )}
          </span>
        </button>
        {onPinDrawer && (
          <button
            type="button"
            onClick={() => onPinDrawer(drawerOpen ? undefined : activeRun?.id)}
            aria-pressed={drawerOpen}
            title={drawerOpen ? 'Hide work drawer' : 'Pin work drawer'}
            aria-label={drawerOpen ? 'Hide work drawer' : 'Pin work drawer'}
            className={`inline-flex size-6 shrink-0 items-center justify-center rounded-md transition-colors ${
              drawerOpen
                ? 'bg-background text-foreground shadow-2xs ring-1 ring-border/70'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            <PanelRight className="size-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {expanded && (
        <div className="space-y-2.5 border-l border-border/70 pl-3 pt-1">
          {activity.tools.length > 0 && (
            <TaskActivity
              tools={activity.tools}
              showReasoning={running}
              working={connected && running}
              status={running ? 'running' : 'completed'}
              error={activity.error}
            />
          )}

          {activeHelpers.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Helpers
              </p>
              <div className="flex flex-col gap-1">
                {activeHelpers.map((worker, index) => {
                  const workerElapsed = subagentElapsed(worker, now)
                  const targetId = worker.taskId
                  return (
                    <div
                      key={`${worker.provider}:${worker.id}:${index}`}
                      className="flex min-w-0 items-center gap-2 rounded-md border border-border/60 bg-background/70 px-2 py-1"
                    >
                      <Bot className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <button
                        type="button"
                        disabled={!targetId || !onFocusSubagent}
                        onClick={() => targetId && onFocusSubagent?.(targetId, worker.name)}
                        className="min-w-0 flex-1 truncate text-left font-medium text-foreground hover:underline disabled:no-underline"
                      >
                        {worker.name}
                      </button>
                      {worker.activity && (
                        <span className="max-w-52 truncate text-[11px] text-muted-foreground">
                          {worker.activity}
                        </span>
                      )}
                      {workerElapsed && (
                        <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                          {workerElapsed}
                        </span>
                      )}
                      {targetId && onStopSubagent && (
                        <button
                          type="button"
                          disabled={stoppingId === targetId}
                          title={`Stop ${worker.name}`}
                          aria-label={`Stop ${worker.name}`}
                          onClick={() => {
                            setStoppingId(targetId)
                            void Promise.resolve(onStopSubagent(targetId)).finally(() =>
                              setStoppingId((cur) => (cur === targetId ? null : cur)),
                            )
                          }}
                          className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-destructive"
                        >
                          <Square className="size-2.5 fill-current" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {activeTerminals && activeTerminals.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Live terminals
              </p>
              {activeTerminals.map((term) => (
                <div
                  key={term.id}
                  className="space-y-1 rounded-md border border-border/60 bg-background/70 px-2 py-1"
                >
                  <button
                    type="button"
                    onClick={() => onTerminal?.(term.id)}
                    className="flex min-w-0 items-center gap-1.5 font-mono text-[11px] font-medium text-foreground hover:underline"
                  >
                    <Terminal
                      className="size-3 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span className="truncate">{term.title}</span>
                  </button>
                  {tails[term.id] && (
                    <pre className="max-h-28 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/50 p-1.5 font-mono text-[10px] leading-relaxed text-muted-foreground">
                      {tails[term.id]}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          )}

          {!activity.tools.length && !activeHelpers.length && !(activeTerminals?.length ?? 0) && (
            <p className="text-[11px] text-muted-foreground">
              {agentSubthread.activity || 'Working on this request…'}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Depth 0 + Depth 1 settled provenance strip anchored directly above a recombined assistant answer.
 * Keeps settled work to one quiet line (`✓ 3 files · 2m 14s   Diff · Steps ›  ◧`) and unfolds
 * intermediate steps inline without repeating the prompt or final answer.
 */
export function SettledRunStrip({
  run,
  showCheckpoint = true,
  onReview,
  onPinDrawer,
}: {
  run: LinkedAgentRun
  showCheckpoint?: boolean
  onReview?: () => void
  onPinDrawer?: (runId: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const fileCount = showCheckpoint && run.checkpoint ? checkpointFileCount(run.checkpoint) : 0
  const elapsed = formatRunElapsed(run.startedAt, run.finishedAt)
  const stepCount = run.engineMessages.length
  const parts: string[] = []
  if (fileCount > 0) parts.push(`${fileCount} ${fileCount === 1 ? 'file' : 'files'}`)
  if (elapsed) parts.push(elapsed)
  if (parts.length === 0) {
    parts.push(
      run.status === 'failed'
        ? 'Failed'
        : run.status === 'cancelled'
          ? 'Stopped'
          : stepCount > 0
            ? `${stepCount} ${stepCount === 1 ? 'step' : 'steps'}`
            : 'Completed',
    )
  }

  return (
    <div data-settled-run-strip={run.id} className="flex flex-col gap-1.5 text-xs">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
        {run.status === 'failed' ? (
          <AlertCircle className="size-3 shrink-0 text-destructive" aria-hidden="true" />
        ) : run.status === 'cancelled' ? (
          <Square className="size-2.5 shrink-0 fill-current opacity-60" aria-hidden="true" />
        ) : (
          <Check className="size-3 shrink-0 text-emerald-500" aria-hidden="true" />
        )}
        <span className="font-mono tabular-nums">{parts.join(' · ')}</span>
        <span className="ml-auto inline-flex items-center gap-2">
          {fileCount > 0 && onReview && (
            <button
              type="button"
              onClick={onReview}
              className="font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              Diff
            </button>
          )}
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
            className="inline-flex items-center gap-0.5 font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span>{expanded ? 'Hide steps' : 'Steps'}</span>
            {expanded ? (
              <ChevronDown className="size-3" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-3" aria-hidden="true" />
            )}
          </button>
          {onPinDrawer && (
            <button
              type="button"
              onClick={() => onPinDrawer(run.id)}
              title="Open run in side drawer"
              aria-label="Open run in side drawer"
              className="inline-flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <PanelRight className="size-3" aria-hidden="true" />
            </button>
          )}
        </span>
      </div>

      {expanded && (
        <div className="space-y-1.5 border-l border-border/70 pl-3 py-0.5 text-[11px] text-muted-foreground">
          {run.engineMessages.length > 0 ? (
            run.engineMessages.map((msg) => {
              const text = msg.text.trim()
              if (!text) return null
              return (
                <p key={msg.id} className="line-clamp-4 whitespace-pre-wrap leading-relaxed">
                  {text}
                </p>
              )
            })
          ) : (
            <p className="italic">
              {run.status === 'failed'
                ? 'Run ended with an error.'
                : run.status === 'cancelled'
                  ? 'Work was stopped before finishing.'
                  : 'Completed directly without intermediate steps.'}
            </p>
          )}
          {onPinDrawer && (
            <button
              type="button"
              onClick={() => onPinDrawer(run.id)}
              className="inline-flex items-center gap-1 font-medium text-foreground/80 hover:text-foreground hover:underline"
            >
              Inspect full run in drawer ›
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export function MidTurnOutcomeBadge({
  messageId,
  delivery,
  canApply,
  applyText,
  onApplyToWork,
}: {
  messageId: string
  delivery: 'steered' | 'queued' | 'answered'
  canApply: boolean
  applyText?: string
  onApplyToWork?: (text: string, sourceAssistantMessageId?: string) => Promise<void> | void
}) {
  const [state, setState] = useState<'idle' | 'applying' | 'applied'>('idle')
  const [error, setError] = useState('')
  const effectiveDelivery =
    delivery !== 'answered' ? delivery : state === 'applied' ? 'steered' : delivery
  const label =
    effectiveDelivery === 'steered'
      ? 'Applied to current work'
      : effectiveDelivery === 'queued'
        ? 'Queued next'
        : 'Work kept running'
  const dotClass =
    effectiveDelivery === 'steered'
      ? 'bg-sky-400'
      : effectiveDelivery === 'queued'
        ? 'bg-amber-400'
        : 'bg-muted-foreground/60'

  return (
    <div
      data-midturn-badge={effectiveDelivery === 'answered' ? 'synced' : effectiveDelivery}
      className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground"
    >
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className={`size-1.5 rounded-full ${dotClass}`} />
        <span>{label}</span>
      </span>
      {effectiveDelivery === 'answered' && canApply && applyText && onApplyToWork && (
        <button
          type="button"
          disabled={state === 'applying'}
          onClick={() => {
            setState('applying')
            setError('')
            void Promise.resolve(onApplyToWork(applyText, messageId))
              .then(() => setState('applied'))
              .catch((cause: unknown) => {
                setState('idle')
                setError(cause instanceof Error ? cause.message : 'Could not apply to work')
              })
          }}
          className="font-medium text-foreground/80 underline-offset-2 transition-colors hover:text-foreground hover:underline disabled:opacity-50"
        >
          {state === 'applying' ? 'Applying…' : 'Apply to work'}
        </button>
      )}
      {error && (
        <span role="alert" className="text-destructive">
          {error}
        </span>
      )}
    </div>
  )
}

export { formatWorkerStatusLabel }
