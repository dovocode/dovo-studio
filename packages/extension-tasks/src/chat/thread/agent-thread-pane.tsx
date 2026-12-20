import { useEffect, useMemo, useState } from 'react'
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitBranch,
  HelpCircle,
  MessageSquareCode,
  Sparkles,
  Wrench,
} from 'lucide-react'
import {
  agentThreadPageSchema,
  agentThreadStatusLine,
  conversationMessageTurns,
  isAgentChannelMessage,
  nativeAgentWorking,
  type AgentThreadEvent,
  type Task,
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
      directive?: string
      createdAt: string
    }
  | {
      id: string
      sortTime: number
      order: number
      kind: 'published-to-user'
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

/**
 * Complementary Agent mission-control feed: shows behind-the-scenes orchestration
 * (subagent dispatches, completions, parent-resolved questions, intermediate wakeups,
 * mid-turn context syncs/handoffs, and tool runs) without duplicating the User-facing replies.
 */
export function AgentThreadPane({
  task,
  fileCount,
  active,
  activeSubagents,
  needsApproval,
  needsInput,
  onOpenAgents,
}: AgentThreadPaneProps) {
  const host = useStudioHost()
  const { request, connected, activeRuntimeId } = useWorkspaceSelector(
    selectConversationConnection,
    sameWorkspaceFields,
  )
  const [events, setEvents] = useState<AgentThreadEvent[]>([])
  const [totalEvents, setTotalEvents] = useState(task.agentThreadEventCount ?? 0)
  const [toolsOpen, setToolsOpen] = useState(false)
  const activity = useTaskActivity(task.id, task.status === 'running')

  useEffect(() => {
    if (!connected || !active) return
    let live = true
    void request('/api/tasks/agent-thread', { id: task.id, limit: 60 }, agentThreadPageSchema)
      .then((page) => {
        if (!live) return
        setEvents(page.events)
        setTotalEvents(page.total)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [connected, active, request, task.id, task.agentThreadRevision, task.agentThreadEventCount])

  const statusLine = agentThreadStatusLine({
    working: task.status === 'running' || activeSubagents > 0,
    activeSubagents,
    fileCount: fileCount ?? task.files?.length ?? 0,
    needsApproval,
    needsInput,
    status: task.status,
    activity: task.activity,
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
          directive: event.directive,
          createdAt: event.createdAt,
        })
      }
    }

    return items.sort((a, b) => a.sortTime - b.sortTime || a.order - b.order)
  }, [task, events, activeRuntimeId])

  const subagents = task.subagents ?? []

  return (
    <section
      aria-label="Agent thread"
      data-thread-lane="agent"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-muted/15"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3.5 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <Bot className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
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
      </div>

      {subagents.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border/60 bg-background/40 px-3.5 py-2">
          {subagents.map((worker) => {
            const working = nativeAgentWorking(worker) || worker.status === 'working'
            const targetId = worker.taskId
            return (
              <button
                key={worker.id}
                type="button"
                disabled={!targetId}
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
                    working
                      ? 'animate-pulse bg-sky-400'
                      : worker.status === 'failed'
                        ? 'bg-destructive'
                        : 'bg-emerald-400'
                  }`}
                />
                <span className="truncate font-medium text-foreground">{worker.name}</span>
                <span className="font-mono text-[10px] text-muted-foreground">{worker.status}</span>
              </button>
            )
          })}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
        {feed.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 px-4 text-center text-xs text-muted-foreground">
            <MessageSquareCode className="size-4 opacity-60" />
            <p className="font-medium text-foreground/80">No background coordination yet</p>
            <p className="max-w-xs text-[11px] leading-relaxed">
              Subagent dispatches, worker results, internal wakeups, and mid-turn context syncs
              appear here while your User thread stays clean.
            </p>
          </div>
        ) : (
          <ol className="relative space-y-2.5 border-l border-border/60 pl-3.5">
            {feed.map((item) => {
              const clock = formatClock(item.createdAt)
              if (item.kind === 'agent-message') {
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
                      <p className="mt-1 whitespace-pre-wrap leading-relaxed text-muted-foreground">
                        {item.text}
                      </p>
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
                        <p className="mt-1 line-clamp-4 whitespace-pre-wrap leading-relaxed text-muted-foreground">
                          {item.text}
                        </p>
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
                          {item.steered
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

              if (item.kind !== 'published-to-user') return null
              return (
                <li key={item.id} className="relative">
                  <span
                    aria-hidden="true"
                    className="absolute -left-[19px] top-2 size-2 rounded-full bg-emerald-400"
                  />
                  <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-500/25 bg-emerald-500/5 px-2.5 py-1.5 text-[11px]">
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
                  </div>
                </li>
              )
            })}
          </ol>
        )}

        {activity.tools.length > 0 && (
          <div className="mt-4 border-t border-border/60 pt-3">
            <button
              type="button"
              onClick={() => setToolsOpen((open) => !open)}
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
      </div>
    </section>
  )
}
