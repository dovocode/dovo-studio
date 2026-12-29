import { useCallback, useSyncExternalStore } from 'react'
import type { NormalizedEntityPatch } from '@dovo/protocol'

export type EntityKind = NormalizedEntityPatch['entityKind']
export type EntityFields = Readonly<Record<string, unknown>>
export type Entity = {
  readonly id: string
  readonly revision: number
  readonly fields: EntityFields
}
/** A deleted entity keeps its revision, so a late update cannot bring it back. */
type Slot = Entity | { readonly id: string; readonly revision: number; readonly deleted: true }
type Slots = ReadonlyMap<string, Slot>

export type NormalizedEntities = Readonly<Record<EntityKind, Slots>>

const none: Slots = new Map()
export const emptyNormalizedEntities: NormalizedEntities = {
  task: none,
  message_chunk: none,
  tool_call: none,
  approval: none,
  bot: none,
  terminal: none,
  file_lock: none,
}

/** The owner that list selectors read by: a message for its chunks, a file for its claims. */
const ownerField: Partial<Record<EntityKind, string>> = {
  message_chunk: 'messageId',
  tool_call: 'taskId',
  file_lock: 'filePath',
}

const sameFields = (left: EntityFields, right: EntityFields) => {
  const keys = Object.keys(left)
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && Object.is(left[key], right[key]))
  )
}

function sameContent(current: Slot | undefined, next: Slot): current is Slot {
  if (!current) return false
  if ('deleted' in current || 'deleted' in next) return 'deleted' in current && 'deleted' in next
  return sameFields(current.fields, next.fields)
}

/** The next slot, or undefined when the patch is late or names an entity this client never had. */
function nextSlot(current: Slot | undefined, patch: NormalizedEntityPatch): Slot | undefined {
  if (current && patch.revision < current.revision) return undefined
  const { entityId: id, revision } = patch
  if (patch.op === 'delete') return { id, revision, deleted: true }
  if (patch.op === 'upsert') return { id, revision, fields: { ...patch.payload } }
  if (!current || 'deleted' in current) return undefined
  return { id, revision, fields: { ...current.fields, ...patch.payload } }
}

/** Apply patches in arrival order. Kinds and entities that did not change keep their identity. */
export function applyNormalizedEntityPatches(
  state: NormalizedEntities,
  patches: readonly NormalizedEntityPatch[],
): NormalizedEntities {
  const changed = new Map<EntityKind, Map<string, Slot>>()
  for (const patch of patches) {
    const kind = patch.entityKind
    const slots = changed.get(kind) ?? state[kind]
    const current = slots.get(patch.entityId)
    const next = nextSlot(current, patch)
    if (!next) continue
    const same = sameContent(current, next)
    if (same && current.revision === next.revision) continue
    const writable = changed.get(kind) ?? new Map(state[kind])
    // Same content at a newer revision keeps its fields, so readers do not render again.
    writable.set(patch.entityId, same ? { ...current, revision: next.revision } : next)
    changed.set(kind, writable)
  }
  return changed.size ? { ...state, ...Object.fromEntries(changed) } : state
}

export const applyNormalizedEntityPatch = (
  state: NormalizedEntities,
  patch: NormalizedEntityPatch,
): NormalizedEntities => applyNormalizedEntityPatches(state, [patch])

export function selectEntity(
  state: NormalizedEntities,
  kind: EntityKind,
  id: string,
): Entity | undefined {
  const slot = state[kind].get(id)
  return slot && 'fields' in slot ? slot : undefined
}

function selectOwned(state: NormalizedEntities, kind: EntityKind, owner: string): Entity[] {
  const field = ownerField[kind]
  if (!field) return []
  return [...state[kind].values()].filter(
    (slot): slot is Entity => 'fields' in slot && slot.fields[field] === owner,
  )
}

const chunkIndex = (chunk: Entity) =>
  typeof chunk.fields.index === 'number' ? chunk.fields.index : 0

export const selectTask = (state: NormalizedEntities, taskId: string) =>
  selectEntity(state, 'task', taskId)
export const selectToolCall = (state: NormalizedEntities, toolCallId: string) =>
  selectEntity(state, 'tool_call', toolCallId)
export const selectTaskToolCalls = (state: NormalizedEntities, taskId: string) =>
  selectOwned(state, 'tool_call', taskId)
export const selectFileLocks = (state: NormalizedEntities, filePath: string) =>
  selectOwned(state, 'file_lock', filePath)
/** Chunks can arrive out of order. Read them in the order the model wrote them. */
export const selectStreamChunks = (state: NormalizedEntities, messageId: string) =>
  selectOwned(state, 'message_chunk', messageId).sort(
    (left, right) => chunkIndex(left) - chunkIndex(right),
  )

