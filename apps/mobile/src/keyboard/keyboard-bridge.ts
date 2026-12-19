import { modelCatalogSchema, modelDiscoveryInput, type ModelCatalog } from '@dovo/protocol'
import { Schema } from 'effect'
import { requireOptionalNativeModule } from 'expo'
import * as ExpoLinking from 'expo-linking'
import { router } from 'expo-router'
import { useEffect, useMemo, useRef } from 'react'
import { Platform } from 'react-native'
import * as runtimeProvider from '../runtime/connection/provider'
import { sameRuntimeSlice, useSelectedRuntime } from '../runtime/connection/selector'
import { useMobilePreferences } from '../runtime/preferences/app-preferences'
import { fetchQuickAiOptions } from '../shell/quick-ai-client'
import { claimLaunchRoute } from '../shell/launch-route'
import { taskHref } from '../shell/task-route'
import { createMobileTheme, useTheme } from '../ui/theme'
import {
  readKeyboardClipboardHistory,
  readKeyboardClipboardSyncState,
  writeKeyboardCatalog,
} from './keyboard-native'
import { exchangeClipboardHistory } from './keyboard-clipboard-sync'
import {
  buildKeyboardRuntimeCatalog,
  keyboardDiscoveryHarnesses,
  keyboardHarnessKey,
  type KeyboardQuickAiModel,
  type KeyboardThemePalette,
} from './keyboard-store'
import { parseKeyboardDeepLink } from './keyboard-links'
export { parseKeyboardDeepLink, type KeyboardDeepLink } from './keyboard-links'
export { recordLocalKeyboardClipboard } from './keyboard-clipboard'

const cachedModelCatalogSchema = Schema.NullOr(modelCatalogSchema)

type ExpoLinkingNativeModule = {
  addListener?: (
    eventName: 'onURLReceived',
    listener: (event: { url?: string }) => void,
  ) => { remove(): void }
}

/**
 * Keeps the iOS Keyboard Extension and Android IME catalog in sync with paired computers,
 * popularity-sorted projects, models, and Quick AI options, and handles `dovo://keyboard-*` links.
 */
