import { expect, it, vi } from 'vite-plus/test'
import { terminalSearch, type SearchResults } from './terminal-search'

it('updates an active query across chunks, including a partial line and replay', () => {
  const publish = vi.fn<(results: SearchResults) => void>()
  const search = terminalSearch(publish)
  search.append('first\r\nMis')
  expect(publish).not.toHaveBeenCalled()
  search.find(' missing ')
  expect(publish).toHaveBeenLastCalledWith({ matches: [], truncated: false })
  search.append('sing')
  expect(publish).toHaveBeenLastCalledWith({
    matches: [{ lineNumber: 2, text: 'Missing' }],
    truncated: false,
  })
  search.append(' file\nnot found\nMISSING folder')
  expect(publish).toHaveBeenLastCalledWith({
    matches: [
      { lineNumber: 2, text: 'Missing file' },
      { lineNumber: 4, text: 'MISSING folder' },
    ],
    truncated: false,
  })
  search.reset()
  expect(publish).toHaveBeenLastCalledWith({ matches: [], truncated: false })
  search.append('Missing again')
  expect(publish).toHaveBeenLastCalledWith({
    matches: [{ lineNumber: 1, text: 'Missing again' }],
    truncated: false,
  })
})

it('retains the newest matches and evicts lines that leave scrollback', () => {
  let latest: SearchResults = { matches: [], truncated: false }
  const search = terminalSearch((results) => {
    latest = results
  })
  search.find('ok')
  search.append('ok\n'.repeat(201))
  expect(latest.truncated).toBe(true)
  expect(latest.matches).toHaveLength(200)
  expect(latest.matches[0]?.lineNumber).toBe(2)
  expect(search.append('other\n'.repeat(1999))).toBe(2000)
  expect(latest).toEqual({ matches: [], truncated: false })
  search.append('ok')
  expect(latest.matches).toEqual([{ lineNumber: 2201, text: 'ok' }])
})
