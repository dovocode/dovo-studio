import { describe, expect, it } from 'vite-plus/test'
import {
  desktopHotkeyMacros,
  desktopViewerPrefsKey,
  formatRecordingElapsed,
  readDesktopViewerPrefs,
  writeDesktopViewerPrefs,
} from './desktop-viewer-helpers'
import {
  filterSharedThreads,
  formatExpiryCountdown,
  shareExpiryState,
  type SharedThreadRow,
} from './sharing-access/sharing-model'
import { selectCanaryRolloutPlan } from './computer-updates'

function createMemoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
  }
}

describe('Wave F runtime helpers', () => {
  it('persists and clamps desktop viewer per-host preferences', () => {
    const storage = createMemoryStorage()
    const key = desktopViewerPrefsKey({ hostKey: 'mac-mini' })
    writeDesktopViewerPrefs(storage, key, {
      quality: 'sharp',
      displayId: 'display-2',
      zoom: 1.5,
      actualSize: false,
      touchMode: 'trackpad',
    })
    expect(readDesktopViewerPrefs(storage, key)).toEqual({
      quality: 'sharp',
      displayId: 'display-2',
      zoom: 1.5,
      actualSize: false,
      touchMode: 'trackpad',
    })
    expect(desktopHotkeyMacros(true).some((m) => m.label === 'Spotlight')).toBe(true)
    expect(desktopHotkeyMacros(false).some((m) => m.label === 'Launcher')).toBe(true)
    expect(formatRecordingElapsed(65)).toBe('01:05')
  })

  it('classifies expiring shared threads and formats countdowns using injected clock', () => {
    const now = Date.parse('2026-06-01T12:00:00.000Z')
    const baseRow = (id: string, expiresAt: string): SharedThreadRow => ({
      id,
      taskId: `task-${id}`,
      title: `Thread ${id}`,
      token: `tok-${id}`,
      createdAt: '2026-06-01T00:00:00.000Z',
      expiresAt,
      allowProposals: false,
      pendingCount: 0,
      computerId: 'comp-1',
      computerName: 'Mac mini',
    })
    const expired = baseRow('1', '2026-06-01T11:30:00.000Z')
    const soon = baseRow('2', '2026-06-01T14:15:00.000Z')
    const later = baseRow('3', '2026-06-05T12:00:00.000Z')

    expect(shareExpiryState(expired.expiresAt, now)).toBe('expired')
    expect(shareExpiryState(soon.expiresAt, now)).toBe('expiring-soon')
    expect(shareExpiryState(later.expiresAt, now)).toBe('active')
    expect(formatExpiryCountdown(expired.expiresAt, now)).toBe('Expired')
    expect(formatExpiryCountdown(soon.expiresAt, now)).toBe('Ends in 2h 15m')
    expect(formatExpiryCountdown(later.expiresAt, now)).toBe('Ends in 4d')
    expect(
      filterSharedThreads([expired, soon, later], 'expiring-soon', now).map((r) => r.id),
    ).toEqual(['1', '2'])
  })

  it('selects canary computer first and keeps remaining computers separate', () => {
    expect(selectCanaryRolloutPlan(['a', 'b', 'c'], 'b')).toEqual({
      canaryId: 'b',
      remainingIds: ['a', 'c'],
    })
    expect(selectCanaryRolloutPlan(['a', 'b'], 'missing')).toEqual({
      canaryId: 'a',
      remainingIds: ['b'],
    })
    expect(selectCanaryRolloutPlan([])).toBeNull()
  })
})