type Listener = () => void
const entityKey = (kind: EntityKind, id: string) => `entity\0${kind}\0${id}`
const ownerKey = (kind: EntityKind, owner: string) => `owner\0${kind}\0${owner}`

function changedKeys(
  previous: NormalizedEntities,
  next: NormalizedEntities,
  patches: readonly NormalizedEntityPatch[],
) {
  const keys = new Set<string>()
  for (const { entityKind: kind, entityId: id } of patches) {
    const before = previous[kind].get(id)
    const after = next[kind].get(id)
    if (after && sameContent(before, after)) continue
    keys.add(entityKey(kind, id))
    const field = ownerField[kind]
    if (!field) continue
    for (const slot of [before, after]) {
      const owner = slot && 'fields' in slot ? slot.fields[field] : undefined
      if (typeof owner === 'string') keys.add(ownerKey(kind, owner))
    }
  }
  return keys
}

/** Readers subscribe to one entity or one owner, so a streaming thread wakes only its own rows. */
export function createNormalizedEntityStore(initial = emptyNormalizedEntities) {
  let state = initial
  const listeners = new Map<string, Set<Listener>>()
  const lists = new Map<string, { slots: Slots; entities: readonly Entity[] }>()

  const apply = (patches: readonly NormalizedEntityPatch[]) => {
    const previous = state
    state = applyNormalizedEntityPatches(previous, patches)
    if (state === previous) return
    const keys = changedKeys(previous, state, patches)
    for (const key of keys) for (const listener of listeners.get(key) ?? []) listener()
  }

  const owned = (kind: 'message_chunk' | 'tool_call' | 'file_lock', owner: string) => {
    const key = ownerKey(kind, owner)
    const cached = lists.get(key)
    if (cached?.slots === state[kind]) return cached.entities
    const entities =
      kind === 'message_chunk' ? selectStreamChunks(state, owner) : selectOwned(state, kind, owner)
    // Another owner changed: keep this list's identity so its readers do not render again.
    const stable =
      cached &&
      cached.entities.length === entities.length &&
      cached.entities.every((entity, index) => entity.fields === entities[index]?.fields)
        ? cached.entities
        : entities
    lists.set(key, { slots: state[kind], entities: stable })
    return stable
  }

  const subscribe = (key: string, listener: Listener) => {
    const set = listeners.get(key) ?? new Set()
    set.add(listener)
    listeners.set(key, set)
    return () => {
      set.delete(listener)
      if (set.size) return
      listeners.delete(key)
      lists.delete(key)
    }
  }

  return {
    read: () => state,
    apply,
    /**
     * Load a full snapshot, for startup, reconnect and runtimes without entity patches. It carries
     * the tasks that exist at `revision`; a task that a newer patch added is not in it yet.
     */
    hydrateTasks: <T extends { readonly id: string }>(
      tasks: readonly T[],
      revision: number,
      at: string,
    ) => {
      const present = new Set(tasks.map((task) => task.id))
      const gone = [...state.task.values()].filter((slot) => !present.has(slot.id))
      const patch = (entityId: string) => ({
        entityId,
        entityKind: 'task' as const,
        revision,
        timestamp: at,
      })
      apply([
        ...tasks.map((task) => ({
          ...patch(task.id),
          op: 'upsert' as const,
          payload: { ...task },
        })),
        ...gone.map((slot) => ({ ...patch(slot.id), op: 'delete' as const })),
      ])
    },
    entity: (kind: EntityKind, id: string) => selectEntity(state, kind, id),
    owned,
    subscribeEntity: (kind: EntityKind, id: string, listener: Listener) =>
      subscribe(entityKey(kind, id), listener),
    subscribeOwned: (kind: EntityKind, owner: string, listener: Listener) =>
      subscribe(ownerKey(kind, owner), listener),
  }
}
export type NormalizedEntityStore = ReturnType<typeof createNormalizedEntityStore>

export function useEntity(store: NormalizedEntityStore, kind: EntityKind, id: string) {
  return useSyncExternalStore(
    useCallback((listener) => store.subscribeEntity(kind, id, listener), [store, kind, id]),
    () => store.entity(kind, id),
    () => store.entity(kind, id),
  )
}

export function useOwnedEntities(
  store: NormalizedEntityStore,
  kind: 'message_chunk' | 'tool_call' | 'file_lock',
  owner: string,
) {
  return useSyncExternalStore(
    useCallback((listener) => store.subscribeOwned(kind, owner, listener), [store, kind, owner]),
    () => store.owned(kind, owner),
    () => store.owned(kind, owner),
  )
}
