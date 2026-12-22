import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowRight,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  HelpCircle,
  LoaderCircle,
  Maximize2,
  MessageSquareCode,
  Minimize2,
  Sparkles,
  Square,
  Terminal,
  X,
} from 'lucide-react'
import {
  agentThreadPageSchema,
  agentThreadStatusLine,
  checkpointFileCount,
  conversationMessageTurns,
  formatWorkerStatusLabel,
  isAgentChannelMessage,
  nativeAgentWorking,
  projectLinkedAgentRuns,
  type AgentThreadEvent,
  type LinkedAgentRun,
  type Subagent,
  type Task,
  type TerminalInfo,
} from '@dovo/protocol'
import { sameWorkspaceFields, useStudioHost, useWorkspaceSelector } from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { selectConversationConnection } from './workspace-selection'
import { TaskActivity, useTaskActivity } from './task-activity'

type AgentThreadPaneProps = {
  task: Pick<
    Task,
    | 'id'
    | 'messages'
    | 'turns'
    | 'status'
    | 'queue'
    | 'compactions'
    | 'harnessHandoff'
    | 'subagents'
    | 'activity'
    | 'agentThreadEventCount'
    | 'agentThreadRevision'
  > &
    Partial<Pick<Task, 'harness' | 'agentId' | 'repositoryId' | 'bot' | 'files'>> & {
      archived?: Task['archived']
      autoProjectFallback?: Task['autoProjectFallback']
      runPhase?: Task['runPhase']
      runAttempt?: Task['runAttempt']
      historyBefore: Task['historyBefore']
      historyRevision: Task['historyRevision']
    }
  /** Linked Agent subthread inspected for live tools, status, activity, and run-scoped steps. */
  inspectedTask?: Pick<
    Task,
    'id' | 'title' | 'status' | 'activity' | 'subagents' | 'files' | 'queue' | 'messages' | 'turns'
  >
  inspectedSubagents?: readonly Subagent[]
  activeTerminals?: readonly TerminalInfo[]
  selectedRunId?: string
  onSelectRun?: (runId: string) => void
  expanded?: boolean
  onToggleExpanded?: () => void
  fileCount?: number
  active: boolean
  activeSubagents: number
  needsApproval?: boolean
  needsInput?: boolean
  onTerminal?: (terminalId: string) => void
  onBrowser?: (url: string) => void
  onPullLink?: (url: string) => boolean
  onManagePulls?: () => void
  onOpenAgents?: () => void
  onStopSubagent?: (subagentTaskId: string) => void
  onRevealMessage?: (messageId: string) => void
  onClose?: () => void
}

type ActivityLogItem =
  | {
      id: string
      sortTime: number
      order: number
      kind: 'agent-message'
      label: string
      text: string
      createdAt?: string
    }
  | {
      id: string
      sortTime: number
      order: number
      kind: 'child-result' | 'child-question' | 'watch-update'
      title: string
      status?: string
      text: string
      threadId: string
      runtimeId?: string
      createdAt: string
    }
  | {
      id: string
      sortTime: number
      order: number
      kind: 'mid-turn-sync'
      steered: boolean
      delivery?: 'steered' | 'queued'
      directive?: string
      createdAt: string
    }
  | {
      id: string
      sortTime: number
      order: number
      kind: 'agent-routed'
      delivery: 'started' | 'steered' | 'queued' | 'answered' | 'recombined' | 'failed'
      summary?: string
      createdAt: string
    }

