import { modelCatalogSchema, modelDiscoveryInput, type ModelCatalog } from '@dovo/protocol'
import { Schema } from 'effect'
import { requireOptionalNativeModule } from 'expo'
import * as ExpoLinking from 'expo-linking'
import { router } from 'expo-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Platform } from 'react-native'
import * as runtimeProvider from '../runtime/connection/provider'
import { useSelectedRuntime } from '../runtime/connection/selector'
import { useMobilePreferences } from '../runtime/preferences/app-preferences'
import { useAppActive } from '../runtime/state/app-active'
import { usePowerConstrained } from '../runtime/state/power'
import { fetchQuickAiOptions } from '../shell/quick-ai-client'
import { claimLaunchRoute } from '../shell/launch-route'
import { followLaunchUrl } from '../shell/launch-url'
import { taskHref } from '../shell/task-route'
import { createMobileTheme, useTheme } from '../ui/theme'
import {
  readKeyboardClipboardHistory,
  readKeyboardClipboardSyncState,
  updateKeyboardSnippets,
  writeKeyboardCatalog,
} from './keyboard-native'
import { exchangeClipboardHistory } from './keyboard-clipboard-sync'
import {
  keyboardCatalogContentKey,
  sameKeyboardBridgeRuntime,
  selectKeyboardBridgeRuntime,
} from './keyboard-bridge-selector'
import {
  bridgeSavedPromptsToSnippets,
  buildKeyboardRuntimeCatalog,
  keyboardDiscoveryHarnesses,
  keyboardHarnessKey,
  type KeyboardQuickAiModel,
  type KeyboardThemePalette,
} from './keyboard-store'
import { KeyboardDiscovery } from './keyboard-discovery'
import { createKeyboardLinkReceiver } from './keyboard-links'
export { parseKeyboardDeepLink, type KeyboardDeepLink } from './keyboard-links'
export { recordLocalKeyboardClipboard } from './keyboard-clipboard'
export {
  keyboardCatalogContentKey,
  sameKeyboardBridgeRuntime,
  selectKeyboardBridgeRuntime,
} from './keyboard-bridge-selector'

