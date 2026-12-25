import { useSyncExternalStore } from 'react'
import { requireOptionalNativeModule } from 'expo'

type PowerModule = {
  isLowPowerMode(): boolean
  addListener(
    event: 'onLowPowerModeChange',
    listener: (event: { enabled: boolean }) => void,
  ): { remove(): void }
  /** Android only: React Native pauses JavaScript timers in the background. */
  waitInBackground?(milliseconds: number): Promise<void>
}
// Absent on the web and in an app build that predates the module.
const power = requireOptionalNativeModule<Partial<PowerModule>>('DovoPower')

let lowPower = power?.isLowPowerMode?.() ?? false
const listeners = new Set<() => void>()
let subscription: { remove(): void } | undefined
const publish = (enabled: boolean) => {
  if (lowPower === enabled) return
  lowPower = enabled
  for (const listener of listeners) listener()
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  subscription ??= power?.addListener?.('onLowPowerModeChange', ({ enabled }) => publish(enabled))
  // The mode can change between the last unsubscribe and this one.
  publish(power?.isLowPowerMode?.() ?? false)
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    subscription?.remove()
    subscription = undefined
  }
}
const isLowPowerMode = () => lowPower

/** iOS Low Power Mode or Android Battery Saver. */
export function useLowPowerMode() {
  return useSyncExternalStore(subscribe, isLowPowerMode, isLowPowerMode)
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
