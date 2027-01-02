import {
  captainSchema,
  decode,
  DIRECTOR_MAX_DESCRIPTION_CHARS,
  DIRECTOR_MAX_INSTRUCTIONS_CHARS,
  DIRECTOR_MAX_RULES_CHARS,
  type DirectorStartIntent,
} from '@dovo/protocol'
import { Schema } from 'effect'

const { wake, preset, executionMode, crewDefaults } = captainSchema.fields

const directorStartDraftSchema = Schema.Struct({
  enabled: Schema.Boolean,
  description: Schema.String,
  instructions: Schema.String,
  rules: Schema.String,
  wake,
  preset,
  executionMode,
  crewDefaults,
})
/** Text stays exactly as typed here. Limits and trimming apply when the Director starts. */
export type DirectorStartDraft = Schema.Schema.Type<typeof directorStartDraftSchema>

export const emptyDirectorStartDraft: DirectorStartDraft = {
  enabled: false,
  description: '',
  instructions: '',
  rules: '',
}

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const keyFor = (id: string) => `dovo:director-draft:${id}`

/** Private windows and full disks refuse storage. The draft then lasts until the app closes. */
function browserStorage(): DraftStorage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

function attempt<T>(action: () => T): T | undefined {
  try {
    return action()
  } catch {
    return undefined
  }
}

export function createDirectorDraftStore(storage: () => DraftStorage | undefined = browserStorage) {
  const drafts = new Map<string, DirectorStartDraft>()
  const listeners = new Set<() => void>()
  const notify = () => listeners.forEach((listener) => listener())

  const get = (id: string): DirectorStartDraft => {
    const known = drafts.get(id)
    if (known) return known
    const saved = attempt(() => storage()?.getItem(keyFor(id)))
    const draft =
      (saved && attempt(() => decode(directorStartDraftSchema, JSON.parse(saved)))) ||
      emptyDirectorStartDraft
    drafts.set(id, draft)
    return draft
  }

  return {
    get,
    set: (id: string, change: Partial<DirectorStartDraft>) => {
      const next = { ...get(id), ...change }
      drafts.set(id, next)
      attempt(() => storage()?.setItem(keyFor(id), JSON.stringify(next)))
      notify()
    },
    clear: (id: string) => {
      drafts.delete(id)
      attempt(() => storage()?.removeItem(keyFor(id)))
      notify()
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export const directorDrafts = createDirectorDraftStore()

const limited = (text: string, max: number) => text.trim().slice(0, max) || undefined

/**
 * What the first message sends. Empty fields are left out, so the runtime keeps its defaults.
 * A computer without Directors v2 would drop the newer settings silently, so it never gets them.
 */
export function directorStartIntent(
  draft: DirectorStartDraft,
  { v2Supported }: { readonly v2Supported: boolean },
): DirectorStartIntent | undefined {
  if (!draft.enabled) return undefined
  const settings = {
    rules: limited(draft.rules, DIRECTOR_MAX_RULES_CHARS),
    wake: draft.wake,
    ...(v2Supported
      ? {
          description: limited(draft.description, DIRECTOR_MAX_DESCRIPTION_CHARS),
          instructions: limited(draft.instructions, DIRECTOR_MAX_INSTRUCTIONS_CHARS),
          preset: draft.preset,
          executionMode: draft.executionMode,
          crewDefaults: draft.crewDefaults,
        }
      : {}),
  }
  return {
    enabled: true,
    ...Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined)),
  }
}
