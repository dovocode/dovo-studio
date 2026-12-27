import {
  clipboardAutoPassphrase,
  createWebCryptoClipboardCipher,
  deriveClipboardVaultMaterial,
  sealSharedClipboardClip,
  type RuntimeOverview,
  type RuntimeProfile,
} from '@dovo/protocol'
import { describe, expect, it, vi } from 'vite-plus/test'

vi.mock('expo', () => ({
  requireOptionalNativeModule: () => null,
}))

vi.mock('react-native', () => ({
  Linking: { openSettings: vi.fn<() => void>() },
  Platform: { OS: 'ios' },
}))

import {
  enableClipboardSharing,
  exchangeClipboardHistory,
  listClipboardSyncRuntimes,
  mergeSyncedClipboardEntries,
  queueClipboardRemoval,
  type RuntimeRequestFn,
} from './keyboard-clipboard-sync'
import {
  readKeyboardClipboardHistory,
  readKeyboardClipboardSyncState,
  writeKeyboardClipboardHistory,
} from './keyboard-native'
import type { KeyboardClipboardEntry } from './keyboard-store'

function makeProfile(id: string, name: string, runtimeId: string): RuntimeProfile {
  return {
    id,
    name,
    connection: {
      address: `http://100.64.0.10:3210`,
      token: `tok-${id}`,
      runtimeId,
    },
  }
}

function makeOverview(
  profile: RuntimeProfile,
  opts: { connected: boolean; encryptedClipboard?: boolean; deviceSyncKey?: boolean },
): RuntimeOverview {
  return {
    profile,
    connected: opts.connected,
    snapshot: {
      runtimeId: profile.connection.runtimeId,
      encryptedClipboardSupported: opts.encryptedClipboard ? true : undefined,
      deviceSyncKeySupported: opts.deviceSyncKey ? true : undefined,
    } as RuntimeOverview['snapshot'],
  } as RuntimeOverview
}

