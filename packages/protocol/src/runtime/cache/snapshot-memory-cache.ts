import type { RuntimeConnection } from '../connection/runtime.js'

type Entry = {
  request: number
  origin: string
  token: string
  tag: string
  body?: string
  value?: WeakRef<object>
  expires: number
}
const entries = new Map<string, Entry>()
const lifetime = 5 * 60 * 1000
const maximumBytes = 32 * 1024 * 1024
let expiryTimer: ReturnType<typeof setTimeout> | undefined
let generation = 0
let requestSequence = 0
const keyFor = (origin: string, token: string, path: string) =>
  JSON.stringify([origin, token, path])

function expire() {
  const now = Date.now()
  for (const [key, entry] of entries) if (entry.expires <= now) entries.delete(key)
}
function scheduleExpiry() {
  clearTimeout(expiryTimer)
  if (!entries.size) return
  const next = Math.min(...[...entries.values()].map((entry) => entry.expires))
  expiryTimer = setTimeout(
    () => {
      expire()
      scheduleExpiry()
    },
    Math.max(0, next - Date.now()),
  )
  // Do not keep a CLI process alive solely for a disposable response cache.
  const timer: unknown = expiryTimer
  if (timer && typeof timer === 'object' && 'unref' in timer && typeof timer.unref === 'function')
    timer.unref()
}

export function clearRuntimeRequestCache(connection?: RuntimeConnection) {
  generation++
  if (connection) {
    const origin = new URL(connection.address).origin
    for (const [key, entry] of entries)
      if (entry.origin === origin && entry.token === connection.token) entries.delete(key)
  } else entries.clear()
  scheduleExpiry()
}

/** Seed the HTTP ETag cache from a live WebSocket snapshot/delta so fallback reads get 304. */
export function seedRuntimeSnapshotCache(
  origin: string,
  token: string,
  path: string,
  tag: string | null | undefined,
  value: object,
) {
  if (!tag || tag.length > 200 || typeof WeakRef !== 'function') return
  expire()
  const key = keyFor(origin, token, path)
  const existing = entries.get(key)?.value?.deref()
  const existingInstance =
    existing && typeof (existing as { runtimeInstanceId?: unknown }).runtimeInstanceId === 'string'
      ? (existing as { runtimeInstanceId: string }).runtimeInstanceId
      : undefined
  const nextInstance =
    typeof (value as { runtimeInstanceId?: unknown }).runtimeInstanceId === 'string'
      ? (value as { runtimeInstanceId: string }).runtimeInstanceId
      : undefined
  // Revisions restart with the process; compare them only within the same runtime instance.
  const sameInstance = !existingInstance || !nextInstance || existingInstance === nextInstance
  const existingRevision =
    existing && typeof (existing as { revision?: unknown }).revision === 'number'
      ? (existing as { revision: number }).revision
      : undefined
  const nextRevision =
    typeof (value as { revision?: unknown }).revision === 'number'
      ? (value as { revision: number }).revision
      : undefined
  if (
    sameInstance &&
    existingRevision !== undefined &&
    nextRevision !== undefined &&
    nextRevision < existingRevision
  )
    return
  const request = ++requestSequence
  entries.delete(key)
  entries.set(key, {
    request,
    origin,
    token,
    tag,
    value: new WeakRef(value),
    expires: Date.now() + lifetime,
  })
  for (const [oldKey] of entries) {
    if (entries.size <= 16) break
    entries.delete(oldKey)
  }
  scheduleExpiry()
}

export function snapshotResponseCache(origin: string, token: string, path = '/api/snapshot') {
  expire()
  const key = keyFor(origin, token, path)
  const currentGeneration = generation
  const request = ++requestSequence
  const cached = entries.get(key)
  if (cached) {
    entries.delete(key)
    cached.expires = Date.now() + lifetime
    entries.set(key, cached)
    scheduleExpiry()
  }
  return {
    tag: cached?.tag,
    body() {
      return cached && currentGeneration === generation && entries.get(key) === cached
        ? cached.body
        : undefined
    },
    value() {
      return cached && currentGeneration === generation && entries.get(key) === cached
        ? cached.value?.deref()
        : undefined
    },
    refresh(value: object) {
      if (cached && currentGeneration === generation && entries.get(key) === cached) {
        if (typeof WeakRef === 'function') cached.value = new WeakRef(value)
        cached.request = Math.max(cached.request, request)
      }
    },
    remove() {
      if (currentGeneration !== generation || (entries.get(key)?.request ?? -1) > request) return
      entries.delete(key)
      scheduleExpiry()
    },
    save(tag: string | null, body: string, value?: object) {
      if (currentGeneration !== generation || (entries.get(key)?.request ?? -1) > request) return
      entries.delete(key)
      // A large response is already held by the app. Keep a weak reference and its validator
      // without duplicating megabytes of JSON. If collected, a 304 retries without the tag.
      const weak = value && typeof WeakRef === 'function' ? new WeakRef(value) : undefined
      if (tag && tag.length <= 200 && (body.length * 2 <= maximumBytes || weak)) {
        entries.set(key, {
          request,
          origin,
          token,
          tag,
          ...(body.length * 2 <= maximumBytes ? { body } : {}),
          ...(weak ? { value: weak } : {}),
          expires: Date.now() + lifetime,
        })
        let bytes = [...entries.values()].reduce(
          (size, entry) => size + (entry.body?.length ?? 0) * 2,
          0,
        )
        for (const [oldKey, entry] of entries) {
          if (entries.size <= 8 && bytes <= maximumBytes) break
          entries.delete(oldKey)
          bytes -= (entry.body?.length ?? 0) * 2
        }
      }
      scheduleExpiry()
    },
  }
}
