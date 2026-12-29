import { useSyncExternalStore } from 'react'
import { requireOptionalNativeModule } from 'expo'

export type ThermalState = 'nominal' | 'fair' | 'serious' | 'critical'

type PowerModule = {
  isLowPowerMode(): boolean
  getThermalState?(): ThermalState
  getBattery?(): Promise<{ level: number; charging: boolean }>
  addListener(
    event: 'onLowPowerModeChange',
    listener: (event: { enabled: boolean }) => void,
  ): { remove(): void }
  addListener(
    event: 'onThermalStateChange',
    listener: (event: { state: ThermalState }) => void,
  ): { remove(): void }
  /** Android only: React Native pauses JavaScript timers in the background. */
  waitInBackground?(milliseconds: number): Promise<void>
}
// Absent on the web and in an app build that predates the module.
const power = requireOptionalNativeModule<Partial<PowerModule>>('DovoPower')

function parseThermalState(value: unknown): ThermalState {
  return value === 'fair' || value === 'serious' || value === 'critical' ? value : 'nominal'
}

let lowPower = power?.isLowPowerMode?.() ?? false
let thermalState: ThermalState = parseThermalState(power?.getThermalState?.())
const listeners = new Set<() => void>()
let lowPowerSub: { remove(): void } | undefined
let thermalSub: { remove(): void } | undefined

const notify = () => {
  for (const listener of listeners) listener()
}
const publishLowPower = (enabled: boolean) => {
  if (lowPower === enabled) return
  lowPower = enabled
  notify()
}
const publishThermal = (state: ThermalState) => {
  if (thermalState === state) return
  thermalState = state
  notify()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  lowPowerSub ??= power?.addListener?.('onLowPowerModeChange', ({ enabled }) =>
    publishLowPower(enabled),
  )
  thermalSub ??= power?.addListener?.('onThermalStateChange', ({ state }) =>
    publishThermal(parseThermalState(state)),
  )
  // The mode or thermal state can change between the last unsubscribe and this one.
  publishLowPower(power?.isLowPowerMode?.() ?? false)
  publishThermal(parseThermalState(power?.getThermalState?.()))
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    lowPowerSub?.remove()
    lowPowerSub = undefined
    thermalSub?.remove()
    thermalSub = undefined
  }
}

export const isLowPowerMode = () => lowPower
/** Null in an app build that predates the reading. A simulator has a battery without a level. */
export async function readBattery() {
  const battery = await power?.getBattery?.().catch(() => undefined)
  if (!battery) return null
  const known = battery.level >= 0 && battery.level <= 1
  return { percent: known ? Math.round(battery.level * 100) : null, charging: battery.charging }
}
export const getThermalState = () => thermalState
export const isThermalThrottled = () => thermalState === 'serious' || thermalState === 'critical'
export const isPowerConstrained = () => lowPower || isThermalThrottled()
export function subscribePowerConstrained(listener: () => void) {
  let previous = isPowerConstrained()
  return subscribe(() => {
    const next = isPowerConstrained()
    if (next === previous) return
    previous = next
    listener()
  })
}

/** iOS Low Power Mode or Android Battery Saver. */
export function useLowPowerMode() {
  return useSyncExternalStore(subscribe, isLowPowerMode, isLowPowerMode)
}

/** Device thermal pressure state reported by iOS ProcessInfo or Android PowerManager. */
export function useThermalState() {
  return useSyncExternalStore(subscribe, getThermalState, getThermalState)
}

/** True when Low Power Mode / Battery Saver is active or the device is under serious thermal load. */
export function usePowerConstrained() {
  return useSyncExternalStore(subscribe, isPowerConstrained, isPowerConstrained)
}

/** Runs once after `milliseconds`, including while the app is in the background. */
export function scheduleInBackground(callback: () => void, milliseconds: number) {
  let pending = true
  const run = () => {
    if (!pending) return
    pending = false
    clearTimeout(timer)
    callback()
  }
  const timer = setTimeout(run, milliseconds)
  void power?.waitInBackground?.(milliseconds).then(run, () => {
    // The JavaScript timer or the elapsed-time check on resume still ends the work.
  })
  return () => {
    pending = false
    clearTimeout(timer)
  }
}
