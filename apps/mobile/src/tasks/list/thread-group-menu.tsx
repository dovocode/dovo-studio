import { useRef } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { RuntimeTask } from '@dovo/protocol'
import { Action } from '../../ui/controls/action'
import { Sheet, type SheetHandle } from '../../ui/layout/sheet'
import { chooseSnoozeDuration } from '../detail/use-task-lifecycle'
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
  const { busy, runGroup } = useTaskListUndo()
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
    </Sheet>
  )
}
