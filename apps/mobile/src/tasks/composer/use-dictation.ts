import { useApplicationState } from '../../runtime/state/application-state'
import { requireOptionalNativeModule } from 'expo'
import type { ExpoSpeechRecognitionModule } from 'expo-speech-recognition'
import type { Locale } from 'expo-localization'
import { AppState, Platform } from 'react-native'
import { useEffect, useSyncExternalStore } from 'react'
import { dictationLanguages, tinyAsrLanguagePacks } from '@dovo/protocol'
import { createDictation, type DictationCallbacks, type DictationDriver } from './dictation'
import { readMobilePreferences } from '../../runtime/preferences/app-preferences'
import { getPhoneTinyAsrModule, isPhoneTinyAsrAvailable } from './phone-tinyasr'

// Optional loading keeps old native builds and web usable until the native module is installed.
const native =
  Platform.OS === 'ios' || Platform.OS === 'android'
    ? requireOptionalNativeModule<typeof ExpoSpeechRecognitionModule>('ExpoSpeechRecognition')
    : null
const tinyAsr = getPhoneTinyAsrModule()
const localization =
  Platform.OS === 'ios' || Platform.OS === 'android'
    ? requireOptionalNativeModule<{
        getLocales: () => Locale[]
      }>('ExpoLocalization')
    : null
const preferredLocales = () => {
  const selected = readMobilePreferences().dictationLanguage
  return selected
    ? [selected]
    : (localization?.getLocales().map((locale) => locale.languageTag) ?? [
        Intl.DateTimeFormat().resolvedOptions().locale,
      ])
}

const systemDriver: DictationDriver | null = native
  ? {
      available: () => native.isRecognitionAvailable(),
      supportsOnDevice: () => native.supportsOnDeviceRecognition(),
      inactive: async () => (await native.getStateAsync()) === 'inactive',
      locales: async () => {
        const result = await native.getSupportedLocales({})
        // iOS reports every supported language as "installed", even without a downloaded model.
        // Let Apple's recognizer choose its available path instead of forcing an unavailable model.
        return {
          ...result,
          installedLocales: Platform.OS === 'ios' ? null : result.installedLocales,
        }
      },
      permissions: () => native.requestPermissionsAsync(),
      start: (options) => native.start(options),
      stop: () => native.stop(),
      abort: () => native.abort(),
      listen: (events) => {
        const subscriptions = [
          native.addListener('start', events.start),
          native.addListener('result', events.result),
          native.addListener('error', events.error),
          native.addListener('audioend', events.audioend),
          native.addListener('end', events.end),
          ...(events.volumechange ? [native.addListener('volumechange', events.volumechange)] : []),
        ]
        return () => subscriptions.forEach((subscription) => subscription.remove())
      },
    }
  : null

