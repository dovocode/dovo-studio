import { describe, expect, it } from 'vite-plus/test'
import { buildPdfFromJpegPages } from './pdf-export'

describe('pdf-export', () => {
  it('generates a valid multi-page PDF 1.4 binary with accurate xref offsets', () => {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9])
    const pdf = buildPdfFromJpegPages([
      { jpegBytes: fakeJpeg, width: 800, height: 1000 },
      { jpegBytes: fakeJpeg, width: 600, height: 800 },
    ])
    const text = new TextDecoder('latin1').decode(pdf)
    expect(text.startsWith('%PDF-1.4\n')).toBe(true)
    expect(text).toContain('/Type /Catalog /Pages 2 0 R')
    expect(text).toContain('/Count 2')
    expect(text).toContain('/Filter /DCTDecode')
    expect(text).toContain('xref\n0 9\n')
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)
  })
})
