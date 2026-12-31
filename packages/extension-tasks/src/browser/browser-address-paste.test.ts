import { expect, it } from 'vite-plus/test'
import { joinWrappedAddress } from './browser-address-paste'

it.each([
  [
    'a wrapped URL',
    'http://192.168.1.20:3000/a/very\n/long/path',
    'http://192.168.1.20:3000/a/very/long/path',
  ],
  [
    'an indented Windows wrap',
    'https://example.test/a\r\n    b?q=1\r\n',
    'https://example.test/ab?q=1',
  ],
  ['a trailing line break', 'example.test\n', 'example.test'],
])('puts %s on one line', (_name, pasted, address) => {
  expect(joinWrappedAddress(pasted)).toBe(address)
})

it.each([
  ['one line', 'https://example.test/'],
  ['a wrapped sentence', 'how to centre\na div'],
  ['only line breaks', '\n\n'],
])('leaves %s to the browser', (_name, pasted) => {
  expect(joinWrappedAddress(pasted)).toBeUndefined()
})
