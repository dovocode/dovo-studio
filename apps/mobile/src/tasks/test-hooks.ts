import type { SetStateAction, ReactNode } from 'react'
import { vi } from 'vite-plus/test'

const { Children, isValidElement } = await vi.importActual<typeof import('react')>('react')

// Exercise mobile callbacks without a native renderer. Flush effects after each explicit render.
function testHooks() {
  let index = 0
  const values: unknown[] = []
  const effects: Array<() => void> = []
  function state<T>(initial: T | (() => T)) {
    const slot = index++
    if (!(slot in values))
      values[slot] = typeof initial === 'function' ? (initial as () => T)() : initial
    const set = (next: SetStateAction<T>) => {
      values[slot] =
        typeof next === 'function' ? (next as (value: T) => T)(values[slot] as T) : next
    }
    return [
      values[slot] as T,
      set,
      {
        get current() {
          return values[slot] as T
        },
      },
    ] as const
  }
  function memo<T>(make: () => T, deps: unknown[]) {
    const slot = index++
    const prior = values[slot] as { deps: unknown[]; value: T } | undefined
    if (prior && deps.every((dep, i) => Object.is(dep, prior.deps[i]))) return prior.value
    const value = make()
    values[slot] = { deps, value }
    return value
  }
  return {
    useState: state,
    useRef: <T>(current: T) => state({ current })[0],
    useMemo: memo,
    useCallback: <T>(callback: T, deps: unknown[]) => memo(() => callback, deps),
    useEffect(effect: () => void | (() => void), deps: unknown[]) {
      const cleanup = state<{ run?: void | (() => void) }>({})[0]
      memo(
        () =>
          effects.push(() => {
            cleanup.run?.()
            cleanup.run = effect()
          }),
        deps,
      )
    },
    reset() {
      values.length = 0
    },
    render<T>(component: () => T) {
      index = 0
      const result = component()
      effects.splice(0).forEach((run) => run())
      return result
    },
  }
}

export const hooks = testHooks()

export function elements(node: ReactNode): Record<string, unknown>[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Record<string, unknown>>(child)
      ? [{ ...child.props, component: child.type }, ...elements(child.props.children as ReactNode)]
      : [],
  )
}
