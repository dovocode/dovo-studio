import { useState, useSyncExternalStore } from 'react'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  FormField,
  Input,
} from '@dovo/studio-ui'
import { taskSources } from '../list/task-collection'
import { taskActionClient } from '../list/task-row-actions'
import { useWorkspaceLiveRef } from '../workspace-selector'
import { createHostSlot, createSurfaceState, useSingleHost } from './single-host'

export type RenameTarget = {
  runtimeId: string | null
  taskId: string
  title: string
  /** Project and computer, so the person sees which thread this is. */
  context: string
}

/**
 * The open rename lives outside the list. A row unmounts when its thread changes section, for
 * example when a turn starts, and must not take a half-typed title with it.
 */
const rename = createSurfaceState<RenameTarget>()
const slot = createHostSlot()
export const openThreadRename = rename.open

export function ThreadRenameHost() {
  const hosting = useSingleHost(slot)
  const target = useSyncExternalStore(rename.subscribe, rename.current)
  return target && hosting ? (
    <RenameDialog key={JSON.stringify([target.runtimeId, target.taskId])} target={target} />
  ) : null
}

function RenameDialog({ target }: { target: RenameTarget }) {
  const uiText = useInterfaceText()
  const store = useWorkspaceLiveRef()
  const [title, setTitle] = useState(target.title)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const dirty = title !== target.title
  const save = async () => {
    const next = title.trim()
    if (!next || saving) return
    setSaving(true)
    setError('')
    try {
      const source = taskSources(store.current).find((item) => item.runtimeId === target.runtimeId)
      const task = source?.workspace.tasks.find((item) => item.id === target.taskId)
      if (!source || !task) throw new Error(uiText('This thread is no longer available.'))
      // Compare with the title of now, because a turn can change it while the person types.
      await taskActionClient(store.current, source).patch(task, { title: next })
      rename.close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      setSaving(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (open) return
        // A click elsewhere, or an agent browser that takes focus, must not drop the text.
        if (saving || (dirty && ['outside-press', 'focus-out'].includes(details.reason)))
          return details.cancel()
        rename.close()
      }}
    >
      <DialogContent className="flex max-h-[85dvh] max-w-md flex-col overflow-hidden">
        <DialogTitle className="shrink-0">{uiText('Rename thread')}</DialogTitle>
        <DialogDescription className="shrink-0">{target.context}</DialogDescription>
        <form
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain py-1">
            <FormField label={uiText('Title')}>
              <Input
                autoFocus
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                disabled={saving}
              />
            </FormField>
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
          <div className="flex shrink-0 justify-end gap-2">
            <Button type="button" variant="ghost" disabled={saving} onClick={rename.close}>
              {uiText('Cancel')}
            </Button>
            <Button type="submit" disabled={saving || !title.trim()}>
              {saving ? uiText('Saving…') : uiText('Save title')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
