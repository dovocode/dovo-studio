import { mkdtemp, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  BROWSER_POLICY_ENV_VAR,
  BrowserPolicyBlockedError,
  createBrowserPolicyController,
  defaultManagedBrowserPolicyPath,
  MACOS_POLICY_PREFERENCE_DOMAIN,
  NATIVE_POLICY_PATH_VALUE_NAME,
  resolveBrowserPolicyLocation,
  WINDOWS_POLICY_REGISTRY_KEY,
  type NativePolicyReadResult,
  type PolicyDownloadItemLike,
  type PolicyFsAdapter,
  type PolicyGuardedWebContents,
  type PolicyNavigationEvent,
} from './browser-policy'

let tempRoot = ''

beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'dovo-browser-policy-'))
})

afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true })
})

function createMockWebContents() {
  const listeners = {
    'will-navigate': new Set<(event: PolicyNavigationEvent, url: string) => void>(),
    'will-redirect': new Set<(event: PolicyNavigationEvent, url: string) => void>(),
  }
  const contents: PolicyGuardedWebContents & {
    emit(event: 'will-navigate' | 'will-redirect', url: string): { defaultPrevented: boolean }
  } = {
    on(event, listener) {
      listeners[event].add(listener)
    },
    off(event, listener) {
      listeners[event].delete(listener)
    },
    emit(event, url) {
      let defaultPrevented = false
      const navEvent: PolicyNavigationEvent = {
        preventDefault() {
          defaultPrevented = true
        },
      }
      for (const listener of listeners[event]) {
        listener(navEvent, url)
      }
      return { defaultPrevented }
    },
  }
  return contents
}

function createMockDownloadItem(options: {
  url: string
  urlChain?: string[]
  filename?: string
  savePath?: string
}) {
  let canceled = false
  const item: PolicyDownloadItemLike & { isCanceled: () => boolean } = {
    getURL: () => options.url,
    getURLChain: () => options.urlChain ?? [options.url],
    getFilename: () => options.filename ?? 'report.pdf',
    getSavePath: () => options.savePath ?? '',
    cancel() {
      canceled = true
    },
    isCanceled: () => canceled,
  }
  return item
}

describe('policy path resolution and unmanaged defaults', () => {
  it('resolves OS managed paths and honors explicit env overrides', () => {
    expect(defaultManagedBrowserPolicyPath('linux', {})).toBe(
      '/etc/dovo-studio/browser-policy.json',
    )
    expect(defaultManagedBrowserPolicyPath('darwin', {})).toBe(
      '/Library/Application Support/Dovo Studio/browser-policy.json',
    )
    expect(defaultManagedBrowserPolicyPath('win32', { PROGRAMDATA: 'D:\\ProgramData' })).toBe(
      'D:\\ProgramData\\Dovo Studio\\browser-policy.json',
    )
    expect(defaultManagedBrowserPolicyPath('win32', { PROGRAMDATA: '..\\bad' })).toBe(
      'C:\\ProgramData\\Dovo Studio\\browser-policy.json',
    )

    expect(
      resolveBrowserPolicyLocation({
        platform: 'linux',
        env: { [BROWSER_POLICY_ENV_VAR]: '/etc/custom/policy.json' },
      }),
    ).toEqual({
      ok: true,
      path: '/etc/custom/policy.json',
      explicit: true,
      source: 'env',
    })

    expect(
      resolveBrowserPolicyLocation({
        platform: 'linux',
        env: { [BROWSER_POLICY_ENV_VAR]: 'relative/policy.json' },
      }),
    ).toMatchObject({ ok: false })
  })

  it('defaults to unmanaged when no default platform policy file exists and preserves HTTP LAN/VPN', () => {
    const controller = createBrowserPolicyController({
      platform: 'linux',
      env: {},
      fs: {
        lstatSync() {
          throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
        },
        readFileSync() {
          throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
        },
      },
    })

    expect(controller.getSnapshot()).toMatchObject({
      status: 'unmanaged',
      explicitPath: false,
      reputation: { enabled: false, status: 'disabled', entryCount: 0 },
      requireDownloadMalwareScan: false,
    })
    expect(controller.evaluateMainFrameUrl('http://100.64.0.12:8080/status')).toEqual({
      allowed: true,
    })
    expect(controller.evaluateMainFrameUrl('http://10.0.0.5:3000/app')).toEqual({ allowed: true })
    expect(
      controller.evaluateDownload({ url: 'http://192.168.1.20/build.zip', filename: 'build.zip' }),
    ).toEqual({ allowed: true })
    expect(
      controller.evaluateChromeLaunch({
        profileId: 'default',
        url: 'http://devbox.ts.net:3000',
        mode: 'app',
      }),
    ).toEqual({ allowed: true })
  })
})

