import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import type { DictationStatus, RuntimeOverview, RuntimeProfile } from '@dovo/protocol'

const host = vi.hoisted(() => ({
  appState: 'active',
  appListeners: new Set<() => void>(),
  focused: true as boolean | null,
  preferences: { keepScreenOn: true, carMode: false },
  held: new Set<string>(),
  runtime: {} as Record<string, unknown>,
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
    useLayoutEffect: useEffect,
    useEffectEvent: <T extends (...args: never[]) => unknown>(callback: T) => {
      const at = index++
      const latest = (slots[at] ??= { current: callback }) as { current: T }
      latest.current = callback
      return latest.current
    },
    useRef: <T>(initial: T) => (slots[index++] ??= { current: initial }) as { current: T },
    useMemo: <T>(compute: () => T, deps: unknown[]) => {
      const at = index++
      const saved = slots[at] as { deps: unknown[]; value: T } | undefined
      if (saved && !changed(saved.deps, deps)) return saved.value
      const value = compute()
      slots[at] = { deps, value }
      return value
    },
    useState: <T>(initial?: T | (() => T)) => {
      const at = index++
      if (!(at in slots)) slots[at] = initial instanceof Function ? initial() : initial
      const set = (update: T | ((previous: T) => T)) => {
        const next = update instanceof Function ? update(slots[at] as T) : update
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
      let rendering = false
      let updated = false
      // State set by an effect renders again after the running effects commit, as in React.
      render = () => {
        updated = true
        if (rendering) return
        rendering = true
        while (updated) {
          updated = false
          index = 0
          result = hook()
          const effects = pending
          pending = []
          for (const run of effects) run()
        }
        rendering = false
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
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }))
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
vi.mock('../connection/provider', () => ({}))
vi.mock('../connection/selector', () => ({
  useSelectedRuntime: (_provider: unknown, select: (runtime: unknown) => unknown) =>
    select(host.runtime),
}))

const { useForegroundInterval } = await import('./app-active')
const { useKeepScreenOn } = await import('../../tasks/detail/keep-screen-on')
const { useDictationStatus } = await import('../../screens/use-dictation-status')
const { useUsageData } = await import('../../screens/use-usage-data')
const { useMdxTimer } = await import('../../ui/content/use-mdx-timer')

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

it('keeps a stopwatch accurate while it is covered, suspended or paused', () => {
  const card = react.mount(() => useMdxTimer(true))
  vi.advanceTimersByTime(3000)
  expect(card.result().seconds).toBe(3)

  host.focused = false
  card.render()
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(60_000)
  host.focused = true
  card.render()
  expect(card.result().seconds).toBe(63)

  setAppState('background')
  vi.setSystemTime(Date.now() + 600_000)
  setAppState('active')
  expect(card.result().seconds).toBe(663)

  card.result().toggle()
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(30_000)
  expect(card.result()).toMatchObject({ seconds: 663, running: false })
  card.result().toggle()
  vi.advanceTimersByTime(2000)
  expect(card.result()).toMatchObject({ seconds: 665, running: true })
  card.result().reset()
  expect(card.result()).toMatchObject({ seconds: 0, running: false })
  card.unmount()
})

it('finishes a countdown at its deadline during suspension and then stops its timer', () => {
  const card = react.mount(() => useMdxTimer(true, 90))
  vi.advanceTimersByTime(30_000)
  expect(card.result().seconds).toBe(30)
  setAppState('background')
  vi.setSystemTime(Date.now() + 600_000)
  setAppState('active')
  expect(card.result().seconds).toBe(90)
  expect(vi.getTimerCount()).toBe(0)
  card.unmount()
})

it('makes no usage requests from a covered screen and refreshes at once on return', async () => {
  const profile = {
    id: 'computer',
    name: 'Mac',
    connection: { address: 'http://mac.local', token: 'token' },
  } as RuntimeProfile
  const read = vi.fn<() => Promise<never>>(() => Promise.reject(new Error('Unavailable')))
  host.runtime = {
    overviews: [{ profile, connected: true, snapshot: null } as unknown as RuntimeOverview],
    readRuntime: read,
    refreshRuntime: async () => {},
    cacheForRuntime: () => ({ read: async () => null, write: async () => {} }),
  }
  const screen = react.mount(() => useUsageData('all', 'history'))
  await vi.advanceTimersByTimeAsync(0)
  expect(read).toHaveBeenCalled()

  host.focused = false
  screen.render()
  read.mockClear()
  await vi.advanceTimersByTimeAsync(20 * 60_000)
  expect(read).not.toHaveBeenCalled()

  host.focused = true
  screen.render()
  await vi.advanceTimersByTimeAsync(0)
  expect(read).toHaveBeenCalled()
  screen.unmount()
})
