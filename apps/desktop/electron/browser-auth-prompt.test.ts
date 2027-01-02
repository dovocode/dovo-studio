import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vite-plus/test'
import {
  buildBrowserAuthChallenge,
  createBrowserAuthCoordinator,
  type BrowserAuthChallenge,
  type BrowserAuthCredentials,
} from './browser-auth-prompt.js'

class FakeWebContents extends EventEmitter {
  destroyed = false
  constructor(readonly id: number) {
    super()
  }
  isDestroyed() {
    return this.destroyed
  }
}

describe('browser-auth-prompt', () => {
  it('formats Basic, Digest, NTLM, and Proxy challenges and flags non-loopback HTTP only', () => {
    const basicLan = buildBrowserAuthChallenge(
      'http://192.168.1.50:8080/admin',
      {
        isProxy: false,
        scheme: 'basic',
        host: '192.168.1.50',
        port: 8080,
        realm: 'Admin\u0007Area',
      },
      1,
    )
    expect(basicLan.schemeLabel).toBe('Basic')
    expect(basicLan.realm).toBe('Admin Area')
    expect(basicLan.isPlainHttp).toBe(true)

    const localhostHttp = buildBrowserAuthChallenge(
      'http://localhost:3000/dashboard',
      { isProxy: false, scheme: 'digest', host: 'localhost', port: 3000, realm: 'Local' },
      1,
    )
    expect(localhostHttp.schemeLabel).toBe('Digest')
    expect(localhostHttp.isPlainHttp).toBe(false)

    const proxy = buildBrowserAuthChallenge(
      'https://example.com',
      { isProxy: true, scheme: 'ntlm', host: 'proxy.corp.local', port: 3128, realm: 'CORP' },
      2,
    )
    expect(proxy.schemeLabel).toBe('NTLM')
    expect(proxy.isProxy).toBe(true)
    expect(proxy.isPlainHttp).toBe(false)
    expect(proxy.attempt).toBe(2)
  })

  it('handles submit, retry attempt increments, cancel, replacement, and destroyed webContents cleanly', async () => {
    const opened: Array<{
      challenge: BrowserAuthChallenge
      resolve: (creds?: BrowserAuthCredentials) => void
      closed: boolean
    }> = []
    let clock = 1000
    const coordinator = createBrowserAuthCoordinator({
      now: () => clock,
      findParentWindow: () => undefined,
      openPrompt: ({ challenge }) => {
        let resolve!: (creds?: BrowserAuthCredentials) => void
        const answer = new Promise<BrowserAuthCredentials | undefined>((r) => {
          resolve = r
        })
        const handle = { challenge, resolve, closed: false }
        opened.push(handle)
        return {
          answer,
          close: () => {
            handle.closed = true
            resolve(undefined)
          },
        }
      },
    })

    const wc = new FakeWebContents(42)
    const prevent1 = vi.fn<() => void>()
    const cb1 = vi.fn<(username?: string, password?: string) => void>()
    expect(
      coordinator.handleLogin(
        { preventDefault: prevent1 },
        wc,
        { url: 'https://staging.example.com/app' },
        {
          isProxy: false,
          scheme: 'basic',
          host: 'staging.example.com',
          port: 443,
          realm: 'Staging',
        },
        cb1,
      ),
    ).toBe(true)
    expect(prevent1).toHaveBeenCalledTimes(1)
    expect(opened[0]?.challenge.attempt).toBe(1)

    // Submit wrong credentials -> callback called once with username/password.
    opened[0]!.resolve({ username: 'alice', password: 'wrong' })
    await Promise.resolve()
    expect(cb1).toHaveBeenCalledTimes(1)
    expect(cb1).toHaveBeenCalledWith('alice', 'wrong')

    // Second consecutive 401 on same realm increments attempt to 2.
    clock += 1000
    const cb2 = vi.fn<(username?: string, password?: string) => void>()
    coordinator.handleLogin(
      { preventDefault: vi.fn<() => void>() },
      wc,
      { url: 'https://staging.example.com/app' },
      { isProxy: false, scheme: 'basic', host: 'staging.example.com', port: 443, realm: 'Staging' },
      cb2,
    )
    expect(opened[1]?.challenge.attempt).toBe(2)

    // Destroying the tab cancels the open prompt and invokes callback() with no credentials once.
    wc.destroyed = true
    wc.emit('destroyed')
    await Promise.resolve()
    expect(opened[1]?.closed).toBe(true)
    expect(cb2).toHaveBeenCalledTimes(1)
    expect(cb2).toHaveBeenCalledWith()

    // Non-HTTP(S) non-proxy URLs are ignored.
    const wc2 = new FakeWebContents(43)
    expect(
      coordinator.handleLogin(
        { preventDefault: vi.fn<() => void>() },
        wc2,
        { url: 'file:///tmp/test.html' },
        { isProxy: false, scheme: 'basic', host: '', port: 0, realm: '' },
        vi.fn<(username?: string, password?: string) => void>(),
      ),
    ).toBe(false)
  })

  it('stubs electron in unit tests instead of loading the real electron package entry point', async () => {
    const electronModule = (await import('electron')) as { default?: unknown }
    expect(typeof electronModule.default).not.toBe('string')
  })
})