describe('validation and fail-closed security behavior', () => {
  it('fails closed when an explicit policy path is missing, corrupt, symlinked, or contains unknown keys', async () => {
    const missing = createBrowserPolicyController({
      policyPath: join(tempRoot, 'missing-policy.json'),
    })
    expect(missing.getSnapshot().status).toBe('invalid')
    expect(missing.evaluateMainFrameUrl('https://example.com')).toMatchObject({
      allowed: false,
      code: 'policy_invalid',
    })
    expect(missing.evaluateMainFrameUrl('about:blank')).toEqual({ allowed: true })
    expect(missing.evaluateDownload({ url: 'https://example.com/a.pdf' })).toMatchObject({
      allowed: false,
      code: 'policy_invalid',
    })
    expect(
      missing.evaluateChromeLaunch({ profileId: 'default', url: 'https://example.com' }),
    ).toMatchObject({
      allowed: false,
      code: 'policy_invalid',
    })

    // Excess property typo (`urlBlockList` instead of `urlBlocklist`) must fail closed, not fail open
    const typoPath = join(tempRoot, 'typo-policy.json')
    await writeFile(
      typoPath,
      JSON.stringify({
        version: 1,
        navigation: {
          urlBlockList: ['*'],
        },
      }),
    )
    const refusal = vi.spyOn(console, 'error').mockImplementation(() => {})
    const typo = createBrowserPolicyController({ policyPath: typoPath })
    expect(refusal).toHaveBeenCalledWith(
      'Managed browser policy refused:',
      typo.getSnapshot().error,
    )
    refusal.mockRestore()
    expect(typo.getSnapshot()).toMatchObject({ status: 'invalid' })
    expect(typo.evaluateMainFrameUrl('https://example.com')).toMatchObject({
      allowed: false,
      code: 'policy_invalid',
    })

    // Symlinked policy file must fail closed
    const realPolicy = join(tempRoot, 'real-policy.json')
    await writeFile(realPolicy, JSON.stringify({ version: 1 }))
    const symlinkPolicy = join(tempRoot, 'link-policy.json')
    await symlink(realPolicy, symlinkPolicy)
    const linked = createBrowserPolicyController({ policyPath: symlinkPolicy })
    expect(linked.getSnapshot().status).toBe('invalid')
    expect(linked.getSnapshot().error).toContain('symbolic link')

    // World-writable POSIX policy file must fail closed
    const ww = createBrowserPolicyController({
      policyPath: '/etc/dovo-studio/browser-policy.json',
      platform: 'linux',
      fs: {
        lstatSync: () => ({
          isFile: () => true,
          isSymbolicLink: () => false,
          mode: 0o666,
          size: 16,
          mtimeMs: 1,
        }),
        readFileSync: () => JSON.stringify({ version: 1 }),
      },
    })
    expect(ww.getSnapshot().status).toBe('invalid')
    expect(ww.getSnapshot().error).toContain('world-writable')
  })
})

