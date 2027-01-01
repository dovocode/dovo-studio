import type { DelimitedTable } from '@dovo/protocol'
import { useCallback, useSyncExternalStore } from 'react'

export type CsvDraft = {
  table: DelimitedTable
  /** The file as it was when editing began. A save must still find this text on disk. */
  sourceText: string
}
export type UpdateCsvDraft = (
  update: (current: CsvDraft | undefined) => CsvDraft | undefined,
) => void

// Selecting another file unmounts its preview, so drafts live outside the component tree.
const drafts = new Map<string, CsvDraft>()
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useCsvDraft(key: string): [CsvDraft | undefined, UpdateCsvDraft] {
  const read = () => drafts.get(key)
  const draft = useSyncExternalStore(subscribe, read, read)
  const update = useCallback<UpdateCsvDraft>(
    (change) => {
      const next = change(drafts.get(key))
      if (next) drafts.set(key, next)
      else drafts.delete(key)
      for (const listener of listeners) listener()
    },
    [key],
  )
  return [draft, update]
}

/** A finished save clears its own draft and becomes the source text of any newer edit. */
export const afterCsvSave =
  (submitted: CsvDraft, savedText: string) => (current: CsvDraft | undefined) =>
    !current || current === submitted ? undefined : { ...current, sourceText: savedText }
