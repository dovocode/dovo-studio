import { useLayoutEffect, useRef, useState } from 'react'
import { MessageSquarePlus } from 'lucide-react'
import {
  conversationPageSchema,
  createRuntimeClient,
  threadContextSnapshot,
  type Task,
} from '@dovo/protocol'
import type { WorkspaceContextValue } from '@dovo/studio-core'
import { useSelectedWorkspace } from '../../workspace-selector'
import {
  SearchField,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@dovo/studio-ui'

const selectPickerConnection = (store: WorkspaceContextValue) => ({
  connection: store.connection,
  connected: store.connected,
})

const selectPickerTasks = (store: WorkspaceContextValue) => store.workspace.tasks

function ThreadContextTaskList({
  taskId,
  query,
  disabled,
  onSelect,
}: {
  taskId: string
  query: string
  disabled: boolean
  onSelect: (task: Task) => void
}) {
  const tasks = useSelectedWorkspace(selectPickerTasks)
  const lowered = query.toLowerCase()
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {tasks
        .filter(
          (task) =>
            task.id !== taskId && !task.example && task.title.toLowerCase().includes(lowered),
        )
        .map((task) => (
          <Button
            key={task.id}
            type="button"
            variant="ghost"
            className="w-full justify-start"
            disabled={disabled}
            onClick={() => onSelect(task)}
          >
            {task.title || 'Untitled thread'}
          </Button>
        ))}
    </div>
  )
}

export function ThreadContextPicker({
  taskId,
  disabled,
  attachmentBusy = false,
  upload,
  showLabel = false,
}: {
  taskId: string
  disabled: boolean
  attachmentBusy?: boolean
  upload: (files: File[], signal: AbortSignal) => Promise<void>
  showLabel?: boolean
}) {
  const { connection, connected } = useSelectedWorkspace(selectPickerConnection)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const operation = useRef<AbortController | null>(null)
  useLayoutEffect(
    () => () => {
      operation.current?.abort()
    },
    [connection, taskId, disabled],
  )
  const attach = async (source: Task) => {
    if (!connection || !connected || operation.current) return
    const controller = new AbortController()
    operation.current = controller
    setBusy(true)
    setError('')
    try {
      const client = createRuntimeClient(connection)
      const snapshot = await threadContextSnapshot(
        source,
        (before, signal) =>
          client.request('/api/tasks/history', { id: source.id, before }, conversationPageSchema, {
            method: 'POST',
            signal,
          }),
        controller.signal,
      )
      if (controller.signal.aborted) return
      await upload(
        [new File([snapshot.text], snapshot.name, { type: 'text/markdown' })],
        controller.signal,
      )
      if (!controller.signal.aborted) setOpen(false)
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (operation.current === controller) {
        operation.current = null
        setBusy(false)
      }
    }
  }
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size={showLabel ? 'default' : 'icon'}
        className={
          showLabel ? 'h-10 w-full justify-start gap-2 px-3 text-sm font-normal' : 'size-7'
        }
        aria-label="Attach thread context"
        disabled={disabled || attachmentBusy || !connected}
        onClick={() => {
          setError('')
          setOpen(true)
        }}
      >
        <MessageSquarePlus className="size-3.5" />
        {showLabel && 'Attach thread context'}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) operation.current?.abort()
          setOpen(next)
        }}
      >
        <DialogContent className="flex max-h-[85dvh] max-w-lg flex-col overflow-hidden">
          <DialogTitle className="shrink-0">Attach thread context</DialogTitle>
          <DialogDescription className="shrink-0">
            Attach a snapshot from this computer, up to 5 MB. Review it before sending; existing
            attachments are listed by name only.
          </DialogDescription>
          <SearchField
            aria-label="Search threads"
            placeholder="Search threads…"
            value={query}
            onValueChange={setQuery}
            className="w-full shrink-0"
          />
          {error && (
            <p role="alert" className="shrink-0 text-sm text-destructive">
              {error}
            </p>
          )}
          {open && (
            <ThreadContextTaskList
              taskId={taskId}
              query={query}
              disabled={busy || disabled || attachmentBusy || !connected}
              onSelect={(task) => void attach(task)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