describe('main-frame navigation, redirects, popups, and LAN/VPN allowlists', () => {
  it('enforces urlBlocklist/urlAllowlist precedence, local files, private profiles, and webContents guards', async () => {
    const policyPath = join(tempRoot, 'nav-policy.json')
    await writeFile(
      policyPath,
      JSON.stringify({
        version: 1,
        managedBy: 'Acme IT',
        navigation: {
          urlBlocklist: ['*', 'https://corp.example/admin'],
          urlAllowlist: [
            'https://corp.example',
            'http://100.64.0.12:8080',
            'localhost:3000',
            'http://[::1]:4000',
          ],
          allowLocalFiles: false,
          allowPrivateProfiles: false,
        },
      }),
    )

    const controller = createBrowserPolicyController({ policyPath })
    expect(controller.getSnapshot()).toMatchObject({
      status: 'active',
      managedBy: 'Acme IT',
    })

    // Allowlisted HTTPS and LAN/VPN HTTP URLs succeed without HTTPS upgrade
    expect(controller.evaluateMainFrameUrl('https://app.corp.example/dashboard')).toEqual({
      allowed: true,
    })
    expect(controller.evaluateMainFrameUrl('http://100.64.0.12:8080/health')).toEqual({
      allowed: true,
    })
    expect(controller.evaluateMainFrameUrl('http://localhost:3000/api')).toEqual({ allowed: true })
    expect(controller.evaluateMainFrameUrl('http://[::1]:4000/ui')).toEqual({ allowed: true })

    // Non-allowlisted sites are blocked by `*`
    expect(controller.evaluateMainFrameUrl('https://untrusted.example/')).toMatchObject({
      allowed: false,
      code: 'url_blocked',
      matchedRule: '*',
      managedBy: 'Acme IT',
    })

    // Internal tab initialization (`about:blank`) and extension UI stay exempt from bare `*`
    expect(controller.evaluateMainFrameUrl('about:blank')).toEqual({ allowed: true })
    expect(
      controller.evaluateMainFrameUrl('chrome-extension://abcdefghijklmnop/options.html', {
        isExtensionUrl: true,
      }),
    ).toEqual({ allowed: true })

    // Local files and private profiles are blocked (regular profile named `private-work` stays allowed)
    expect(controller.evaluateMainFrameUrl('file:///etc/hosts')).toMatchObject({
      allowed: false,
      code: 'local_file_blocked',
    })
    expect(
      controller.evaluateMainFrameUrl('https://corp.example/', {
        profileId: 'private-00000000-0000-4000-8000-000000000001',
      }),
    ).toMatchObject({
      allowed: false,
      code: 'private_profile_blocked',
    })
    expect(
      controller.evaluateMainFrameUrl('https://corp.example/', { profileId: 'private-work' }),
    ).toEqual({ allowed: true })

    // assertMainFrameNavigationAllowed throws typed BrowserPolicyBlockedError
    expect(() =>
      controller.assertMainFrameNavigationAllowed('https://untrusted.example/', {
        profileId: 'default',
        source: 'show',
      }),
    ).toThrow(BrowserPolicyBlockedError)

    // Window open allows blank popup initialization and blocks disallowed target URL
    expect(controller.evaluateWindowOpenUrl('')).toEqual({ allowed: true })
    expect(controller.evaluateWindowOpenUrl('https://blocked-popup.example/')).toMatchObject({
      allowed: false,
      code: 'url_blocked',
    })

    // Main-frame event guards prevent navigation and redirect while invoking onBlocked
    const contents = createMockWebContents()
    const blockedEvents: Array<{ kind: string; code: string }> = []
    const detach = controller.attachMainFramePolicyGuards(contents, {
      profileId: 'default',
      onBlocked(decision, kind) {
        blockedEvents.push({ kind, code: decision.code })
      },
    })

    expect(contents.emit('will-navigate', 'https://corp.example/docs').defaultPrevented).toBe(false)
    expect(contents.emit('will-navigate', 'https://evil.example/').defaultPrevented).toBe(true)
    expect(contents.emit('will-redirect', 'https://evil.example/bounce').defaultPrevented).toBe(
      true,
    )
    expect(blockedEvents).toEqual([
      { kind: 'navigate', code: 'url_blocked' },
      { kind: 'redirect', code: 'url_blocked' },
    ])

    detach()
    expect(contents.emit('will-navigate', 'https://evil.example/').defaultPrevented).toBe(false)
  })

  it('matches exact hosts, subdomains, and path segment boundaries accurately', async () => {
    const policyPath = join(tempRoot, 'pattern-policy.json')
    await writeFile(
      policyPath,
      JSON.stringify({
        version: 1,
        navigation: {
          urlBlocklist: ['.exact.example', '*.subonly.example', 'https://site.example/admin'],
        },
      }),
    )

    const controller = createBrowserPolicyController({ policyPath })
    expect(controller.evaluateMainFrameUrl('https://exact.example/')).toMatchObject({
      allowed: false,
    })
    expect(controller.evaluateMainFrameUrl('https://child.exact.example/')).toEqual({
      allowed: true,
    })

    expect(controller.evaluateMainFrameUrl('https://subonly.example/')).toEqual({ allowed: true })
    expect(controller.evaluateMainFrameUrl('https://a.subonly.example/')).toMatchObject({
      allowed: false,
    })

    expect(controller.evaluateMainFrameUrl('https://site.example/admin')).toMatchObject({
      allowed: false,
    })
    expect(controller.evaluateMainFrameUrl('https://site.example/admin/users')).toMatchObject({
      allowed: false,
    })
    // Must not falsely match `/administrator`
    expect(controller.evaluateMainFrameUrl('https://site.example/administrator')).toEqual({
      allowed: true,
    })
    // Path traversal `/public/../admin` is canonicalized and caught
    expect(controller.evaluateMainFrameUrl('https://site.example/public/../admin')).toMatchObject({
      allowed: false,
    })
  })
})

