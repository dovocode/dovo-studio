import { expect, it } from 'vite-plus/test'
import { recordSync, syncDiagnostics } from './sync-health'

const now = Date.parse('2026-12-29T10:00:00Z')
const facts = {
  platform: 'ios',
  widgetsEnabled: true,
  runningThreads: 2,
  watch: { activated: true, paired: true, appInstalled: true, reachable: false },
  battery: { percent: 18, charging: false },
  lowPowerMode: true,
  thermalState: 'serious',
} as const

it('says that nothing was refreshed before the first update', () => {
  expect(syncDiagnostics(facts, now)).toMatchObject({
    widget: { lastRefresh: null, ageSeconds: null },
    liveActivity: { heartbeatAgeSeconds: null, pushTokenAgeSeconds: null },
  })
})

it('reports how old each surface is, and the power state that slows them down', () => {
  recordSync('widget', now - 90_000)
  recordSync('liveActivityUpdate', now - 30_000)
  recordSync('liveActivityToken', now - 240_000)
  expect(syncDiagnostics(facts, now)).toEqual({
    watch: { activated: true, paired: true, appInstalled: true, reachable: false },
    widget: { enabled: true, lastRefresh: '2026-12-29T09:58:30.000Z', ageSeconds: 90 },
    liveActivity: { runningThreads: 2, heartbeatAgeSeconds: 30, pushTokenAgeSeconds: 240 },
    power: { lowPowerMode: true, thermalState: 'serious', batteryPercent: 18, charging: false },
  })
})

it('keeps only the power state on Android and in an app build without the native modules', () => {
  expect(syncDiagnostics({ ...facts, platform: 'android', battery: null }, now)).toEqual({
    power: { lowPowerMode: true, thermalState: 'serious', batteryPercent: null, charging: null },
  })
  expect(syncDiagnostics({ ...facts, watch: null }, now)).toMatchObject({ watch: 'unavailable' })
})
