import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowRight,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitBranch,
  HelpCircle,
  LoaderCircle,
  MessageSquareCode,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react'
import {
  agentThreadPageSchema,
  agentThreadStatusLine,
  conversationMessageTurns,
  formatWorkerStatusLabel,
  isAgentChannelMessage,
  nativeAgentWorking,
  type AgentThreadEvent,
  type Subagent,
  type Task,
} from '@dovo/protocol'
import { sameWorkspaceFields, useStudioHost, useWorkspaceSelector } from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { selectConversationConnection } from './workspace-selection'
import { TaskActivity, useTaskActivity } from './task-activity'

type AgentFeedFilter = 'all' | 'subagents' | 'syncs' | 'replies'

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
  /** Linked Agent subthread inspected for live tools, status, activity, and subagents when routing is active. */
  inspectedTask?: Pick<
    Task,
    'id' | 'title' | 'status' | 'activity' | 'subagents' | 'files' | 'queue'
  >
  inspectedSubagents?: Subagent[]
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
  onRevealMessage?: (messageId: string) => void
  onClose?: () => void
}

type AgentFeedItem =
  | {
      id: string
      sortTime: number
      order: number
      kind: 'agent-message'
      role: 'user' | 'assistant'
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
      agentThreadId: string
      delivery: 'started' | 'steered' | 'queued' | 'answered' | 'recombined' | 'failed'
      summary?: string
      createdAt: string
    }
  | {
      id: string
      sortTime: number
      order: number
      kind: 'published-to-user'
      messageId: string
      preview: string
      createdAt?: string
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

function matchesFilter(item: AgentFeedItem, filter: AgentFeedFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'subagents')
    return (
      item.kind === 'child-result' ||
      item.kind === 'child-question' ||
      item.kind === 'watch-update' ||
      item.kind === 'agent-message'
    )
  if (filter === 'syncs') return item.kind === 'mid-turn-sync' || item.kind === 'agent-routed'
  return item.kind === 'published-to-user'
}

/**
 * Complementary Agent mission-control feed: shows behind-the-scenes orchestration
 * (subagent dispatches, completions, parent-resolved questions, intermediate wakeups,
 * mid-turn context syncs/handoffs, and live tool runs) without duplicating User replies.
 */
