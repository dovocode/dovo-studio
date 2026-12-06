/** Web/test no-op fallback. Native iOS/Android uses `speech.native.ts` with `expo-speech`. */
export function speakText(_text: string, options?: { onDone?: () => void }) {
  options?.onDone?.()
}

export function stopSpeaking() {}