describe('download policy enforcement', () => {
  it('enforces restrictions, extension rules, URL redirect chains, blob origins, and cancels will-download items', async () => {
    const policyPath = join(tempRoot, 'download-policy.json')
    await writeFile(
      policyPath,
      JSON.stringify({
        version: 1,
        managedBy: 'Security Ops',
        navigation: {
          urlBlocklist: ['blocked-nav.example'],
        },
        downloads: {
          restrictions: 'block_dangerous',
          urlBlocklist: ['untrusted-dl.example'],
          urlAllowlist: ['https://allowed-dl.blocked-nav.example/releases/'],
          blockedExtensions: ['.exe', 'dmg'],
          requireMalwareScan: true,
        },
      }),
    )

    const controller = createBrowserPolicyController({ policyPath })
    expect(controller.isDownloadMalwareScanRequired()).toBe(true)

    // Safe PDF from clean host succeeds
    expect(
      controller.evaluateDownload({
        url: 'https://docs.example/manual.pdf',
        filename: 'manual.pdf',
        danger: 'safe',
      }),
    ).toEqual({ allowed: true })

    // Dangerous classification blocked
    expect(
      controller.evaluateDownload({
        url: 'https://docs.example/installer.msi',
        filename: 'installer.msi',
        danger: 'file',
      }),
    ).toMatchObject({ allowed: false, code: 'download_blocked_dangerous' })

    // Blocked extension caught including trailing dot/space evasion
    expect(
      controller.evaluateDownload({
        url: 'https://docs.example/setup',
        filename: 'setup.EXE. ',
        danger: 'safe',
      }),
    ).toMatchObject({ allowed: false, code: 'download_extension_blocked', matchedRule: '.exe' })

    // Download-specific allowlist overrides inherited navigation blocklist
    expect(
      controller.evaluateDownload({
        url: 'https://allowed-dl.blocked-nav.example/releases/app.tar.gz',
        filename: 'app.tar.gz',
        danger: 'safe',
      }),
    ).toEqual({ allowed: true })

    // Redirect chain from allowed host to blocked host is caught and canceled by enforceWillDownloadPolicy
    const redirectedItem = createMockDownloadItem({
      url: 'https://trusted.example/redirect',
      urlChain: [
        'https://trusted.example/redirect',
        'https://mirror.untrusted-dl.example/archive.zip',
      ],
      filename: 'archive.zip',
    })
    const willDownloadDecision = controller.enforceWillDownloadPolicy(redirectedItem, {
      profileId: 'default',
      danger: 'safe',
    })
    expect(willDownloadDecision).toMatchObject({
      allowed: false,
      code: 'url_blocked',
      url: 'https://mirror.untrusted-dl.example/archive.zip',
    })
    expect(redirectedItem.isCanceled()).toBe(true)

    // Blob download from a blocked origin is caught
    expect(
      controller.evaluateDownload({
        url: 'blob:https://untrusted-dl.example/1234-5678',
        filename: 'export.csv',
        danger: 'safe',
      }),
    ).toMatchObject({ allowed: false, code: 'url_blocked' })

    // Allowed download item is NOT canceled
    const cleanItem = createMockDownloadItem({
      url: 'https://docs.example/notes.txt',
      filename: 'notes.txt',
    })
    expect(controller.enforceWillDownloadPolicy(cleanItem, { danger: 'safe' })).toEqual({
      allowed: true,
    })
    expect(cleanItem.isCanceled()).toBe(false)
  })

  it('supports block_all downloads and explicit allowedExtensions allowlists', async () => {
    const policyPath = join(tempRoot, 'strict-dl.json')
    await writeFile(
      policyPath,
      JSON.stringify({
        version: 1,
        downloads: {
          allowedExtensions: ['.pdf', '.txt'],
        },
      }),
    )
    const extController = createBrowserPolicyController({ policyPath })
    expect(
      extController.evaluateDownload({ url: 'https://example.com/a.pdf', filename: 'a.pdf' }),
    ).toEqual({ allowed: true })
    expect(
      extController.evaluateDownload({ url: 'https://example.com/a.zip', filename: 'a.zip' }),
    ).toMatchObject({ allowed: false, code: 'download_extension_blocked' })

    await writeFile(
      policyPath,
      JSON.stringify({
        version: 1,
        downloads: { restrictions: 'block_all' },
      }),
    )
    extController.reload()
    expect(() =>
      extController.assertDownloadAllowed({ url: 'https://example.com/a.pdf', filename: 'a.pdf' }),
    ).toThrow(BrowserPolicyBlockedError)
  })
})

describe('managed Chrome launch restrictions', () => {
  it('enforces policy modes, profile allow/blocklists, and inherited URL rules', async () => {
    const policyPath = join(tempRoot, 'chrome-policy.json')
    await writeFile(
      policyPath,
      JSON.stringify({
        version: 1,
        managedBy: 'Corp MDM',
        navigation: {
          urlBlocklist: ['restricted.example'],
        },
        chromeLaunch: {
          policy: 'block_app_mode',
          allowedProfiles: ['default', 'work'],
          blockedProfiles: ['work'],
          urlBlocklist: ['chrome-denied.example'],
        },
      }),
    )

    const controller = createBrowserPolicyController({ policyPath })

    // Regular browser mode on allowed profile and clean URL succeeds
    expect(
      controller.evaluateChromeLaunch({
        profileId: 'default',
        url: 'https://docs.example/guide',
        mode: 'browser',
      }),
    ).toEqual({ allowed: true })

    // Standalone app mode (--app=...) blocked
    expect(
      controller.evaluateChromeLaunch({
        profileId: 'default',
        url: 'https://docs.example/guide',
        mode: 'app',
      }),
    ).toMatchObject({ allowed: false, code: 'chrome_app_mode_blocked' })

    // Blocked profile and non-allowlisted profile denied
    expect(
      controller.evaluateChromeLaunch({
        profileId: 'work',
        url: 'https://docs.example/guide',
        mode: 'browser',
      }),
    ).toMatchObject({ allowed: false, code: 'chrome_profile_blocked' })
    expect(
      controller.evaluateChromeLaunch({
        profileId: 'personal',
        url: 'https://docs.example/guide',
        mode: 'browser',
      }),
    ).toMatchObject({ allowed: false, code: 'chrome_profile_blocked' })

    // Both Chrome-specific and inherited navigation blocklists apply
    expect(
      controller.evaluateChromeLaunch({
        profileId: 'default',
        url: 'https://chrome-denied.example/',
      }),
    ).toMatchObject({ allowed: false, code: 'url_blocked' })
    expect(
      controller.evaluateChromeLaunch({
        profileId: 'default',
        url: 'https://restricted.example/page',
      }),
    ).toMatchObject({ allowed: false, code: 'url_blocked' })

    // Switching to block_all rejects all Chrome launches
    await writeFile(
      policyPath,
      JSON.stringify({
        version: 1,
        chromeLaunch: { policy: 'block_all' },
      }),
    )
    controller.reload()
    expect(() =>
      controller.assertChromeLaunchAllowed({
        profileId: 'default',
        url: 'https://docs.example/',
        mode: 'browser',
      }),
    ).toThrow(BrowserPolicyBlockedError)
  })
})

