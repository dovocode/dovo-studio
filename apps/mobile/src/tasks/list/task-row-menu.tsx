import { useRef } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  directorWorkerClaim,
  isDirector,
  isSnoozed,
  latestCompletedTaskTurn,
  type Task,
} from '@dovo/protocol'
import { Action } from '../../ui/controls/action'
import { Sheet, type SheetHandle } from '../../ui/layout/sheet'
import { useCopyThreadStudioId } from '../detail/copy-thread-studio-id'
import { chooseSnoozeDuration, type TaskLifecycle } from '../detail/use-task-lifecycle'

export function TaskRowMenu({
  task,
  runtimeIdentity,
  actions,
  selected,
  onSelect,
  onOpen,
  onDetails,
  onMoveToDirector,
  moveToDirectorLabel,
  onClose,
}: {
  task: Task
  runtimeIdentity?: string
  actions: TaskLifecycle
  selected: boolean
  onSelect?: () => void
  onOpen?: () => void
  onDetails: () => void
  onMoveToDirector?: () => void
  moveToDirectorLabel?: string
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const ref = useRef<SheetHandle>(null)
  const copyStudioId = useCopyThreadStudioId(task, runtimeIdentity)
  const unavailable = !actions.enabled || actions.busy
  const running = task.status === 'running'
  const snoozed = isSnoozed(task, Date.now())
  const dismiss = (action: () => void) => ref.current?.dismiss(action)
  return (
    <Sheet ref={ref} title={task.title} onClose={onClose} presentation="dialog">
      {onSelect && (
        <Action
          secondary
          label={selected ? uiText('Deselect task') : uiText('Select')}
          onPress={() => dismiss(onSelect)}
        />
      )}
      {onOpen && !actions.onCurrentRuntime && (
        <Action secondary label={uiText('Open thread')} onPress={() => dismiss(onOpen)} />
      )}
      <Action secondary label={uiText('Thread details')} onPress={() => dismiss(onDetails)} />
      {copyStudioId && (
        <Action
          secondary
          label={copyStudioId.label}
          onPress={() => dismiss(copyStudioId.onPress)}
        />
      )}
      {!task.archived && latestCompletedTaskTurn(task) && (
        <Action
          secondary
          label={actions.unread ? uiText('Mark as read') : uiText('Mark as unread')}
          disabled={!actions.readStateEnabled || actions.busy}
          onPress={() => dismiss(actions.toggleRead)}
        />
      )}
      {actions.onCurrentRuntime && (
        <>
          <Action
            secondary
            label={
              task.bot
                ? task.pinned
                  ? uiText('Unpin Bot')
                  : uiText('Pin Bot')
                : task.pinned
                  ? uiText('Unpin thread')
                  : uiText('Pin thread')
            }
            disabled={unavailable}
            onPress={() => dismiss(actions.togglePinned)}
          />
          {!task.bot &&
            !task.archivedAt &&
            actions.directorsSupported &&
            (isDirector(task) || !directorWorkerClaim(task)) && (
              <Action
                secondary
                label={
                  isDirector(task) ? uiText('Stop being a Director') : uiText('Promote to Director')
                }
                disabled={unavailable}
                onPress={() => dismiss(actions.toggleCaptain)}
              />
            )}
          {onMoveToDirector && !task.bot && !task.archivedAt && !isDirector(task) && (
            <Action
              secondary
              label={moveToDirectorLabel ?? uiText('Move to Director')}
              disabled={actions.busy}
              onPress={() => dismiss(onMoveToDirector)}
            />
          )}
          {!task.bot && !task.archivedAt && (
            <Action
              secondary
              label={task.archived ? uiText('Reopen thread') : uiText('Settle thread')}
              disabled={unavailable || running}
              onPress={() => dismiss(actions.toggleSettled)}
            />
          )}
          {!task.bot && !task.archived && !task.archivedAt && (
            <Action
              secondary
              label={snoozed ? uiText('Unsnooze') : uiText('Snooze')}
              disabled={unavailable}
              onPress={() =>
                dismiss(() => {
                  if (snoozed) actions.snooze(null)
                  else
                    chooseSnoozeDuration(uiText('Snooze thread'), (until) => actions.snooze(until))
                })
              }
            />
          )}
        </>
      )}
      {!task.bot && (actions.onCurrentRuntime || !!task.archivedAt) && (
        <>
          <Action
            secondary
            label={task.archivedAt ? uiText('Restore thread') : uiText('Archive thread')}
            disabled={
              unavailable ||
              running ||
              (!!task.archivedAt && task.machineHandoff?.state === 'moved')
            }
            onPress={() => dismiss(actions.toggleArchived)}
          />
          <Action
            secondary
            destructive
            label={uiText('Delete thread…')}
            disabled={unavailable || running || task.machineHandoff?.state === 'preparing'}
            onPress={() => dismiss(actions.deleteThread)}
          />
        </>
      )}
    </Sheet>
  )
}
