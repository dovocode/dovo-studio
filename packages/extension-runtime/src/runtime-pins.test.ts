import { beforeEach, describe, expect, it } from 'vite-plus/test'
import type { RuntimeRegistry } from '@dovo/protocol'
import {
  PINNED_RUNTIMES_STORAGE_KEY,
  isRuntimePinned,
  orderRuntimeOverviews,
  orderRuntimeProfiles,
  togglePinnedRuntime,
} from './runtime-pins'

function makeRegistry(): RuntimeRegistry {
  return {
    version: 1,
    activeId: 'mac-a',
    profiles: [
      {
        id: 'mac-a',
        name: 'Mac A',
        connection: { address: 'http://10.0.0.1:41464', token: 'token-a' },
      },
      {
        id: 'linux-b',
        name: 'Linux B',
        connection: { address: 'http://10.0.0.2:41464', token: 'token-b' },
      },
      {
        id: 'win-c',
        name: 'Win C',
        connection: { address: 'http://10.0.0.3:41464', token: 'token-c' },
      },
    ],
  }
}

describe('runtime pinning helpers (096-b3)', () => {
  const store = new Map<string, string>()

  beforeEach(() => {
    store.clear()
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
        removeItem: (key: string) => store.delete(key),
      },
    })
  })

  it('reversibly pins and unpins computers while preserving activeId and pairing credentials', async () => {
    const registry = makeRegistry()
    const pinned = await togglePinnedRuntime(registry, 'linux-b')
    expect(pinned.activeId).toBe('mac-a')
    expect(pinned.profiles.find((p) => p.id === 'linux-b')?.connection.token).toBe('token-b')
    expect(isRuntimePinned(registry.profiles[1]!)).toBe(true)
    expect(orderRuntimeProfiles(registry.profiles).map((p) => p.id)).toEqual([
      'linux-b',
      'mac-a',
      'win-c',
    ])
    expect(
      orderRuntimeOverviews(registry.profiles.map((profile) => ({ profile }))).map(
        (entry) => entry.profile.id,
      ),
    ).toEqual(['linux-b', 'mac-a', 'win-c'])

    // Unpin restores the original relative order.
    const unpinned = await togglePinnedRuntime(pinned, 'linux-b')
    expect(unpinned.activeId).toBe('mac-a')
    expect(isRuntimePinned(registry.profiles[1]!)).toBe(false)
    expect(orderRuntimeProfiles(registry.profiles).map((p) => p.id)).toEqual([
      'mac-a',
      'linux-b',
      'win-c',
    ])
    expect(store.get(PINNED_RUNTIMES_STORAGE_KEY)).toBe(JSON.stringify({ 'linux-b': false }))
  })
})