const tinyAsrDriver: DictationDriver | null = tinyAsr
  ? {
      available: () => isPhoneTinyAsrAvailable(),
      supportsOnDevice: () => isPhoneTinyAsrAvailable(),
      inactive: async () => (await tinyAsr.getStateAsync()) === 'inactive',
      locales: async () => {
        const status = await tinyAsr.getStatusAsync()
        const installedPackIds = new Set(status.installedTinyAsrPacks)
        const installedBaseCodes = new Set<string>()
        for (const pack of tinyAsrLanguagePacks) {
          if (pack.bundled || installedPackIds.has(pack.id)) {
            for (const code of pack.languages) installedBaseCodes.add(code)
          }
        }
        const allLocales = dictationLanguages.map(([code]) => code)
        const installedLocales = allLocales.filter((tag) => {
          const base = tag.split('-')[0]?.toLowerCase() ?? ''
          return installedBaseCodes.has(base === 'nb' || base === 'nn' ? 'no' : base)
        })
        return {
          locales: allLocales,
          installedLocales: installedLocales.length > 0 ? installedLocales : null,
        }
      },
      permissions: async () => {
        if (Platform.OS === 'android') {
          const audio = await import('expo-audio')
          const result = await audio.AudioModule.requestRecordingPermissionsAsync()
          return { granted: result.granted, restricted: false }
        }
        return tinyAsr.requestPermissionsAsync()
      },
      start: (options) => {
        const prefs = readMobilePreferences()
        const explicit = prefs.dictationLanguage.trim()
        tinyAsr.start({
          lang: explicit || 'auto',
          allowedLanguages: prefs.tinyAsrLanguages,
          iosVoiceProcessingEnabled: options.iosVoiceProcessingEnabled,
        })
      },
      stop: () => tinyAsr.stop(),
      abort: () => tinyAsr.abort(),
      listen: (events) => {
        const subscriptions = [
          tinyAsr.addListener('start', events.start as (event: never) => void),
          tinyAsr.addListener('result', events.result as (event: never) => void),
          tinyAsr.addListener('error', events.error as (event: never) => void),
          tinyAsr.addListener('audioend', events.audioend as (event: never) => void),
          tinyAsr.addListener('end', events.end as (event: never) => void),
          ...(events.volumechange
            ? [tinyAsr.addListener('volumechange', events.volumechange as (event: never) => void)]
            : []),
        ]
        return () => subscriptions.forEach((subscription) => subscription.remove())
      },
    }
  : null

function preferredDriver(): DictationDriver | null {
  if (
    tinyAsrDriver &&
    readMobilePreferences().phoneSpeechEngine !== 'system' &&
    isPhoneTinyAsrAvailable()
  ) {
    return tinyAsrDriver
  }
  return systemDriver ?? tinyAsrDriver
}

let activeDriver: DictationDriver | null = null

const driver: DictationDriver | null =
  tinyAsrDriver || systemDriver
    ? {
        available: () => preferredDriver()?.available() ?? false,
        supportsOnDevice: () => preferredDriver()?.supportsOnDevice() ?? false,
        inactive: async () => (await (activeDriver ?? preferredDriver())?.inactive()) ?? true,
        locales: async () =>
          (await preferredDriver()?.locales()) ?? { locales: [], installedLocales: null },
        permissions: async (onDevice) =>
          (await preferredDriver()?.permissions(onDevice)) ?? { granted: false },
        listen: (events) => {
          const chosen = preferredDriver()
          activeDriver = chosen
          if (!chosen) return () => {}
          const remove = chosen.listen({
            ...events,
            end: () => {
              if (activeDriver === chosen) activeDriver = null
              events.end()
            },
          })
          return () => {
            remove()
            if (activeDriver === chosen) activeDriver = null
          }
        },
        start: (options) => {
          const chosen = activeDriver ?? preferredDriver()
          activeDriver = chosen
          chosen?.start(options)
        },
        stop: () => (activeDriver ?? preferredDriver())?.stop(),
        abort: () => (activeDriver ?? preferredDriver())?.abort(),
      }
    : null

export function createMobileDictation(voiceProcessing = false) {
  return createDictation(
    driver,
    preferredLocales,
    Platform.OS === 'ios' || Number(Platform.Version) >= 33,
    voiceProcessing,
  )
}
export function useDictation() {
  const [dictation] = useApplicationState(createMobileDictation)
  const state = useSyncExternalStore(
    dictation.subscribe,
    dictation.getSnapshot,
    dictation.getSnapshot,
  )
  useEffect(() => {
    dictation.activate()
    void dictation.inspect()
    const subscription = AppState.addEventListener('change', (state) => {
      // Permission dialogs may temporarily make iOS inactive. Only backgrounding ends capture.
      if (state === 'background') dictation.stop()
    })
    return () => {
      subscription.remove()
      dictation.dispose()
    }
  }, [dictation])
  return {
    ...state,
    getLevel: dictation.getLevel,
    subscribeLevel: dictation.subscribeLevel,
    start: (callbacks: DictationCallbacks) => dictation.start(callbacks),
    stop: dictation.stop,
    cancel: dictation.cancel,
    clearError: dictation.clearError,
  }
}
