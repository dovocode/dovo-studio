import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import type { DictationStatus, RuntimeProfile } from '@dovo/protocol'

const host = vi.hoisted(() => ({
  appState: 'active',
  appListeners: new Set<() => void>(),
  focused: true as boolean | null,
  preferences: { keepScreenOn: true, carMode: false },
  held: new Set<string>(),
}))

/** Runs one hook with React's dependency and cleanup rules; no DOM or native renderer is needed. */
const react = vi.hoisted(() => {
  type Effect = { deps: unknown[]; cleanup: void | (() => void) }
  let slots: unknown[] = []
  let index = 0
  let pending: (() => void)[] = []
  let render = () => {}
  const changed = (previous: unknown[] | undefined, next: unknown[]) =>
    !previous || next.some((value, at) => !Object.is(value, previous[at]))
  const useEffect = (effect: () => void | (() => void), deps: unknown[]) => {
    const at = index++
    const saved = slots[at] as Effect | undefined
    if (!changed(saved?.deps, deps)) return
    pending.push(() => {
      saved?.cleanup?.()
      slots[at] = { deps, cleanup: effect() }
    })
  }
  return {
    useEffect,
    useRef: <T>(initial: T) => (slots[index++] ??= { current: initial }) as { current: T },
    useState: <T>(initial?: T) => {
      const at = index++
      if (!(at in slots)) slots[at] = initial
      const set = (next: T) => {
        if (Object.is(slots[at], next)) return
        slots[at] = next
        render()
      }
      return [slots[at] as T, set] as const
    },
    useSyncExternalStore: <T>(subscribe: (notify: () => void) => () => void, read: () => T) => {
      useEffect(() => subscribe(() => render()), [subscribe])
      return read()
    },
    createContext: () => ({}),
    useContext: () => (host.focused === null ? null : { focused: host.focused }),
    mount<T>(hook: () => T) {
      slots = []
      let result: T
      render = () => {
        index = 0
        result = hook()
        const effects = pending
        pending = []
        for (const run of effects) run()
      }
      render()
      return {
        render: () => render(),
        result: () => result,
        unmount: () => {
          for (const slot of slots) (slot as Effect | undefined)?.cleanup?.()
          render = () => {}
        },
      }
    },
  }
})

vi.mock('react', () => react)
vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return host.appState
    },
    addEventListener: (_event: 'change', listener: () => void) => {
      host.appListeners.add(listener)
      return { remove: () => host.appListeners.delete(listener) }
    },
  },
}))
vi.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: async (tag: string) => void host.held.add(tag),
  deactivateKeepAwake: async (tag: string) => void host.held.delete(tag),
}))
vi.mock('../preferences/app-preferences', () => ({
  useMobilePreferences: () => host.preferences,
}))

const { useForegroundInterval } = await import('./app-active')
const { useKeepScreenOn } = await import('../../tasks/detail/keep-screen-on')
const { useDictationStatus } = await import('../../screens/use-dictation-status')

const setAppState = (state: string) => {
  host.appState = state
  for (const listener of [...host.appListeners]) listener()
}

beforeEach(() => {
  vi.useFakeTimers()
  host.appState = 'active'
  host.appListeners.clear()
  host.focused = true
  host.preferences = { keepScreenOn: true, carMode: false }
  host.held.clear()
})
afterEach(() => vi.useRealTimers())

it('stops a covered screen’s timer and catches up as soon as the screen returns', () => {
  const tick = vi.fn<() => void>()
  const screen = react.mount(() => useForegroundInterval(tick, 1000))
  vi.advanceTimersByTime(3000)
  expect(tick).toHaveBeenCalledTimes(4)

  host.focused = false
  screen.render()
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(60_000)
  expect(tick).toHaveBeenCalledTimes(4)

  host.focused = true
  screen.render()
  expect(tick).toHaveBeenCalledTimes(5)
  vi.advanceTimersByTime(1000)
  expect(tick).toHaveBeenCalledTimes(6)
  screen.unmount()
  expect(vi.getTimerCount()).toBe(0)
})

it('stops the timer in the background and catches up on resume', () => {
  const tick = vi.fn<() => void>()
  const screen = react.mount(() => useForegroundInterval(tick, 1000))
  setAppState('background')
  expect(vi.getTimerCount()).toBe(0)
  setAppState('active')
  expect(tick).toHaveBeenCalledTimes(2)
  screen.unmount()
})

it('keeps timers running for UI outside a screen', () => {
  host.focused = null
  const tick = vi.fn<() => void>()
  const overlay = react.mount(() => useForegroundInterval(tick, 1000))
  vi.advanceTimersByTime(1000)
  expect(tick).toHaveBeenCalledTimes(2)
  overlay.unmount()
})

it('holds the screen on only while a reachable computer runs the open task', () => {
  const task = { visible: true, connected: true, running: true }
  const screen = react.mount(() => useKeepScreenOn('one', task))
  const expectHeld = (held: boolean) => {
    screen.render()
    expect([...host.held]).toEqual(held ? ['dovo-task-one'] : [])
  }
  expectHeld(true)
  for (const condition of ['connected', 'visible', 'running'] as const) {
    task[condition] = false
    expectHeld(false)
    task[condition] = true
    expectHeld(true)
  }
  host.preferences = { keepScreenOn: false, carMode: false }
  expectHeld(false)
  host.preferences = { keepScreenOn: false, carMode: true }
  expectHeld(true)
  screen.unmount()
  expect(host.held.size).toBe(0)
})

it('checks speech status closely only during a download and never on a covered screen', async () => {
  const status = (downloading: boolean) => ({ downloading }) as DictationStatus
  let current = status(false)
  const read = vi.fn<() => Promise<DictationStatus>>(async () => current)
  const input = {
    profile: { id: 'computer' } as RuntimeProfile,
    enabled: true,
    modelId: undefined,
    installing: false,
    readRuntime: read as unknown as Parameters<typeof useDictationStatus>[0]['readRuntime'],
  }
  const screen = react.mount(() => useDictationStatus(input))
  await vi.advanceTimersByTimeAsync(14_000)
  expect(read).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1000)
  expect(read).toHaveBeenCalledTimes(2)

  input.installing = true
  current = status(true)
  screen.render()
  await vi.advanceTimersByTimeAsync(0)
  expect(screen.result().status?.downloading).toBe(true)
  input.installing = false
  screen.render()
  read.mockClear()
  await vi.advanceTimersByTimeAsync(6000)
  expect(read).toHaveBeenCalledTimes(3)

  host.focused = false
  screen.render()
  read.mockClear()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(read).not.toHaveBeenCalled()
  current = status(false)
  host.focused = true
  screen.render()
  await vi.advanceTimersByTimeAsync(0)
  expect(screen.result().status?.downloading).toBe(false)
  screen.unmount()
  expect(vi.getTimerCount()).toBe(0)
})
