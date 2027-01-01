import { Button, Textarea } from '@dovo/studio-ui'

/** A synced backup is optional recovery, never a replacement for a different workspace draft. */
export function ComposerDraftRecovery({
  text,
  hasCurrentDraft = false,
  onRestore,
  onAppend,
  onDiscard,
}: {
  text: string
  hasCurrentDraft?: boolean
  onRestore?: (text: string) => void
  onAppend?: (text: string) => void
  onDiscard: () => void
}) {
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
        {onRestore && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 px-2 text-micro"
            onClick={() => onRestore(text)}
          >
            {hasCurrentDraft ? 'Restore (stash current)' : 'Restore draft'}
          </Button>
        )}
        {onAppend && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 px-2 text-micro"
            onClick={() => onAppend(text)}
          >
            Append to draft
          </Button>
        )}
        <button type="button" className="text-muted-foreground underline" onClick={onDiscard}>
          Discard saved local draft
        </button>
      </div>
    </details>
  )
}
