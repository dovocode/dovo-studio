import { requireOptionalNativeModule } from 'expo'
import * as ExpoLinking from 'expo-linking'
import { randomUUID } from 'expo-crypto'
import { router } from 'expo-router'
import { useEffect, useRef } from 'react'
import { Platform } from 'react-native'
import * as runtimeProvider from '../runtime/connection/provider'
import { sameRuntimeSlice, useSelectedRuntime } from '../runtime/connection/selector'
import { fetchQuickAiOptions } from '../shell/quick-ai-client'
import { claimLaunchRoute } from '../shell/launch-route'
import { taskHref } from '../shell/task-route'
import {
  readKeyboardClipboardHistory,
  readKeyboardConfig,
  writeKeyboardCatalog,
  writeKeyboardClipboardHistory,
} from './keyboard-native'
import {
  buildKeyboardRuntimeCatalog,
  recordClipboardEntry,
  type KeyboardQuickAiModel,
} from './keyboard-store'
import { parseKeyboardDeepLink } from './keyboard-links'
export { parseKeyboardDeepLink, type KeyboardDeepLink } from './keyboard-links'

type ExpoLinkingNativeModule = {
  addListener?: (
    eventName: 'onURLReceived',
    listener: (event: { url?: string }) => void,
  ) => { remove(): void }
}

/** Records text copied inside Dovo Studio into the shared system keyboard clipboard history. */
export async function recordLocalKeyboardClipboard(
  text: string,
  sourceLabel?: string,
): Promise<void> {
  if (Platform.OS === 'web') return
  const trimmed = text.trim()
  if (!trimmed) return
  try {
    const config = await readKeyboardConfig()
    if (!config.clipboardCaptureEnabled) return
    const existing = await readKeyboardClipboardHistory()
    const updated = recordClipboardEntry(existing, {
      id: randomUUID(),
      text: trimmed,
      source: 'local',
      ...(sourceLabel ? { sourceLabel } : {}),
    })
    await writeKeyboardClipboardHistory(updated)
  } catch {
    // Non-fatal: copying in the app must never fail if shared keyboard storage is unavailable.
  }
}

/**
 * Keeps the iOS Keyboard Extension and Android IME catalog in sync with paired computers,
 * popularity-sorted projects, models, and Quick AI options, and handles `dovo://keyboard-*` links.
 */
export function useKeyboardBridge(): void {
  const { profiles, overviews, selectedId } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      profiles: runtime.profiles,
      overviews: runtime.overviews,
      selectedId: runtime.profile?.id ?? null,
    }),
    sameRuntimeSlice,
  )

  const quickAiCacheRef = useRef<Map<string, readonly KeyboardQuickAiModel[]>>(new Map())

  useEffect(() => {
    if (Platform.OS === 'web') return
    let active = true

    const syncCatalog = async () => {
      // Refresh Quick AI models for online runtimes that advertise support and aren't cached yet.
      const onlineQuickAi = profiles.filter((profile) => {
        const overview = overviews.find((o) => o.profile.id === profile.id)
        return (
          overview?.connected &&
          overview.snapshot?.quickAiSupported === true &&
          !quickAiCacheRef.current.has(profile.id)
        )
      })
      await Promise.all(
        onlineQuickAi.map(async (profile) => {
          const overview = overviews.find((o) => o.profile.id === profile.id)
          try {
            const res = await fetchQuickAiOptions(profile, {
              cachedSnapshot: overview?.snapshot ?? null,
            })
            if (active && res.status === 'ready') {
              quickAiCacheRef.current.set(profile.id, res.models)
            }
          } catch {
            // Keep syncing catalog even if Quick AI options fetch fails transiently.
          }
        }),
      )
      if (!active) return
      const catalog = buildKeyboardRuntimeCatalog({
        profiles,
        overviews,
        selectedRuntimeId: selectedId,
        quickAiModelsByRuntime: quickAiCacheRef.current,
      })
      await writeKeyboardCatalog(catalog)
    }

    void syncCatalog()
    return () => {
      active = false
    }
  }, [profiles, overviews, selectedId])

  useEffect(() => {
    let active = true
    const handleUrl = (url: string | null | undefined) => {
      if (!active) return
      const link = parseKeyboardDeepLink(url)
      if (!link) return
      claimLaunchRoute()
      if (link.kind === 'dictate') {
        router.push('/settings/keyboard?setting=dictate')
      } else if (link.kind === 'settings') {
        router.push('/settings/keyboard')
      } else if (link.kind === 'thread') {
        router.push(taskHref(link.runtimeId, link.taskId))
      }
    }

    const syncInitial = ExpoLinking.getLinkingURL()
    if (syncInitial) {
      handleUrl(syncInitial)
    } else {
      void ExpoLinking.getInitialURL()
        .then((initialUrl) => handleUrl(initialUrl))
        .catch(() => {})
    }

    const linkingSub = ExpoLinking.addEventListener('url', (event) => handleUrl(event.url))
    const nativeLinking = requireOptionalNativeModule<ExpoLinkingNativeModule>('ExpoLinking')
    const nativeSub = nativeLinking?.addListener?.('onURLReceived', (event) =>
      handleUrl(event?.url),
    )

    return () => {
      active = false
      linkingSub.remove()
      nativeSub?.remove()
    }
  }, [])
}