const cachedModelCatalogSchema = Schema.NullOr(modelCatalogSchema)
const CATALOG_DEBOUNCE_MS = 750
/** Siri and the Watch trust "All clear" for 15 minutes after the catalog's `updatedAt`. */
const CATALOG_CONFIRM_INTERVAL_MS = 5 * 60_000
const CLIPBOARD_SYNC_INTERVAL_MS = 30_000
const CLIPBOARD_SYNC_LOW_POWER_INTERVAL_MS = 120_000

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
  const { profiles, overviews, selectedId, readRuntime, registryLoaded } = useSelectedRuntime(
    runtimeProvider,
    selectKeyboardBridgeRuntime,
    sameKeyboardBridgeRuntime,
  )

  const appActive = useAppActive()
  const powerConstrained = usePowerConstrained()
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

  const [quickAiModels] = useState(() => new KeyboardDiscovery<readonly KeyboardQuickAiModel[]>())
  const [modelCatalogs] = useState(() => new Map<string, KeyboardDiscovery<ModelCatalog>>())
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
    // An empty list makes the Watch delete its device tokens, so wait for the saved computers.
    if (Platform.OS === 'web' || !appActive || !registryLoaded) return
    let active = true

    const syncCatalog = async (confirmUnchanged: boolean) => {
      // Quick AI models for online runtimes that advertise support.
      await Promise.all(
        profiles.map(async (profile) => {
          const overview = overviews.find((o) => o.profile.id === profile.id)
          if (!overview?.connected || overview.snapshot?.quickAiSupported !== true) return
          return quickAiModels.load(profile.id, async () => {
            const res = await fetchQuickAiOptions(profile, { cachedSnapshot: overview.snapshot })
            return res.status === 'ready' ? res.models : undefined
          })
        }),
      )
      if (!active) return

      // Populate real model catalogs (including favorites & reasoning levels) for online runtimes.
      await Promise.all(
        profiles.map(async (profile) => {
          const overview = overviews.find((o) => o.profile.id === profile.id)
          if (!overview?.connected || !overview.snapshot) return
          const catalogs = modelCatalogs.get(profile.id) ?? new KeyboardDiscovery<ModelCatalog>()
          modelCatalogs.set(profile.id, catalogs)
          return Promise.all(
            keyboardDiscoveryHarnesses(overview.snapshot)
              .slice(0, 8)
              .map((harness) =>
                catalogs.load(keyboardHarnessKey(harness), async () => {
                  const discovery = modelDiscoveryInput(harness)
                  const cached = await readRuntime(
                    profile,
                    '/api/agents/models/cached',
                    discovery,
                    cachedModelCatalogSchema,
                  )
                  const catalog = cached?.models.length
                    ? cached
                    : await readRuntime(
                        profile,
                        '/api/agents/models',
                        { ...discovery, refresh: false },
                        modelCatalogSchema,
                      )
                  return catalog.models.length ? catalog : undefined
                }),
              ),
          )
        }),
      )
      if (!active) return

      const catalog = buildKeyboardRuntimeCatalog({
        profiles,
        overviews,
        selectedRuntimeId: selectedId,
        quickAiModelsByRuntime: quickAiModels.values,
        modelCatalogsByRuntime: new Map(
          [...modelCatalogs].map(([id, catalogs]) => [id, catalogs.values]),
        ),
        dictationPreferences: {
          defaultDictationRuntimeId: preferences.defaultDictationRuntimeId,
          runtimeDictationIds: preferences.runtimeDictationIds,
          dictationModelId: preferences.dictationModelId,
          dictationLanguage: preferences.dictationLanguage,
        },
        theme: keyboardTheme,
      })
      const contentKey = keyboardCatalogContentKey(catalog)
      if (!confirmUnchanged && contentKey === lastCatalogKeyRef.current) return
      lastCatalogKeyRef.current = contentKey
      await writeKeyboardCatalog(catalog)
    }

    // Coalesce bursts of startup/connection updates into a single catalog write.
    const delayMs = lastCatalogKeyRef.current === null ? 0 : CATALOG_DEBOUNCE_MS
    const timer = setTimeout(() => {
      void syncCatalog(false)
    }, delayMs)
    const confirmation = setInterval(() => void syncCatalog(true), CATALOG_CONFIRM_INTERVAL_MS)
    return () => {
      active = false
      clearTimeout(timer)
      clearInterval(confirmation)
    }
  }, [
    appActive,
    registryLoaded,
    profiles,
    overviews,
    selectedId,
    readRuntime,
    keyboardTheme,
    quickAiModels,
    modelCatalogs,
    preferences.defaultDictationRuntimeId,
    preferences.runtimeDictationIds,
    preferences.dictationModelId,
    preferences.dictationLanguage,
  ])

  useEffect(() => {
    // Before saved computers load, an empty list would remove their prompts.
    if (Platform.OS === 'web' || !appActive || !profiles.length) return
    void updateKeyboardSnippets((snippets) => bridgeSavedPromptsToSnippets(snippets, overviews))
  }, [appActive, profiles, overviews])

  const clipboardInFlightRef = useRef(false)

  // Periodic foreground-only E2E clipboard sync decoupled from snapshot/overview churn.
  // Only schedule a recurring timer when encrypted clipboard sync is actually enabled.
  useEffect(() => {
    if (Platform.OS === 'web' || !appActive || !connectedClipboardKey) return
    let active = true
    let timer: ReturnType<typeof setInterval> | undefined

    const syncClipboardOnce = async (): Promise<boolean> => {
      if (!active || clipboardInFlightRef.current) return false
      clipboardInFlightRef.current = true
      try {
        const syncState = await readKeyboardClipboardSyncState()
        if (!active || !syncState?.enabled || !syncState.runtimeId || !syncState.vault) return false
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
        if (!matched) return true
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
        return true
      } catch {
        // Keep local clips intact and retry on next cycle or manual sync.
        return true
      } finally {
        clipboardInFlightRef.current = false
      }
    }

    const intervalMs = powerConstrained
      ? CLIPBOARD_SYNC_LOW_POWER_INTERVAL_MS
      : CLIPBOARD_SYNC_INTERVAL_MS
    void syncClipboardOnce().then((enabled) => {
      if (!active || !enabled) return
      timer = setInterval(() => {
        void syncClipboardOnce().then((stillEnabled) => {
          if (!stillEnabled && timer) {
            clearInterval(timer)
            timer = undefined
          }
        })
      }, intervalMs)
    })

    return () => {
      active = false
      if (timer) clearInterval(timer)
    }
  }, [appActive, connectedClipboardKey, powerConstrained])

  useEffect(() => {
    let active = true
    const receive = createKeyboardLinkReceiver((link) => {
      claimLaunchRoute()
      // Expo Router can already show this screen for the same link. Navigate keeps one entry.
      if (link.kind === 'dictate') {
        router.navigate('/settings/keyboard?setting=dictate')
      } else if (link.kind === 'settings') {
        router.navigate('/settings/keyboard')
      } else {
        router.navigate(taskHref(link.runtimeId, link.taskId))
      }
    })
    const handleUrl = (url: string | null | undefined) => {
      if (active) receive(url)
    }

    const stopLaunchUrl = followLaunchUrl('keyboard', handleUrl)

    const linkingSub = ExpoLinking.addEventListener('url', (event) => handleUrl(event.url))
    const nativeLinking = requireOptionalNativeModule<ExpoLinkingNativeModule>('ExpoLinking')
    const nativeSub = nativeLinking?.addListener?.('onURLReceived', (event) =>
      handleUrl(event?.url),
    )

    return () => {
      active = false
      stopLaunchUrl()
      linkingSub.remove()
      nativeSub?.remove()
    }
  }, [])
}
