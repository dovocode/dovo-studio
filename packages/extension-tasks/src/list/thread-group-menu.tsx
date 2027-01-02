import { useRef, useState } from 'react'
import { AlarmClock, Check, ChevronRight, MoreHorizontal, Pin, PinOff } from 'lucide-react'
import { taskSnoozeMenuChoices } from '@dovo/protocol'
import { useAppPreferences, useToast } from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { DropdownMenu, IconButton } from '@dovo/studio-ui'
import { isSnoozed } from './task-priority'
import type { TaskEntry, TaskSource } from './task-collection'
import {
  groupActionSummary,
  planGroupAction,
  undoGroupChange,
  type GroupAction,
} from './group-actions'
import { MoveToDirectorMenu } from '../directors/move-to-director'
import { taskActionClient, useTaskActionStore } from './task-row-actions'

const menuClass =
  'studio-menu-surface z-50 max-h-[var(--available-height)] min-w-48 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1'
const itemClass =
  'flex cursor-default items-center gap-2 rounded-lg px-2.5 py-2 text-xs outline-none data-[highlighted]:bg-accent/65 data-[disabled]:pointer-events-none data-[disabled]:opacity-40 [&>svg]:size-3.5'

/** Pin, settle or snooze every thread of one group, with Undo. */
export function ThreadGroupMenu({
  name,
  entries,
  sources,
  onError,
}: {
  name: string
  entries: readonly TaskEntry[]
  sources: readonly TaskSource[]
  onError: (message: string) => void
}) {
  const uiText = useInterfaceText()
  const toast = useToast()
  const store = useTaskActionStore()
  const { taskSnoozeMinutes, taskSnoozeSchedule } = useAppPreferences()
  const [busy, setBusy] = useState(false)
  // Undo runs after later renders, so it needs the threads as they are then.
  const latest = useRef(sources)
  latest.current = sources
  const live = ({ task, source }: TaskEntry) => {
    const owner = latest.current.find((item) => item.runtimeId === source.runtimeId)
    const current = owner?.workspace.tasks.find((item) => item.id === task.id)
    return owner && current ? { owner, current } : undefined
  }

  const undo = async (
    done: readonly TaskEntry[],
    written: ReturnType<typeof planGroupAction>['changes'],
  ) => {
    const failures = await Promise.all(
      done.map(async (entry) => {
        const target = live(entry)
        const restore = target && undoGroupChange(entry.task, written, target.current)
        if (!target || !restore) return entry.task.title
        return taskActionClient(store, target.owner)
          .patch(target.current, restore)
          .then(
            () => null,
            () => entry.task.title,
          )
      }),
    )
    const kept = failures.filter((title) => title !== null)
    if (kept.length)
      onError(
        uiText('Undo skipped threads that changed later: {value0}', { value0: kept.join(', ') }),
      )
  }
  const run = async (action: GroupAction) => {
    const plan = planGroupAction(entries, action)
    setBusy(true)
    onError('')
    const results = await Promise.all(
      plan.targets.map((entry) =>
        taskActionClient(store, entry.source)
          .patch(entry.task, plan.changes)
          .then(
            () => entry,
            () => null,
          ),
      ),
    )
    setBusy(false)
    const done = results.filter((entry) => entry !== null)
    const summary = groupActionSummary(
      action,
      done.length,
      plan.skipped + plan.targets.length - done.length,
    )
    toast.notify({
      title: uiText(summary.title),
      description: summary.description && uiText(summary.description),
      durationMs: 8000,
      ...(done.length && {
        action: { label: uiText('Undo'), onClick: () => undo(done, plan.changes) },
      }),
    })
  }
  const allPinned = entries.every(({ task }) => task.pinned)
  const anySnoozed = entries.some(({ task }) => isSnoozed(task, Date.now()))
  const settleable = planGroupAction(entries, { kind: 'settle' }).targets.length > 0
  return (
    // Portaled menu events still bubble to the summary, which would toggle the group.
    <span className="flex shrink-0" onClick={(event) => event.stopPropagation()}>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <IconButton
            label={uiText('Actions for group {value0}', { value0: name })}
            className="size-5"
            disabled={busy}
          >
            <MoreHorizontal size={13} />
          </IconButton>
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" className={menuClass} collisionPadding={8}>
          <DropdownMenu.Item
            className={itemClass}
            onSelect={() => void run({ kind: allPinned ? 'unpin' : 'pin' })}
          >
            {allPinned ? <PinOff /> : <Pin />}
            {allPinned ? uiText('Unpin all') : uiText('Pin all')}
          </DropdownMenu.Item>
          <DropdownMenu.Item
            className={itemClass}
            disabled={!settleable}
            onSelect={() => void run({ kind: 'settle' })}
          >
            <Check />
            {uiText('Settle all')}
          </DropdownMenu.Item>
          <DropdownMenu.Sub>
            <DropdownMenu.SubTrigger className={itemClass}>
              <AlarmClock />
              {uiText('Snooze group')}
              <ChevronRight className="ml-auto" />
            </DropdownMenu.SubTrigger>
            <DropdownMenu.SubContent className={menuClass} collisionPadding={8}>
              {taskSnoozeMenuChoices(taskSnoozeMinutes, taskSnoozeSchedule).map((choice) => (
                <DropdownMenu.Item
                  key={choice.id}
                  className={itemClass}
                  onSelect={() => void run({ kind: 'snooze', until: choice.until() })}
                >
                  {uiText(choice.label)}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.SubContent>
          </DropdownMenu.Sub>
          {anySnoozed && (
            <DropdownMenu.Item
              className={itemClass}
              onSelect={() => void run({ kind: 'unsnooze' })}
            >
              <AlarmClock />
              {uiText('Unsnooze group')}
            </DropdownMenu.Item>
          )}
          <MoveToDirectorMenu
            dropdown
            label={uiText('Move group to Director')}
            read={() => ({ entries, sources })}
            itemClass={itemClass}
            menuClass={menuClass}
          />
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </span>
  )
}
