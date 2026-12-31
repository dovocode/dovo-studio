import { expect, it } from 'vite-plus/test'
import { lastUpdateBoundary } from './synchronized-output'

const boundary = (text: string) => lastUpdateBoundary(new TextEncoder().encode(text))

it.each([
  ['output without an update', 'plain \x1b[31mred\x1b[0m', undefined],
  ['a finished update', '\x1b[?2026hframe\x1b[?2026l', { action: 'end', at: 13 }],
  ['the end of an earlier update', '\x1b[?2026l\r\n', { action: 'end', at: 0 }],
  ['an unfinished update', '\x1b[?2026h\x1b[2Jhalf', { action: 'start', at: 0 }],
  [
    'an unfinished update after a finished one',
    '\x1b[?2026ha\x1b[?2026l\x1b[?2026hb',
    { action: 'start', at: 17 },
  ],
  ['another private mode', '\x1b[?2027h', undefined],
  ['a sequence cut off by the chunk', 'text\x1b[?2026', undefined],
])('finds %s', (_name, text, expected) => {
  expect(boundary(text)).toEqual(expected)
})
