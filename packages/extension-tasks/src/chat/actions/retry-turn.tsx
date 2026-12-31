import { useCallback, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { resolveTaskAgent, type TaskTurn } from '@dovo/protocol'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  responses,
  sameWorkspaceFields,
  useToast,
  useWorkspaceSelector,
  type TaskHarness,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import {
  DropdownMenu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MessageAction,
} from '@dovo/studio-ui'
import { useHarnessCatalog } from '../composer/harness-catalog'

/** Runs the latest request again with the same or another model of the task's provider. */
export function RetryTurn({ taskId, turn }: { taskId: string; turn: TaskTurn }) {
  const uiText = useInterfaceText()
  const toast = useToast()
  const select = useCallback(
    (value: WorkspaceContextValue) => {
      const task = value.workspace.tasks.find((entry) => entry.id === taskId)
      const agent = task ? resolveTaskAgent(task, value.workspace.agents) : undefined
      return {
        request: value.request,
        connected: value.connected,
        retryUsesCurrentFiles: value.snapshot?.retryUsesCurrentFiles,
        agent,
      }
    },
    [taskId],
  )
  const { request, connected, retryUsesCurrentFiles, agent } = useWorkspaceSelector(
    select,
    sameWorkspaceFields,
  )
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const harness = (agent ?? {
    provider: 'codex',
    model: '',
    reasoning: '',
    instructions: '',
    permission: 'ask',
    endpoint: '',
  }) as TaskHarness
  const { catalog, loading } = useHarnessCatalog(harness, open && !!agent)
  const retry = (model?: string) => {
    if (busy || !retryUsesCurrentFiles) return
    setBusy(true)
    void request(
      '/api/tasks/retry',
      { id: taskId, turnId: turn.id, ...(model ? { model } : {}) },
      responses.ok,
    )
      .catch((cause: unknown) =>
        toast.notify({
          title: uiText('Could not retry turn'),
          description: cause instanceof Error ? cause.message : String(cause),
          tone: 'error',
        }),
      )
      .finally(() => setBusy(false))
  }
  if (!agent) return null
  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger asChild>
        <MessageAction
          label={
            retryUsesCurrentFiles
              ? uiText('Try again')
              : uiText('Update the computer to retry using the current files.')
          }
          className="size-6 text-muted-foreground hover:text-foreground"
          disabled={!connected || busy || !retryUsesCurrentFiles}
        >
          <RotateCcw size={13} />
        </MessageAction>
      </DropdownMenu.Trigger>
      <MenuContent
        align="start"
        className="max-h-[min(20rem,var(--available-height))] min-w-56 overflow-y-auto overscroll-contain"
      >
        <MenuItem onSelect={() => retry()}>
          {agent.model
            ? uiText('Try again with {value0}', { value0: agent.model })
            : uiText('Try again')}
        </MenuItem>
        <MenuSeparator />
        <MenuLabel>
          {uiText('Try with another {value0} model', { value0: agent.provider })}
        </MenuLabel>
        {loading && (
          <p className="px-2.5 py-1.5 text-xs text-muted-foreground">{uiText('Loading models…')}</p>
        )}
        {catalog?.models
          .filter((model) => !model.hidden && model.id !== agent.model)
          .map((model) => (
            <MenuItem key={model.id} onSelect={() => retry(model.id)}>
              {model.name || model.id}
            </MenuItem>
          ))}
      </MenuContent>
    </DropdownMenu.Root>
  )
}
