import { requireOptionalNativeModule } from 'expo'
import { Linking, Platform } from 'react-native'
import {
  DEFAULT_KEYBOARD_CONFIG,
  parseClipboardHistory,
  parseKeyboardConfig,
  parseSnippets,
  type KeyboardClipboardEntry,
  type KeyboardConfig,
  type KeyboardPendingDictation,
  type KeyboardRuntimeCatalog,
  type KeyboardSnippet,
} from './keyboard-store'

export type NativeKeyboardStatus = {
  readonly supported: boolean
  readonly enabled: boolean
  readonly fullAccessLikely: boolean
  readonly active?: boolean
  readonly platform: 'ios' | 'android' | 'web'
}

type DovoKeyboardNativeModule = {
  readFile(name: string): Promise<string | null>
  writeFile(name: string, content: string): Promise<boolean>
  getStatus(): Promise<{
    enabled?: boolean
    fullAccessLikely?: boolean
    active?: boolean
  }>
  openKeyboardSettings(): Promise<boolean>
  showInputMethodPicker?: () => Promise<boolean>
}

const nativeKeyboard = requireOptionalNativeModule<DovoKeyboardNativeModule>('DovoKeyboard')

const FILE_NAMES = {
  clipboardHistory: 'clipboard-history.json',
  snippets: 'snippets.json',
  config: 'config.json',
  catalog: 'catalog.json',
  pendingDictation: 'pending-dictation.json',
} as const

// In-memory fallback for web, Storybook, or dev clients built before adding the native module.
const memoryStore = new Map<string, string>()

async function readStoreFile(name: string): Promise<string | null> {
  if (nativeKeyboard?.readFile) {
    try {
      return await nativeKeyboard.readFile(name)
    } catch {
      return memoryStore.get(name) ?? null
    }
  }
  return memoryStore.get(name) ?? null
}

async function writeStoreFile(name: string, content: string): Promise<void> {
  memoryStore.set(name, content)
  if (nativeKeyboard?.writeFile) {
    try {
      await nativeKeyboard.writeFile(name, content)
    } catch {
      // Keep the in-memory copy if shared container storage is unavailable (e.g. Simulator tests).
    }
  }
}

export async function getKeyboardStatus(): Promise<NativeKeyboardStatus> {
  const platform = Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web'
  if (!nativeKeyboard?.getStatus) {
    return {
      supported: platform !== 'web',
      enabled: false,
      fullAccessLikely: platform === 'android',
      platform,
    }
  }
  try {
    const status = await nativeKeyboard.getStatus()
    return {
      supported: true,
      enabled: Boolean(status.enabled),
      fullAccessLikely: Boolean(status.fullAccessLikely),
      active: status.active,
      platform,
    }
  } catch {
    return {
      supported: platform !== 'web',
      enabled: false,
      fullAccessLikely: false,
      platform,
    }
  }
}

export async function openSystemKeyboardSettings(): Promise<void> {
  if (nativeKeyboard?.openKeyboardSettings) {
    const opened = await nativeKeyboard.openKeyboardSettings()
    if (opened) return
  }
  if (Platform.OS === 'ios') {
    await Linking.openSettings()
  }
}

export async function showAndroidInputMethodPicker(): Promise<boolean> {
  if (Platform.OS !== 'android' || !nativeKeyboard?.showInputMethodPicker) return false
  try {
    return await nativeKeyboard.showInputMethodPicker()
  } catch {
    return false
  }
}

export async function readKeyboardConfig(): Promise<KeyboardConfig> {
  return parseKeyboardConfig(await readStoreFile(FILE_NAMES.config))
}

export async function writeKeyboardConfig(config: KeyboardConfig): Promise<void> {
  await writeStoreFile(FILE_NAMES.config, JSON.stringify(config))
}

export async function readKeyboardClipboardHistory(): Promise<readonly KeyboardClipboardEntry[]> {
  return parseClipboardHistory(await readStoreFile(FILE_NAMES.clipboardHistory))
}

export async function writeKeyboardClipboardHistory(
  entries: readonly KeyboardClipboardEntry[],
): Promise<void> {
  await writeStoreFile(FILE_NAMES.clipboardHistory, JSON.stringify(entries))
}

export async function readKeyboardSnippets(): Promise<readonly KeyboardSnippet[]> {
  return parseSnippets(await readStoreFile(FILE_NAMES.snippets))
}

export async function writeKeyboardSnippets(snippets: readonly KeyboardSnippet[]): Promise<void> {
  await writeStoreFile(FILE_NAMES.snippets, JSON.stringify(snippets))
}

export async function writeKeyboardCatalog(catalog: KeyboardRuntimeCatalog): Promise<void> {
  await writeStoreFile(FILE_NAMES.catalog, JSON.stringify(catalog))
}

export async function writePendingKeyboardDictation(
  dictation: KeyboardPendingDictation | null,
): Promise<void> {
  await writeStoreFile(FILE_NAMES.pendingDictation, dictation ? JSON.stringify(dictation) : '')
}

export function defaultKeyboardConfig(): KeyboardConfig {
  return DEFAULT_KEYBOARD_CONFIG
}
