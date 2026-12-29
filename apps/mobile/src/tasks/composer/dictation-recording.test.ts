import { expect, it } from 'vite-plus/test'
import { decodeResult, runtimeDictationInputSchema } from '@dovo/protocol'
import type * as ExpoAudio from 'expo-audio'
import { dictationRecordingOptions, dictationUpload } from './dictation-recording'

const audio = {
  IOSOutputFormat: { LINEARPCM: 'lpcm', MPEG4AAC: 'aac ' },
  RecordingPresets: {
    HIGH_QUALITY: {
      extension: '.m4a',
      sampleRate: 44100,
      numberOfChannels: 2,
      bitRate: 128000,
      ios: { outputFormat: 'aac ', audioQuality: 127 },
      android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
    },
  },
} as unknown as typeof ExpoAudio

it('records and sends the original M4A when the computer accepts it', () => {
  const upload = dictationUpload(true)
  expect(upload).toEqual({ format: 'm4a', mimeType: 'audio/mp4' })
  expect(dictationRecordingOptions(audio, upload)).toMatchObject({
    extension: '.m4a',
    sampleRate: 16000,
    numberOfChannels: 1,
    ios: { outputFormat: 'aac ' },
    android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
  })
})

it('keeps WAV and ADTS for an older computer', () => {
  const upload = dictationUpload(false)
  expect(upload).toEqual({ format: 'encoded' })
  expect(dictationRecordingOptions(audio, upload)).toMatchObject({
    ios: { extension: '.wav', outputFormat: 'lpcm' },
    android: { extension: '.aac', outputFormat: 'aac_adts' },
  })
})

it.each([true, false])('sends a valid request with M4A support %s', (supported) => {
  const request = { id: '1', language: 'nl-NL', data: 'AAEC', ...dictationUpload(supported) }
  expect(decodeResult(runtimeDictationInputSchema, request).success).toBe(true)
})
