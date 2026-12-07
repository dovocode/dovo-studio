import { expect, it } from 'vite-plus/test'
import { browserUserAgent, dovoBrowserUserAgent } from './browser-user-agent'

const native = 'Mozilla/5.0 dovo-studio/0.0.9 Chrome/156.0.0.0 Electron/45.2.1 Safari/537.36'
const dovo = 'Mozilla/5.0 Dovo-Studio/0.0.9 Chrome/156.0.0.0 Safari/537.36'
const chrome = 'Mozilla/5.0 Chrome/156.0.0.0 Safari/537.36'

it.each([
  'https://web.whatsapp.com/',
  'https://teams.microsoft.com/v2/',
  'https://teams.cloud.microsoft/',
  'https://teams.live.com/',
])('uses plain Chrome compatibility identity for %s', (url) => {
  expect(browserUserAgent(native, url)).toBe(chrome)
})

it.each([
  'https://myaccount.google.com/not-supported',
  'https://myaccount.google.com/',
  'https://accounts.google.com/v3/signin/identifier',
  'https://www.google.com/search?q=test',
  'https://solvegate.io/demo/managed',
  'https://challenges.cloudflare.com/',
  'https://web.whatsapp.com.example.org/',
  'https://example.org/web.whatsapp.com',
  'https://login.microsoftonline.com/',
  'http://100.101.203.188:3000/',
  'about:blank',
  'file://web.whatsapp.com/index.html',
  '',
])('removes Electron/ and uses Dovo-Studio/ for %s', (url) => {
  expect(browserUserAgent(native, url)).toBe(dovo)
})

it('normalizes packaged app names and replaces bare Electron/ tokens with Dovo-Studio/', () => {
  expect(
    dovoBrowserUserAgent(
      'Mozilla/5.0 Dovo Studio (Nightly)/0.0.9-nightly.1199 Chrome/156.0.0.0 Electron/45.3.1 Safari/537.36',
    ),
  ).toBe('Mozilla/5.0 Dovo-Studio/0.0.9-nightly.1199 Chrome/156.0.0.0 Safari/537.36')
  expect(dovoBrowserUserAgent('Mozilla/5.0 Chrome/156.0.0.0 Electron/45.3.1 Safari/537.36')).toBe(
    'Mozilla/5.0 Chrome/156.0.0.0 Dovo-Studio/45.3.1 Safari/537.36',
  )
  expect(dovoBrowserUserAgent(dovo)).toBe(dovo)
})
