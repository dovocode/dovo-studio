import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { decode, browserProxyConfigSchema, type BrowserProxyConfig } from '@dovo/protocol'
import { readBrowserProfileStore } from './browser-profile-store.js'

export const DEFAULT_BROWSER_PROXY: BrowserProxyConfig = { mode: 'system' }

export function normalizeBrowserProxyConfig(input: BrowserProxyConfig): BrowserProxyConfig {
  const parsed = decode(browserProxyConfigSchema, input)
  const mode = parsed.mode
  if (mode === 'system' || mode === 'direct') return { mode }
  const proxyBypassRules = parsed.proxyBypassRules?.trim() || undefined
  if (mode === 'fixed_servers') {
    const proxyRules = parsed.proxyRules?.trim() ?? ''
    if (!proxyRules) throw new Error('Enter proxy server rules (for example http=127.0.0.1:8080).')
    if (/[\r\n]/.test(proxyRules) || (proxyBypassRules && /[\r\n]/.test(proxyBypassRules)))
      throw new Error('Proxy rules must be single-line values.')
    return {
      mode,
      proxyRules,
      ...(proxyBypassRules ? { proxyBypassRules } : {}),
    }
  }
  const pacScript = parsed.pacScript?.trim() ?? ''
  if (!pacScript) throw new Error('Enter a PAC script URL (http:// or https://).')
  let pacUrl: URL
  try {
    pacUrl = new URL(pacScript)
  } catch {
    throw new Error('PAC script must be a valid HTTP(S) URL.')
  }
  if (!['http:', 'https:'].includes(pacUrl.protocol))
    throw new Error('PAC script must use http:// or https://.')
  return {
    mode,
    pacScript: pacUrl.href,
    ...(proxyBypassRules ? { proxyBypassRules } : {}),
  }
}

export function toElectronProxyConfig(config: BrowserProxyConfig): Electron.ProxyConfig {
  if (config.mode === 'system') return { mode: 'system' }
  if (config.mode === 'direct') return { mode: 'direct' }
  if (config.mode === 'fixed_servers')
    return {
      mode: 'fixed_servers',
      proxyRules: config.proxyRules ?? '',
      ...(config.proxyBypassRules ? { proxyBypassRules: config.proxyBypassRules } : {}),
    }
  return {
    mode: 'pac_script',
    pacScript: config.pacScript ?? '',
    ...(config.proxyBypassRules ? { proxyBypassRules: config.proxyBypassRules } : {}),
  }
}

export function createBrowserProxyStore(rootDir: string) {
  const cache = new Map<string, BrowserProxyConfig>()
  const filePath = (profileId: string) => join(rootDir, `${profileId}.json`)

  const saveFile = (profileId: string, value: BrowserProxyConfig) => {
    const target = filePath(profileId)
    mkdirSync(dirname(target), { recursive: true })
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 })
    renameSync(tmp, target)
  }

  const get = (profileId: string): BrowserProxyConfig => {
    const cached = cache.get(profileId)
    if (cached) return cached
    const loaded =
      readBrowserProfileStore(
        filePath(profileId),
        (raw) => normalizeBrowserProxyConfig(decode(browserProxyConfigSchema, raw)),
        () => DEFAULT_BROWSER_PROXY,
        (value) => saveFile(profileId, value),
      ) ?? DEFAULT_BROWSER_PROXY
    cache.set(profileId, loaded)
    return loaded
  }

  const set = (profileId: string, config: BrowserProxyConfig): BrowserProxyConfig => {
    const normalized = normalizeBrowserProxyConfig(config)
    cache.set(profileId, normalized)
    saveFile(profileId, normalized)
    return normalized
  }

  const applyToSession = async (
    session: Pick<Electron.Session, 'setProxy'>,
    profileId: string,
  ): Promise<BrowserProxyConfig> => {
    const config = get(profileId)
    if (typeof session.setProxy === 'function')
      await session.setProxy(toElectronProxyConfig(config))
    return config
  }

  return { get, set, applyToSession }
}