function parseTime(value?: string) {
  if (!value) return 0
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function formatClock(value?: string) {
  if (!value) return ''
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return ''
  return parsed.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function isLongText(text: string): boolean {
  return text.length > 260 || text.split('\n').length > 4
}

/**
 * Depth-2 docked Engine Room drawer: pins live `NOW` tools, active helpers, and terminals at the
 * top, scopes the execution stream to a single run without repeating user prompts or settled final
 * replies already shown on Main, and tucks raw orchestration events into a collapsible activity log.
 */
export function AgentThreadPane({
  task,
  inspectedTask,
  inspectedSubagents,
  activeTerminals,
  selectedRunId,
  onSelectRun,
  expanded = false,
  onToggleExpanded,
  fileCount,
  active,
  activeSubagents,
  needsApproval,
  needsInput,
  onTerminal,
  onOpenAgents,
  onStopSubagent,
  onRevealMessage,
  onClose,
}: AgentThreadPaneProps) {
  const host = useStudioHost()
  const { request, connected, activeRuntimeId } = useWorkspaceSelector(
    selectConversationConnection,
    sameWorkspaceFields,
  )
  const [events, setEvents] = useState<AgentThreadEvent[]>([])
  const [beforeCursor, setBeforeCursor] = useState<string | undefined>(undefined)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [totalEvents, setTotalEvents] = useState(task.agentThreadEventCount ?? 0)
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [logOpen, setLogOpen] = useState(false)
  const [stoppingId, setStoppingId] = useState<string | null>(null)
  const [nearBottom, setNearBottom] = useState(true)
  const scrollRef = useRef<HTMLDivElement>(null)
  const liveTask = inspectedTask ?? task
  const activity = useTaskActivity(liveTask.id, liveTask.status === 'running')

  const runs = useMemo<LinkedAgentRun[]>(
    () => projectLinkedAgentRuns(task, inspectedTask),
    [task, inspectedTask],
  )
  const [internalRunId, setInternalRunId] = useState<string | undefined>(selectedRunId)
  useEffect(() => {
    setInternalRunId(selectedRunId)
  }, [selectedRunId])
  useEffect(() => {
    setEvents([])
    setBeforeCursor(undefined)
    setTotalEvents(task.agentThreadEventCount ?? 0)
    setExpandedIds(new Set())
    setLogOpen(false)
    setNearBottom(true)
  }, [task.id])

  const activeRun = useMemo(() => {
    if (!runs.length) return undefined
    const targetId = selectedRunId ?? internalRunId
    if (targetId) {
      const found = runs.find((run) => run.id === targetId)
      if (found) return found
    }
    return runs.find((run) => run.status === 'running') ?? runs.at(-1)
  }, [runs, selectedRunId, internalRunId])

  const selectRun = useCallback(
    (runId: string) => {
      setInternalRunId(runId)
      onSelectRun?.(runId)
    },
    [onSelectRun],
  )

  useEffect(() => {
    if (!connected || !active) return
    let live = true
    void request('/api/tasks/agent-thread', { id: task.id, limit: 60 }, agentThreadPageSchema)
      .then((page) => {
        if (!live) return
        setEvents((previous) => {
          if (!previous.length) return page.events
          const seen = new Set(page.events.map((event) => event.id))
          const older = previous.filter((event) => !seen.has(event.id))
          return [...older, ...page.events]
        })
        setBeforeCursor((current) => current ?? page.before)
        setTotalEvents(page.total)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [connected, active, request, task.id, task.agentThreadRevision, task.agentThreadEventCount])

  const loadOlderEvents = useCallback(() => {
    if (!connected || !beforeCursor || loadingOlder) return
    setLoadingOlder(true)
    void request(
      '/api/tasks/agent-thread',
      { id: task.id, before: beforeCursor, limit: 60 },
      agentThreadPageSchema,
    )
      .then((page) => {
        setEvents((previous) => {
          const seen = new Set(previous.map((event) => event.id))
          const older = page.events.filter((event) => !seen.has(event.id))
          return [...older, ...previous]
        })
        setBeforeCursor(page.before)
        setTotalEvents(page.total)
      })
      .catch(() => {})
      .finally(() => setLoadingOlder(false))
  }, [connected, beforeCursor, loadingOlder, request, task.id])

  const toggleExpanded = useCallback((id: string) => {
    setExpandedIds((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const working = liveTask.status === 'running' || task.status === 'running' || activeSubagents > 0
  const statusLine = agentThreadStatusLine({
    working,
    activeSubagents,
    fileCount: fileCount ?? liveTask.files?.length ?? task.files?.length ?? 0,
    needsApproval,
    needsInput,
    status: liveTask.status,
    activity: liveTask.activity ?? task.activity,
  })

  const activityLog = useMemo<ActivityLogItem[]>(() => {
    const items: ActivityLogItem[] = []
    const owners = conversationMessageTurns(task)
    let order = 0

    for (const message of task.messages) {
      const turn = owners.get(message.id)
      const sortTime = parseTime(message.createdAt ?? turn?.finishedAt ?? turn?.startedAt)
      if (!isAgentChannelMessage(message, turn)) continue
      const text = message.text.trim()
      if (!text) continue
      const label =
        message.role === 'user'
          ? message.subagentResultId
            ? 'Helper input'
            : 'Internal note'
          : turn?.trigger === 'subagent'
            ? 'Helper wakeup'
            : 'Work step'
      items.push({
        id: `msg:${message.id}`,
        sortTime,
        order: order++,
        kind: 'agent-message',
        label,
        text,
        createdAt: message.createdAt,
      })
    }

    for (const event of events) {
      const sortTime = parseTime(event.createdAt)
      if (event.kind === 'child-result') {
        items.push({
          id: `evt:${event.id}`,
          sortTime,
          order: order++,
          kind: 'child-result',
          title: event.childTitle || event.childId,
          status: event.status,
          text: event.text,
          threadId: event.childId,
          runtimeId: activeRuntimeId ?? undefined,
          createdAt: event.createdAt,
        })
      } else if (event.kind === 'child-question') {
        items.push({
          id: `evt:${event.id}`,
          sortTime,
          order: order++,
          kind: 'child-question',
          title: event.childTitle || event.childId,
          status: 'resolved',
          text: event.text,
          threadId: event.childId,
          runtimeId: activeRuntimeId ?? undefined,
          createdAt: event.createdAt,
        })
      } else if (event.kind === 'watch-update') {
        items.push({
          id: `evt:${event.id}`,
          sortTime,
          order: order++,
          kind: 'watch-update',
          title: event.title,
          status: 'watch',
          text: event.text,
          threadId: event.threadId,
          runtimeId: event.runtimeId,
          createdAt: event.createdAt,
        })
      } else if (event.kind === 'mid-turn-fork') {
        items.push({
          id: `evt:${event.id}`,
          sortTime,
          order: order++,
          kind: 'mid-turn-sync',
          steered: event.steered === true,
          delivery: event.delivery,
          directive: event.directive,
          createdAt: event.createdAt,
        })
      } else if (event.kind === 'agent-routed') {
        items.push({
          id: `evt:${event.id}`,
          sortTime,
          order: order++,
          kind: 'agent-routed',
          delivery: event.delivery,
          summary: event.summary,
          createdAt: event.createdAt,
        })
      }
    }

    return items.sort((a, b) => a.sortTime - b.sortTime || a.order - b.order)
  }, [task, events, activeRuntimeId])

  const subagents = inspectedSubagents ?? liveTask.subagents ?? []
  const hasOlderEvents = Boolean(beforeCursor) && events.length < totalEvents
  const activeRunIndex = activeRun ? runs.findIndex((run) => run.id === activeRun.id) : -1
  const prevRun = activeRunIndex > 0 ? runs[activeRunIndex - 1] : undefined
  const nextRun =
    activeRunIndex >= 0 && activeRunIndex < runs.length - 1 ? runs[activeRunIndex + 1] : undefined

  const handleScroll = useCallback(() => {
    const node = scrollRef.current
    if (!node) return
    const distance = node.scrollHeight - node.scrollTop - node.clientHeight
    setNearBottom(distance < 48)
  }, [])

  const scrollToLatest = useCallback(() => {
    const node = scrollRef.current
    if (!node) return
    node.scrollTo({ top: node.scrollHeight, behavior: 'smooth' })
    setNearBottom(true)
  }, [])

  useEffect(() => {
    if (!nearBottom || !working) return
    const node = scrollRef.current
    if (!node) return
    node.scrollTop = node.scrollHeight
  }, [activeRun?.engineMessages.length, activity.tools.length, nearBottom, working])

  const showNowSection =
    working ||
    activity.tools.length > 0 ||
    subagents.length > 0 ||
    (activeTerminals?.length ?? 0) > 0
  const showLogByDefault = !inspectedTask && activityLog.length > 0
  const showLog = logOpen || showLogByDefault

  return (
    <section
      aria-label="Work drawer"
      data-thread-lane="agent"
      className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-muted/15"
    >
      {/* Single calm drawer header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3.5 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={`size-2 shrink-0 rounded-full ${
              needsApproval || needsInput
                ? 'bg-amber-400'
                : working
                  ? 'animate-pulse bg-sky-400 motion-reduce:animate-none'
                  : liveTask.status === 'failed'
                    ? 'bg-destructive'
                    : 'bg-emerald-400/80'
            }`}
          />
          <span className="shrink-0 font-medium text-foreground">Work</span>
          {statusLine && (
            <span className="truncate font-mono text-[11px] tabular-nums text-muted-foreground">
              {statusLine}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {runs.length > 1 && activeRun && (
            <div
              aria-label="Select run"
              className="mr-1 inline-flex items-center gap-0.5 rounded-md border border-border/60 bg-background/70 px-1 py-0.5 text-[11px]"
            >
              <button
                type="button"
                disabled={!prevRun}
                aria-label="Previous run"
                onClick={() => prevRun && selectRun(prevRun.id)}
                className="inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:text-foreground disabled:opacity-35"
              >
                <ChevronLeft className="size-3" />
              </button>
              <span className="px-1 font-mono text-[10px] tabular-nums text-muted-foreground">
                Run {activeRun.index}/{activeRun.total}
              </span>
              <button
                type="button"
                disabled={!nextRun}
                aria-label="Next run"
                onClick={() => nextRun && selectRun(nextRun.id)}
                className="inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:text-foreground disabled:opacity-35"
              >
                <ChevronRight className="size-3" />
              </button>
            </div>
          )}
          {onOpenAgents && subagents.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-[11px]"
              onClick={onOpenAgents}
            >
              Helpers
            </Button>
          )}
          {onToggleExpanded && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="size-6 p-0 text-muted-foreground hover:text-foreground"
              aria-label={expanded ? 'Restore split drawer' : 'Expand work view'}
              title={expanded ? 'Restore split drawer' : 'Expand work view'}
              onClick={onToggleExpanded}
            >
              {expanded ? (
                <Minimize2 className="size-3.5" aria-hidden="true" />
              ) : (
                <Maximize2 className="size-3.5" aria-hidden="true" />
              )}
            </Button>
          )}
          {onClose && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="size-6 p-0 text-muted-foreground hover:text-foreground"
              aria-label="Close work drawer"
              title="Close work drawer"
              onClick={onClose}
            >
              <X className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      {/* Main scrollable Engine Room body: NOW pinned first, then run-scoped steps, then optional log */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3.5 py-3"
      >
        {showNowSection && (
          <div className="space-y-2.5 rounded-lg border border-border/60 bg-background/60 p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                Now
              </span>
              {liveTask.status === 'running' && (
                <span className="inline-flex items-center gap-1 text-[11px] text-sky-400">
                  <LoaderCircle
                    className="size-3 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span>{liveTask.activity || 'Running…'}</span>
                </span>
              )}
            </div>

            {subagents.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {subagents.map((worker) => {
                  const workerRunning = nativeAgentWorking(worker) || worker.status === 'working'
                  const targetId = worker.taskId
                  return (
                    <div
                      key={worker.id}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/70 bg-background px-2.5 py-0.5 text-[11px]"
                    >
                      <span
                        className={`size-1.5 shrink-0 rounded-full ${
                          workerRunning
                            ? 'animate-pulse bg-sky-400 motion-reduce:animate-none'
                            : worker.status === 'failed'
                              ? 'bg-destructive'
                              : 'bg-emerald-400'
                        }`}
                      />
                      <button
                        type="button"
                        disabled={!targetId}
                        title={worker.activity || `${worker.name} (${worker.status})`}
                        onClick={() => {
                          if (targetId && host.openThread) {
                            void host.openThread({
                              runtimeId: activeRuntimeId ?? null,
                              threadId: targetId,
                              title: worker.name,
                            })
                          }
                        }}
                        className="truncate font-medium text-foreground hover:underline disabled:cursor-default disabled:no-underline"
                      >
                        {worker.name}
                      </button>
                      <span className="text-[10px] text-muted-foreground">
                        {formatWorkerStatusLabel(worker.status)}
                      </span>
                      {workerRunning && targetId && onStopSubagent && (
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
                          className="ml-0.5 inline-flex size-4 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-destructive"
                        >
                          <Square className="size-2 fill-current" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {activeTerminals && activeTerminals.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {activeTerminals.map((term) => (
                  <button
                    key={term.id}
                    type="button"
                    onClick={() => onTerminal?.(term.id)}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border/70 bg-background px-2 py-0.5 font-mono text-[11px] text-foreground hover:bg-muted"
                  >
                    <Terminal
                      className="size-3 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span className="truncate">{term.title}</span>
                  </button>
                ))}
              </div>
            )}

            {activity.tools.length > 0 && (
              <TaskActivity
                tools={activity.tools}
                showReasoning={liveTask.status === 'running'}
                working={connected && liveTask.status === 'running'}
                status={
                  liveTask.status === 'running'
                    ? 'running'
                    : liveTask.status === 'failed'
                      ? 'failed'
                      : liveTask.status === 'cancelled'
                        ? 'cancelled'
                        : 'completed'
                }
                error={activity.error}
              />
            )}
          </div>
        )}

        {/* Run-scoped deduplicated execution stream */}
        {activeRun && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <span className="font-medium text-foreground">
                Run {activeRun.index}
                {activeRun.checkpoint
                  ? ` · ${checkpointFileCount(activeRun.checkpoint)} files`
                  : ''}
              </span>
              {activeRun.mainAssistantMessageId && onRevealMessage && (
                <button
                  type="button"
                  onClick={() => onRevealMessage(activeRun.mainAssistantMessageId!)}
                  className="inline-flex items-center gap-1 text-foreground/80 hover:text-foreground hover:underline"
                >
                  <CheckCircle2 className="size-3 text-emerald-500" aria-hidden="true" />
                  <span>Jump to reply</span>
                </button>
              )}
            </div>
            {activeRun.engineMessages.length > 0 ? (
              <ol className="space-y-2 border-l border-border/60 pl-3">
                {activeRun.engineMessages.map((message) => {
                  const text = message.text.trim()
                  if (!text) return null
                  const long = isLongText(text)
                  const isOpen = expandedIds.has(message.id)
                  const clock = formatClock(message.createdAt)
                  return (
                    <li
                      key={message.id}
                      className="rounded-lg border border-border/60 bg-background/80 px-3 py-2 text-xs"
                    >
                      {clock && (
                        <div className="mb-1 flex justify-end">
                          <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                            {clock}
                          </span>
                        </div>
                      )}
                      <p
                        className={`whitespace-pre-wrap leading-relaxed text-muted-foreground ${
                          long && !isOpen ? 'line-clamp-5' : ''
                        }`}
                      >
                        {text}
                      </p>
                      {long && (
                        <button
                          type="button"
                          onClick={() => toggleExpanded(message.id)}
                          className="mt-1 text-[11px] font-medium text-foreground/80 hover:text-foreground hover:underline"
                        >
                          {isOpen ? 'Show less' : 'Show more'}
                        </button>
                      )}
                    </li>
                  )
                })}
              </ol>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                {activeRun.status === 'running'
                  ? 'Live tool runs and updates appear above as this run progresses.'
                  : 'This run settled directly onto the main conversation without extra intermediate steps.'}
              </p>
            )}
          </div>
        )}

        {/* Empty state when neither runs, live tools, nor events exist */}
        {!showNowSection && !activeRun && activityLog.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 py-12 text-center text-xs text-muted-foreground">
            <MessageSquareCode className="size-4 opacity-60" />
            <p className="font-medium text-foreground/80">No background work yet</p>
            <p className="max-w-xs text-[11px] leading-relaxed">
              Live tools, active helpers, and run steps appear here while your main conversation
              stays focused.
            </p>
          </div>
        )}

        {/* Collapsible activity log for orchestration events / older history */}
        {activityLog.length > 0 && (
          <div className="border-t border-border/60 pt-3">
            {!showLogByDefault && (
              <button
                type="button"
                aria-expanded={showLog}
                onClick={() => setLogOpen((value) => !value)}
                className="flex w-full items-center gap-1.5 text-left text-[11px] font-medium text-muted-foreground hover:text-foreground"
              >
                {showLog ? (
                  <ChevronDown className="size-3 shrink-0" />
                ) : (
                  <ChevronRight className="size-3 shrink-0" />
                )}
                <span>Activity log ({Math.max(totalEvents, activityLog.length)})</span>
              </button>
            )}

            {showLog && (
              <div className="mt-2.5 space-y-2.5">
                {hasOlderEvents && (
                  <div className="flex justify-center">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={loadingOlder}
                      className="h-6 px-2.5 text-[11px]"
                      onClick={loadOlderEvents}
                    >
                      {loadingOlder
                        ? 'Loading older events…'
                        : `Load older (${totalEvents - events.length} more)`}
                    </Button>
                  </div>
                )}

                <ol className="relative space-y-2 border-l border-border/60 pl-3">
                  {activityLog.map((item) => {
                    const clock = formatClock(item.createdAt)
                    if (item.kind === 'agent-message') {
                      const long = isLongText(item.text)
                      const isOpen = expandedIds.has(item.id)
                      return (
                        <li
                          key={item.id}
                          className="rounded-lg border border-border/60 bg-background/80 px-2.5 py-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                              <Bot className="size-3 text-muted-foreground" />
                              {item.label}
                            </span>
                            {clock && (
                              <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                                {clock}
                              </span>
                            )}
                          </div>
                          <p
                            className={`mt-1 whitespace-pre-wrap leading-relaxed text-muted-foreground ${
                              long && !isOpen ? 'line-clamp-4' : ''
                            }`}
                          >
                            {item.text}
                          </p>
                          {long && (
                            <button
                              type="button"
                              onClick={() => toggleExpanded(item.id)}
                              className="mt-1 text-[11px] font-medium text-foreground/80 hover:text-foreground hover:underline"
                            >
                              {isOpen ? 'Show less' : 'Show more'}
                            </button>
                          )}
                        </li>
                      )
                    }

                    if (
                      item.kind === 'child-result' ||
                      item.kind === 'child-question' ||
                      item.kind === 'watch-update'
                    ) {
                      const Icon = item.kind === 'child-question' ? HelpCircle : GitBranch
                      const long = Boolean(item.text) && isLongText(item.text)
                      const isOpen = expandedIds.has(item.id)
                      return (
                        <li
                          key={item.id}
                          className="rounded-lg border border-border/60 bg-card/70 px-2.5 py-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              className="inline-flex min-w-0 items-center gap-1.5 truncate font-medium text-foreground hover:underline"
                              onClick={() =>
                                host.openThread?.({
                                  runtimeId: item.runtimeId ?? null,
                                  threadId: item.threadId,
                                  title: item.title,
                                })
                              }
                            >
                              <Icon className="size-3 shrink-0 text-muted-foreground" />
                              <span className="truncate">{item.title}</span>
                            </button>
                            <div className="flex shrink-0 items-center gap-2">
                              {item.status && (
                                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                                  {formatWorkerStatusLabel(item.status)}
                                </span>
                              )}
                              {clock && (
                                <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                                  {clock}
                                </span>
                              )}
                            </div>
                          </div>
                          {item.text && (
                            <>
                              <p
                                className={`mt-1 whitespace-pre-wrap leading-relaxed text-muted-foreground ${
                                  long && !isOpen ? 'line-clamp-4' : ''
                                }`}
                              >
                                {item.text}
                              </p>
                              {long && (
                                <button
                                  type="button"
                                  onClick={() => toggleExpanded(item.id)}
                                  className="mt-1 text-[11px] font-medium text-foreground/80 hover:text-foreground hover:underline"
                                >
                                  {isOpen ? 'Show less' : 'Show more'}
                                </button>
                              )}
                            </>
                          )}
                        </li>
                      )
                    }

                    if (item.kind === 'mid-turn-sync') {
                      return (
                        <li
                          key={item.id}
                          className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                            item.steered
                              ? 'border-sky-500/30 bg-sky-500/10 text-foreground'
                              : 'border-border/60 bg-background/50 text-muted-foreground'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              {item.steered ? (
                                <ArrowRight className="size-3 text-sky-400" />
                              ) : (
                                <Sparkles className="size-3 text-muted-foreground" />
                              )}
                              {item.delivery === 'queued'
                                ? 'Queued next'
                                : item.steered
                                  ? 'Applied to current work'
                                  : 'Work kept running'}
                            </span>
                            {clock && (
                              <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                                {clock}
                              </span>
                            )}
                          </div>
                          {item.directive && (
                            <p className="mt-0.5 leading-snug text-muted-foreground">
                              {item.directive}
                            </p>
                          )}
                        </li>
                      )
                    }

                    if (item.kind !== 'agent-routed') return null
                    const routeLabel =
                      item.delivery === 'started'
                        ? 'Started work'
                        : item.delivery === 'steered'
                          ? 'Applied to current work'
                          : item.delivery === 'queued'
                            ? 'Queued next'
                            : item.delivery === 'answered'
                              ? 'Replied while working'
                              : item.delivery === 'failed'
                                ? 'Run failed'
                                : 'Completed'
                    return (
                      <li
                        key={item.id}
                        className="rounded-md border border-border/60 bg-background/60 px-2.5 py-1.5 text-[11px] text-muted-foreground"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-foreground/90">{routeLabel}</span>
                          {clock && (
                            <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                              {clock}
                            </span>
                          )}
                        </div>
                        {item.summary && <p className="mt-0.5 truncate">{item.summary}</p>}
                      </li>
                    )
                  })}
                </ol>
              </div>
            )}
          </div>
        )}
      </div>

      {!nearBottom &&
        (Boolean(activeRun) || activityLog.length > 0 || activity.tools.length > 0) && (
          <button
            type="button"
            onClick={scrollToLatest}
            className="absolute bottom-3 right-3 inline-flex items-center gap-1 rounded-full border border-border bg-background/95 px-2.5 py-1 text-[11px] font-medium text-foreground shadow-sm backdrop-blur-xs hover:bg-muted"
          >
            <ArrowDown className="size-3" />
            <span>Latest</span>
          </button>
        )}
    </section>
  )
}
