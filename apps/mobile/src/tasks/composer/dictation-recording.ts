import type { runtimeDictationInputSchema } from '@dovo/protocol'
import type { RecordingOptions } from 'expo-audio'

export type DictationUpload = Pick<typeof runtimeDictationInputSchema.Type, 'format' | 'mimeType'>

/** Older runtimes decode the audio from a pipe, which works for WAV and ADTS but not for M4A. */
export function dictationUpload(m4aSupported: boolean): DictationUpload {
  return m4aSupported ? { format: 'm4a', mimeType: 'audio/mp4' } : { format: 'encoded' }
}

/** Speech for Whisper: one channel at 16 kHz. The preset already records AAC in an M4A file. */
export function dictationRecordingOptions(
  audio: Pick<typeof import('expo-audio'), 'IOSOutputFormat' | 'RecordingPresets'>,
  { format }: DictationUpload,
): RecordingOptions {
  const preset = audio.RecordingPresets.HIGH_QUALITY
  const speech = { ...preset, sampleRate: 16000, numberOfChannels: 1, bitRate: 64000 }
  if (format === 'm4a') return speech
  return {
    ...speech,
    ios: {
      ...preset.ios,
      extension: '.wav',
      outputFormat: audio.IOSOutputFormat.LINEARPCM,
      linearPCMBitDepth: 16,
      linearPCMIsBigEndian: false,
      linearPCMIsFloat: false,
    },
    android: {
      ...preset.android,
      extension: '.aac',
      outputFormat: 'aac_adts',
      audioEncoder: 'aac',
    },
  }
}
