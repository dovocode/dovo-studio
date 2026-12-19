import { modelCatalogSchema, modelDiscoveryInput, type ModelCatalog } from '@dovo/protocol'
import { Schema } from 'effect'
import { requireOptionalNativeModule } from 'expo'
import * as ExpoLinking from 'expo-linking'
import { router } from 'expo-router'
import { useEffect, useMemo, useRef } from 'react'
import { Platform } from 'react-native'
import * as runtimeProvider from '../runtime/connection/provider'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { useMobilePreferences } from '../runtime/preferences/app-preferences'
import { useAppActive } from '../runtime/state/app-active'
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
  keyboardCatalogContentKey,
  sameKeyboardBridgeRuntime,
  selectKeyboardBridgeRuntime,
} from './keyboard-bridge-selector'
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
export {
  keyboardCatalogContentKey,
  sameKeyboardBridgeRuntime,
  selectKeyboardBridgeRuntime,
} from './keyboard-bridge-selector'

const cachedModelCatalogSchema = Schema.NullOr(modelCatalogSchema)
const CATALOG_DEBOUNCE_MS = 750
const DISCOVERY_FAILURE_TTL_MS = 5 * 60_000
const CLIPBOARD_SYNC_INTERVAL_MS = 30_000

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
    selectKeyboardBridgeRuntime,
    sameKeyboardBridgeRuntime,
  )

  const appActive = useAppActive()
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
  const quickAiRetryAfterRef = useRef<Map<string, number>>(new Map())
  const modelCatalogCacheRef = useRef<Map<string, Map<string, ModelCatalog>>>(new Map())
  const modelRetryAfterRef = useRef<Map<string, number>>(new Map())
  const lastCatalogKeyRef = useRef<string | null>(null)
  const latestRuntimeRef = useRef({ profiles, overviews, readRuntime })
  latestRuntimeRef.current = { profiles, overviews, readRuntime }

  // Stable key of connected encrypted-clipboard-capable runtime IDs so clipboard sync only runs
  // on app foreground, 30s cadence, or when a clipboard-capable computer connects/disconnects.
  const connectedClipboardKey = useMemo(
    () =>
      profiles
        .filter((profile) => {
          const overview = overviews.find((item) => item.profile.id === profile.id)
          return (
            overview?.connected === true && overview.snapshot?.encryptedClipboardSupported === true
          )
        })
        .map((profile) => {
          const overview = overviews.find((item) => item.profile.id === profile.id)
          return overview?.snapshot?.runtimeId ?? profile.connection.runtimeId ?? profile.id
        })
        .sort()
        .join(','),
    [profiles, overviews],
  )

  useEffect(() => {
    if (Platform.OS === 'web' || !appActive) return
    let active = true

    const syncCatalog = async () => {
      const now = Date.now()
      // Refresh Quick AI models for online runtimes that advertise support and aren't cached or backed off.
      const onlineQuickAi = profiles.filter((profile) => {
        const overview = overviews.find((o) => o.profile.id === profile.id)
        const retryAfter = quickAiRetryAfterRef.current.get(profile.id) ?? 0
        return (
          overview?.connected &&
          overview.snapshot?.quickAiSupported === true &&
          !quickAiCacheRef.current.has(profile.id) &&
          now >= retryAfter
        )
      })
      await Promise.all(
        onlineQuickAi.map(async (profile) => {
          const overview = overviews.find((o) => o.profile.id === profile.id)
          try {
            const res = await fetchQuickAiOptions(profile, {
              cachedSnapshot: overview?.snapshot ?? null,
            })
            if (!active) return
            if (res.status === 'ready') {
              quickAiCacheRef.current.set(profile.id, res.models)
              quickAiRetryAfterRef.current.delete(profile.id)
            } else {
              quickAiRetryAfterRef.current.set(profile.id, Date.now() + DISCOVERY_FAILURE_TTL_MS)
            }
          } catch {
            quickAiRetryAfterRef.current.set(profile.id, Date.now() + DISCOVERY_FAILURE_TTL_MS)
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
          const missing = harnesses.filter((h) => {
            const hKey = keyboardHarnessKey(h)
            if (runtimeMap.has(hKey)) return false
            const retryKey = `${profile.id}:${hKey}`
            return Date.now() >= (modelRetryAfterRef.current.get(retryKey) ?? 0)
          })
          await Promise.all(
            missing.map(async (harness) => {
              const hKey = keyboardHarnessKey(harness)
              const retryKey = `${profile.id}:${hKey}`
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
                if (!active) return
                if (catalog && catalog.models.length > 0) {
                  runtimeMap.set(hKey, catalog)
                  modelRetryAfterRef.current.delete(retryKey)
                } else {
                  modelRetryAfterRef.current.set(retryKey, Date.now() + DISCOVERY_FAILURE_TTL_MS)
                }
              } catch {
                modelRetryAfterRef.current.set(retryKey, Date.now() + DISCOVERY_FAILURE_TTL_MS)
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
      const contentKey = keyboardCatalogContentKey(catalog)
      if (contentKey === lastCatalogKeyRef.current) return
      lastCatalogKeyRef.current = contentKey
      await writeKeyboardCatalog(catalog)
    }

    // Coalesce bursts of startup/connection updates into a single catalog write.
    const delayMs = lastCatalogKeyRef.current === null ? 0 : CATALOG_DEBOUNCE_MS
    const timer = setTimeout(() => {
      void syncCatalog()
    }, delayMs)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [
    appActive,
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

  const clipboardInFlightRef = useRef(false)

  // Periodic foreground-only E2E clipboard sync decoupled from snapshot/overview churn.
  useEffect(() => {
    if (Platform.OS === 'web' || !appActive || !connectedClipboardKey) return
    let active = true

    const syncClipboardOnce = async () => {
      if (!active || clipboardInFlightRef.current) return
      clipboardInFlightRef.current = true
      try {
        const syncState = await readKeyboardClipboardSyncState()
        if (!active || !syncState?.enabled || !syncState.runtimeId || !syncState.vault) return
        const {
          profiles: latestProfiles,
          overviews: latestOverviews,
          readRuntime: latestReadRuntime,
        } = latestRuntimeRef.current
        const matched = latestProfiles.find((profile) => {
          const overview = latestOverviews.find((item) => item.profile.id === profile.id)
          const rid = overview?.snapshot?.runtimeId ?? profile.connection.runtimeId
          return (
            rid === syncState.runtimeId &&
            overview?.connected === true &&
            overview.snapshot?.encryptedClipboardSupported === true
          )
        })
        if (!matched) return
        const current = await readKeyboardClipboardHistory()
        const pushEntries = syncState.autoShare
          ? current.filter((item) => item.source === 'local').slice(0, 10)
          : []
        await exchangeClipboardHistory({
          profile: matched,
          syncState,
          readRuntime: latestReadRuntime,
          pushEntries,
        })
      } catch {
        // Keep local clips intact and retry on next cycle or manual sync.
      } finally {
        clipboardInFlightRef.current = false
      }
    }

    void syncClipboardOnce()
    const timer = setInterval(() => {
      void syncClipboardOnce()
    }, CLIPBOARD_SYNC_INTERVAL_MS)

    return () => {
      active = false
      clearInterval(timer)
    }
  }, [appActive, connectedClipboardKey])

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
