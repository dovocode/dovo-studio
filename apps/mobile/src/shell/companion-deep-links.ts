import { requireOptionalNativeModule } from 'expo'
import * as ExpoLinking from 'expo-linking'
import { useEffect } from 'react'
import { parseCompanionDeepLink } from './companion-links'
import { claimLaunchRoute } from './launch-route'
import { openQuickOpen } from './quick-open'

type ExpoLinkingNativeModule = {
  addListener?: (
    eventName: 'onURLReceived',
    listener: (event: { url?: string }) => void,
  ) => { remove(): void }
}

/**
 * Listens for cold-start and warm-start `dovo://quick-ai` and `dovo://search` deep links
 * from iOS App Shortcuts/Siri, iOS Home Screen Quick Actions, Widgets, and Android App Shortcuts.
 * Always opens the launcher for review; never submits prompts automatically.
 */
export function useCompanionDeepLinks() {
  useEffect(() => {
    let active = true
    const handleUrl = (url: string | null | undefined) => {
      if (!active || !url) return
      const target = parseCompanionDeepLink(url)
      if (!target) return
      claimLaunchRoute()
      openQuickOpen(target)
    }

    const syncInitial = ExpoLinking.getLinkingURL()
    if (syncInitial) {
      handleUrl(syncInitial)
    } else {
      void ExpoLinking.getInitialURL()
        .then((initialUrl) => handleUrl(initialUrl))
        .catch(() => {})
    }

    const linkingSubscription = ExpoLinking.addEventListener('url', (event) => {
      handleUrl(event.url)
    })

    const nativeLinking = requireOptionalNativeModule<ExpoLinkingNativeModule>('ExpoLinking')
    const nativeSubscription = nativeLinking?.addListener?.('onURLReceived', (event) => {
      handleUrl(event?.url)
    })

    return () => {
      active = false
      linkingSubscription.remove()
      nativeSubscription?.remove()
    }
  }, [])
}
