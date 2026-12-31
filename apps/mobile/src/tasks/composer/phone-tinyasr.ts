import { requireOptionalNativeModule } from 'expo'
import { Platform } from 'react-native'
import {
  resolveTinyAsrLanguagePacks,
  type DictationLanguage,
  type TinyAsrLanguagePackSpec,
} from '@dovo/protocol'
import type {
  ExpoSpeechRecognitionErrorEvent,
  ExpoSpeechRecognitionResultEvent,
} from 'expo-speech-recognition'

export interface PhoneTinyAsrStatus {
  readonly engine: boolean
  readonly model: boolean
  readonly installedTinyAsrPacks: readonly string[]
  readonly downloading: boolean
  readonly downloaded: number
  readonly downloadTotalBytes: number
}

interface NativeSubscription {
  remove: () => void
}

interface NativeDovoTinyAsrModule {
  isAvailable: () => boolean
  getStateAsync: () => Promise<string>
  getStatusAsync: () => Promise<PhoneTinyAsrStatus>
  requestPermissionsAsync: () => Promise<{ granted: boolean; restricted?: boolean }>
  downloadPacksAsync: (packs: readonly TinyAsrLanguagePackSpec[]) => Promise<PhoneTinyAsrStatus>
  cancelDownload: () => void
  start: (options: {
    lang?: string
    allowedLanguages?: readonly string[]
    iosVoiceProcessingEnabled?: boolean
  }) => void
  stop: () => void
  abort: () => void
  addListener: (eventName: string, listener: (event: never) => void) => NativeSubscription
}

const native =
  Platform.OS === 'ios' || Platform.OS === 'android'
    ? requireOptionalNativeModule<NativeDovoTinyAsrModule>('DovoTinyAsr')
    : null

export function getPhoneTinyAsrModule(): NativeDovoTinyAsrModule | null {
  return native
}

export function isPhoneTinyAsrAvailable(): boolean {
  try {
    return native?.isAvailable() === true
  } catch {
    return false
  }
}

export async function getPhoneTinyAsrStatus(): Promise<PhoneTinyAsrStatus> {
  if (!native) {
    return {
      engine: false,
      model: false,
      installedTinyAsrPacks: [],
      downloading: false,
      downloaded: 0,
      downloadTotalBytes: 0,
    }
  }
  return native.getStatusAsync()
}

export async function downloadPhoneTinyAsrLanguages(
  languages: readonly DictationLanguage[],
): Promise<PhoneTinyAsrStatus> {
  if (!native) throw new Error('TinyASR is not bundled in this mobile build.')
  const packs = resolveTinyAsrLanguagePacks(languages)
  return native.downloadPacksAsync(packs)
}

export function cancelPhoneTinyAsrDownload(): void {
  native?.cancelDownload()
}

export function subscribePhoneTinyAsrDownloadProgress(
  listener: (status: PhoneTinyAsrStatus) => void,
): () => void {
  if (!native) return () => {}
  const sub = native.addListener('downloadProgress', listener as (event: never) => void)
  return () => sub.remove()
}

export type PhoneTinyAsrEvents = {
  start: () => void
  result: (event: ExpoSpeechRecognitionResultEvent) => void
  error: (event: ExpoSpeechRecognitionErrorEvent) => void
  audioend: () => void
  end: () => void
  volumechange?: (event: { value: number }) => void
}
