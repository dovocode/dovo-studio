import { describe, expect, it } from 'vite-plus/test'
import { extractTerminalUrls, terminalUrlAtColumn } from './terminal-urls.js'

describe('terminal URL extraction (#73)', () => {
  it('extracts http and https URLs while stripping trailing punctuation and unbalanced brackets', () => {
    const line =
      'Local server ready at (http://127.0.0.1:3000/app?x=1), docs: https://example.com/a_(b).'
    const matches = extractTerminalUrls(line)
    expect(matches.map((m) => m.url)).toEqual([
      'http://127.0.0.1:3000/app?x=1',
      'https://example.com/a_(b)',
    ])
    expect(terminalUrlAtColumn(line, matches[0]!.start + 4)).toBe('http://127.0.0.1:3000/app?x=1')
    expect(terminalUrlAtColumn(line, 0)).toBeUndefined()
  })

  it('ignores non-http schemes such as javascript: or file:', () => {
    expect(extractTerminalUrls('open file:///etc/passwd or javascript:alert(1)')).toEqual([])
  })
})