describe('keyboard-clipboard-sync', () => {
  it('gates clipboard sharing behind snapshot capability flags', () => {
    const modern = makeProfile('p1', 'Mac Studio', 'rt-modern')
    const older = makeProfile('p2', 'Old Linux', 'rt-old')
    const list = listClipboardSyncRuntimes(
      [modern, older],
      [
        makeOverview(modern, { connected: true, encryptedClipboard: true, deviceSyncKey: true }),
        makeOverview(older, { connected: true, encryptedClipboard: false, deviceSyncKey: false }),
      ],
    )
    expect(list[0]).toMatchObject({
      runtimeId: 'rt-modern',
      online: true,
      supportsEncryptedClipboard: true,
      supportsAutoSync: true,
    })
    expect(list[1]).toMatchObject({
      runtimeId: 'rt-old',
      online: true,
      supportsEncryptedClipboard: false,
      supportsAutoSync: false,
    })
  })

  it('merges pulled clips, preserves pins, deduplicates text, and keeps unshared local clips', () => {
    const current: KeyboardClipboardEntry[] = [
      {
        id: 'local-1',
        text: 'keep pinned',
        source: 'local',
        pinned: true,
        createdAt: '2026-12-19T08:00:00.000Z',
        updatedAt: '2026-12-19T08:00:00.000Z',
      },
      {
        id: 'local-2',
        text: 'local only draft',
        source: 'local',
        pinned: false,
        createdAt: '2026-12-19T08:01:00.000Z',
        updatedAt: '2026-12-19T08:01:00.000Z',
      },
    ]
    const pulled: KeyboardClipboardEntry[] = [
      {
        id: '11111111-2222-4333-8444-555555555555',
        text: 'keep pinned',
        source: 'synced',
        sourceLabel: 'Mac Studio',
        pinned: false,
        createdAt: '2026-12-19T08:02:00.000Z',
        updatedAt: '2026-12-19T08:02:00.000Z',
      },
      {
        id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        text: 'from mac',
        source: 'synced',
        sourceLabel: 'Chrome',
        pinned: false,
        createdAt: '2026-12-19T08:03:00.000Z',
        updatedAt: '2026-12-19T08:03:00.000Z',
      },
    ]
    const merged = mergeSyncedClipboardEntries(current, pulled, new Map(), 'iPhone')
    expect(merged).toHaveLength(3)
    expect(merged[0]).toMatchObject({ text: 'keep pinned', source: 'synced', pinned: true })
    expect(merged[1]).toMatchObject({ text: 'from mac', source: 'synced', sourceLabel: 'Chrome' })
    expect(merged[2]).toMatchObject({ text: 'local only draft', source: 'local' })
  })

  it('derives the shared vault from /api/device-sync-key, seals local clips, and opens Desktop clips', async () => {
    const profile = makeProfile('p1', 'Mac Studio', 'rt-sync-test')
    const syncKey = 'b'.repeat(64)
    const cipher = createWebCryptoClipboardCipher()!
    const desktopMaterial = await deriveClipboardVaultMaterial(
      clipboardAutoPassphrase(syncKey),
      'rt-sync-test',
    )
    const desktopEnv = await sealSharedClipboardClip(
      cipher,
      desktopMaterial.keyBase64,
      desktopMaterial.vault,
      {
        id: '22222222-3333-4444-8555-666666666666',
        expires: 1_900_000_000_000,
        text: 'OTP code 918273',
        source: 'Safari',
        created: 1_899_500_000_000,
      },
    )

    const requests: Array<{ path: string; body: unknown }> = []
    const readRuntime: RuntimeRequestFn = async (_profile, path, input) => {
      requests.push({ path, body: input })
      if (path === '/api/device-sync-key') {
        return { key: syncKey }
      }
      if (path === '/api/desktop/clipboard') {
        const body = input as { add?: unknown[] }
        return {
          cursor: 'c'.repeat(64),
          entries: [desktopEnv, ...((body.add as (typeof desktopEnv)[]) ?? [])],
        }
      }
      throw new Error(`Unexpected path: ${path}`)
    }

    await writeKeyboardClipboardHistory([
      {
        id: '33333333-4444-4555-8666-777777777777',
        text: 'Copied on iPhone',
        source: 'local',
        pinned: false,
        createdAt: '2026-12-19T08:10:00.000Z',
        updatedAt: '2026-12-19T08:10:00.000Z',
      },
    ])

    const state = await enableClipboardSharing({
      profile,
      runtimeId: 'rt-sync-test',
      runtimeName: 'Mac Studio',
      autoShare: true,
      readRuntime,
    })
    expect(state.vault).toBe(desktopMaterial.vault)

    const current = await readKeyboardClipboardHistory()
    const exchanged = await exchangeClipboardHistory({
      profile,
      syncState: state,
      readRuntime,
      pushEntries: current,
      cipher,
      nowMs: 1_899_600_000_000,
    })

    expect(exchanged.entries.map((e) => e.text)).toContain('OTP code 918273')
    expect(exchanged.entries.map((e) => e.text)).toContain('Copied on iPhone')
    expect(exchanged.entries.every((e) => e.source === 'synced')).toBe(true)
    expect(requests.map((r) => r.path)).toEqual(['/api/device-sync-key', '/api/desktop/clipboard'])
  })

  it('keeps a clip deleted while offline or during a sync, until the computer removes it', async () => {
    const profile = makeProfile('p1', 'Mac Studio', 'rt-sync-test')
    const syncKey = 'b'.repeat(64)
    const cipher = createWebCryptoClipboardCipher()!
    const material = await deriveClipboardVaultMaterial(
      clipboardAutoPassphrase(syncKey),
      'rt-sync-test',
    )
    const first = '22222222-3333-4444-8555-666666666666'
    const second = '33333333-4444-4555-8666-777777777777'
    const stored = new Map(
      await Promise.all(
        [first, second].map(async (id) => {
          const envelope = await sealSharedClipboardClip(
            cipher,
            material.keyBase64,
            material.vault,
            {
              id,
              expires: 1_900_000_000_000,
              text: `clip ${id}`,
              source: 'Safari',
              created: 1_899_500_000_000,
            },
          )
          return [id, envelope] as const
        }),
      ),
    )
    let online = false
    let duringRequest = async () => {}
    const readRuntime: RuntimeRequestFn = async (_profile, path, input) => {
      if (path === '/api/device-sync-key') return { key: syncKey }
      if (!online) throw new Error('Computer is offline')
      const entries = [...stored.values()]
      for (const id of (input as { remove: string[] }).remove) stored.delete(id)
      await duringRequest()
      return { cursor: 'c'.repeat(64), entries: entries.filter(({ id }) => stored.has(id)) }
    }
    const sync = async () =>
      exchangeClipboardHistory({
        profile,
        syncState: (await readKeyboardClipboardSyncState())!,
        readRuntime,
        cipher,
        nowMs: 1_899_600_000_000,
      })
    await writeKeyboardClipboardHistory([])
    await enableClipboardSharing({
      profile,
      runtimeId: 'rt-sync-test',
      runtimeName: 'Mac Studio',
      autoShare: true,
      readRuntime,
    })

    await queueClipboardRemoval(first)
    await expect(sync()).rejects.toThrow('Computer is offline')
    expect((await readKeyboardClipboardSyncState())?.pendingRemove).toEqual([first])

    online = true
    duringRequest = async () => {
      await queueClipboardRemoval(second)
    }
    expect((await sync()).entries).toEqual([])
    expect([...stored.keys()]).toEqual([second])
    expect((await readKeyboardClipboardSyncState())?.pendingRemove).toEqual([second])

    duringRequest = async () => {}
    await sync()
    expect([...stored.keys()]).toEqual([])
    expect((await readKeyboardClipboardSyncState())?.pendingRemove).toEqual([])
  })
})
