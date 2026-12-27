import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  createBrowserProtocolHandlerStore,
  validateProtocolHandlerTemplate,
} from './browser-protocol-handlers.js'

const temps: string[] = []
afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true })
})

describe('browser-protocol-handlers', () => {
  it('validates mailto and web+* schemes with same-origin %s templates only', () => {
    expect(
      validateProtocolHandlerTemplate('https://mail.example.com/inbox', 'mailto', '/compose?to=%s'),
    ).toEqual({
      scheme: 'mailto',
      urlTemplate: 'https://mail.example.com/compose?to=%s',
      origin: 'https://mail.example.com',
    })
    expect(
      validateProtocolHandlerTemplate('http://[::1]:3000', 'mailto', '/c?to=%s'),
    ).toMatchObject({ origin: 'http://[::1]:3000' })
    // Rejects cross-origin templates, missing %s, and unsafe schemes.
    expect(
      validateProtocolHandlerTemplate(
        'https://mail.example.com/',
        'mailto',
        'https://evil.example.net/?to=%s',
      ),
    ).toBeUndefined()
    expect(
      validateProtocolHandlerTemplate('https://mail.example.com/', 'javascript', '/run?u=%s'),
    ).toBeUndefined()
    expect(
      validateProtocolHandlerTemplate('https://app.example.com/', 'web+dovo', '/open?target=%s'),
    ).toBeTruthy()
  })

  it('queues registration, persists after approval, resolves links, and supports reversible removal', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-proto-'))
    temps.push(dir)
    const store = createBrowserProtocolHandlerStore(dir)
    const req = store.requestRegistration({
      windowId: 1,
      key: 'tab-1',
      profileId: 'default',
      pageUrl: 'https://mail.example.com/',
      scheme: 'mailto',
      urlTemplate: '/compose?to=%s',
      title: 'Example Mail',
    })
    expect(req).toBeTruthy()
    expect(store.listPending(1)).toHaveLength(1)
    expect(store.resolveUrl('default', 'mailto:hi@example.com')).toBeUndefined()

    store.respondRegistration(req!.id, true)
    expect(store.listPending(1)).toHaveLength(0)
    expect(store.resolveUrl('default', 'mailto:hi@example.com')).toBe(
      'https://mail.example.com/compose?to=mailto%3Ahi%40example.com',
    )

    store.remove('default', 'mailto')
    expect(store.resolveUrl('default', 'mailto:hi@example.com')).toBeUndefined()
  })
})
