import { expect, it } from 'vite-plus/test'
import { bracketPaste } from './bracketed-paste'

it('wraps ordinary text without changing it', () => {
  expect(bracketPaste('echo "~/🙂"\r\x1b[31m')).toBe('\x1b[200~echo "~/🙂"\r\x1b[31m\x1b[201~')
})

it.each([
  ['an end marker', 'safe\x1b[201~\rrm -rf /\r'],
  ['a C1 end marker', 'safe\x9b201~\rrm -rf /\r'],
  ['a marker rebuilt by removing another', 'safe\x1b[20\x1b[201~1~\rrm -rf /\r'],
  ['a C1 marker rebuilt by removing another', 'safe\x9b2\x1b[201~01~\rrm -rf /\r'],
  ['deeply nested markers', `safe${'\x1b[20'.repeat(500)}${'1~'.repeat(500)}\rrm -rf /\r`],
])('keeps the paste open through %s', (_name, text) => {
  expect(bracketPaste(text)).toBe('\x1b[200~safe\rrm -rf /\r\x1b[201~')
})
