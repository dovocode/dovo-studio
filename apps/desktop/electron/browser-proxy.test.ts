import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  createBrowserProxyStore,
  normalizeBrowserProxyConfig,
  toElectronProxyConfig,
} from './browser-proxy.js'

const temps: string[] = []
afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true })
})

describe('browser-proxy', () => {
  it('validates fixed_servers and pac_script configs and rejects invalid values', () => {
    expect(
      normalizeBrowserProxyConfig({
        mode: 'fixed_servers',
        proxyRules: ' http=127.0.0.1:8080;https=127.0.0.1:8080 ',
        proxyBypassRules: 'localhost,127.0.0.1',
      }),
    ).toEqual({
      mode: 'fixed_servers',
      proxyRules: 'http=127.0.0.1:8080;https=127.0.0.1:8080',
      proxyBypassRules: 'localhost,127.0.0.1',
    })
    expect(() => normalizeBrowserProxyConfig({ mode: 'fixed_servers', proxyRules: ' ' })).toThrow(
      /proxy server rules/i,
    )
    expect(() =>
      normalizeBrowserProxyConfig({ mode: 'pac_script', pacScript: 'file:///tmp/proxy.pac' }),
    ).toThrow(/http:\/\/ or https:\/\//i)
    expect(
      toElectronProxyConfig({
        mode: 'pac_script',
        pacScript: 'http://127.0.0.1:8080/proxy.pac',
      }),
    ).toEqual({
      mode: 'pac_script',
      pacScript: 'http://127.0.0.1:8080/proxy.pac',
    })
  })

  it('persists per-profile proxy settings and applies them to Electron sessions', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-proxy-'))
    temps.push(dir)
    const store = createBrowserProxyStore(dir)
    expect(store.get('default')).toEqual({ mode: 'system' })

    store.set('work', {
      mode: 'fixed_servers',
      proxyRules: 'socks5://127.0.0.1:1080',
      proxyBypassRules: '<local>',
    })
    const setProxy = vi
      .fn<(config: Electron.ProxyConfig) => Promise<void>>()
      .mockResolvedValue(undefined)
    await store.applyToSession({ setProxy }, 'work')
    expect(setProxy).toHaveBeenCalledWith({
      mode: 'fixed_servers',
      proxyRules: 'socks5://127.0.0.1:1080',
      proxyBypassRules: '<local>',
    })

    // Reopen from disk to confirm persistence and reversibility back to system.
    const reloaded = createBrowserProxyStore(dir)
    expect(reloaded.get('work')).toEqual({
      mode: 'fixed_servers',
      proxyRules: 'socks5://127.0.0.1:1080',
      proxyBypassRules: '<local>',
    })
    reloaded.set('work', { mode: 'system' })
    expect(reloaded.get('work')).toEqual({ mode: 'system' })
  })
})
