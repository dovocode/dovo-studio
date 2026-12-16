import { describe, expect, it } from 'vite-plus/test'
import { createRawVoiceWavFile, encodePcm16Wav } from './raw-audio-wav'

describe('raw-audio-wav', () => {
  it('encodes valid RIFF/WAVE PCM16 headers and audio payload', () => {
    const samples = new Int16Array([0, 1024, -1024, 32767])
    const bytes = encodePcm16Wav(samples, 16_000)
    expect(bytes.byteLength).toBe(44 + samples.length * 2)
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('RIFF')
    expect(new TextDecoder().decode(bytes.slice(8, 12))).toBe('WAVE')
    expect(new TextDecoder().decode(bytes.slice(36, 40))).toBe('data')
    const view = new DataView(bytes.buffer)
    expect(view.getUint32(24, true)).toBe(16_000)
    expect(view.getInt16(46, true)).toBe(1024)
    expect(view.getInt16(48, true)).toBe(-1024)
  })

  it('merges PCM16 frames into an attachable audio/wav File', () => {
    const file = createRawVoiceWavFile(
      [new Int16Array([1, 2]), new Int16Array([3, 4])],
      16_000,
      12345,
    )
    expect(file.name).toBe('voice-note-12345.wav')
    expect(file.type).toBe('audio/wav')
    expect(file.size).toBe(44 + 8)
  })
})
