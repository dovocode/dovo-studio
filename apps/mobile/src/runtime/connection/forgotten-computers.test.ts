import { describe, expect, it } from 'vite-plus/test'
import type { RuntimeOverview, RuntimeProfile, RuntimeRegistry } from '@dovo/protocol'
import {
  clearForgottenAfterExplicitPairing,
  filterForgottenFromRegistry,
  recordForgottenComputer,
  resolveHandoffDestination,
} from './forgotten-computers'

const profileA: RuntimeProfile = {
  id: 'profile-a',
  name: 'Mac A',
  connection: {
    address: 'http://192.168.1.10:3000',
    token: 'tok-a',
    runtimeId: 'rt-a',
  },
}

const profileB: RuntimeProfile = {
  id: 'profile-b',
  name: 'Mac B',
  connection: {
    address: 'http://192.168.1.20:3000',
    token: 'tok-b',
    runtimeId: 'rt-b',
  },
}

describe('Keep forgotten computers out of old handoff links (#72)', () => {
  it('keeps forgotten computer B absent after restart, renders destination as removed, preserves local history, and requires explicit pairing', () => {
    // 1. Forget B on A
    const forgotten = recordForgottenComputer([], profileB, 'rt-b', '2026-01-01T00:00:00Z')

    // 2. Simulate app restart where stale registry/pending data still mentions B
    const staleRegistry: RuntimeRegistry = {
      version: 1,
      activeId: 'profile-a',
      profiles: [profileA, profileB],
    }
    const restoredRegistry = filterForgottenFromRegistry(staleRegistry, forgotten)
    expect(restoredRegistry.profiles.map((p) => p.id)).toEqual(['profile-a'])

    // 3. Open an old handoff link pointing to B
    const overviews: Pick<RuntimeOverview, 'profile' | 'snapshot'>[] = [
      { profile: profileA, snapshot: null },
    ]
    const destination = resolveHandoffDestination(
      { targetRuntimeId: 'rt-b' },
      overviews,
      forgotten,
      'Mac B',
    )
    expect(destination.status).toBe('removed')
    if (destination.status !== 'removed') throw new Error('Unexpected result')
    expect(destination.wasForgotten).toBe(true)
    expect(destination.canOpen).toBe(false)
    expect(destination.keepLocalHistoryReadable).toBe(true)
    expect(destination.autoCreateConnection).toBe(false)
    expect(destination.requiresExplicitPairing).toBe(true)
    expect(destination.detail).toContain('removed')

    // 4. Attempting to clear forgotten tombstone without pairing code + device authorization fails
    const stillForgotten = clearForgottenAfterExplicitPairing(forgotten, {
      profileId: 'profile-b',
      runtimeId: 'rt-b',
      pairingCodeVerified: false,
      deviceAuthorized: false,
    })
    expect(stillForgotten).toHaveLength(1)

    // 5. Normal explicit pairing with pairing code + device authorization clears tombstone
    const afterExplicitPairing = clearForgottenAfterExplicitPairing(forgotten, {
      profileId: 'profile-b',
      runtimeId: 'rt-b',
      pairingCodeVerified: true,
      deviceAuthorized: true,
    })
    expect(afterExplicitPairing).toHaveLength(0)

    const rePaired = resolveHandoffDestination(
      { targetRuntimeId: 'rt-b' },
      [
        { profile: profileA, snapshot: null },
        { profile: profileB, snapshot: null },
      ],
      afterExplicitPairing,
      'Mac B',
    )
    expect(rePaired.status).toBe('paired')
    expect(rePaired.canOpen).toBe(true)
  })
})
