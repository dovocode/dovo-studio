import { useEffect, useState, useSyncExternalStore } from 'react'

/**
 * Several views can show the same app-wide surface, and split layouts mount them together.
 * The first mounted view shows it; the next one takes over when that view closes.
 */
export function createHostSlot() {
  let hosts: readonly symbol[] = []
  const listeners = new Set<() => void>()
  const changed = () => {
    for (const listener of listeners) listener()
  }
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    current: () => hosts[0],
    attach: (host: symbol) => {
      hosts = [...hosts, host]
      changed()
      return () => {
        hosts = hosts.filter((entry) => entry !== host)
        changed()
      }
    },
  }
}

export function useSingleHost(slot: ReturnType<typeof createHostSlot>) {
  const [host] = useState(() => Symbol('host'))
  useEffect(() => slot.attach(host), [slot, host])
  return useSyncExternalStore(slot.subscribe, slot.current) === host
}

/** One value that outlives the views that show it. */
export function createSurfaceState<Value>() {
  let value: Value | null = null
  const listeners = new Set<() => void>()
  const set = (next: Value | null) => {
    value = next
    for (const listener of listeners) listener()
  }
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    current: () => value,
    open: (next: Value) => set(next),
    close: () => set(null),
  }
}
