import { describe, expect, it } from 'vite-plus/test'
import { searchTerminalScrollback } from './daily-ergonomics.js'

describe('searchTerminalScrollback Wave C options', () => {
  const sample = 'Error: timeout\nerror: retry\nerroneous_error\nHTTP 502 Bad Gateway\nHTTP 504'

  it('supports case-sensitive and whole-word matching', () => {
    expect(searchTerminalScrollback(sample, 'Error', { caseSensitive: true })).toHaveLength(1)
    expect(searchTerminalScrollback(sample, 'error', { wholeWord: true })).toHaveLength(2)
    expect(
      searchTerminalScrollback(sample, 'Error', { caseSensitive: true, wholeWord: true }),
    ).toHaveLength(1)
  })

  it('supports regex matching and fails safely on malformed patterns', () => {
    const hits = searchTerminalScrollback(sample, 'HTTP 50[24]', { regex: true })
    expect(hits).toHaveLength(2)
    expect(hits[0]?.line).toBe(3)
    expect(hits[1]?.line).toBe(4)
    expect(searchTerminalScrollback(sample, '[unclosed', { regex: true })).toEqual([])
  })
})
