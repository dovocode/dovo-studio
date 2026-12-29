import { useState } from 'react'
import { Bot, Send, Square } from 'lucide-react'
import { randomUUID, taskFamilyRunToken, type Subagent, type Task } from '@dovo/protocol'
import { responses, type WorkspaceContextValue } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { Button } from '@dovo/studio-ui'

export type SubagentControls = {
  /** The running child thread that receives a note. Provider agents have no input of their own. */
  steer?: { taskId: string; runId: string }
  stop?: { path: string; input: Record<string, unknown> }
}

export function subagentControls(
  parent: Pick<Task, 'id'>,
  agent: Subagent | undefined,
  child: Pick<Task, 'id' | 'status' | 'activeRunId'> | undefined,
  tasks: readonly Task[],
): SubagentControls {
  if (!agent) return {}
  if (agent.source === 'dovo') {
    if (child?.status !== 'running' || !child.activeRunId) return {}
    const run = { taskId: child.id, runId: child.activeRunId }
    return {
      steer: run,
      stop: { path: '/api/tasks/cancel', input: { id: run.taskId, runId: run.runId } },
    }
  }
  if (agent.status !== 'working' || agent.canStopIndividual === false) return {}
  return {
    stop: {
      path: '/api/tasks/stop-agents',
      input: {
        id: parent.id,
        runToken: taskFamilyRunToken(tasks, parent.id),
        childId: agent.id,
      },
    },
  }
}

export function SubagentRow({
  name,
  facts,
  activity,
  elapsed,
  attention,
  controls,
  request,
  onOpen,
}: {
  name: string
  /** Computer, model, effort and access, in reading order. */
  facts: readonly string[]
  activity?: string
  elapsed?: string
  attention?: string
  controls: SubagentControls
  request: WorkspaceContextValue['request']
  onOpen: () => void
}) {
  const uiText = useInterfaceText()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ error: boolean; text: string }>()
  const run = async (action: () => Promise<unknown>, done: string) => {
    if (busy) return
    setBusy(true)
    setResult(undefined)
    try {
      await action()
      setResult({ error: false, text: done })
    } catch (cause) {
      setResult({ error: true, text: cause instanceof Error ? cause.message : String(cause) })
    } finally {
      setBusy(false)
    }
  }
  const { steer, stop } = controls
  return (
    <div
      data-subagent-row={name}
      className="space-y-1 rounded-[var(--radius-sm)] px-1.5 py-1 transition-colors hover:bg-control-hover/65"
    >
      <div className="flex items-center gap-2">
        <Bot size={12} className="shrink-0 text-muted-foreground" aria-hidden="true" />
        <button
          type="button"
          className="min-w-0 truncate text-left font-medium text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-primary"
          onClick={onOpen}
        >
          {name}
        </button>
        {attention && (
          <span className="shrink-0 rounded-full bg-status-warning/15 px-1.5 py-0.5 text-micro font-medium text-status-warning">
            {uiText(attention)}
          </span>
        )}
        {!!facts.length && (
          <span className="min-w-0 truncate text-micro text-muted-foreground">
            {facts.join(' · ')}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {elapsed && <span className="tabular-nums text-muted-foreground">{elapsed}</span>}
          {stop && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 gap-1 px-2 text-micro text-muted-foreground hover:text-destructive"
              aria-label={uiText('Stop {value0}', { value0: name })}
              disabled={busy}
              onClick={() =>
                void run(() => request(stop.path, stop.input, responses.ok), uiText('Stopping…'))
              }
            >
              <Square aria-hidden="true" className="size-2.5 fill-current" />
              {uiText('Stop')}
            </Button>
          )}
        </span>
      </div>
      {activity && (
        <p className="truncate pl-5 font-mono text-micro text-muted-foreground" title={activity}>
          {activity}
        </p>
      )}
      {steer && (
        <form
          className="flex items-center gap-1 pl-5"
          onSubmit={(event) => {
            event.preventDefault()
            const text = note.trim()
            if (!text) return
            void run(async () => {
              await request(
                '/api/tasks/steer',
                {
                  id: steer.taskId,
                  runId: steer.runId,
                  messageId: randomUUID(),
                  text,
                  attachmentIds: [],
                },
                responses.ok,
              )
              setNote('')
            }, uiText('Note sent.'))
          }}
        >
          <input
            aria-label={uiText('Send a note to {value0}', { value0: name })}
            placeholder={uiText('Send a note…')}
            className="h-6 min-w-0 flex-1 rounded-[var(--radius-control)] border bg-background px-2 text-xs"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          <Button
            type="submit"
            size="sm"
            variant="ghost"
            className="h-6 gap-1 px-2 text-micro"
            disabled={busy || !note.trim()}
          >
            <Send aria-hidden="true" className="size-3" />
            {uiText('Send')}
          </Button>
        </form>
      )}
      {result && (
        <p
          role={result.error ? 'alert' : 'status'}
          className={`pl-5 text-micro ${result.error ? 'text-destructive' : 'text-muted-foreground'}`}
        >
          {result.text}
        </p>
      )}
    </div>
  )
}
