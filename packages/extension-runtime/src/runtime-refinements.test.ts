import { describe, expect, it } from 'vite-plus/test'
import {
  appendRttSample,
  buildFleetCapabilityDriftMatrix,
  buildSparklinePoints,
  computeDatabaseSpaceBreakdown,
  computeMemoryDelta,
  evaluateCanaryHealthGate,
  filterPairedDevices,
  formatLockedUseAuditCsv,
  formatPairingCountdown,
  groupMemoryEntriesByPrefix,
  inspectMemoryNoteSize,
  otherActiveDevices,
  readConfirmRelockPref,
  sortMemoryEntries,
  writeConfirmRelockPref,
} from './runtime-refinements'
import {
  parseCustomHotkeyKeys,
  readCustomHotkeyMacros,
  readPinnedRemoteWindows,
  writeCustomHotkeyMacros,
  writePinnedRemoteWindows,
} from './desktop-viewer-helpers'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
  }
}

describe('runtime-refinements', () => {
  it('formats pairing countdown and filters paired devices safely', () => {
    const now = Date.parse('2026-01-01T10:00:00Z')
    expect(formatPairingCountdown('2026-01-01T10:02:05Z', now)).toEqual({
      remainingSeconds: 125,
      expired: false,
      label: '2:05 remaining',
    })
    expect(formatPairingCountdown('2026-01-01T09:59:00Z', now).expired).toBe(true)

    const devices = [
      { id: 'd1', name: 'MacBook Pro', revokedAt: null },
      { id: 'd2', name: 'iPhone 16', revokedAt: null },
      { id: 'd3', name: 'Old iPad', revokedAt: '2026-01-01T00:00:00Z' },
    ]
    expect(filterPairedDevices(devices, 'iphone', true).map((d) => d.id)).toEqual(['d2'])
    expect(otherActiveDevices(devices, 'd1').map((d) => d.id)).toEqual(['d2'])
  })

  it('computes database space breakdown, RTT sparkline, and memory deltas', () => {
    const breakdown = computeDatabaseSpaceBreakdown({
      fileBytes: 100,
      walBytes: 25,
      reclaimableBytes: 25,
    })
    expect(breakdown.activeBytes).toBe(75)
    expect(breakdown.totalBytes).toBe(125)
    expect(Math.round(breakdown.activePct)).toBe(60)
    expect(Math.round(breakdown.walPct)).toBe(20)
    expect(Math.round(breakdown.reclaimablePct)).toBe(20)

    const samples = appendRttSample([10, 20], 30, 3)
    expect(samples).toEqual([10, 20, 30])
    expect(buildSparklinePoints(samples, 60, 20).split(' ')).toHaveLength(3)

    const delta = computeMemoryDelta(
      { rssBytes: 100 * 1024 * 1024, heapUsedBytes: 50 * 1024 * 1024, eventLoopUtilization: 0.1 },
      { rssBytes: 112 * 1024 * 1024, heapUsedBytes: 45 * 1024 * 1024, eventLoopUtilization: 0.25 },
    )
    expect(delta).toEqual({ rssDeltaMb: 12, heapDeltaMb: -5, eventLoopDeltaPct: 15 })
  })

  it('persists pinned remote windows and custom hotkey macros per host', () => {
    const store = memoryStorage()
    writePinnedRemoteWindows(store, 'host:a', [
      { key: 'Terminal::zsh', app: 'Terminal', title: 'zsh' },
    ])
    expect(readPinnedRemoteWindows(store, 'host:a')).toHaveLength(1)
    expect(parseCustomHotkeyKeys('Command + Shift + P')).toEqual(['cmd', 'shift', 'p'])
    writeCustomHotkeyMacros(store, 'host:a', [
      { id: 'm1', label: 'Palette', keys: ['cmd', 'shift', 'p'] },
    ])
    expect(readCustomHotkeyMacros(store, 'host:a')[0]?.label).toBe('Palette')
  })

  it('exports locked-use audit CSV, persists relock confirm pref, and checks canary gate', () => {
    const store = memoryStorage()
    expect(readConfirmRelockPref(store)).toBe(false)
    writeConfirmRelockPref(store, true)
    expect(readConfirmRelockPref(store)).toBe(true)

    const csv = formatLockedUseAuditCsv(
      [
        {
          id: 1,
          action: 'unlock',
          actor: 'dev-1',
          timestamp: '2026-01-01T10:00:00Z',
          detail: 'task-1',
        },
      ],
      {
        devices: [{ deviceId: 'dev-1', deviceName: 'iPhone' }],
        tasks: [{ id: 'task-1', title: 'Deploy, staging' }],
      },
    )
    expect(csv).toContain('timestamp,action,label,actor,subject,detail')
    expect(csv).toContain('"Deploy, staging"')

    const gate = evaluateCanaryHealthGate({
      connected: true,
      installedVersion: '1.2.0',
      expectedVersion: '1.2.0',
      updateStillAvailable: false,
    })
    expect(gate.ready).toBe(true)
    expect(gate.summary).toBe('Connected · Version matched · 0 errors')
  })

  it('builds fleet capability drift matrix and groups/sorts memory entries', () => {
    const matrix = buildFleetCapabilityDriftMatrix([
      {
        id: 'c1',
        name: 'Mac Studio',
        connected: true,
        snapshot: { remoteDesktopStreamSupported: true, runtimeTimingsSupported: true },
      },
      {
        id: 'c2',
        name: 'Linux Box',
        connected: true,
        snapshot: { remoteDesktopStreamSupported: true, runtimeTimingsSupported: false },
      },
    ])
    const timingsRow = matrix.find((row) => row.key === 'runtimeTimingsSupported')
    const streamRow = matrix.find((row) => row.key === 'remoteDesktopStreamSupported')
    expect(timingsRow?.hasDrift).toBe(true)
    expect(streamRow?.hasDrift).toBe(false)

    const notes = [
      { key: 'user/style', content: 'short', updatedAt: '2026-01-01T00:00:00Z' },
      { key: 'repo/arch', content: 'a'.repeat(5000), updatedAt: '2026-01-03T00:00:00Z' },
      { key: 'plain', content: 'medium text', updatedAt: '2026-01-02T00:00:00Z' },
    ]
    expect(sortMemoryEntries(notes, 'size')[0]?.key).toBe('repo/arch')
    expect(sortMemoryEntries(notes, 'key').map((n) => n.key)).toEqual([
      'plain',
      'repo/arch',
      'user/style',
    ])
    expect(groupMemoryEntriesByPrefix(notes).map((g) => g.prefix)).toEqual([
      'user/*',
      'repo/*',
      'General',
    ])
    expect(inspectMemoryNoteSize(notes[1]!.content).large).toBe(true)
  })
})
