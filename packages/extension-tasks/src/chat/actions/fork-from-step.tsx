import { useCallback, useState } from 'react'
import { History } from 'lucide-react'
import { forkFileDescription } from '@dovo/protocol'
import {
  sameWorkspaceFields,
  useConfirmation,
  useStudioHost,
  useWorkspaceSelector,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { DropdownMenu, MenuContent, MenuItem, MessageAction } from '@dovo/studio-ui'
import { forkAtTurn, stepForkPoints } from './fork-at-turn'

/** Go back from one tool call: start again before its turn, or continue from its end. */
export function ForkFromStep({
  taskId,
  turnId,
  step,
}: {
  taskId: string
  turnId: string
  step: string
}) {
  const uiText = useInterfaceText()
  const select = useCallback(
    (value: WorkspaceContextValue) => {
      const task = value.workspace?.tasks?.find((entry) => entry.id === taskId)
      const { before, after } = stepForkPoints(task, turnId)
      return {
        request: value.request,
        connected: value.connected,
        execution: task?.execution,
        projectKind: value.workspace?.repositories?.find((repo) => repo.id === task?.repositoryId)
          ?.kind,
        beforeId: before?.id,
        beforeFiles: before?.checkpoint?.after,
        afterId: after?.id,
        afterFiles: after?.checkpoint?.after,
      }
    },
    [taskId, turnId],
  )
  const state = useWorkspaceSelector(select, sameWorkspaceFields)
  const confirm = useConfirmation()
  const host = useStudioHost()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const points = [
    {
      id: state.beforeId,
      files: state.beforeFiles,
      label: uiText('Fork before this turn'),
      description: uiText(
        'The new thread ends before the message that led to this step, so you can try another way.',
      ),
    },
    {
      id: state.afterId,
      files: state.afterFiles,
      label: uiText('Fork after this turn'),
      description: uiText('The new thread includes this step and the rest of its turn.'),
    },
  ].filter((point) => !!point.id)
  if (!points.length || !state.execution) return null

  const fork = async (point: (typeof points)[number]) => {
    if (!point.id || !state.execution) return
    setBusy(true)
    setError('')
    try {
      await forkAtTurn({ request: state.request, confirm, host }, taskId, point.id, {
        title: `${point.label}?`,
        description: [
          point.description,
          point.files ? '' : uiText('That turn has no saved file snapshot.'),
          forkFileDescription(state.execution, state.projectKind, point.files),
        ]
          .filter(Boolean)
          .join(' '),
        details: uiText('Selected step: {step}', { step }),
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <MessageAction
            label={uiText('Go back to this step')}
            className="size-6 text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover/step:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100"
            disabled={!state.connected || busy}
          >
            <History size={13} />
          </MessageAction>
        </DropdownMenu.Trigger>
        <MenuContent align="end">
          {points.map((point) => (
            <MenuItem key={point.id} onSelect={() => void fork(point)}>
              {point.label}
            </MenuItem>
          ))}
        </MenuContent>
      </DropdownMenu.Root>
      {error && (
        <span role="alert" className="text-micro text-destructive">
          {error}
        </span>
      )}
    </>
  )
}
