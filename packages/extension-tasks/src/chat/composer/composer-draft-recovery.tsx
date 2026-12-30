/** A synced backup is optional recovery, never a replacement for a different workspace draft. */
export function ComposerDraftRecovery({
  text,
  onDiscard,
}: {
  text: string
  onDiscard: () => void
}) {
  if (!text.trim()) return null
  return (
    <details className="mx-3 border-b border-border-hairline py-1.5 text-xs">
      <summary className="cursor-pointer py-1 font-medium">Saved local draft</summary>
      <p className="py-2 text-muted-foreground">
        This draft differs from the workspace. Select and copy the text you want to keep.
      </p>
      <textarea
        aria-label="Saved local draft"
        readOnly
        value={text}
        className="w-full bg-surface-inset p-2 text-xs"
      />
      <button type="button" className="mt-2 underline" onClick={onDiscard}>
        Discard saved local draft
      </button>
    </details>
  )
}
