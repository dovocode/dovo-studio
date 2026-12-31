import { expect, it } from 'vite-plus/test'
import { decodeResult, runtimeDictationInputSchema } from '@dovo/protocol'
import type * as ExpoAudio from 'expo-audio'
import {
  DICTATION_M4A_BIT_RATE,
  dictationRecordingOptions,
  dictationUpload,
  meteringDbToLevel,
  normalizePcm16kMono,
  pcm16AudioLevel,
  pcmChunksToBase64,
} from './dictation-recording'

const audio = {
  IOSOutputFormat: { LINEARPCM: 'lpcm', MPEG4AAC: 'aac ' },
  RecordingPresets: {
    HIGH_QUALITY: {
      extension: '.m4a',
      sampleRate: 44100,
      numberOfChannels: 2,
      bitRate: 128000,
      ios: {
        outputFormat: 'aac ',
        audioQuality: 127,
        linearPCMBitDepth: 16,
        linearPCMIsBigEndian: false,
        linearPCMIsFloat: false,
      },
      android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
    },
  },
} as unknown as typeof ExpoAudio

it('records iOS M4A with Core Audio compatible 16 kHz mono AAC bitrate and no PCM-only keys', () => {
  const upload = dictationUpload(true)
  expect(upload).toEqual({ format: 'm4a', mimeType: 'audio/mp4' })
  const options = dictationRecordingOptions(audio, upload)
  expect(options).toMatchObject({
    extension: '.m4a',
    sampleRate: 16000,
    numberOfChannels: 1,
    bitRate: DICTATION_M4A_BIT_RATE,
    isMeteringEnabled: true,
    ios: { outputFormat: 'aac ', audioQuality: 127 },
    android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
  })
  expect(options.bitRate).toBeLessThanOrEqual(48000)
  expect(options.ios).not.toHaveProperty('linearPCMBitDepth')
  expect(options.ios).not.toHaveProperty('linearPCMIsBigEndian')
  expect(options.ios).not.toHaveProperty('linearPCMIsFloat')
})

it('keeps WAV and ADTS for an older computer', () => {
  const upload = dictationUpload(false)
  expect(upload).toEqual({ format: 'encoded' })
  expect(dictationRecordingOptions(audio, upload)).toMatchObject({
    isMeteringEnabled: true,
    ios: { extension: '.wav', outputFormat: 'lpcm', linearPCMBitDepth: 16 },
    android: { extension: '.aac', outputFormat: 'aac_adts' },
  })
})

it.each([true, false])('sends a valid request with M4A support %s', (supported) => {
  const request = { id: '1', language: 'nl-NL', data: 'AAEC', ...dictationUpload(supported) }
  expect(decodeResult(runtimeDictationInputSchema, request).success).toBe(true)
})

it('normalizes 16 kHz mono directly and downsamples higher-rate stereo PCM to 16 kHz mono', () => {
  const mono16 = new Int16Array([0, 12000, -12000, 6000])
  const direct = normalizePcm16kMono(mono16.buffer, 16000, 1)
  expect(direct.byteLength).toBe(8)
  expect(pcmChunksToBase64([direct])).toBe(Buffer.from(mono16.buffer).toString('base64'))

  // 48 kHz stereo (30 frames = 60 Int16 samples) -> 16 kHz mono (10 frames = 20 bytes)
  const stereo48 = new Int16Array(60)
  for (let i = 0; i < 30; i++) {
    stereo48[i * 2] = 4000
    stereo48[i * 2 + 1] = 8000
  }
  const downsampled = normalizePcm16kMono(stereo48.buffer, 48000, 2)
  expect(downsampled.byteLength).toBe(20)
  const view = new DataView(downsampled.buffer, downsampled.byteOffset, downsampled.byteLength)
  expect(view.getInt16(0, true)).toBe(6000)
  expect(pcm16AudioLevel(downsampled)).toBeGreaterThan(0.5)
  expect(pcm16AudioLevel(new Uint8Array(8))).toBe(0)
  expect(meteringDbToLevel(-55)).toBe(0)
  expect(meteringDbToLevel(-5)).toBe(1)
  expect(meteringDbToLevel(undefined)).toBe(0)
})
