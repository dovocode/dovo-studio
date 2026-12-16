/** Encode mono 16-bit signed PCM samples into a standard RIFF/WAVE binary buffer. */
export function encodePcm16Wav(samples: Int16Array, sampleRate = 16_000): Uint8Array<ArrayBuffer> {
  const byteRate = sampleRate * 2
  const dataSize = samples.length * 2
  const buffer = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buffer)

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }

  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM header chunk size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, byteRate, true)
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  writeAscii(36, 'data')
  view.setUint32(40, dataSize, true)

  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, samples[i] ?? 0, true)
  }
  return new Uint8Array(buffer)
}

/** Build a ready-to-attach `File` from mono PCM16 frames for audio-capable models. */
export function createRawVoiceWavFile(
  chunks: readonly Int16Array[],
  sampleRate = 16_000,
  nowMs = Date.now(),
): File {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const merged = new Int16Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.length
  }
  const bytes = encodePcm16Wav(merged, sampleRate)
  return new File([bytes], `voice-note-${nowMs}.wav`, {
    type: 'audio/wav',
    lastModified: nowMs,
  })
}
