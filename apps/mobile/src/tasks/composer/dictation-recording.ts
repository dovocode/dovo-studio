import type { runtimeDictationInputSchema } from '@dovo/protocol'
import type { RecordingOptions } from 'expo-audio'

export type DictationUpload = Pick<typeof runtimeDictationInputSchema.Type, 'format' | 'mimeType'>

export const DICTATION_SAMPLE_RATE = 16000
/** Core Audio rejects bitrates above 48 kbps for 16 kHz mono MPEG-4 AAC. */
export const DICTATION_M4A_BIT_RATE = 32000
export const DICTATION_STREAM_CHUNK_BYTES = 10240 // ~320 ms at 16 kHz mono Int16

/** Older runtimes decode the audio from a pipe, which works for WAV and ADTS but not for M4A. */
export function dictationUpload(m4aSupported: boolean): DictationUpload {
  return m4aSupported ? { format: 'm4a', mimeType: 'audio/mp4' } : { format: 'encoded' }
}

/** Speech for Whisper/Nemotron: one channel at 16 kHz with valid iOS AAC and WAV settings. */
export function dictationRecordingOptions(
  audio: Pick<typeof import('expo-audio'), 'IOSOutputFormat' | 'RecordingPresets'>,
  { format }: DictationUpload,
): RecordingOptions {
  const preset = audio.RecordingPresets.HIGH_QUALITY
  if (format === 'm4a') {
    return {
      ...preset,
      extension: '.m4a',
      sampleRate: DICTATION_SAMPLE_RATE,
      numberOfChannels: 1,
      bitRate: DICTATION_M4A_BIT_RATE,
      isMeteringEnabled: true,
      ios: {
        outputFormat: preset.ios.outputFormat,
        audioQuality: preset.ios.audioQuality,
      },
      android: {
        ...preset.android,
      },
    }
  }
  return {
    ...preset,
    sampleRate: DICTATION_SAMPLE_RATE,
    numberOfChannels: 1,
    bitRate: 64000,
    isMeteringEnabled: true,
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

/** Normalize interleaved Int16 PCM from any native sample rate or channel count to 16 kHz mono. */
export function normalizePcm16kMono(
  pcm: ArrayBuffer,
  sampleRate: number,
  channels: number,
): Uint8Array {
  const safeChannels = Math.max(1, Math.round(channels || 1))
  const safeRate = sampleRate > 0 ? sampleRate : DICTATION_SAMPLE_RATE
  const usableBytes = pcm.byteLength - (pcm.byteLength % (2 * safeChannels))
  if (usableBytes <= 0) return new Uint8Array(0)
  if (safeRate === DICTATION_SAMPLE_RATE && safeChannels === 1) {
    return new Uint8Array(pcm, 0, usableBytes)
  }
  const view = new DataView(pcm, 0, usableBytes)
  const inputFrames = usableBytes / (2 * safeChannels)
  const mono = new Float32Array(inputFrames)
  for (let frame = 0; frame < inputFrames; frame++) {
    let sum = 0
    for (let ch = 0; ch < safeChannels; ch++) {
      sum += view.getInt16((frame * safeChannels + ch) * 2, true)
    }
    mono[frame] = sum / safeChannels
  }
  const outputFrames = Math.max(1, Math.round((inputFrames * DICTATION_SAMPLE_RATE) / safeRate))
  const out = new Uint8Array(outputFrames * 2)
  const outView = new DataView(out.buffer)
  const ratio = inputFrames / outputFrames
  for (let i = 0; i < outputFrames; i++) {
    const position = i * ratio
    const index = Math.min(inputFrames - 1, Math.floor(position))
    const next = Math.min(inputFrames - 1, index + 1)
    const frac = position - index
    const sample = mono[index]! + (mono[next]! - mono[index]!) * frac
    const clamped = Math.max(-32768, Math.min(32767, Math.round(sample)))
    outView.setInt16(i * 2, clamped, true)
  }
  return out
}

/** Normalized 0..1 audio level from 16-bit little-endian mono PCM for live waveforms. */
export function pcm16AudioLevel(bytes: Uint8Array): number {
  const sampleCount = Math.floor(bytes.byteLength / 2)
  if (sampleCount <= 0) return 0
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2)
  let sumSquares = 0
  for (let i = 0; i < sampleCount; i++) {
    const normalized = view.getInt16(i * 2, true) / 32768
    sumSquares += normalized * normalized
  }
  const rms = Math.sqrt(sumSquares / sampleCount)
  return Math.max(0, Math.min(1, rms * 3.5))
}

/** Convert AVAudioRecorder dBFS metering (-160..0) into a 0..1 waveform level. */
export function meteringDbToLevel(metering?: number): number {
  if (typeof metering !== 'number' || !Number.isFinite(metering)) return 0
  const clamped = Math.max(-55, Math.min(-5, metering))
  return (clamped + 55) / 50
}

export function pcmChunksToBase64(chunks: readonly Uint8Array[]): string {
  let binary = ''
  for (const chunk of chunks) {
    for (let at = 0; at < chunk.length; at += 8192) {
      binary += String.fromCharCode(...chunk.subarray(at, at + 8192))
    }
  }
  return btoa(binary)
}
