import { useSyncExternalStore } from 'react'
import { sortRuntimeProfiles, type RuntimeProfile } from '@dovo/protocol'

export const PINNED_RUNTIMES_STORAGE_KEY = 'dovo:pinned-runtimes:v1'
export const PINNED_RUNTIMES_EVENT = 'dovo:pinned-runtimes-changed'

type PinnedRuntimeOverrides = Record<string, boolean>

let cachedRaw: string | null | undefined
let cachedOverrides: PinnedRuntimeOverrides = {}

function parseOverrides(raw: string | null): PinnedRuntimeOverrides {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: PinnedRuntimeOverrides = {}
    for (const [id, pinned] of Object.entries(parsed)) {
      if (typeof pinned === 'boolean') out[id] = pinned
    }
    return out
  } catch {
    return {}
  }
}

export function readPinnedRuntimeOverrides(): PinnedRuntimeOverrides {
  if (typeof localStorage === 'undefined') return cachedOverrides
  try {
    const raw = localStorage.getItem(PINNED_RUNTIMES_STORAGE_KEY)
    if (raw === cachedRaw) return cachedOverrides
    cachedRaw = raw
    cachedOverrides = parseOverrides(raw)
    return cachedOverrides
  } catch {
    return {}
  }
}

function subscribePinnedRuntimes(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (event: StorageEvent) => {
    if (!event.key || event.key === PINNED_RUNTIMES_STORAGE_KEY) listener()
  }
  window.addEventListener(PINNED_RUNTIMES_EVENT, listener)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(PINNED_RUNTIMES_EVENT, listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function usePinnedRuntimeOverrides(): PinnedRuntimeOverrides {
  return useSyncExternalStore(
    subscribePinnedRuntimes,
    readPinnedRuntimeOverrides,
    () => cachedOverrides,
  )
}

export function isRuntimePinned(
  profile: Pick<RuntimeProfile, 'id' | 'pinned'>,
  overrides: Readonly<PinnedRuntimeOverrides> = readPinnedRuntimeOverrides(),
): boolean {
  if (Object.hasOwn(overrides, profile.id)) return Boolean(overrides[profile.id])
  return Boolean(profile.pinned)
}

export function orderRuntimeProfiles<T extends Pick<RuntimeProfile, 'id' | 'pinned'>>(
  profiles: readonly T[],
  overrides: Readonly<PinnedRuntimeOverrides> = readPinnedRuntimeOverrides(),
): T[] {
  const indexed = profiles.map((profile) => ({
    id: profile.id,
    pinned: isRuntimePinned(profile, overrides),
    item: profile,
  }))
  return sortRuntimeProfiles(indexed).map((entry) => entry.item)
}

export function orderRuntimeOverviews<T extends { profile: Pick<RuntimeProfile, 'id' | 'pinned'> }>(
  overviews: readonly T[],
  overrides: Readonly<PinnedRuntimeOverrides> = readPinnedRuntimeOverrides(),
): T[] {
  const indexed = overviews.map((overview) => ({
    id: overview.profile.id,
    pinned: isRuntimePinned(overview.profile, overrides),
    item: overview,
  }))
  return sortRuntimeProfiles(indexed).map((entry) => entry.item)
}
