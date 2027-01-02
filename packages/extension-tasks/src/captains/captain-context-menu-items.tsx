import { useMemo } from 'react'
import { isCaptain } from '@dovo/protocol'
import type { Task } from '@dovo/studio-core'
import { directorThreadLink } from '@dovo/studio-core/directors'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { ContextMenu, DropdownMenu } from '@dovo/studio-ui'
import { ChevronRight, Compass, Eye, EyeOff } from 'lucide-react'
import type { TaskOwner, TaskSource } from '../list/task-collection'
import { taskActionClient, useTaskActionStore } from '../list/task-row-actions'
import { useFleetSources } from '../bots/orchestrator/use-orchestrator'
import {
  canonicalRuntimeIdForSource,
  captainAttachSupported,
  updateCaptainCrew,
} from './captain-actions'
import { MoveToDirectorMenu } from '../directors/move-to-director'
import { useToggleCaptainMode } from './use-toggle-captain-mode'

/** Menu actions to start or stop directing, move a thread to a Director, or only watch it there. */
export function CaptainContextMenuItems({
  task,
  owner,
  dropdown,
  itemClass,
  menuClass,
  disabled,
  run,
  onError,
}: {
  task: Task
  owner: Pick<TaskOwner, 'runtimeId' | 'name' | 'online' | 'runtimeIdentity' | 'captainsSupported'>
  dropdown: boolean
  itemClass: string
  menuClass: string
  disabled: boolean
  run: (action: () => Promise<void>) => void
  onError?: (message: string) => void
}) {
  const uiText = useInterfaceText()
  const store = useTaskActionStore()
  const { sources } = useFleetSources()
  const Menu = dropdown ? DropdownMenu : ContextMenu

  const ownerClient = useMemo(
    () =>
      taskActionClient(store, {
        runtimeId: owner.runtimeId,
        name: owner.name,
        online: owner.online,
      }),
    [store, owner.runtimeId, owner.name, owner.online],
  )
  const { busy: toggling, toggle } = useToggleCaptainMode(task, ownerClient, onError)

  const ownerSource = useMemo(
    () => sources.find((entry) => entry.runtimeId === owner.runtimeId),
    [sources, owner.runtimeId],
  )
  const targetRef = useMemo(
    () => ({
      runtimeId: ownerSource
        ? canonicalRuntimeIdForSource(ownerSource)
        : (owner.runtimeIdentity ?? owner.runtimeId ?? 'local'),
      threadId: task.id,
    }),
    [ownerSource, owner.runtimeIdentity, owner.runtimeId, task.id],
  )

  const watchTargets = useMemo(() => {
    if (task.bot || task.replica || task.archivedAt) return []
    const items: Array<{
      key: string
      captain: Task
      source: TaskSource
      attached: boolean
    }> = []
    for (const source of sources) {
      if (!source.online || !captainAttachSupported(source.snapshot)) continue
      const sourceRuntimeId = canonicalRuntimeIdForSource(source)
      for (const candidate of source.workspace?.tasks ?? []) {
        if (!isCaptain(candidate) || candidate.archivedAt || candidate.replica) continue
        if (sourceRuntimeId === targetRef.runtimeId && candidate.id === task.id) continue
        const link = directorThreadLink(
          { runtimeId: sourceRuntimeId, task: candidate },
          { runtimeId: targetRef.runtimeId, task },
        )
        // This Director runs the thread. Stop watching would give it back without saying so.
        if (link === 'managed') continue
        items.push({
          key: `${sourceRuntimeId}:${candidate.id}`,
          captain: candidate,
          source,
          attached: link === 'watch',
        })
      }
    }
    return items
  }, [sources, task, targetRef])

  if (task.bot || task.replica) return null
  const showToggle =
    Boolean(owner.captainsSupported || ownerSource?.snapshot?.captainsSupported) &&
    !task.archivedAt &&
    (!task.directorClaim || isCaptain(task))
  const canMove = ownerSource && !task.archivedAt && !isCaptain(task) && !task.delegation

  return (
    <>
      {showToggle && (
        <Menu.Item
          className={itemClass}
          disabled={disabled || toggling}
          onSelect={() => void toggle()}
        >
          <Compass />
          {isCaptain(task) ? uiText('Stop being a Director') : uiText('Promote to Director')}
        </Menu.Item>
      )}
      {canMove && (
        <MoveToDirectorMenu
          read={() => ({ entries: [{ task, source: ownerSource }], sources })}
          dropdown={dropdown}
          itemClass={itemClass}
          menuClass={menuClass}
          disabled={disabled}
        />
      )}
      {watchTargets.length > 0 && (
        <Menu.Sub>
          <Menu.SubTrigger className={itemClass} disabled={disabled}>
            <Eye />
            {uiText('Watch in Director')}
            <ChevronRight className="ml-auto" />
          </Menu.SubTrigger>
          <Menu.SubContent className={menuClass} collisionPadding={8}>
            {watchTargets.map((target) => (
              <Menu.Item
                key={target.key}
                className={itemClass}
                disabled={disabled}
                onSelect={() =>
                  run(async () => {
                    const client = taskActionClient(store, target.source)
                    await updateCaptainCrew(client, {
                      taskId: target.captain.id,
                      expectedRevision: target.captain.captain?.revision,
                      action: target.attached ? 'remove' : 'attach',
                      ref: targetRef,
                    })
                  })
                }
              >
                {target.attached ? <EyeOff /> : <Eye />}
                {target.attached
                  ? uiText('Stop watching in {value0}', { value0: target.captain.title })
                  : uiText('Watch in {value0}', { value0: target.captain.title })}
              </Menu.Item>
            ))}
          </Menu.SubContent>
        </Menu.Sub>
      )}
    </>
  )
}
