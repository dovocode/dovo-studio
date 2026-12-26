import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { useRef, useState } from 'react'
import {
  RuntimeRequestError,
  decode,
  randomUUID,
  resolveScopedAgents,
  taskHarnessSchema,
  threadActionResultSchema,
  threadActionSendSchema,
  type Task,
  type ThreadAction,
  type ThreadActionSend,
  type ThreadActionResult,
} from '@dovo/protocol'
import { createTask, defaultTaskHarness, resolveTaskAgent, useStudioHost } from '@dovo/studio-core'
import { Button } from '@dovo/studio-ui'
import { botScope } from '../../bots/bot-scope'
import { taskActionClient } from '../../list/task-row-actions'
import { useSelectedWorkspace, useWorkspaceLiveRef } from '../../workspace-selector'
import { ThreadActionEditor, type ThreadActionSelection } from './thread-action-editor'
import { ResponseActionCard } from './response-action-card'
import { AutomationActionCard } from './automation-action-card'

const attempts = new Map<string, ThreadActionSend>()

/** Older runtimes keep their new-thread card behavior. */
export function ThreadActionCard({
  task,
  action,
  onTerminal,
}: {
  task: Task
  action: ThreadAction
  onTerminal?: (id: string) => void
}) {
  return action.response ? (
    <ResponseActionCard task={task} action={action} onTerminal={onTerminal} />
  ) : action.automation ? (
    <AutomationActionCard task={task} action={action} />
  ) : (
    <NewThreadActionCard task={task} action={action} />
  )
}

function NewThreadActionCard({ task, action }: { task: Task; action: ThreadAction }) {
  const uiText = useInterfaceText()

  const workspaceRef = useWorkspaceLiveRef()
  const {
    activeRuntimeId,
    connected,
    connection,
    snapshotRuntimeId,
    threadActionsSupported,
    defaults,
    repositories,
    workspaceAgents,
  } = useSelectedWorkspace((s) => ({
    activeRuntimeId: s.activeRuntimeId,
    connected: s.connected,
    connection: s.connection,
    snapshotRuntimeId: s.snapshot?.runtimeId,
    threadActionsSupported: s.snapshot?.threadActionsSupported,
    defaults: s.snapshot?.defaults,
    repositories: s.workspace.repositories,
    workspaceAgents: s.workspace.agents,
  }))
  const host = useStudioHost()
  const [editing, setEditing] = useState(false)
  const [result, setResult] = useState<ThreadAction>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const current = result && result.state !== 'prepared' ? result : action
  if (current.state === 'dismissed' || threadActionsSupported !== true) return null
  const scope = JSON.stringify([
    botScope(snapshotRuntimeId ?? activeRuntimeId, connection),
    task.id,
    action.id,
  ])
  const repository = repositories.find((item) => item.id === task.repositoryId)
  const agents = resolveScopedAgents(defaults, task.bot ? undefined : repository, workspaceAgents)
  const source = resolveTaskAgent(task, agents) ?? defaultTaskHarness('codex')
  const suggested = action.suggestion?.agentId
    ? agents.find((agent) => agent.id === action.suggestion?.agentId)
    : undefined
  const base = decode(taskHarnessSchema, suggested ?? source)
  const initial: ThreadActionSelection = {
    prompt: action.prompt,
    repositoryId: task.repositoryId,
    agentId: suggested?.id,
    harness: decode(taskHarnessSchema, {
      ...(action.suggestion?.provider && action.suggestion.provider !== base.provider
        ? { ...defaultTaskHarness(action.suggestion.provider), permission: base.permission }
        : base),
      ...(action.suggestion?.model ? { model: action.suggestion.model } : {}),
      ...(action.suggestion?.reasoning ? { reasoning: action.suggestion.reasoning } : {}),
    }),
  }
  const getClient = () =>
    taskActionClient(workspaceRef.current, {
      runtimeId: activeRuntimeId,
      online: connected,
      name: 'Source computer',
    })
  const refresh = async (client: ReturnType<typeof taskActionClient>) => {
    try {
      await client.refresh()
    } catch (cause) {
      setError(
        `Saved. Waiting for the source computer to refresh: ${cause instanceof Error ? cause.message : String(cause)}`,
      )
    }
  }
  const send = async (selection: ThreadActionSelection) => {
    const client = getClient()
    let input = attempts.get(scope)
    if (!input) {
      const destination = repositories.find((item) => item.id === selection.repositoryId)
      if (!destination) throw Error('Choose an available project on this computer.')
      input = decode(threadActionSendSchema, {
        sourceTaskId: task.id,
        actionId: action.id,
        messageId: randomUUID(),
        createTask: {
          ...createTask({
            title: action.title,
            objective: '',
            agentId: selection.agentId ?? '',
            repositoryId: destination.id,
            harness: selection.harness,
            execution: destination.kind === 'scratch' ? 'main' : task.execution,
          }),
          harnessCustomized: true,
        },
        text: selection.prompt,
      })
      attempts.set(scope, input)
    }
    let response: ThreadActionResult
    try {
      response = await client.request('/api/thread-actions/send', input, threadActionResultSchema)
    } catch (cause) {
      if (cause instanceof RuntimeRequestError && cause.mutationRejected) attempts.delete(scope)
      throw cause
    }
    setResult(response.action)
    attempts.delete(scope)
    await refresh(client)
  }
  return (
    <section
      aria-label={`New thread action: ${action.title}`}
      data-thread-action={action.id}
      // Paired human consent: Studio UI tools cannot click or type in this card.
      data-studio-human-only="true"
      className="my-3 grid min-w-0 gap-3 rounded-xl border bg-card p-4 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{action.title}</h3>
        <span className="text-xs text-muted-foreground">
          {current.state === 'sent' ? 'Sent' : 'New agent thread'}
        </span>
      </div>
      <p className="line-clamp-3 whitespace-pre-wrap break-words text-muted-foreground">
        {action.prompt}
      </p>
      {current.state === 'sent' && current.sent ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => host.navigate({ viewId: 'tasks', entityId: current.sent?.taskId })}
        >
          Open sent thread
        </Button>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            Review the prompt, harness and model before Send. Choose its project on this computer.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={!connected || busy || !repositories.length}
              onClick={() => setEditing(true)}
            >
              Review and Send
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!connected || busy}
              onClick={() => {
                if (lock.current) return
                lock.current = true
                setBusy(true)
                setError('')
                const client = getClient()
                void client
                  .request(
                    '/api/thread-actions/dismiss',
                    { sourceTaskId: task.id, actionId: action.id },
                    threadActionResultSchema,
                  )
                  .then(async (response) => {
                    setResult(response.action)
                    await refresh(client)
                  })
                  .catch((cause: unknown) =>
                    setError(cause instanceof Error ? cause.message : String(cause)),
                  )
                  .finally(() => {
                    lock.current = false
                    setBusy(false)
                  })
              }}
            >
              {uiText('Dismiss')}
            </Button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {editing && current.state === 'prepared' && (
        <ThreadActionEditor
          key={scope}
          draftKey={scope}
          initial={initial}
          onSend={send}
          onClose={() => setEditing(false)}
        />
      )}
    </section>
  )
}
