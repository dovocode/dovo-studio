import { useEffect, useRef } from 'react'
import { router, useRootNavigationState } from 'expo-router'
import * as QuickActions from 'expo-quick-actions'
import { resolveQuickActionTarget, type QuickActionResolution } from './companion-links'
import { claimLaunchRoute } from './launch-route'
import { openQuickOpen } from './quick-open'

let consumedInitial = false

function runResolution(resolution: QuickActionResolution) {
  if (resolution.kind === 'launcher') {
    claimLaunchRoute()
    openQuickOpen(resolution.target)
    return
  }
  router.navigate(resolution.href)
}

export function TaskQuickActions() {
  const navigation = useRootNavigationState()
  const navigationReady = useRef(false)
  navigationReady.current = !!navigation?.key
  const pending = useRef<QuickActionResolution | null>(null)

  useEffect(() => {
    if (!navigation?.key) return
    const next =
      pending.current ??
      (!consumedInitial ? resolveQuickActionTarget(QuickActions.initial?.id) : null)
    if (!next) return
    pending.current = null
    consumedInitial = true
    runResolution(next)
  }, [navigation?.key])

  useEffect(() => {
    let current = true
    const open = (action: QuickActions.Action) => {
      if (!current) return
      const resolution = resolveQuickActionTarget(action.id)
      if (!resolution) return
      if (resolution.kind === 'launcher') {
        runResolution(resolution)
      } else if (navigationReady.current) {
        runResolution(resolution)
      } else {
        pending.current = resolution
      }
    }
    const subscription = QuickActions.addListener(open)
    // Static shortcuts are declared natively on both iOS (Info.plist UIApplicationShortcutItems)
    // and Android (res/xml/shortcuts.xml). Clear stale dynamic items so upgrades never duplicate them.
    void QuickActions.isSupported()
      .then(async (supported) => {
        if (supported && current) await QuickActions.setItems([])
      })
      .catch((cause: unknown) => console.error('Could not configure app shortcuts:', cause))
    return () => {
      current = false
      subscription.remove()
    }
  }, [])

  return null
}
