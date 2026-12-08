import { indexTaskSubagents, subagentElapsed, taskFamilyRunToken, type Task } from '@dovo/protocol'
import { responses, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { Button } from '@dovo/studio-ui'
import { Bot, CheckCircle2, LoaderCircle, Square, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

const EMPTY_TASKS: readonly Task[] = []

const selectActiveSubagentsWorkspace = (store: WorkspaceContextValue) => ({
  connected: store.connected,
  tasks: store.workspace?.tasks ?? EMPTY_TASKS,
  request: store.request,
})

/** Compact live indicator above the composer for running and recently finished subagents. */
export function ActiveSubagentsStrip({
  task,
  onOpenAgents,
  onInsertResult,
}: {
  task: Task
  onOpenAgents?: () => void
  onInsertResult?: (text: string) => void
}) {
  const { connected, tasks, request } = useSelectedWorkspace(selectActiveSubagentsWorkspace)
  const { active, finished } = useMemo(() => {
    const indexer = indexTaskSubagents(tasks)
    const all = indexer(task, false)
    const running = connected ? indexer(task, true) : []
    const runningSet = new Set(running)
    const done = all.filter(
      (agent) =>
        !runningSet.has(agent) && (agent.status === 'completed' || agent.status === 'failed'),
    )
    return { active: running, finished: done }
  }, [connected, tasks, task])
  const [now, setNow] = useState(Date.now)
  const [stopping, setStopping] = useState(false)
  const [dismissedSig, setDismissedSig] = useState('')
  const finishedSig = useMemo(
    () =>
      finished.length
        ? `${task.id}:${finished.map((a) => `${a.provider}:${a.id}:${a.status}:${a.finishedAt ?? ''}`).join('|')}`
        : '',
    [task.id, finished],
  )
  useEffect(() => {
    if (!active.length) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active.length])
  const taskMap = useMemo(() => new Map(tasks.map((item) => [item.id, item])), [tasks])
  if (!active.length) {
    if (!finished.length || dismissedSig === finishedSig) return null
    const summaries = finished
      .map((agent) => {
        const child = agent.source === 'dovo' ? taskMap.get(agent.taskId ?? agent.id) : undefined
        const text =
          agent.result?.trim() ||
          child?.messages
            .filter((message) => message.role === 'assistant')
            .at(-1)
            ?.text.trim() ||
          ''
        return {
          name: child?.title ?? agent.name,
          status: agent.status,
          branch: child?.checkoutBranch,
          text,
        }
      })
      .filter((entry) => entry.text || entry.branch)
    return (
      <div
        role="status"
        aria-label="Completed subagents"
        className="mx-auto mb-1.5 flex w-full max-w-[var(--chat-max)] flex-wrap items-center gap-1.5 px-5 text-xs"
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 rounded-lg border border-border/70 bg-card/70 px-2.5 py-1.5">
          <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0 text-emerald-500" />
          <span className="shrink-0 font-medium text-foreground">
            {finished.length === 1
              ? '1 subagent finished'
              : `${finished.length} subagents finished`}
          </span>
          {finished.slice(0, 3).map((agent, index) => (
            <button
              key={`${agent.provider}:${agent.id}:${index}`}
              type="button"
              onClick={() => onOpenAgents?.()}
              className="inline-flex max-w-52 items-center gap-1 truncate rounded-md border bg-background px-2 py-0.5 text-[11px] text-foreground transition-colors hover:bg-muted"
              title={`${agent.name} · ${agent.status}`}
            >
              <Bot aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
              <span className="truncate font-medium">{agent.name}</span>
              <span
                className={
                  agent.status === 'failed'
                    ? 'shrink-0 text-destructive'
                    : 'shrink-0 text-muted-foreground'
                }
              >
                · {agent.status}
              </span>
            </button>
          ))}
          <div className="ml-auto flex items-center gap-1">
            {onInsertResult && summaries.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="h-6 px-2 text-[11px]"
                onClick={() => {
                  const block = summaries
                    .map((entry) => {
                      const title = entry.branch
                        ? `### ${entry.name} (branch \`${entry.branch}\`)`
                        : `### ${entry.name}`
                      return entry.text ? `${title}\n${entry.text.slice(0, 2000)}` : title
                    })
                    .join('\n\n')
                  onInsertResult(`Subagent findings:\n\n${block}`)
                  setDismissedSig(finishedSig)
                }}
              >
                Insert summary
              </Button>
            )}
            {onOpenAgents && (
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
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label="Dismiss finished subagents"
              className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
              onClick={() => setDismissedSig(finishedSig)}
            >
              <X aria-hidden="true" className="size-3" />
            </Button>
          </div>
        </div>
      </div>
    )
  }
  const stopAll = () => {
    if (stopping) return
    setStopping(true)
    void request(
      '/api/tasks/stop-agents',
      { id: task.id, runToken: taskFamilyRunToken(tasks, task.id) },
      responses.ok,
    )
      .catch(() => undefined)
      .finally(() => setStopping(false))
  }
  return (
    <div
      role="status"
      aria-label="Running subagents"
      className="mx-auto mb-1.5 flex w-full max-w-[var(--chat-max)] flex-wrap items-center gap-1.5 px-5 text-xs"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 rounded-lg border bg-card/70 px-2.5 py-1.5">
        <LoaderCircle
          aria-hidden="true"
          className="size-3.5 shrink-0 animate-spin text-primary motion-reduce:animate-none"
        />
        <span className="shrink-0 font-medium text-foreground">
          {active.length === 1 ? '1 subagent running' : `${active.length} subagents running`}
        </span>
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
          {onOpenAgents && (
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
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-destructive"
            disabled={stopping}
            onClick={stopAll}
          >
            <Square aria-hidden="true" className="size-2.5 fill-current" />
            {stopping ? 'Stopping…' : 'Stop'}
          </Button>
        </div>
      </div>
    </div>
  )
}
