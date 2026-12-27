import { expect, it, vi } from 'vite-plus/test'
import {
  extractTranslatableSegments,
  applyTranslatedSegments,
  restoreTranslatedPage,
} from './browser-translate'

it('applies complete long paragraphs in source order and restores them verbatim', () => {
  const original = '  ' + 'word '.repeat(400) + 'end  '
  const node = {
    nodeValue: original,
    isConnected: true,
    parentElement: { tagName: 'P', closest: () => null },
  }
  vi.stubGlobal('NodeFilter', { SHOW_TEXT: 4 })
  vi.stubGlobal('document', {
    body: {},
    createTreeWalker: () => ({ nextNode: vi.fn().mockReturnValueOnce(node) }),
  })
  vi.stubGlobal('__dovoTranslate', undefined)
  try {
    expect(extractTranslatableSegments(1)).toEqual([])
    const chunks = extractTranslatableSegments()
    expect(chunks.map((chunk) => chunk.text).join('')).toBe(original.trim())
    expect(chunks.every((chunk) => chunk.text.length <= 1200)).toBe(true)
    expect(applyTranslatedSegments([{ id: 0, text: 'first' }])).toBe(0)
    expect(node.nodeValue).toBe(original)
    expect(
      applyTranslatedSegments([
        { id: 1, text: 'last' },
        { id: 0, text: 'first' },
      ]),
    ).toBe(1)
    expect(node.nodeValue).toBe('  first last  ')
    restoreTranslatedPage()
    expect(node.nodeValue).toBe(original)
  } finally {
    vi.unstubAllGlobals()
  }
})
