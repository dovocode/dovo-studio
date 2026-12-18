import { randomUUID } from 'expo-crypto'
import { Platform } from 'react-native'
import {
  readKeyboardClipboardHistory,
  readKeyboardConfig,
  writeKeyboardClipboardHistory,
} from './keyboard-native'
import { recordClipboardEntry } from './keyboard-store'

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
