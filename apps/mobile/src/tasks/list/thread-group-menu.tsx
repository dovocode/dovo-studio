import { useMemo, useRef, useState } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { directorWorkerClaim, isDirector, type RuntimeTask } from '@dovo/protocol'
import { useRuntime } from '../../runtime/connection/provider'
import { Action } from '../../ui/controls/action'
import { Sheet, type SheetHandle } from '../../ui/layout/sheet'
import { chooseSnoozeDuration } from '../detail/use-task-lifecycle'
import { listActiveDirectors } from '../directors/director-api'
import { MoveToDirectorSheet, type MoveToDirectorTarget } from '../directors/move-to-director-sheet'
import { threadGroupMenu, type ThreadGroupAction } from '../../workspace/thread-group-actions'
import { useTaskListUndo } from './task-list-undo'

export function ThreadGroupMenu({
  name,
  members,
  onClose,
}: {
  name: string
  members: readonly RuntimeTask[]
  onClose: () => void
}) {
  const uiText = useInterfaceText()
  const ref = useRef<SheetHandle>(null)
  const runtime = useRuntime()
  const { busy, runGroup, showCustomUndo } = useTaskListUndo()
  const [movingToDirector, setMovingToDirector] = useState(false)

  const directorTargets = useMemo<MoveToDirectorTarget[]>(
    () =>
      members
        .filter(
          (entry) =>
            !entry.task.bot &&
            !entry.task.archivedAt &&
            !entry.task.replica &&
            !isDirector(entry.task),
        )
        .map((entry) => {
          const overview = runtime.overviews.find((o) => o.profile.id === entry.runtimeId)
          const runtimeId =
            overview?.snapshot?.runtimeId ??
            overview?.profile.connection.runtimeId ??
            entry.runtimeId
          return {
            runtimeId,
            profileId: entry.runtimeId,
            threadId: entry.task.id,
            title: entry.task.title,
            alreadyClaimed: Boolean(directorWorkerClaim(entry.task)),
          }
        }),
    [members, runtime.overviews],
  )

  const availableDirectors = useMemo(() => {
    if (!directorTargets.length) return []
    const exclude = new Set<string>()
    for (const target of directorTargets) {
      exclude.add(`${target.runtimeId}:${target.threadId}`)
      if (target.profileId) exclude.add(`${target.profileId}:${target.threadId}`)
    }
    return listActiveDirectors(runtime.overviews, exclude, directorTargets)
  }, [directorTargets, runtime.overviews])

  const label = (action: ThreadGroupAction, value0: number) => {
    switch (action) {
      case 'pin':
        return uiText('Pin all ({value0})', { value0 })
      case 'unpin':
        return uiText('Unpin all ({value0})', { value0 })
      case 'settle':
        return uiText('Settle all ({value0})', { value0 })
      case 'reopen':
        return uiText('Reopen all ({value0})', { value0 })
      case 'snooze':
        return uiText('Snooze group ({value0})', { value0 })
      case 'wake':
        return uiText('Unsnooze group ({value0})', { value0 })
    }
  }
  const run = (action: ThreadGroupAction) =>
    ref.current?.dismiss(() =>
      action === 'snooze'
        ? chooseSnoozeDuration(uiText('Snooze group'), (until) =>
            runGroup(action, name, members, until),
          )
        : runGroup(action, name, members),
    )

  if (movingToDirector) {
    return (
      <MoveToDirectorSheet
        targets={directorTargets}
        onCompleted={(undo) => showCustomUndo(undo)}
        onClose={() => {
          setMovingToDirector(false)
          onClose()
        }}
      />
    )
  }

  return (
    <Sheet ref={ref} title={name} onClose={onClose} presentation="dialog">
      {threadGroupMenu(members, Date.now()).map(({ action, count }) => (
        <Action
          key={action}
          secondary
          label={label(action, count)}
          disabled={busy || !count}
          onPress={() => run(action)}
        />
      ))}
      {availableDirectors.length > 0 && directorTargets.length > 0 && (
        <Action
          secondary
          label={
            availableDirectors.some((d) => d.takeoverSupported)
              ? uiText('Move to Director ({value0})', { value0: directorTargets.length })
              : uiText('Watch in Director ({value0})', { value0: directorTargets.length })
          }
          disabled={busy}
          onPress={() => setMovingToDirector(true)}
        />
      )}
    </Sheet>
  )
}