describe('opt-in offline reputation integration and hot-reload', () => {
  it('applies opt-in offline reputation per surface, keeps navigation allowlist from bypassing reputation, and supports fail-closed vs fail-open', async () => {
    const feedPath = join(tempRoot, 'offline-feed.txt')
    await writeFile(feedPath, 'evil.corp.example\ndropper.example\n')
    const policyPath = join(tempRoot, 'rep-policy.json')
    await writeFile(
      policyPath,
      JSON.stringify({
        version: 1,
        navigation: {
          urlBlocklist: ['*'],
          urlAllowlist: ['corp.example', 'dropper.example'],
        },
        reputation: {
          enabled: true,
          failMode: 'closed',
          applyTo: {
            navigation: true,
            downloads: true,
            chromeLaunch: false,
          },
          feeds: [{ id: 'offline-malware', path: './offline-feed.txt', category: 'malware' }],
          allowlist: ['approved.dropper.example'],
        },
      }),
    )

    const controller = createBrowserPolicyController({ policyPath })
    expect(controller.getSnapshot().reputation).toMatchObject({
      enabled: true,
      status: 'ready',
      entryCount: 2,
    })

    // navigation.urlAllowlist does NOT bypass the offline reputation blocklist
    expect(controller.evaluateMainFrameUrl('https://evil.corp.example/login')).toMatchObject({
      allowed: false,
      code: 'reputation_blocked',
      feedId: 'offline-malware',
      category: 'malware',
    })
    // Clean subdomain of corp.example stays allowed
    expect(controller.evaluateMainFrameUrl('https://intranet.corp.example/')).toEqual({
      allowed: true,
    })

    // reputation.allowlist explicitly exempts a host
    expect(
      controller.evaluateDownload({
        url: 'https://approved.dropper.example/tool.zip',
        filename: 'tool.zip',
      }),
    ).toEqual({ allowed: true })
    expect(
      controller.evaluateDownload({
        url: 'https://dropper.example/tool.zip',
        filename: 'tool.zip',
      }),
    ).toMatchObject({ allowed: false, code: 'reputation_blocked' })

    // applyTo.chromeLaunch: false leaves Chrome launch exempt from reputation
    expect(
      controller.evaluateChromeLaunch({
        profileId: 'default',
        url: 'https://dropper.example/',
      }),
    ).toEqual({ allowed: true })

    // Missing feed with failMode: 'closed' blocks web navigation and downloads
    await unlink(feedPath)
    controller.reload()
    expect(controller.getSnapshot().reputation.status).toBe('unavailable')
    expect(controller.evaluateMainFrameUrl('https://intranet.corp.example/')).toMatchObject({
      allowed: false,
      code: 'reputation_unavailable',
    })

    // failMode: 'open' degrades gracefully while reporting feed errors in snapshot
    await writeFile(
      policyPath,
      JSON.stringify({
        version: 1,
        reputation: {
          enabled: true,
          failMode: 'open',
          feeds: [{ id: 'offline-malware', path: './offline-feed.txt', category: 'malware' }],
        },
      }),
    )
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    controller.reload()
    expect(warning).toHaveBeenCalledWith(
      'Browser reputation feed errors:',
      controller.getSnapshot().reputation.errors,
    )
    warning.mockRestore()
    expect(controller.getSnapshot().reputation.status).toBe('degraded')
    expect(controller.getSnapshot().reputation.errors.length).toBe(1)
    expect(controller.evaluateMainFrameUrl('https://intranet.corp.example/')).toEqual({
      allowed: true,
    })
  })

  it('auto-reloads when the policy or reputation feed changes on disk and reverses cleanly when disabled', async () => {
    let clock = 1_000
    const feedPath = join(tempRoot, 'live-feed.txt')
    await writeFile(feedPath, 'first-bad.example\n')
    const policyPath = join(tempRoot, 'live-policy.json')
    await writeFile(
      policyPath,
      JSON.stringify({
        version: 1,
        reputation: {
          enabled: true,
          feeds: [{ id: 'live', path: './live-feed.txt', category: 'phishing' }],
        },
      }),
    )

    const controller = createBrowserPolicyController({
      policyPath,
      now: () => clock,
      reloadCheckIntervalMs: 1_000,
    })
    expect(controller.evaluateMainFrameUrl('https://first-bad.example/')).toMatchObject({
      allowed: false,
      code: 'reputation_blocked',
    })
    expect(controller.evaluateMainFrameUrl('https://second-bad.example/')).toEqual({
      allowed: true,
    })

    // Update feed on disk and advance controlled clock past reload interval
    await writeFile(feedPath, 'first-bad.example\nsecond-bad.example\n')
    clock += 1_500
    expect(controller.evaluateMainFrameUrl('https://second-bad.example/')).toMatchObject({
      allowed: false,
      code: 'reputation_blocked',
    })

    // Reversibility: operator turns off opt-in reputation
    await writeFile(
      policyPath,
      JSON.stringify({
        version: 1,
        reputation: {
          enabled: false,
        },
      }),
    )
    clock += 1_500
    expect(controller.getSnapshot().reputation.enabled).toBe(false)
    expect(controller.evaluateMainFrameUrl('https://second-bad.example/')).toEqual({
      allowed: true,
    })
  })
})

