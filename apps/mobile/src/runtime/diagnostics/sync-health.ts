import type { ThermalState } from '../state/power'

export type WatchStatus = {
  activated: boolean
  paired: boolean
  appInstalled: boolean
  reachable: boolean
}
export type BatteryStatus = { percent: number | null; charging: boolean }

type SyncEvent = 'widget' | 'liveActivityUpdate' | 'liveActivityToken'
const lastSync: Partial<Record<SyncEvent, number>> = {}

/** Records when this phone last refreshed a surface outside the app. */
export function recordSync(event: SyncEvent, at = Date.now()) {
  lastSync[event] = at
}

/** Times, counts and states only, so a copied report cannot hold a token, an address or a title. */
export function syncDiagnostics(
  facts: {
    platform: string
    widgetsEnabled: boolean
    runningThreads: number
    watch: WatchStatus | null
    battery: BatteryStatus | null
    lowPowerMode: boolean
    thermalState: ThermalState
  },
  now = Date.now(),
) {
  const age = (event: SyncEvent) => {
    const at = lastSync[event]
    return at === undefined ? null : Math.max(0, Math.round((now - at) / 1000))
  }
  const power = {
    lowPowerMode: facts.lowPowerMode,
    thermalState: facts.thermalState,
    batteryPercent: facts.battery?.percent ?? null,
    charging: facts.battery?.charging ?? null,
  }
  if (facts.platform !== 'ios') return { power }
  return {
    watch: facts.watch ?? 'unavailable',
    widget: {
      enabled: facts.widgetsEnabled,
      lastRefresh: lastSync.widget === undefined ? null : new Date(lastSync.widget).toISOString(),
      ageSeconds: age('widget'),
    },
    liveActivity: {
      runningThreads: facts.runningThreads,
      heartbeatAgeSeconds: age('liveActivityUpdate'),
      pushTokenAgeSeconds: age('liveActivityToken'),
    },
    power,
  }
}
