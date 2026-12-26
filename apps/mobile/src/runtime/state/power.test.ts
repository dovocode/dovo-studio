import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'

const state = vi.hoisted(() => ({
  lowPower: false,
  thermal: 'nominal' as 'nominal' | 'fair' | 'serious' | 'critical',
  listeners: new Map<string, Set<(event: Record<string, unknown>) => void>>(),
  emit(eventName: string, payload: Record<string, unknown>) {
    for (const listener of state.listeners.get(eventName) ?? []) listener(payload)
  },
}))

vi.mock('expo', () => ({
  requireOptionalNativeModule: (name: string) =>
    name === 'DovoPower'
      ? {
          isLowPowerMode: () => state.lowPower,
          getThermalState: () => state.thermal,
          addListener: (event: string, listener: (payload: Record<string, unknown>) => void) => {
            const set = state.listeners.get(event) ?? new Set()
            set.add(listener)
            state.listeners.set(event, set)
            return { remove: () => set.delete(listener) }
          },
        }
      : null,
}))

const {
  getThermalState,
  isLowPowerMode,
  isPowerConstrained,
  isThermalThrottled,
  subscribePowerConstrained,
} = await import('./power')

describe('power constrained state', () => {
  beforeEach(() => {
    state.lowPower = false
    state.thermal = 'nominal'
    state.emit('onLowPowerModeChange', { enabled: false })
    state.emit('onThermalStateChange', { state: 'nominal' })
  })

  it('tracks low-power mode and serious/critical thermal pressure', () => {
    const onChange = vi.fn<() => void>()
    const unsubscribe = subscribePowerConstrained(onChange)

    expect(isLowPowerMode()).toBe(false)
    expect(getThermalState()).toBe('nominal')
    expect(isThermalThrottled()).toBe(false)
    expect(isPowerConstrained()).toBe(false)

    state.emit('onThermalStateChange', { state: 'fair' })
    expect(isThermalThrottled()).toBe(false)
    expect(isPowerConstrained()).toBe(false)

    state.emit('onThermalStateChange', { state: 'serious' })
    expect(isThermalThrottled()).toBe(true)
    expect(isPowerConstrained()).toBe(true)
    expect(onChange).toHaveBeenCalledTimes(1)

    state.emit('onThermalStateChange', { state: 'nominal' })
    expect(isPowerConstrained()).toBe(false)
    expect(onChange).toHaveBeenCalledTimes(2)

    state.emit('onLowPowerModeChange', { enabled: true })
    expect(isLowPowerMode()).toBe(true)
    expect(isPowerConstrained()).toBe(true)
    expect(onChange).toHaveBeenCalledTimes(3)

    unsubscribe()
  })
})