function createMemoryPolicyFs(
  files: Record<string, { content: string; mode?: number }>,
): PolicyFsAdapter {
  return {
    lstatSync(filePath) {
      const entry = files[filePath]
      if (!entry) {
        throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT' })
      }
      return {
        isFile: () => true,
        isSymbolicLink: () => false,
        mode: entry.mode ?? 0o644,
        size: Buffer.byteLength(entry.content, 'utf8'),
        mtimeMs: 1_000,
      }
    },
    readFileSync(filePath) {
      const entry = files[filePath]
      if (!entry) {
        throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT' })
      }
      return entry.content
    },
  }
}

describe('Windows and macOS native policy stores and precedence', () => {
  it('loads managed JSON policy from Windows HKLM registry and prioritizes it over env and default paths', () => {
    const registryPolicyPath = 'C:\\Policies\\Dovo Studio\\browser-policy.json'
    const envPolicyPath = 'C:\\Temp\\user-override.json'
    const readWindowsRegistryPolicyPath = vi.fn<() => NativePolicyReadResult>(() => ({
      kind: 'value',
      value: 'C:/Policies/Dovo Studio/browser-policy.json',
    }))

    const fs = createMemoryPolicyFs({
      [registryPolicyPath]: {
        content: JSON.stringify({
          version: 1,
          managedBy: 'Windows GPO',
          navigation: { urlBlocklist: ['blocked-by-gpo.example'] },
          downloads: { restrictions: 'block_all' },
        }),
      },
      [envPolicyPath]: {
        content: JSON.stringify({ version: 1, managedBy: 'Env Override' }),
      },
    })

    const controller = createBrowserPolicyController({
      platform: 'win32',
      env: { [BROWSER_POLICY_ENV_VAR]: envPolicyPath },
      fs,
      nativePolicyStore: { readWindowsRegistryPolicyPath },
    })

    expect(readWindowsRegistryPolicyPath).toHaveBeenCalledWith({
      key: WINDOWS_POLICY_REGISTRY_KEY,
      valueName: NATIVE_POLICY_PATH_VALUE_NAME,
      env: { [BROWSER_POLICY_ENV_VAR]: envPolicyPath },
    })
    expect(controller.getSnapshot()).toMatchObject({
      status: 'active',
      source: 'windows_registry',
      sourcePath: registryPolicyPath,
      explicitPath: true,
      managedBy: 'Windows GPO',
    })
    expect(controller.evaluateMainFrameUrl('https://blocked-by-gpo.example/')).toMatchObject({
      allowed: false,
      code: 'url_blocked',
      managedBy: 'Windows GPO',
    })
    expect(
      controller.evaluateDownload({ url: 'https://docs.example/a.pdf', filename: 'a.pdf' }),
    ).toMatchObject({
      allowed: false,
      code: 'download_blocked_all',
    })
  })

  it('fails closed on invalid or unreadable Windows HKLM registry policy paths without falling back to env', () => {
    const envPolicyPath = 'C:\\Temp\\env-policy.json'
    const validFs = createMemoryPolicyFs({
      [envPolicyPath]: { content: JSON.stringify({ version: 1 }) },
    })

    const invalidCases: NativePolicyReadResult[] = [
      { kind: 'value', value: '' },
      { kind: 'value', value: '   ' },
      { kind: 'value', value: 'relative\\browser-policy.json' },
      { kind: 'value', value: 'C:\\Policies\\..\\Users\\policy.json' },
      { kind: 'value', value: '\\\\fileserver\\share\\browser-policy.json' },
      { kind: 'value', value: 'C:\\Policies\\browser-policy.json:ads' },
      { kind: 'value', value: 'C:\\Policies\\browser-policy.json\n' },
      { kind: 'value', value: 'C:\\Policies\\missing-policy.json' },
      { kind: 'error', error: 'Windows registry policy value BrowserPolicyPath must be REG_SZ.' },
    ]

    for (const result of invalidCases) {
      const controller = createBrowserPolicyController({
        platform: 'win32',
        env: { [BROWSER_POLICY_ENV_VAR]: envPolicyPath },
        fs: validFs,
        nativePolicyStore: {
          readWindowsRegistryPolicyPath: () => result,
        },
      })
      expect(controller.getSnapshot()).toMatchObject({
        status: 'invalid',
        source: 'windows_registry',
        explicitPath: true,
      })
      expect(controller.evaluateMainFrameUrl('https://example.com/')).toMatchObject({
        allowed: false,
        code: 'policy_invalid',
      })
      expect(controller.evaluateMainFrameUrl('about:blank')).toEqual({ allowed: true })
      expect(controller.evaluateDownload({ url: 'https://example.com/a.pdf' })).toMatchObject({
        allowed: false,
        code: 'policy_invalid',
      })
      expect(
        controller.evaluateChromeLaunch({ profileId: 'default', url: 'https://example.com/' }),
      ).toMatchObject({
        allowed: false,
        code: 'policy_invalid',
      })
    }
  })

  it('loads managed JSON policy from forced macOS managed preference and ignores unforced state', () => {
    const managedPolicyPath = '/Library/Managed/Dovo Studio/browser-policy.json'
    const envPolicyPath = '/tmp/user-override.json'
    const readMacOsManagedPolicyPath = vi.fn<() => NativePolicyReadResult>(() => ({
      kind: 'value',
      value: managedPolicyPath,
    }))

    const fs = createMemoryPolicyFs({
      [managedPolicyPath]: {
        content: JSON.stringify({
          version: 1,
          managedBy: 'macOS MDM',
          navigation: {
            urlBlocklist: ['*'],
            urlAllowlist: ['http://100.64.0.10:8080', 'https://corp.example'],
          },
          chromeLaunch: { policy: 'block_all' },
        }),
      },
      [envPolicyPath]: {
        content: JSON.stringify({ version: 1, managedBy: 'Env Override' }),
      },
    })

    const controller = createBrowserPolicyController({
      platform: 'darwin',
      env: { [BROWSER_POLICY_ENV_VAR]: envPolicyPath },
      fs,
      nativePolicyStore: { readMacOsManagedPolicyPath },
    })

    expect(readMacOsManagedPolicyPath).toHaveBeenCalledWith({
      domains: [MACOS_POLICY_PREFERENCE_DOMAIN],
      key: NATIVE_POLICY_PATH_VALUE_NAME,
      env: { [BROWSER_POLICY_ENV_VAR]: envPolicyPath },
    })
    expect(controller.getSnapshot()).toMatchObject({
      status: 'active',
      source: 'macos_managed_preference',
      sourcePath: managedPolicyPath,
      explicitPath: true,
      managedBy: 'macOS MDM',
    })
    expect(controller.evaluateMainFrameUrl('http://100.64.0.10:8080/health')).toEqual({
      allowed: true,
    })
    expect(controller.evaluateMainFrameUrl('https://untrusted.example/')).toMatchObject({
      allowed: false,
      code: 'url_blocked',
      managedBy: 'macOS MDM',
    })
    expect(
      controller.evaluateChromeLaunch({ profileId: 'default', url: 'https://corp.example/' }),
    ).toMatchObject({
      allowed: false,
      code: 'chrome_launch_blocked',
    })

    // When preference is absent or unforced (`none`), env override applies; without env, unmanaged default applies
    const envFallback = createBrowserPolicyController({
      platform: 'darwin',
      env: { [BROWSER_POLICY_ENV_VAR]: envPolicyPath },
      fs,
      nativePolicyStore: { readMacOsManagedPolicyPath: () => ({ kind: 'none' }) },
    })
    expect(envFallback.getSnapshot()).toMatchObject({
      status: 'active',
      source: 'env',
      sourcePath: envPolicyPath,
      managedBy: 'Env Override',
    })

    const unmanaged = createBrowserPolicyController({
      platform: 'darwin',
      env: {},
      fs,
      nativePolicyStore: { readMacOsManagedPolicyPath: () => ({ kind: 'none' }) },
    })
    expect(unmanaged.getSnapshot()).toMatchObject({
      status: 'unmanaged',
      source: 'default',
      sourcePath: '/Library/Application Support/Dovo Studio/browser-policy.json',
      explicitPath: false,
    })
  })

  it('fails closed on invalid forced macOS managed preference paths without falling back to env', () => {
    const envPolicyPath = '/tmp/env-policy.json'
    const validFs = createMemoryPolicyFs({
      [envPolicyPath]: { content: JSON.stringify({ version: 1 }) },
    })

    const invalidCases: NativePolicyReadResult[] = [
      { kind: 'value', value: '' },
      { kind: 'value', value: 'Library/Managed/browser-policy.json' },
      { kind: 'value', value: '/Library/Managed/../tmp/browser-policy.json' },
      { kind: 'value', value: 'C:\\ProgramData\\Dovo Studio\\browser-policy.json' },
      { kind: 'value', value: '/Library/Managed/browser-policy.json\0' },
      { kind: 'value', value: '/Library/Managed/missing-policy.json' },
      {
        kind: 'error',
        error:
          'Forced macOS managed preference BrowserPolicyPath in com.dovo.studio must be a string path.',
      },
    ]

    for (const result of invalidCases) {
      const controller = createBrowserPolicyController({
        platform: 'darwin',
        env: { [BROWSER_POLICY_ENV_VAR]: envPolicyPath },
        fs: validFs,
        nativePolicyStore: {
          readMacOsManagedPolicyPath: () => result,
        },
      })
      expect(controller.getSnapshot()).toMatchObject({
        status: 'invalid',
        source: 'macos_managed_preference',
        explicitPath: true,
      })
      expect(controller.evaluateMainFrameUrl('https://example.com/')).toMatchObject({
        allowed: false,
        code: 'policy_invalid',
      })
    }
  })

  it('preserves explicit policyPath test injection above native OS stores and env', () => {
    const explicitPath = '/tmp/test-injected-policy.json'
    const readWindowsRegistryPolicyPath = vi.fn<() => NativePolicyReadResult>(() => ({
      kind: 'value',
      value: 'C:\\Policies\\gpo.json',
    }))
    const readMacOsManagedPolicyPath = vi.fn<() => NativePolicyReadResult>(() => ({
      kind: 'value',
      value: '/Library/Managed/mdm.json',
    }))
    const fs = createMemoryPolicyFs({
      [explicitPath]: {
        content: JSON.stringify({
          version: 1,
          managedBy: 'Test Fixture',
          navigation: { urlBlocklist: ['fixture-denied.example'] },
        }),
      },
    })

    const macController = createBrowserPolicyController({
      policyPath: explicitPath,
      platform: 'darwin',
      env: { [BROWSER_POLICY_ENV_VAR]: '/tmp/ignored-env.json' },
      fs,
      nativePolicyStore: { readMacOsManagedPolicyPath },
    })
    expect(readMacOsManagedPolicyPath).not.toHaveBeenCalled()
    expect(macController.getSnapshot()).toMatchObject({
      status: 'active',
      source: 'explicit',
      sourcePath: explicitPath,
      managedBy: 'Test Fixture',
    })

    const winExplicitPath = 'C:\\Tests\\injected-policy.json'
    const winFs = createMemoryPolicyFs({
      [winExplicitPath]: {
        content: JSON.stringify({ version: 1, managedBy: 'Win Test Fixture' }),
      },
    })
    const winController = createBrowserPolicyController({
      policyPath: winExplicitPath,
      platform: 'win32',
      env: { [BROWSER_POLICY_ENV_VAR]: 'C:\\Temp\\ignored.json' },
      fs: winFs,
      nativePolicyStore: { readWindowsRegistryPolicyPath },
    })
    expect(readWindowsRegistryPolicyPath).not.toHaveBeenCalled()
    expect(winController.getSnapshot()).toMatchObject({
      status: 'active',
      source: 'explicit',
      sourcePath: winExplicitPath,
      managedBy: 'Win Test Fixture',
    })
  })

  it('reads native paths only at startup or explicit reload and reverses cleanly when removed', () => {
    let clock = 1_000
    const firstPath = '/Library/Managed/policy-a.json'
    const secondPath = '/Library/Managed/policy-b.json'
    let nativeResult: NativePolicyReadResult = { kind: 'value', value: 'relative/bad.json' }

    const fs = createMemoryPolicyFs({
      [firstPath]: {
        content: JSON.stringify({
          version: 1,
          navigation: { urlBlocklist: ['alpha.example'] },
        }),
      },
      [secondPath]: {
        content: JSON.stringify({
          version: 1,
          navigation: { urlBlocklist: ['beta.example'] },
        }),
      },
    })

    const readMacOsManagedPolicyPath = vi.fn<() => NativePolicyReadResult>(() => nativeResult)
    const controller = createBrowserPolicyController({
      platform: 'darwin',
      env: {},
      fs,
      now: () => clock,
      reloadCheckIntervalMs: 1_000,
      nativePolicyStore: { readMacOsManagedPolicyPath },
    })

    // Starts fail-closed on invalid configured native path
    expect(controller.getSnapshot().status).toBe('invalid')
    expect(controller.evaluateMainFrameUrl('https://alpha.example/')).toMatchObject({
      allowed: false,
      code: 'policy_invalid',
    })

    nativeResult = { kind: 'value', value: firstPath }
    clock += 1_500
    expect(controller.getSnapshot().status).toBe('invalid')
    expect(readMacOsManagedPolicyPath).toHaveBeenCalledTimes(1)
    expect(controller.reload()).toMatchObject({
      status: 'active',
      source: 'macos_managed_preference',
      sourcePath: firstPath,
    })
    expect(controller.evaluateMainFrameUrl('https://alpha.example/')).toMatchObject({
      allowed: false,
      code: 'url_blocked',
    })
    expect(controller.evaluateMainFrameUrl('https://beta.example/')).toEqual({ allowed: true })

    nativeResult = { kind: 'value', value: secondPath }
    clock += 1_500
    expect(controller.evaluateMainFrameUrl('https://alpha.example/').allowed).toBe(false)
    expect(readMacOsManagedPolicyPath).toHaveBeenCalledTimes(2)
    controller.reload()
    expect(controller.evaluateMainFrameUrl('https://alpha.example/')).toEqual({ allowed: true })
    expect(controller.evaluateMainFrameUrl('https://beta.example/')).toMatchObject({
      allowed: false,
      code: 'url_blocked',
    })

    // Admin removes MDM profile -> reverts cleanly to unmanaged
    nativeResult = { kind: 'none' }
    clock += 1_500
    expect(controller.reload()).toMatchObject({
      status: 'unmanaged',
      source: 'default',
      explicitPath: false,
    })
    expect(controller.evaluateMainFrameUrl('https://beta.example/')).toEqual({ allowed: true })
  })
})
