import { useConfirmStopSubagents } from './confirm-stop'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { indexTaskSubagents, subagentElapsed, taskFamilyRunToken, type Task } from '@dovo/protocol'
import { responses, type WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../workspace-selector'
import { Button } from '@dovo/studio-ui'
import { Bot, LoaderCircle, Square } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

const EMPTY_TASKS: readonly Task[] = []

const selectActiveSubagentsWorkspace = (store: WorkspaceContextValue) => ({
  connected: store.connected,
  tasks: store.workspace?.tasks ?? EMPTY_TASKS,
  request: store.request,
})

/** Compact live indicator above the composer while subagents are actively running. */
export function ActiveSubagentsStrip({
  task,
  onOpenAgents,
}: {
  task: Task
  onOpenAgents?: () => void
}) {
  const { connected, tasks, request } = useSelectedWorkspace(selectActiveSubagentsWorkspace)
  const active = useMemo(
    () => (connected ? indexTaskSubagents(tasks)(task, true) : []),
    [connected, tasks, task],
  )
  const [now, setNow] = useState(Date.now)
  const confirmStop = useConfirmStopSubagents(task)
  const uiText = useInterfaceText()
  const [failure, setFailure] = useState<{ taskId: string; message: string }>()
  const error = failure?.taskId === task.id ? failure.message : undefined
  const [stopping, setStopping] = useState(false)
  useEffect(() => {
    if (!active.length) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active.length])
  if (!active.length) return error ? <span role="alert">{error}</span> : null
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
          {error && <span role="alert">{error}</span>}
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
            {stopping ? uiText('Stopping…') : uiText('Stop all subagents')}
          </Button>
        </div>
      </div>
    </div>
  )
}
