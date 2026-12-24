import { useContext, useEffect, useRef, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import * as navigation from '../../shell/navigation'

const navigationModule: {
  NavigationContext?: typeof navigation.NavigationContext
  useNavigation?: typeof navigation.useNavigation
} = navigation
const navigationContext = navigationModule.NavigationContext
const useNavigationFocused: () => boolean = navigationContext
  ? () => useContext(navigationContext)?.focused ?? true
  : () => navigationModule.useNavigation?.()?.focused ?? true

const subscribe = (notify: () => void) => {
  const subscription = AppState.addEventListener('change', notify)
  return () => subscription.remove()
}
const active = () => AppState.currentState === 'active'

/** Timers belong to visible UI; push notifications handle background changes. */
export function useAppActive() {
  return useSyncExternalStore(subscribe, active, active)
}

/** Tabs and stacks keep covered screens mounted, so their timers, polling and animations must stop
 * when another screen takes focus. UI outside a screen follows the app alone. */
export function useScreenActive() {
  return useAppActive() && useNavigationFocused()
}

/** Runs at once whenever the screen becomes active, so returning to it never shows a stale value. */
export function useForegroundInterval(callback: () => void, interval: number | null) {
  const latest = useRef(callback)
  latest.current = callback
  const screenActive = useScreenActive()
  useEffect(() => {
    if (!screenActive || interval === null) return
    latest.current()
    const timer = setInterval(() => latest.current(), interval)
    return () => clearInterval(timer)
  }, [screenActive, interval])
}

/** iOS reports `inactive` for Face ID, Control Center, the app switcher and permission prompts.
 * Connections and network polling keep their state until the app reaches the background. */
export function nextAppForeground(previous: boolean, state: string | null | undefined) {
  if (state === 'active') return true
  if (state === 'background') return false
  return previous
}

/** Calls `listener` when the app returns from the background. A return from `inactive` is not a
 * resume, so a Face ID prompt does not start a new burst of requests. */
export function subscribeAppResume(listener: () => void) {
  let foreground = nextAppForeground(false, AppState.currentState)
  const subscription = AppState.addEventListener('change', (state) => {
    const previous = foreground
    foreground = nextAppForeground(previous, state)
    if (!previous && foreground) listener()
  })
  return () => subscription.remove()
}
