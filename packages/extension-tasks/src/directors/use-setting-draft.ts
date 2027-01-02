import { useSyncExternalStore } from 'react'

type Revision = string | number

type Draft<R extends Revision> = {
  /** Only the fields the user changed. The other fields keep following the saved settings. */
  readonly changes: object
  /** The saved revision this edit started from. Newer saved settings never move it. */
  readonly base: R | undefined
  readonly rejected: boolean
}

// Unsaved edits survive closing the panel. They are never written to disk, because notes are private.
const drafts = new Map<string, Draft<Revision>>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function store(id: string, draft: Draft<Revision> | undefined) {
  if (draft) drafts.set(id, draft)
  else drafts.delete(id)
  for (const listener of listeners) listener()
}

/**
 * The computer accepted a write that named `from`, so nobody else wrote between the two revisions.
 * Edits that started at `from` can follow without hiding a change from the user.
 */
export function followOwnWrite(from: string, to: string) {
  for (const [id, draft] of drafts) if (draft.base === from) store(id, { ...draft, base: to })
}

/** Outer spaces and unset fields do not count, because saving drops them. */
const comparable = (value: object) =>
  JSON.stringify(value, (_key, item: unknown) =>
    typeof item === 'string' ? item.trim() || undefined : item,
  )

/** Unsaved edits to one form. `expectedRevision` is the revision a save has to name. */
export function useSettingDraft<T extends object, R extends Revision>(
  id: string,
  saved: T,
  revision: R | undefined,
) {
  const read = () => drafts.get(id) as Draft<R> | undefined
  const draft = useSyncExternalStore(subscribe, read, read)
  const value: T = { ...saved, ...draft?.changes }
  const conflict = Boolean(draft?.rejected && revision !== undefined && draft.base !== revision)
  return {
    value,
    edited: draft !== undefined,
    dirty: draft !== undefined && comparable(value) !== comparable(saved),
    /** A save was refused and the newer settings are known, so the user has to choose. */
    conflict,
    expectedRevision: draft && !conflict ? draft.base : revision,
    change: (changes: Partial<T>, startedFrom = revision) => {
      const current = read()
      store(id, {
        base: current ? current.base : startedFrom,
        rejected: current?.rejected ?? false,
        changes: { ...current?.changes, ...changes },
      })
    },
    reject: () => {
      const current = read()
      if (current) store(id, { ...current, rejected: true })
    },
    reset: () => store(id, undefined),
  }
}
