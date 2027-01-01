import { Button, Textarea } from '@dovo/studio-ui'
import { useEffect, useRef, useState } from 'react'
import { errorText } from '../../error-text'

/** A synced backup is optional recovery, never a replacement for a different workspace draft. */
export function ComposerDraftRecovery({
  text,
  current,
  hasCurrentDraft,
  onStash,
  onRestore,
  onAppend,
  onDiscard,
}: {
  text: string
  /** The draft that Restore replaces. Another thread or edit has another object. */
  current: { readonly text: string }
  hasCurrentDraft: boolean
  /** Rejects when the current draft was not stored. Restore then changes nothing. */
  onStash: (text: string) => Promise<void>
  onRestore: (text: string) => void
  onAppend: (text: string) => void
  onDiscard: () => void
}) {
  const [stashing, setStashing] = useState(false)
  const [notice, setNotice] = useState('')
  const active = useRef<typeof current | null>(current)
  useEffect(() => {
    active.current = current
    setNotice('')
    return () => {
      active.current = null
    }
  }, [current, text])
  const restore = async () => {
    if (stashing) return
    setNotice('')
    const replaced = current.text
    if (replaced.trim()) {
      setStashing(true)
      try {
        await onStash(replaced)
      } catch (cause) {
        setNotice(`Nothing was restored, and both drafts are unchanged. ${errorText(cause)}`)
        return
      } finally {
        setStashing(false)
      }
      if (active.current !== current) return
      if (current.text !== replaced) {
        setNotice(
          'You edited your draft while it was being stashed, so nothing was restored. The earlier text is in Stashed drafts.',
        )
        return
      }
    }
    onRestore(text)
  }
  if (!text.trim()) return null
  return (
    <details className="mx-3 border-b border-border-hairline py-1.5 text-xs">
      <summary className="cursor-pointer py-1 font-medium">Saved local draft</summary>
      <p className="py-2 text-muted-foreground">
        This draft differs from the workspace. Restore it to replace your current text (saving the
        current text to Stashed drafts first), append it, or copy what you want to keep.
      </p>
      <Textarea aria-label="Saved local draft" readOnly value={text} className="text-xs" />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-6 px-2 text-micro"
          disabled={stashing}
          onClick={() => void restore()}
        >
          {hasCurrentDraft ? 'Restore (stash current)' : 'Restore draft'}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-6 px-2 text-micro"
          disabled={stashing}
          onClick={() => onAppend(text)}
        >
          Append to draft
        </Button>
        <button type="button" className="text-muted-foreground underline" onClick={onDiscard}>
          Discard saved local draft
        </button>
      </div>
      {notice && (
        <p role="alert" className="mt-2 text-destructive">
          {notice}
        </p>
      )}
    </details>
  )
}
