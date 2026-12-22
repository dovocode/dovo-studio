import { useConfirmStopSubagents } from './confirm-stop'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  indexTaskSubagents,
  pullStatusLabel,
  subagentElapsed,
  taskFamilyRunToken,
  terminalScreenSchema,
  type Task,
  type TerminalInfo,
} from '@dovo/protocol'
import { responses, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { Button } from '@dovo/studio-ui'
import {
  Bot,
  ChevronDown,
  ChevronRight,
  GitPullRequest,
  LoaderCircle,
  Square,
  Terminal,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

const EMPTY_TASKS: readonly Task[] = []
const EMPTY_TERMINALS: readonly TerminalInfo[] = []

const selectActiveSubagentsWorkspace = (store: WorkspaceContextValue) => ({
  connected: store.connected,
  tasks: store.workspace?.tasks ?? EMPTY_TASKS,
  terminals: store.snapshot?.terminals ?? EMPTY_TERMINALS,
  questions: store.snapshot?.questions ?? [],
  terminalScreenSupported: store.snapshot?.terminalScreenSupported === true,
  request: store.request,
})

function pullAttentionRank(status: NonNullable<Task['pullStatus']>): number {
  if (status.state === 'open' && status.checks === 'failed') return 0
  if (status.state === 'open' && status.checks === 'pending') return 1
  if (status.state === 'open') return 2
  return 3
}

/** Compact live background-work indicator above the composer with an inline expandable tree for
 * running subagents, active background commands (with live 12-line output tail), and watched PRs. */
export function ActiveSubagentsStrip({
  task,
  linkedTask,
  suppressLiveWork = false,
  onOpenAgents,
  onOpenTerminal,
  onOpenPull,
}: {
  task: Task
  linkedTask?: Pick<Task, 'id' | 'pullStatus' | 'pullStatuses'>
  suppressLiveWork?: boolean
  onOpenAgents?: () => void
  onOpenTerminal?: (terminalId: string) => void
  onOpenPull?: (url: string) => void
}) {
  const { connected, tasks, terminals, questions, terminalScreenSupported, request } =
    useSelectedWorkspace(selectActiveSubagentsWorkspace)
  const active = useMemo(() => {
    if (!connected) return []
    const list = indexTaskSubagents(tasks)(task, true).filter(
      (entry) => !linkedTask || entry.taskId !== linkedTask.id,
    )
    const waitingChildIds = new Set(
      questions
        .map((q) => q.taskId)
        .concat(tasks.filter((t) => t.waitingForFeedback).map((t) => t.id)),
    )
    return [...list].sort((a, b) => {
      const aWaiting = waitingChildIds.has(a.taskId ?? a.id) ? 0 : 1
      const bWaiting = waitingChildIds.has(b.taskId ?? b.id) ? 0 : 1
      return aWaiting - bWaiting
    })
  }, [connected, tasks, task, linkedTask, questions])
  const activeTerminals = useMemo(
    () =>
      connected
        ? terminals.filter(
            (term) =>
              !term.exited &&
              (term.taskId === task.id || (linkedTask ? term.taskId === linkedTask.id : false)),
          )
        : EMPTY_TERMINALS,
    [connected, terminals, task.id, linkedTask],
  )
  const watchedPulls = useMemo(() => {
    const entries = task.pullStatuses?.length
      ? task.pullStatuses
      : task.pullStatus
        ? [task.pullStatus]
        : linkedTask?.pullStatuses?.length
          ? linkedTask.pullStatuses
          : linkedTask?.pullStatus
            ? [linkedTask.pullStatus]
            : []
    return [...entries]
      .filter((entry) => entry.state === 'open')
      .sort((a, b) => pullAttentionRank(a) - pullAttentionRank(b))
  }, [task.pullStatuses, task.pullStatus, linkedTask?.pullStatuses, linkedTask?.pullStatus])

  const [now, setNow] = useState(Date.now)
  const [expanded, setExpanded] = useState(false)
  const [tails, setTails] = useState<Record<string, string>>({})
  const confirmStop = useConfirmStopSubagents(task)
  const uiText = useInterfaceText()
  const [failure, setFailure] = useState<{ taskId: string; message: string }>()
  const error = failure?.taskId === task.id ? failure.message : undefined
  const [stopping, setStopping] = useState(false)

  useEffect(() => {
    if (!active.length && !activeTerminals.length) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active.length, activeTerminals.length])

  useEffect(() => {
    if (!expanded || !connected || !terminalScreenSupported || !activeTerminals.length) return
    let alive = true
    const loadTails = () => {
      for (const term of activeTerminals.slice(0, 4)) {
        void request('/api/terminals/screen', { id: term.id, lines: 24 }, terminalScreenSchema)
          .then((screen) => {
            if (!alive) return
            const lines = screen.text
              .split('\n')
              .map((line) => line.trimEnd())
              .filter((line) => line.length > 0)
              .slice(-12)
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

  const hasSubagents = !suppressLiveWork && active.length > 0
  const hasCommands = !suppressLiveWork && activeTerminals.length > 0
  const hasAttentionPulls = watchedPulls.some(
    (entry) => entry.checks === 'failed' || entry.checks === 'pending',
  )
  const hasWork = hasSubagents || hasCommands || hasAttentionPulls
  if (!hasWork) return error ? <span role="alert">{error}</span> : null

  const stopAll = async () => {
    if (stopping) return
    setStopping(true)
    setFailure(undefined)
    try {
      if (await confirmStop())
        await request(
          '/api/tasks/stop-agents',
          { id: task.id, runToken: taskFamilyRunToken(tasks, task.id) },
          responses.ok,
        )
    } catch (cause) {
      setFailure({
        taskId: task.id,
        message: cause instanceof Error ? cause.message : String(cause),
      })
    } finally {
      setStopping(false)
    }
  }

  const summaryParts: string[] = []
  if (hasSubagents)
    summaryParts.push(
      active.length === 1 ? '1 subagent running' : `${active.length} subagents running`,
    )
  if (hasCommands)
    summaryParts.push(
      activeTerminals.length === 1
        ? '1 background command'
        : `${activeTerminals.length} background commands`,
    )
  if (watchedPulls.length)
    summaryParts.push(
      watchedPulls.length === 1
        ? `PR #${watchedPulls[0]!.number}`
        : `${watchedPulls.length} watched PRs`,
    )

  return (
    <div
      role="status"
      aria-label="Running subagents"
      className="mx-auto mb-1.5 flex w-full max-w-[var(--chat-max)] flex-col gap-1 px-5 text-xs"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 rounded-lg border bg-card/70 px-2.5 py-1.5">
        <LoaderCircle
          aria-hidden="true"
          className="size-3.5 shrink-0 animate-spin text-primary motion-reduce:animate-none"
        />
        <span className="shrink-0 font-medium text-foreground">{summaryParts.join(' · ')}</span>
        {active.slice(0, 3).map((agent, index) => {
          const elapsed = subagentElapsed(agent, now)
          return (
            <button
              key={`${agent.provider}:${agent.id}:${index}`}
              type="button"
              onClick={() => onOpenAgents?.()}
              className="inline-flex max-w-56 items-center gap-1 truncate rounded-md border bg-background px-2 py-0.5 text-[11px] text-foreground transition-colors hover:bg-muted"
              title={[agent.name, agent.activity, elapsed].filter(Boolean).join(' · ')}
            >
              <Bot aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
              <span className="truncate font-medium">{agent.name}</span>
              {agent.activity && (
                <span className="truncate text-muted-foreground">· {agent.activity}</span>
              )}
              {elapsed && (
                <span className="shrink-0 tabular-nums text-muted-foreground">{elapsed}</span>
              )}
            </button>
          )
        })}
        {active.length > 3 && (
          <button
            type="button"
            onClick={() => onOpenAgents?.()}
            className="text-[11px] text-muted-foreground hover:text-foreground"
          >
            +{active.length - 3} more
          </button>
        )}
        <div className="ml-auto flex items-center gap-1">
          {error && <span role="alert">{error}</span>}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 gap-1 px-2 text-[11px]"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? (
              <ChevronDown size={12} aria-hidden="true" />
            ) : (
              <ChevronRight size={12} aria-hidden="true" />
            )}
            Details
          </Button>
          {onOpenAgents && hasSubagents && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-[11px]"
              onClick={onOpenAgents}
            >
              Inspect
            </Button>
          )}
          {hasSubagents && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-destructive"
              disabled={stopping}
              onClick={stopAll}
            >
              <Square aria-hidden="true" className="size-2.5 fill-current" />
              {stopping ? uiText('Stopping…') : uiText('Stop all subagents')}
            </Button>
          )}
        </div>
      </div>
      {expanded && (
        <div
          role="region"
          aria-label="Background work details"
          className="ml-3 space-y-2 border-l border-border-default pl-3 pt-1 text-xs"
        >
          {active.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Subagents ({active.length})
              </p>
              {active.map((agent, index) => {
                const elapsed = subagentElapsed(agent, now)
                const waiting = questions.some((q) => q.taskId === (agent.taskId ?? agent.id))
                return (
                  <div
                    key={`${agent.provider}:${agent.id}:${index}`}
                    className="relative flex items-center gap-2 rounded-es-md border-b border-l border-border-hairline px-2 py-1"
                  >
                    <Bot size={12} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate text-left font-medium text-foreground hover:underline"
                      onClick={() => onOpenAgents?.()}
                    >
                      {agent.name}
                    </button>
                    {waiting && (
                      <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-500">
                        Needs input
                      </span>
                    )}
                    {agent.activity && (
                      <span className="max-w-60 truncate text-muted-foreground">
                        {agent.activity}
                      </span>
                    )}
                    {elapsed && (
                      <span className="shrink-0 tabular-nums text-muted-foreground">{elapsed}</span>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          {activeTerminals.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Background commands ({activeTerminals.length})
              </p>
              {activeTerminals.map((term) => {
                const tail = tails[term.id]
                return (
                  <div
                    key={term.id}
                    className="space-y-1 rounded-es-md border-b border-l border-border-hairline px-2 py-1"
                  >
                    <div className="flex items-center gap-2">
                      <Terminal
                        size={12}
                        className="shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <button
                        type="button"
                        className="min-w-0 flex-1 truncate text-left font-mono text-[11px] font-medium text-foreground hover:underline"
                        onClick={() => onOpenTerminal?.(term.id)}
                      >
                        {term.title}
                      </button>
                    </div>
                    {tail && (
                      <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-words rounded bg-surface-l2/70 p-2 font-mono text-[10px] leading-relaxed text-muted-foreground">
                        {tail}
                      </pre>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          {watchedPulls.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Watched pull requests ({watchedPulls.length})
              </p>
              {watchedPulls.map((pr) => (
                <div
                  key={pr.url}
                  className="flex items-center gap-2 rounded-es-md border-b border-l border-border-hairline px-2 py-1"
                >
                  <GitPullRequest
                    size={12}
                    className={
                      pr.checks === 'failed'
                        ? 'shrink-0 text-destructive'
                        : 'shrink-0 text-muted-foreground'
                    }
                    aria-hidden="true"
                  />
                  <a
                    href={pr.url}
                    target="_blank"
                    rel="noreferrer"
                    className="min-w-0 flex-1 truncate text-foreground hover:underline"
                    onClick={(event) => {
                      if (onOpenPull) {
                        event.preventDefault()
                        onOpenPull(pr.url)
                      }
                    }}
                  >
                    {pullStatusLabel(pr)}
                  </a>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
