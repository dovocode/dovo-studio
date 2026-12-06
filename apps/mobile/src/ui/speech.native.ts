import * as Speech from 'expo-speech'

export function speakText(text: string, options?: { onDone?: () => void }) {
  Speech.stop()
  Speech.speak(text, {
    rate: 1.0,
    onDone: options?.onDone,
    onStopped: options?.onDone,
    onError: options?.onDone,
  })
}

export function stopSpeaking() {
  Speech.stop()
}