export function AgentThreadPane({
  task,
  inspectedTask,
  inspectedSubagents,
  fileCount,
  active,
  activeSubagents,
  needsApproval,
  needsInput,
  onOpenAgents,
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
  const [toolsToggle, setToolsToggle] = useState<boolean | null>(null)
  const [filter, setFilter] = useState<AgentFeedFilter>('all')
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [nearBottom, setNearBottom] = useState(true)
  const scrollRef = useRef<HTMLDivElement>(null)
  const liveTask = inspectedTask ?? task
  const activity = useTaskActivity(liveTask.id, liveTask.status === 'running')

  // Reset per-task view state when switching threads.
  useEffect(() => {
    setEvents([])
    setBeforeCursor(undefined)
    setTotalEvents(task.agentThreadEventCount ?? 0)
    setFilter('all')
    setExpandedIds(new Set())
    setToolsToggle(null)
    setNearBottom(true)
  }, [task.id])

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

  const feed = useMemo<AgentFeedItem[]>(() => {
    const items: AgentFeedItem[] = []
    const owners = conversationMessageTurns(task)
    let order = 0

    for (const message of task.messages) {
      const turn = owners.get(message.id)
      const sortTime = parseTime(message.createdAt ?? turn?.finishedAt ?? turn?.startedAt)
      if (isAgentChannelMessage(message, turn)) {
        const text = message.text.trim()
        if (!text) continue
        const label =
          message.role === 'user'
            ? message.subagentResultId
              ? 'Subagent input'
              : 'Passed to Agent'
            : turn?.trigger === 'subagent'
              ? 'Agent wakeup'
              : 'Dispatched work'
        items.push({
          id: `msg:${message.id}`,
          sortTime,
          order: order++,
          kind: 'agent-message',
          role: message.role,
          label,
          text,
          createdAt: message.createdAt,
        })
        continue
      }

      // For settled final replies published to User, render a compact 1-line receipt instead of
      // duplicating the entire reply already visible in the User pane.
      if (
        message.role === 'assistant' &&
        !message.forkedMidTurn &&
        message.text.trim().length > 0 &&
        (turn?.settled === true || message.audience === 'user')
      ) {
        const firstLine =
          message.text
            .trim()
            .split('\n')[0]
            ?.replace(/^#+\s*/, '')
            .trim() ?? ''
        items.push({
          id: `pub:${message.id}`,
          sortTime,
          order: order++,
          kind: 'published-to-user',
          messageId: message.id,
          preview: firstLine.slice(0, 110),
          createdAt: message.createdAt ?? turn?.finishedAt,
        })
      }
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
          agentThreadId: event.agentThreadId,
          delivery: event.delivery,
          summary: event.summary,
          createdAt: event.createdAt,
        })
      }
    }

    return items.sort((a, b) => a.sortTime - b.sortTime || a.order - b.order)
  }, [task, events, activeRuntimeId])

  const filterCounts = useMemo(() => {
    let subagents = 0
    let syncs = 0
    let replies = 0
    for (const item of feed) {
      if (
        item.kind === 'child-result' ||
        item.kind === 'child-question' ||
        item.kind === 'watch-update' ||
        item.kind === 'agent-message'
      ) {
        subagents += 1
      } else if (item.kind === 'mid-turn-sync' || item.kind === 'agent-routed') {
        syncs += 1
      } else if (item.kind === 'published-to-user') {
        replies += 1
      }
    }
    return { all: feed.length, subagents, syncs, replies }
  }, [feed])

  const visibleFeed = useMemo(
    () => (filter === 'all' ? feed : feed.filter((item) => matchesFilter(item, filter))),
    [feed, filter],
  )

  const toolsOpen = toolsToggle ?? (liveTask.status === 'running' || feed.length === 0)
  const subagents = inspectedSubagents ?? liveTask.subagents ?? []
  const hasOlderEvents = Boolean(beforeCursor) && events.length < totalEvents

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
  }, [feed.length, activity.tools.length, nearBottom, working])

  const showFilterBar =
    feed.length > 0 &&
    [filterCounts.subagents, filterCounts.syncs, filterCounts.replies].filter((n) => n > 0).length >
      1

  return (
    <section
      aria-label="Agent thread"
      data-thread-lane="agent"
      className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-muted/15"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3.5 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <span className="relative inline-flex shrink-0 items-center justify-center">
            <Bot className="size-3.5 text-muted-foreground" aria-hidden="true" />
            {working && (
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -top-0.5 size-1.5 animate-pulse rounded-full bg-sky-400"
              />
            )}
          </span>
          <span className="font-medium text-foreground">Agent</span>
          {statusLine && (
            <span className="truncate font-mono text-[11px] tabular-nums text-muted-foreground">
              {statusLine}
            </span>
          )}
          {totalEvents > 0 && (
            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
              {totalEvents} {totalEvents === 1 ? 'event' : 'events'}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {onOpenAgents && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-[11px]"
              onClick={onOpenAgents}
            >
              Subagents
            </Button>
          )}
          {onClose && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="size-6 p-0 text-muted-foreground hover:text-foreground"
              aria-label="Close Agent pane"
              title="Close Agent pane"
              onClick={onClose}
            >
              <X className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      {liveTask.status === 'running' && liveTask.activity && (
        <div
          role="status"
          className="flex shrink-0 items-center gap-2 border-b border-border/60 bg-sky-500/5 px-3.5 py-1.5 text-[11px] text-foreground/90"
        >
          <LoaderCircle
            className="size-3 shrink-0 animate-spin text-sky-400 motion-reduce:animate-none"
            aria-hidden="true"
          />
          <span className="truncate">{liveTask.activity}</span>
        </div>
      )}

      {subagents.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border/60 bg-background/40 px-3.5 py-2">
          {subagents.map((worker) => {
            const workerRunning = nativeAgentWorking(worker) || worker.status === 'working'
            const targetId = worker.taskId
            return (
              <button
                key={worker.id}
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
                className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/70 bg-background/90 px-2.5 py-0.5 text-[11px] transition-colors hover:border-border disabled:cursor-default"
              >
                <span
                  className={`size-1.5 shrink-0 rounded-full ${
                    workerRunning
                      ? 'animate-pulse bg-sky-400'
                      : worker.status === 'failed'
                        ? 'bg-destructive'
                        : 'bg-emerald-400'
                  }`}
                />
                <span className="truncate font-medium text-foreground">{worker.name}</span>
                <span className="text-[10px] text-muted-foreground">
                  {formatWorkerStatusLabel(worker.status)}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {showFilterBar && (
        <div
          role="tablist"
          aria-label="Filter Agent events"
          className="flex shrink-0 items-center gap-1 border-b border-border/60 px-3.5 py-1.5 text-[11px]"
        >
          {(
            [
              ['all', 'All', filterCounts.all],
              ['subagents', 'Orchestration', filterCounts.subagents],
              ['syncs', 'Mid-turn syncs', filterCounts.syncs],
              ['replies', 'Published', filterCounts.replies],
            ] as const
          )
            .filter(([key, , count]) => key === 'all' || count > 0)
            .map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filter === key}
                onClick={() => setFilter(key)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition-colors ${
                  filter === key
                    ? 'bg-background text-foreground shadow-2xs ring-1 ring-border/70'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <span>{label}</span>
                <span className="font-mono text-[10px] tabular-nums opacity-70">{count}</span>
              </button>
            ))}
        </div>
      )}

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3"
      >
        {hasOlderEvents && (
          <div className="mb-3 flex justify-center">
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
                : `Load older events (${totalEvents - events.length} more)`}
            </Button>
          </div>
        )}

        {visibleFeed.length === 0 && activity.tools.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center text-xs text-muted-foreground">
            <MessageSquareCode className="size-4 opacity-60" />
            <p className="font-medium text-foreground/80">
              {feed.length === 0 ? 'No Agent activity yet' : 'No matching events'}
            </p>
            <p className="max-w-xs text-[11px] leading-relaxed">
              {feed.length === 0
                ? 'Tool runs, subagent dispatches, worker results, internal wakeups, and mid-turn context syncs appear here while your User thread stays clean.'
                : 'Switch the filter above to inspect other coordination events.'}
            </p>
          </div>
        ) : (
          <>
            {visibleFeed.length > 0 && (
              <ol className="relative space-y-2.5 border-l border-border/60 pl-3.5">
                {visibleFeed.map((item) => {
                  const clock = formatClock(item.createdAt)
                  if (item.kind === 'agent-message') {
                    const long = isLongText(item.text)
                    const expanded = expandedIds.has(item.id)
                    return (
                      <li key={item.id} className="relative">
                        <span
                          aria-hidden="true"
                          className="absolute -left-[19px] top-2.5 size-2 rounded-full border border-border bg-background"
                        />
                        <div className="rounded-lg border border-border/70 bg-background/85 px-3 py-2 text-xs">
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
                              long && !expanded ? 'line-clamp-4' : ''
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
                              {expanded ? 'Show less' : 'Show more'}
                            </button>
                          )}
                        </div>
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
                    const expanded = expandedIds.has(item.id)
                    return (
                      <li key={item.id} className="relative">
                        <span
                          aria-hidden="true"
                          className="absolute -left-[19px] top-2.5 size-2 rounded-full border border-border bg-muted"
                        />
                        <div className="rounded-lg border border-border/70 bg-card/70 px-3 py-2 text-xs">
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
                                  {item.status}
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
                                  long && !expanded ? 'line-clamp-4' : ''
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
                                  {expanded ? 'Show less' : 'Show more'}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </li>
                    )
                  }

                  if (item.kind === 'mid-turn-sync') {
                    return (
                      <li key={item.id} className="relative">
                        <span
                          aria-hidden="true"
                          className={`absolute -left-[19px] top-2 size-2 rounded-full ${
                            item.steered ? 'bg-sky-400' : 'bg-muted-foreground/50'
                          }`}
                        />
                        <div
                          className={`rounded-lg border px-3 py-1.5 text-[11px] ${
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
                                ? 'Mid-turn update queued for next Agent turn'
                                : item.steered
                                  ? 'Mid-turn update passed to Agent'
                                  : 'Mid-turn Q&A synced to next turn'}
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
                        </div>
                      </li>
                    )
                  }

                  if (item.kind === 'agent-routed') {
                    const routeLabel =
                      item.delivery === 'started'
                        ? 'Routed to Agent subthread'
                        : item.delivery === 'steered'
                          ? 'Steered running Agent subthread'
                          : item.delivery === 'queued'
                            ? 'Queued on Agent subthread'
                            : item.delivery === 'answered'
                              ? 'Answered on Main Thread'
                              : item.delivery === 'failed'
                                ? 'Agent subthread failed'
                                : 'Recombined reply from Agent subthread'
                    const dotColor =
                      item.delivery === 'recombined' || item.delivery === 'answered'
                        ? 'bg-emerald-400'
                        : item.delivery === 'failed'
                          ? 'bg-destructive'
                          : item.delivery === 'queued'
                            ? 'bg-amber-400'
                            : 'bg-sky-400'
                    const canOpen = Boolean(host.openThread && item.agentThreadId)
                    return (
                      <li key={item.id} className="relative">
                        <span
                          aria-hidden="true"
                          className={`absolute -left-[19px] top-2 size-2 rounded-full ${dotColor}`}
                        />
                        <button
                          type="button"
                          disabled={!canOpen}
                          onClick={() => {
                            if (canOpen) {
                              void host.openThread?.({
                                runtimeId: activeRuntimeId ?? null,
                                threadId: item.agentThreadId,
                                title: inspectedTask?.title ?? 'Agent subthread',
                              })
                            }
                          }}
                          className="w-full rounded-md border border-border/70 bg-background/60 px-2.5 py-1.5 text-left text-[11px] text-foreground/90 transition-colors hover:border-border hover:bg-background/90 disabled:cursor-default disabled:hover:border-border/70 disabled:hover:bg-background/60"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              <ArrowRight className="size-3 text-sky-400" />
                              {routeLabel}
                            </span>
                            {clock && (
                              <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                                {clock}
                              </span>
                            )}
                          </div>
                          {item.summary && (
                            <p className="mt-0.5 truncate text-muted-foreground">{item.summary}</p>
                          )}
                        </button>
                      </li>
                    )
                  }

                  if (item.kind !== 'published-to-user') return null
                  const canReveal = Boolean(onRevealMessage)
                  return (
                    <li key={item.id} className="relative">
                      <span
                        aria-hidden="true"
                        className="absolute -left-[19px] top-2 size-2 rounded-full bg-emerald-400"
                      />
                      <button
                        type="button"
                        disabled={!canReveal}
                        onClick={() => onRevealMessage?.(item.messageId)}
                        className={`flex w-full items-center justify-between gap-2 rounded-md border border-emerald-500/25 bg-emerald-500/5 px-2.5 py-1.5 text-left text-[11px] transition-colors ${
                          canReveal ? 'hover:border-emerald-500/45 hover:bg-emerald-500/10' : ''
                        }`}
                      >
                        <span className="inline-flex min-w-0 items-center gap-1.5 text-foreground/90">
                          <CheckCircle2 className="size-3.5 shrink-0 text-emerald-400" />
                          <span className="shrink-0 font-medium">Published to User</span>
                          {item.preview && (
                            <span className="truncate text-muted-foreground">· {item.preview}</span>
                          )}
                        </span>
                        {clock && (
                          <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                            {clock}
                          </span>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ol>
            )}

            {activity.tools.length > 0 && (
              <div className={visibleFeed.length > 0 ? 'mt-4 border-t border-border/60 pt-3' : ''}>
                <button
                  type="button"
                  onClick={() => setToolsToggle(!toolsOpen)}
                  className="flex w-full items-center gap-1.5 text-left text-[11px] font-medium text-muted-foreground hover:text-foreground"
                >
                  {toolsOpen ? (
                    <ChevronDown className="size-3 shrink-0" />
                  ) : (
                    <ChevronRight className="size-3 shrink-0" />
                  )}
                  <Wrench className="size-3 shrink-0" />
                  <span>Tools &amp; commands ({activity.tools.length})</span>
                </button>
                {toolsOpen && (
                  <div className="mt-2">
                    <TaskActivity
                      tools={activity.tools}
                      showReasoning={task.status === 'running'}
                      working={connected && task.status === 'running'}
                      status={
                        task.status === 'running'
                          ? 'running'
                          : task.status === 'failed'
                            ? 'failed'
                            : task.status === 'cancelled'
                              ? 'cancelled'
                              : 'completed'
                      }
                      error={activity.error}
                    />
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {!nearBottom && (feed.length > 0 || activity.tools.length > 0) && (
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
