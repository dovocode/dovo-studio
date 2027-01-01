import { clearWorkDraft, useWorkDraftText } from '../work/work-drafts'

const textDraftKey = (kind: 'comment' | 'review' | 'reply', key: string) => `pull-${kind}:${key}`

/** Unsent PR text, saved on this device until the forge confirms it. */
export function usePullTextDraft(kind: 'comment' | 'review' | 'reply', key: string) {
  const draftKey = textDraftKey(kind, key)
  const [text, setText] = useWorkDraftText(draftKey, 'body', '', true)
  return {
    text,
    setText,
    /** Removes the confirmed text. Text edited since then stays. */
    confirmSubmitted: (submitted: string) => clearWorkDraft(draftKey, { submitted }),
  }
}
