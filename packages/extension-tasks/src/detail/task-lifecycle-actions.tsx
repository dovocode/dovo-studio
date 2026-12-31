import { taskSnoozeMenuChoices } from '@dovo/protocol'
import { AlarmClock, Check, Undo2 } from 'lucide-react'
import { useAppPreferences, updateTask, type Task } from '@dovo/studio-core'
import { Button, DropdownMenu } from '@dovo/studio-ui'
import { useRef, useState } from 'react'
import { taskActionClient, useTaskActionStore, type TaskRowChanges } from '../list/task-row-actions'
import type { TaskSource } from '../list/task-collection'
import { isSnoozed } from '../list/task-priority'
export function TaskLifecycleActions({
  task,
  owner,
}: {
  task: Task
  owner?: Pick<TaskSource, 'runtimeId' | 'name' | 'online'>
}) {
  const { taskSnoozeMinutes, taskSnoozeSchedule } = useAppPreferences()
  const store = useTaskActionStore()
  const pendingRef = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const change = async (updates: TaskRowChanges) => {
    if (pendingRef.current) return
    pendingRef.current = true
    setPending(true)
    setError('')
    try {
      if (owner) await taskActionClient(store, owner).patch(task, updates)
      else store.setWorkspace((w) => updateTask(w, task.id, (t) => ({ ...t, ...updates })))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }
  const snooze = (until: string | null) => void change({ snoozedUntil: until })
  if (task.bot) return null
  return (
    <>
      {!task.archived && (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-6"
              disabled={pending}
              aria-label="Snooze thread"
              title="Snooze thread"
            >
              <AlarmClock className="size-3.5" />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content
            sideOffset={4}
            className="studio-menu-surface z-50 max-h-[var(--available-height)] min-w-40 overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-1 text-popover-foreground"
          >
            {taskSnoozeMenuChoices(taskSnoozeMinutes, taskSnoozeSchedule).map(
              ({ id, until, label }) => (
                <DropdownMenu.Item
                  key={id}
                  className="rounded-sm px-2 py-1.5 text-xs outline-none transition-colors duration-150 data-[highlighted]:bg-accent/55 motion-reduce:transition-none"
                  onSelect={() => snooze(until())}
                >
                  {label}
                </DropdownMenu.Item>
              ),
            )}
            {isSnoozed(task, Date.now()) && (
              <DropdownMenu.Item
                className="rounded-sm px-2 py-1.5 text-xs outline-none transition-colors duration-150 data-[highlighted]:bg-accent/55 motion-reduce:transition-none"
                onSelect={() => snooze(null)}
              >
                Unsnooze
              </DropdownMenu.Item>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-6 p-0"
        title={task.archived ? 'Reopen thread' : 'Settle thread'}
        aria-label={task.archived ? 'Reopen thread' : 'Settle thread'}
        disabled={pending || task.status === 'running'}
        onClick={() => void change({ archived: !task.archived, snoozedUntil: null })}
      >
        {task.archived ? <Undo2 className="size-3.5" /> : <Check className="size-3.5" />}
      </Button>
      {error && (
        <span
          role="alert"
          className="studio-menu-surface absolute right-0 top-full z-10 max-h-[40dvh] w-56 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-[var(--radius-overlay)] border border-border-hairline bg-[var(--studio-floating-fill)] p-2 text-xs text-destructive"
        >
          {error}
        </span>
      )}
    </>
  )
}
