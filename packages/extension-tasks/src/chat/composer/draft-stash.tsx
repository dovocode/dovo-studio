import { useInterfaceText } from '@dovo/studio-core/interface-language'
import { createDraftStash, randomUUID, restoreStashedText, type StashedDraft } from '@dovo/protocol'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogFooter,
  IconButton,
} from '@dovo/studio-ui'
import { Archive, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

const stash = createDraftStash({
  getAllKeys: async () => Object.keys(localStorage),
  getItem: async (key) => localStorage.getItem(key),
  setItem: async (key, value) => localStorage.setItem(key, value),
  removeItem: async (key) => localStorage.removeItem(key),
})

export async function stashDraftText(scope: string, text: string): Promise<void> {
  if (!scope || !text.trim()) return
  await stash.save(scope, { id: randomUUID(), text, createdAt: Date.now() })
}

export function DraftStash(props: {
  scope?: string
  getText: () => string
  onChange: (text: string) => void
  focus: () => void
  hasAttachments: boolean
  disabled?: boolean
  showLabel?: boolean
}) {
  const uiText = useInterfaceText()

  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState<StashedDraft[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const latest = useRef(props)
  latest.current = props
  const restoreFocus = useRef(false)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const load = useCallback(async (scopeOverride?: string) => {
    const scope = scopeOverride ?? latest.current.scope
    if (!scope) {
      setEntries([])
      return
    }
    setError('')
    setBusy(true)
    try {
      const rows = await stash.list(scope)
      if (active.current && latest.current.scope === scope) setEntries(rows)
    } catch {
      if (active.current && latest.current.scope === scope)
        setError('Could not read stashed drafts. Your saved data was kept.')
    } finally {
      if (active.current) setBusy(false)
    }
  }, [])
  useEffect(() => {
    void load(props.scope)
  }, [props.scope, load])
  const save = async () => {
    if (!props.scope || busy || props.disabled) return
    const text = props.getText()
    if (!text.trim()) return
    setBusy(true)
    setError('')
    try {
      await stash.save(props.scope, { id: randomUUID(), text, createdAt: Date.now() })
      if (!active.current) return
      const current = latest.current
      if (!current.disabled && current.getText() === text) current.onChange('')
      const rows = await stash.list(props.scope)
      if (active.current) setEntries(rows)
    } catch (cause) {
      if (active.current)
        setError(cause instanceof Error ? cause.message : 'Could not stash this draft.')
    } finally {
      if (active.current) setBusy(false)
    }
  }
  const remove = async (id: string) => {
    if (!props.scope || busy) return
    setBusy(true)
    setError('')
    try {
      await stash.remove(props.scope, id)
      const rows = await stash.list(props.scope)
      if (active.current) setEntries(rows)
    } catch {
      if (active.current) setError('Could not delete the saved draft.')
    } finally {
      if (active.current) setBusy(false)
    }
  }
  const applyRestore = async (entry: StashedDraft, mode: 'append' | 'replace' | 'pop') => {
    const current = latest.current
    if (current.disabled || busy) return
    try {
      const nextText =
        mode === 'replace' ? entry.text : restoreStashedText(current.getText(), entry.text)
      current.onChange(nextText)
      if (mode === 'pop' && current.scope) {
        await stash.remove(current.scope, entry.id)
        const rows = await stash.list(current.scope)
        if (active.current) setEntries(rows)
      }
      restoreFocus.current = true
      setOpen(false)
    } catch {
      setError('Could not restore the draft. The saved copy was kept.')
    }
  }
  const count = entries.length
  return (
    <>
      <IconButton
        label={count > 0 ? `Stashed drafts (${count})` : 'Stashed drafts'}
        type="button"
        className={
          props.showLabel
            ? 'h-10 w-full justify-start gap-2 px-3 text-sm font-normal'
            : 'relative size-7'
        }
        disabled={props.disabled || !props.scope}
        onClick={() => {
          setOpen(true)
          void load()
        }}
      >
        <Archive className="size-3.5" />
        {props.showLabel && 'Stashed drafts'}
        {count > 0 && (
          <span
            data-draft-stash-count={count}
            className={
              props.showLabel
                ? 'ml-auto rounded-full bg-primary/15 px-1.5 py-0.5 text-micro font-medium tabular-nums text-primary'
                : 'pointer-events-none absolute -top-1 -right-1 flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-micro font-semibold leading-4 tabular-nums text-primary-foreground'
            }
          >
            {count > 9 ? '9+' : count}
          </span>
        )}
      </IconButton>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        onOpenChangeComplete={(visible) => {
          if (!visible && restoreFocus.current) {
            restoreFocus.current = false
            latest.current.focus()
          }
        }}
      >
        <DialogContent className="flex max-w-lg flex-col overflow-hidden">
          <DialogTitle>Stashed drafts</DialogTitle>
          <DialogDescription>
            Text saved on this device for this thread. Append keeps your current draft, Replace
            swaps it, and Pop restores and deletes the stashed copy.
          </DialogDescription>
          {props.hasAttachments && (
            <p className="text-xs text-muted-foreground">
              Stashing and restoring only changes message text. Attached files stay in the composer.
            </p>
          )}
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
            {!busy && !entries.length && (
              <p className="text-sm text-muted-foreground">No stashed drafts yet.</p>
            )}
            {entries.map((entry) => (
              <div key={entry.id} className="space-y-2 rounded-lg border p-3">
                <div className="min-w-0">
                  <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm">
                    {entry.text}
                  </p>
                  <time className="text-xs text-muted-foreground">
                    {new Date(entry.createdAt).toLocaleString()}
                  </time>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                    disabled={busy || props.disabled}
                    onClick={() => void applyRestore(entry, 'append')}
                  >
                    {uiText('Append')}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-xs"
                    disabled={busy || props.disabled}
                    onClick={() => void applyRestore(entry, 'replace')}
                  >
                    {uiText('Replace')}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2 text-xs"
                    disabled={busy || props.disabled}
                    onClick={() => void applyRestore(entry, 'pop')}
                  >
                    Pop
                  </Button>
                  <IconButton
                    label="Delete stashed draft"
                    type="button"
                    className="ml-auto size-7"
                    disabled={busy}
                    onClick={() => void remove(entry.id)}
                  >
                    <Trash2 className="size-3.5" />
                  </IconButton>
                </div>
              </div>
            ))}
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {!props.getText().trim() && (
            <p className="text-xs text-muted-foreground">
              Write a message in the composer to stash it here.
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {uiText('Close')}
            </Button>
            <Button
              disabled={busy || props.disabled || !props.getText().trim()}
              onClick={() => void save()}
            >
              Stash current text
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
