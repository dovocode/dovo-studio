import { useSyncExternalStore } from 'react'
import {
  decode,
  runtimeRegistrySchema,
  sortRuntimeProfiles,
  toggleRuntimePinned,
  type RuntimeProfile,
  type RuntimeRegistry,
} from '@dovo/protocol'

export const PINNED_RUNTIMES_STORAGE_KEY = 'dovo:pinned-runtimes:v1'
export const PINNED_RUNTIMES_EVENT = 'dovo:pinned-runtimes-changed'

type PinnedRuntimeOverrides = Record<string, boolean>

type ElectronRegistryBridge = {
  readRuntimeRegistry: () => Promise<string | null>
  writeRuntimeRegistry: (value: string, before: string) => Promise<string>
}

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
  try {
    if (typeof localStorage === 'undefined') return cachedOverrides
    const raw = localStorage.getItem(PINNED_RUNTIMES_STORAGE_KEY)
    if (raw === cachedRaw) return cachedOverrides
    cachedRaw = raw
    cachedOverrides = parseOverrides(raw)
    return cachedOverrides
  } catch {
    return cachedOverrides
  }
}

function writePinnedRuntimeOverrides(next: PinnedRuntimeOverrides): void {
  const serialized = JSON.stringify(next)
  cachedRaw = serialized
  cachedOverrides = next
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PINNED_RUNTIMES_STORAGE_KEY, serialized)
    }
  } catch {
    // Ignore storage quota or disabled storage errors.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(PINNED_RUNTIMES_EVENT))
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

function electronRegistryBridge(): ElectronRegistryBridge | null {
  if (typeof window === 'undefined') return null
  const dovo = (window as unknown as { dovo?: unknown }).dovo
  if (
    dovo &&
    typeof dovo === 'object' &&
    'readRuntimeRegistry' in dovo &&
    typeof (dovo as ElectronRegistryBridge).readRuntimeRegistry === 'function' &&
    'writeRuntimeRegistry' in dovo &&
    typeof (dovo as ElectronRegistryBridge).writeRuntimeRegistry === 'function'
  ) {
    return dovo as ElectronRegistryBridge
  }
  return null
}

/**
 * Reversibly toggles a computer's pinned favorite state while preserving activeId and pairings.
 * Persists to Electron's encrypted RuntimeRegistry when available and keeps a local override
 * synchronized across all desktop/web views.
 */
export async function togglePinnedRuntime(
  registry: RuntimeRegistry,
  id: string,
): Promise<RuntimeRegistry> {
  const overrides = readPinnedRuntimeOverrides()
  const existing = registry.profiles.find((profile) => profile.id === id)
  const effectiveRegistry: RuntimeRegistry = existing
    ? {
        ...registry,
        profiles: registry.profiles.map((profile) =>
          profile.id === id ? { ...profile, pinned: isRuntimePinned(profile, overrides) } : profile,
        ),
      }
    : registry
  const updated = toggleRuntimePinned(effectiveRegistry, id)
  const nextPinned = Boolean(updated.profiles.find((profile) => profile.id === id)?.pinned)

  writePinnedRuntimeOverrides({ ...overrides, [id]: nextPinned })

  const bridge = electronRegistryBridge()
  if (bridge) {
    try {
      const rawBefore = await bridge.readRuntimeRegistry()
      if (typeof rawBefore === 'string' && rawBefore.length > 0) {
        const before = decode(runtimeRegistrySchema, JSON.parse(rawBefore))
        const target = before.profiles.find((profile) => profile.id === id)
        if (target && Boolean(target.pinned) !== nextPinned) {
          const nextRegistry = toggleRuntimePinned(before, id)
          await bridge.writeRuntimeRegistry(JSON.stringify(nextRegistry), JSON.stringify(before))
        }
      }
    } catch {
      // Keep local pin state if the encrypted registry bridge is temporarily unavailable.
    }
  }

  return updated
}
