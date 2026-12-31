import { describe, expect, it } from 'vite-plus/test'
import { randomBytes } from 'node:crypto'
import {
  compressFramedBlob,
  compressText,
  decompressFramedBlob,
  decompressText,
  supportsZstd,
} from './compression.js'

describe('storage compression codec', () => {
  it('passes through short text and legacy strings unchanged while compressing large text', () => {
    const short = JSON.stringify({ ok: true })
    expect(compressText(short)).toBe(short)
    expect(decompressText(short)).toBe(short)

    const large = JSON.stringify({
      output: 'export function example(value: string) { return value.trim() }\n'.repeat(120),
    })
    const stored = compressText(large)
    expect(Buffer.isBuffer(stored)).toBe(true)
    expect((stored as Buffer).length).toBeLessThan(Buffer.byteLength(large) * 0.2)
    expect(decompressText(stored)).toBe(large)
  })

  it('preserves arbitrary binary payloads that start with a codec magic prefix', () => {
    const tricky = Buffer.concat([Buffer.from('DZ01', 'ascii'), randomBytes(512)])
    const { encoded, usedDictionary } = compressFramedBlob(tricky)
    expect(usedDictionary).toBe(false)
    expect(decompressFramedBlob(encoded)).toEqual(tricky)
  })

  it('compresses edited source files significantly smaller with a 1-hop base dictionary', () => {
    const baseLines = Array.from(
      { length: 400 },
      (_, i) => `const item_${i} = computeValue(${i}, "payload-${i}")`,
    )
    const base = Buffer.from(baseLines.join('\n'), 'utf8')
    const editedLines = [...baseLines]
    editedLines[120] = 'const item_120 = computeValue(120, "updated-payload-120")'
    editedLines[310] = 'const item_310 = computeValue(310, "second-edit-310")'
    const edited = Buffer.from(editedLines.join('\n'), 'utf8')

    const standalone = compressFramedBlob(edited)
    const delta = compressFramedBlob(edited, base)
    expect(!supportsZstd() || delta.usedDictionary).toBe(true)
    expect(!supportsZstd() || delta.encoded.length < standalone.encoded.length * 0.5).toBe(true)
    expect(decompressFramedBlob(delta.encoded, base)).toEqual(edited)
    expect(decompressFramedBlob(standalone.encoded)).toEqual(edited)
  })
})