export function useKeyboardBridge(): void {
  const { profiles, overviews, selectedId, readRuntime } = useSelectedRuntime(
    runtimeProvider,
    (runtime) => ({
      profiles: runtime.profiles,
      overviews: runtime.overviews,
      selectedId: runtime.profile?.id ?? null,
      readRuntime: runtime.readRuntime,
    }),
    sameRuntimeSlice,
  )

  const preferences = useMobilePreferences()
  const activeTheme = useTheme()
  const keyboardTheme = useMemo<KeyboardThemePalette>(() => {
    const opts = {
      highContrast: activeTheme.highContrast,
      skin: activeTheme.skin,
      customSkins: activeTheme.customSkin ? [activeTheme.customSkin] : [],
    }
    const darkColors = createMobileTheme(activeTheme.palette, 'dark', undefined, opts).colors
    const lightColors = createMobileTheme(activeTheme.palette, 'light', undefined, opts).colors
    const pick = (c: typeof darkColors) => ({
      background: c.background,
      surface: c.surface,
      elevated: c.elevated,
      border: c.border,
      text: c.text,
      muted: c.muted,
      accent: c.accent,
      selection: c.selection,
      onAccent: c.onAccent,
    })
    return { dark: pick(darkColors), light: pick(lightColors) }
  }, [activeTheme.palette, activeTheme.skin, activeTheme.customSkin, activeTheme.highContrast])

  const quickAiCacheRef = useRef<Map<string, readonly KeyboardQuickAiModel[]>>(new Map())
  const modelCatalogCacheRef = useRef<Map<string, Map<string, ModelCatalog>>>(new Map())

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

      // Populate real model catalogs (including favorites & reasoning levels) for online runtimes.
      const onlineRuntimes = profiles.filter((profile) => {
        const overview = overviews.find((o) => o.profile.id === profile.id)
        return overview?.connected && Boolean(overview.snapshot)
      })
      await Promise.all(
        onlineRuntimes.map(async (profile) => {
          const overview = overviews.find((o) => o.profile.id === profile.id)
          const harnesses = keyboardDiscoveryHarnesses(overview?.snapshot).slice(0, 8)
          let runtimeMap = modelCatalogCacheRef.current.get(profile.id)
          if (!runtimeMap) {
            runtimeMap = new Map()
            modelCatalogCacheRef.current.set(profile.id, runtimeMap)
          }
          const missing = harnesses.filter((h) => !runtimeMap.has(keyboardHarnessKey(h)))
          await Promise.all(
            missing.map(async (harness) => {
              const hKey = keyboardHarnessKey(harness)
              const discovery = modelDiscoveryInput(harness)
              try {
                let catalog = await readRuntime(
                  profile,
                  '/api/agents/models/cached',
                  discovery,
                  cachedModelCatalogSchema,
                )
                if (!catalog || catalog.models.length === 0) {
                  catalog = await readRuntime(
                    profile,
                    '/api/agents/models',
                    { ...discovery, refresh: false },
                    modelCatalogSchema,
                  )
                }
                if (active && catalog && catalog.models.length > 0) {
                  runtimeMap.set(hKey, catalog)
                }
              } catch {
                // Keep syncing catalog even if one harness model discovery fails.
              }
            }),
          )
        }),
      )

      if (!active) return
      const catalog = buildKeyboardRuntimeCatalog({
        profiles,
        overviews,
        selectedRuntimeId: selectedId,
        quickAiModelsByRuntime: quickAiCacheRef.current,
        modelCatalogsByRuntime: modelCatalogCacheRef.current,
        dictationPreferences: {
          defaultDictationRuntimeId: preferences.defaultDictationRuntimeId,
          runtimeDictationIds: preferences.runtimeDictationIds,
          dictationModelId: preferences.dictationModelId,
          dictationLanguage: preferences.dictationLanguage,
        },
        theme: keyboardTheme,
      })
      await writeKeyboardCatalog(catalog)
    }

    void syncCatalog()
    return () => {
      active = false
    }
  }, [
    profiles,
    overviews,
    selectedId,
    readRuntime,
    keyboardTheme,
    preferences.defaultDictationRuntimeId,
    preferences.runtimeDictationIds,
    preferences.dictationModelId,
    preferences.dictationLanguage,
  ])

  // Periodic background E2E clipboard sync with the selected paired computer when enabled.
  useEffect(() => {
    if (Platform.OS === 'web') return
    let active = true
    let inFlight = false

    const syncClipboardOnce = async () => {
      if (!active || inFlight) return
      const syncState = await readKeyboardClipboardSyncState()
      if (!active || !syncState?.enabled || !syncState.runtimeId || !syncState.vault) return
      const matched = profiles.find((profile) => {
        const overview = overviews.find((item) => item.profile.id === profile.id)
        const rid = overview?.snapshot?.runtimeId ?? profile.connection.runtimeId
        return (
          rid === syncState.runtimeId &&
          overview?.connected === true &&
          overview.snapshot?.encryptedClipboardSupported === true
        )
      })
      if (!matched) return
      inFlight = true
      try {
        const current = await readKeyboardClipboardHistory()
        const pushEntries = syncState.autoShare
          ? current.filter((item) => item.source === 'local').slice(0, 10)
          : []
        await exchangeClipboardHistory({
          profile: matched,
          syncState,
          readRuntime,
          pushEntries,
        })
      } catch {
        // Keep local clips intact and retry on next cycle or manual sync.
      } finally {
        inFlight = false
      }
    }

    void syncClipboardOnce()
    const timer = setInterval(() => {
      void syncClipboardOnce()
    }, 30_000)

    return () => {
      active = false
      clearInterval(timer)
    }
  }, [profiles, overviews, readRuntime])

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
