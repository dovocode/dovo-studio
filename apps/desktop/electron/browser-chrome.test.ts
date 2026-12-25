import { EventEmitter } from 'node:events'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { browserCommandSchema, decode } from '@dovo/protocol'

vi.mock('electron', () => ({
  app: {
    getPath: () => '/tmp/unused-electron-userdata',
  },
}))

import {
  buildChromeAppLaunchArgs,
  buildChromeLaunchArgs,
  chromeExecutableCandidates,
  ensureChromeUserDataDir,
  findInstalledChromeExecutable,
  openBrowserPageInChrome,
  openBrowserPageInChromeApp,
  personalChromeUserDataDirs,
  sanitizedChromeEnvironment,
  validateChromeLaunchMode,
  validateChromePageUrl,
  validateChromeProfileId,
  type ChromeFsAdapter,
} from './browser-chrome.js'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

function createMockSpawn() {
  const calls: Array<{
    command: string
    args: readonly string[]
    options: import('node:child_process').SpawnOptions
  }> = []
  const unref = vi.fn<() => void>()
  const spawn = (
    command: string,
    args: readonly string[],
    options: import('node:child_process').SpawnOptions,
  ) => {
    calls.push({ command, args, options })
    const emitter = new EventEmitter()
    queueMicrotask(() => emitter.emit('spawn'))
    return {
      once: emitter.once.bind(emitter),
      unref,
    }
  }
  return { calls, unref, spawn }
}

type VirtualNode =
  | { kind: 'dir'; mode?: number }
  | { kind: 'file'; mode?: number }
  | { kind: 'symlink'; target: string }

function createWindowsVirtualFs(initialNodes: Record<string, VirtualNode>): {
  fs: ChromeFsAdapter
  createdDirs: string[]
} {
  const nodes = new Map<string, VirtualNode>()
  for (const [rawPath, node] of Object.entries(initialNodes)) {
    nodes.set(win32.normalize(rawPath).replace(/\\+$/, '').toLowerCase(), node)
  }
  const createdDirs: string[] = []
  const keyOf = (pathValue: string) => win32.normalize(pathValue).replace(/\\+$/, '').toLowerCase()

  const resolveChain = (pathValue: string, depth = 0): string => {
    if (depth > 16) throw Object.assign(new Error('ELOOP'), { code: 'ELOOP' })
    const normalized = win32.normalize(pathValue).replace(/\\+$/, '')
    const node = nodes.get(normalized.toLowerCase())
    if (!node) throw Object.assign(new Error(`ENOENT: ${pathValue}`), { code: 'ENOENT' })
    if (node.kind === 'symlink') return resolveChain(node.target, depth + 1)
    return normalized
  }

  const fs: ChromeFsAdapter = {
    access: async (pathValue) => {
      resolveChain(pathValue)
    },
    lstat: async (pathValue) => {
      const node = nodes.get(keyOf(pathValue))
      if (!node) throw Object.assign(new Error(`ENOENT: ${pathValue}`), { code: 'ENOENT' })
      return {
        isDirectory: () => node.kind === 'dir',
        isFile: () => node.kind === 'file',
        isSymbolicLink: () => node.kind === 'symlink',
        mode: node.kind === 'symlink' ? 0o777 : (node.mode ?? 0o755),
      }
    },
    stat: async (pathValue) => {
      const resolved = resolveChain(pathValue)
      const node = nodes.get(resolved.toLowerCase())!
      return {
        isDirectory: () => node.kind === 'dir',
        isFile: () => node.kind === 'file',
        mode: node.kind === 'symlink' ? 0o777 : (node.mode ?? 0o755),
      }
    },
    realpath: async (pathValue) => resolveChain(pathValue),
    mkdir: async (pathValue, options) => {
      const normalized = win32.normalize(pathValue).replace(/\\+$/, '')
      const parts = normalized.split('\\')
      if (options?.recursive) {
        let current = `${parts[0]}\\`
        if (!nodes.has(keyOf(current))) nodes.set(keyOf(current), { kind: 'dir' })
        for (let i = 1; i < parts.length; i++) {
          current = win32.join(current, parts[i]!)
          const key = keyOf(current)
          if (!nodes.has(key)) {
            nodes.set(key, { kind: 'dir' })
            createdDirs.push(current)
          }
        }
        return normalized
      }
      const key = keyOf(normalized)
      if (nodes.has(key))
        throw Object.assign(new Error(`EEXIST: ${normalized}`), { code: 'EEXIST' })
      const parent = win32.dirname(normalized)
      if (!nodes.has(keyOf(parent)))
        throw Object.assign(new Error(`ENOENT: ${parent}`), { code: 'ENOENT' })
      nodes.set(key, { kind: 'dir' })
      createdDirs.push(normalized)
      return normalized
    },
  }
  return { fs, createdDirs }
}

describe('browserCommandSchema open-chrome contract', () => {
  it('accepts only action open-chrome with a bounded key and strips extra fields', () => {
    const decoded = decode(browserCommandSchema, {
      action: 'open-chrome',
      key: 'workspace:tab-1',
      url: 'https://spoofed.example/',
      profileId: 'spoofed',
      executable: '/bin/sh',
    })
    expect(decoded).toEqual({ action: 'open-chrome', key: 'workspace:tab-1' })
    expect('url' in decoded).toBe(false)
    expect('profileId' in decoded).toBe(false)
    expect('executable' in decoded).toBe(false)
  })

  it('rejects empty, missing, or oversized keys', () => {
    expect(() => decode(browserCommandSchema, { action: 'open-chrome' })).toThrow(/key|Expected/i)
    expect(() => decode(browserCommandSchema, { action: 'open-chrome', key: '' })).toThrow(
      /key|Expected/i,
    )
    expect(() =>
      decode(browserCommandSchema, { action: 'open-chrome', key: 'k'.repeat(501) }),
    ).toThrow(/key|Expected/i)
  })
})

describe('validateChromePageUrl and validateChromeProfileId', () => {
  it('allows valid HTTP and HTTPS URLs without credentials', () => {
    expect(validateChromePageUrl('https://example.com/docs?q=1#top')).toBe(
      'https://example.com/docs?q=1#top',
    )
    expect(validateChromePageUrl('http://localhost:3000/login')).toBe('http://localhost:3000/login')
    expect(validateChromePageUrl('http://100.64.0.2:4000/status')).toBe(
      'http://100.64.0.2:4000/status',
    )
  })

  it('rejects file, extension, internal, script, credentialed, malformed, and control-char URLs', () => {
    const rejected = [
      '',
      '   ',
      'file:///etc/passwd',
      'file:///Users/fixture/report.html',
      'chrome://settings',
      'chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html',
      'about:blank',
      'javascript:alert(1)',
      'data:text/html,<h1>hi</h1>',
      'blob:https://example.com/123',
      'devtools://devtools/bundled/inspector.html',
      'view-source:https://example.com/',
      'ftp://example.com/file',
      'mailto:fixture@example.com',
      'https://user:secret@example.com/',
      'https://user@example.com/',
      'http://:secret@example.com/',
      'https://example.com/\n--remote-debugging-port=9222',
      'https://example.com/\r\nfoo',
      'https://example.com/\0foo',
      `https://example.com/${'a'.repeat(4090)}`,
    ]
    for (const bad of rejected) {
      expect(() => validateChromePageUrl(bad)).toThrow(/HTTP and HTTPS/i)
    }
  })

  it('accepts normal Dovo profile IDs and rejects private or malformed profile IDs', () => {
    expect(validateChromeProfileId('default')).toBe('default')
    expect(validateChromeProfileId('work_team-2')).toBe('work_team-2')
    expect(() => validateChromeProfileId('private-00000000-0000-4000-8000-000000000001')).toThrow(
      /Private tabs cannot be opened/i,
    )
    expect(() => validateChromeProfileId('PRIVATE-12345678-1234-4234-8234-123456789ABC')).toThrow(
      /Private tabs cannot be opened/i,
    )
    for (const invalid of ['', '../escape', 'a/b', 'a\\b', 'has space', 'x'.repeat(101)]) {
      expect(() => validateChromeProfileId(invalid)).toThrow(/Invalid browser profile/i)
    }
  })
})

describe('ensureChromeUserDataDir with filesystem fixtures', () => {
  it('creates isolated per-profile directories with 0700 permissions under Dovo userData', async () => {
    const root = makeTempDir('dovo-chrome-userdata-')
    const home = makeTempDir('dovo-chrome-home-')

    const defaultDir = await ensureChromeUserDataDir('default', {
      platform: 'linux',
      userDataRoot: root,
      homeDir: home,
      env: { XDG_CONFIG_HOME: join(home, '.config') },
    })
    const workDir = await ensureChromeUserDataDir('work', {
      platform: 'linux',
      userDataRoot: root,
      homeDir: home,
      env: { XDG_CONFIG_HOME: join(home, '.config') },
    })

    const realRoot = realpathSync(root)
    expect(defaultDir).toBe(join(realRoot, 'browser-chrome', 'profiles', 'profile-default'))
    expect(workDir).toBe(join(realRoot, 'browser-chrome', 'profiles', 'profile-work'))
    expect(defaultDir).not.toBe(workDir)
    expect(statSync(defaultDir).mode & 0o077).toBe(0)
  })

  it('refuses symlinked parent or profile directories and never creates subdirectories through them', async () => {
    const root = makeTempDir('dovo-chrome-symlink-root-')
    const outsideTarget = makeTempDir('dovo-chrome-outside-')
    const home = makeTempDir('dovo-chrome-home-')

    symlinkSync(outsideTarget, join(root, 'browser-chrome'))

    await expect(
      ensureChromeUserDataDir('default', {
        platform: 'linux',
        userDataRoot: root,
        homeDir: home,
        env: {},
      }),
    ).rejects.toThrow(/local folder, not a link/i)

    expect(existsSync(join(outsideTarget, 'profiles'))).toBe(false)
  })

  it('refuses a profile leaf symlink pointing at a personal Chrome profile', async () => {
    const root = makeTempDir('dovo-chrome-leaf-root-')
    const home = makeTempDir('dovo-chrome-leaf-home-')
    const personalChrome = join(home, '.config', 'google-chrome')
    mkdirSync(personalChrome, { recursive: true })
    mkdirSync(join(root, 'browser-chrome', 'profiles'), { recursive: true })
    symlinkSync(personalChrome, join(root, 'browser-chrome', 'profiles', 'profile-default'))

    await expect(
      ensureChromeUserDataDir('default', {
        platform: 'linux',
        userDataRoot: root,
        homeDir: home,
        env: { XDG_CONFIG_HOME: join(home, '.config') },
      }),
    ).rejects.toThrow(/local folder, not a link/i)
  })

  it('refuses userDataRoot overlapping personal Chrome user-data dirs on Linux, macOS, and Windows', async () => {
    const linuxHome = makeTempDir('dovo-chrome-personal-linux-')
    const linuxPersonal = join(linuxHome, '.config', 'google-chrome')
    await expect(
      ensureChromeUserDataDir('default', {
        platform: 'linux',
        userDataRoot: linuxPersonal,
        homeDir: linuxHome,
        env: {},
      }),
    ).rejects.toThrow(/personal Google Chrome profile/i)

    const macHome = makeTempDir('dovo-chrome-personal-mac-')
    const macPersonal = join(macHome, 'Library', 'Application Support', 'Google', 'Chrome')
    await expect(
      ensureChromeUserDataDir('default', {
        platform: 'darwin',
        userDataRoot: macPersonal,
        homeDir: macHome,
        env: {},
      }),
    ).rejects.toThrow(/personal Google Chrome profile/i)

    const winPersonal = 'C:\\Users\\Fixture\\AppData\\Local\\Google\\Chrome\\User Data'
    const { fs } = createWindowsVirtualFs({
      'C:\\Users\\Fixture\\AppData\\Local\\Google\\Chrome\\User Data': { kind: 'dir' },
    })
    await expect(
      ensureChromeUserDataDir('default', {
        platform: 'win32',
        userDataRoot: winPersonal,
        homeDir: 'C:\\Users\\Fixture',
        env: { LOCALAPPDATA: 'C:\\Users\\Fixture\\AppData\\Local' },
        fs,
      }),
    ).rejects.toThrow(/personal Google Chrome profile/i)

    expect(personalChromeUserDataDirs('darwin', {}, '/Users/fixture')).toContain(
      '/Users/fixture/Library/Application Support/Google/Chrome',
    )
    expect(
      personalChromeUserDataDirs(
        'win32',
        { LOCALAPPDATA: 'C:\\Users\\Fixture\\AppData\\Local' },
        'C:\\Users\\Fixture',
      ),
    ).toContain('C:\\Users\\Fixture\\AppData\\Local\\Google\\Chrome\\User Data')
  })
})

describe('findInstalledChromeExecutable across Linux, macOS, and Windows fixtures', () => {
  it('Linux: accepts official /usr/bin symlink to /opt/google/chrome/google-chrome and ignores PATH', async () => {
    const fsRoot = makeTempDir('dovo-chrome-linux-ok-')
    const evilBin = makeTempDir('dovo-chrome-evil-path-')
    writeFileSync(join(evilBin, 'google-chrome'), '#!/bin/sh\necho evil\n', { mode: 0o755 })

    mkdirSync(join(fsRoot, 'opt', 'google', 'chrome'), { recursive: true })
    mkdirSync(join(fsRoot, 'usr', 'bin'), { recursive: true })
    const realBinary = join(fsRoot, 'opt', 'google', 'chrome', 'google-chrome')
    writeFileSync(realBinary, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    symlinkSync(realBinary, join(fsRoot, 'usr', 'bin', 'google-chrome-stable'))

    const found = await findInstalledChromeExecutable({
      platform: 'linux',
      posixRootPrefix: fsRoot,
      env: { PATH: evilBin },
    })
    expect(found).toBe(realpathSync(realBinary))
  })

  it('Linux: rejects symlinks to untrusted targets, non-executable files, and world-writable binaries', async () => {
    const fsRoot = makeTempDir('dovo-chrome-linux-bad-')
    mkdirSync(join(fsRoot, 'usr', 'bin'), { recursive: true })
    mkdirSync(join(fsRoot, 'opt', 'google', 'chrome'), { recursive: true })
    mkdirSync(join(fsRoot, 'tmp'), { recursive: true })

    // Untrusted symlink target
    const evilScript = join(fsRoot, 'tmp', 'evil-chrome')
    writeFileSync(evilScript, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    symlinkSync(evilScript, join(fsRoot, 'usr', 'bin', 'google-chrome-stable'))

    // Non-executable binary
    const nonExec = join(fsRoot, 'opt', 'google', 'chrome', 'google-chrome')
    writeFileSync(nonExec, '#!/bin/sh\nexit 0\n', { mode: 0o644 })

    // World-writable binary
    const worldWritable = join(fsRoot, 'opt', 'google', 'chrome', 'chrome')
    writeFileSync(worldWritable, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    chmodSync(worldWritable, 0o777)

    await expect(
      findInstalledChromeExecutable({
        platform: 'linux',
        posixRootPrefix: fsRoot,
        env: {},
      }),
    ).rejects.toThrow(/Google Chrome was not found/i)
  })

  it('macOS: accepts official /Applications bundle and rejects symlinked app bundles', async () => {
    const fsRoot = makeTempDir('dovo-chrome-mac-ok-')
    const home = makeTempDir('dovo-chrome-mac-home-')
    const macBinary = join(
      fsRoot,
      'Applications',
      'Google Chrome.app',
      'Contents',
      'MacOS',
      'Google Chrome',
    )
    mkdirSync(join(fsRoot, 'Applications', 'Google Chrome.app', 'Contents', 'MacOS'), {
      recursive: true,
    })
    writeFileSync(macBinary, '#!/bin/sh\nexit 0\n', { mode: 0o755 })

    const found = await findInstalledChromeExecutable({
      platform: 'darwin',
      posixRootPrefix: fsRoot,
      homeDir: home,
      env: {},
    })
    expect(found).toBe(realpathSync(macBinary))

    // Symlink escape inside Applications must be rejected
    const badRoot = makeTempDir('dovo-chrome-mac-bad-')
    const evilApp = makeTempDir('dovo-chrome-mac-evil-')
    mkdirSync(join(badRoot, 'Applications'), { recursive: true })
    mkdirSync(join(evilApp, 'Contents', 'MacOS'), { recursive: true })
    writeFileSync(join(evilApp, 'Contents', 'MacOS', 'Google Chrome'), '#!/bin/sh\n', {
      mode: 0o755,
    })
    symlinkSync(evilApp, join(badRoot, 'Applications', 'Google Chrome.app'))

    await expect(
      findInstalledChromeExecutable({
        platform: 'darwin',
        posixRootPrefix: badRoot,
        homeDir: home,
        env: {},
      }),
    ).rejects.toThrow(/Google Chrome was not found/i)
  })

  it('Windows: accepts validated Program Files / LocalAppData chrome.exe and rejects symlinks, UNC, and traversal', async () => {
    const programFilesChrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    const { fs } = createWindowsVirtualFs({
      'C:\\Program Files': { kind: 'dir' },
      'C:\\Program Files\\Google': { kind: 'dir' },
      'C:\\Program Files\\Google\\Chrome': { kind: 'dir' },
      'C:\\Program Files\\Google\\Chrome\\Application': { kind: 'dir' },
      [programFilesChrome]: { kind: 'file' },
    })

    const found = await findInstalledChromeExecutable({
      platform: 'win32',
      env: {
        PROGRAMFILES: 'C:\\Program Files',
        'PROGRAMFILES(X86)': 'C:\\Program Files (x86)',
        LOCALAPPDATA: 'C:\\Users\\Fixture\\AppData\\Local',
      },
      homeDir: 'C:\\Users\\Fixture',
      fs,
    })
    expect(found).toBe(programFilesChrome)

    // Symlinked chrome.exe must be rejected
    const { fs: symlinkFs } = createWindowsVirtualFs({
      'C:\\Program Files': { kind: 'dir' },
      'C:\\Evil\\chrome.exe': { kind: 'file' },
      [programFilesChrome]: { kind: 'symlink', target: 'C:\\Evil\\chrome.exe' },
    })
    await expect(
      findInstalledChromeExecutable({
        platform: 'win32',
        env: { PROGRAMFILES: 'C:\\Program Files' },
        homeDir: 'C:\\Users\\Fixture',
        fs: symlinkFs,
      }),
    ).rejects.toThrow(/Google Chrome was not found/i)

    // Untrusted UNC / traversal env roots must never produce candidates
    const candidates = chromeExecutableCandidates(
      'win32',
      {
        PROGRAMFILES: '\\\\attacker\\share',
        'PROGRAMFILES(X86)': 'C:\\Program Files\\..\\Evil',
        LOCALAPPDATA: '\\\\?\\C:\\Device',
      },
      'C:\\Users\\Fixture',
    )
    expect(candidates).toEqual([])
  })

  it('rejects unsupported platforms cleanly', async () => {
    await expect(findInstalledChromeExecutable({ platform: 'freebsd' })).rejects.toThrow(
      /only supported on macOS, Windows, and Linux/i,
    )
  })
})

describe('openBrowserPageInChrome end-to-end with fixture launcher', () => {
  it('builds safe args without debug ports and sanitizes child environment', () => {
    const args = buildChromeLaunchArgs('/tmp/dovo/profile-default', 'https://example.com/app?x=1')
    expect(args).toEqual([
      '--user-data-dir=/tmp/dovo/profile-default',
      '--no-first-run',
      '--no-default-browser-check',
      '--',
      'https://example.com/app?x=1',
    ])
    expect(args.join(' ')).not.toMatch(/remote-debugging|inspect|disable-web-security|no-sandbox/i)

    const env = sanitizedChromeEnvironment({
      PATH: '/usr/bin',
      DOVO_OWNER_TOKEN: 'secret-token',
      ELECTRON_RUN_AS_NODE: '1',
      NODE_OPTIONS: '--inspect',
      CHROME_USER_DATA_DIR: '/personal/chrome',
      CHROME_REMOTE_DEBUGGING_PORT: '9222',
      META_API_KEY: 'secret-meta',
    })
    expect(env.PATH).toBe('/usr/bin')
    expect(env.DOVO_OWNER_TOKEN).toBeUndefined()
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(env.NODE_OPTIONS).toBeUndefined()
    expect(env.CHROME_USER_DATA_DIR).toBeUndefined()
    expect(env.CHROME_REMOTE_DEBUGGING_PORT).toBeUndefined()
    expect(env.META_API_KEY).toBeUndefined()
  })

  it('spawns a real fixture executable without a shell and passes shell metacharacters literally', async () => {
    const fsRoot = makeTempDir('dovo-chrome-e2e-fs-')
    const userData = makeTempDir('dovo-chrome-e2e-userdata-')
    const home = makeTempDir('dovo-chrome-e2e-home-')
    const captureFile = join(userData, 'launched.json')
    const captureTempFile = `${captureFile}.tmp`
    const pwnedFile = join(userData, 'pwned')

    mkdirSync(join(fsRoot, 'opt', 'google', 'chrome'), { recursive: true })
    const fixtureChrome = join(fsRoot, 'opt', 'google', 'chrome', 'google-chrome')
    writeFileSync(
      fixtureChrome,
      `#!${process.execPath}\n` +
        `const fs = require('node:fs');\n` +
        `fs.writeFileSync(${JSON.stringify(captureTempFile)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), token: process.env.DOVO_OWNER_TOKEN ?? null }));\n` +
        `fs.renameSync(${JSON.stringify(captureTempFile)}, ${JSON.stringify(captureFile)});\n`,
      { mode: 0o755 },
    )

    const targetUrl = `https://example.com/search?q=1&cmd=$(touch ${pwnedFile});echo`
    const plan = await openBrowserPageInChrome(
      { profileId: 'work', url: targetUrl },
      {
        platform: 'linux',
        posixRootPrefix: fsRoot,
        userDataRoot: userData,
        homeDir: home,
        env: { ...process.env, DOVO_OWNER_TOKEN: 'must-not-leak' },
      },
    )

    // Wait briefly for the detached fixture child to flush its output file
    const deadline = Date.now() + 3000
    while (!existsSync(captureFile) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }

    expect(existsSync(captureFile)).toBe(true)
    expect(existsSync(pwnedFile)).toBe(false)
    const captured = JSON.parse(readFileSync(captureFile, 'utf8')) as {
      argv: string[]
      cwd: string
      token: string | null
    }
    const expectedDir = join(realpathSync(userData), 'browser-chrome', 'profiles', 'profile-work')
    expect(plan.executable).toBe(realpathSync(fixtureChrome))
    expect(plan.userDataDir).toBe(expectedDir)
    expect(captured.cwd).toBe(expectedDir)
    expect(captured.token).toBeNull()
    expect(captured.argv).toEqual([
      `--user-data-dir=${expectedDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--',
      new URL(targetUrl).href,
    ])
  })

  it('spawns with shell: false, detached: true, stdio: ignore and skips mkdir when Chrome is missing or profile is private', async () => {
    const emptyFsRoot = makeTempDir('dovo-chrome-missing-')
    const userData = makeTempDir('dovo-chrome-no-mkdir-')
    const home = makeTempDir('dovo-chrome-home-')
    const mockSpawn = createMockSpawn()

    await expect(
      openBrowserPageInChrome(
        { profileId: 'private-00000000-0000-4000-8000-000000000001', url: 'https://example.com/' },
        {
          platform: 'linux',
          posixRootPrefix: emptyFsRoot,
          userDataRoot: userData,
          homeDir: home,
          spawn: mockSpawn.spawn,
        },
      ),
    ).rejects.toThrow(/Private tabs/i)

    await expect(
      openBrowserPageInChrome(
        { profileId: 'default', url: 'https://example.com/' },
        {
          platform: 'linux',
          posixRootPrefix: emptyFsRoot,
          userDataRoot: userData,
          homeDir: home,
          spawn: mockSpawn.spawn,
        },
      ),
    ).rejects.toThrow(/Google Chrome was not found/i)

    expect(existsSync(join(userData, 'browser-chrome'))).toBe(false)
    expect(mockSpawn.calls).toEqual([])

    // Now install fixture Chrome and test spawn options + assertStillValid abort
    mkdirSync(join(emptyFsRoot, 'opt', 'google', 'chrome'), { recursive: true })
    const binary = join(emptyFsRoot, 'opt', 'google', 'chrome', 'google-chrome')
    writeFileSync(binary, '#!/bin/sh\nexit 0\n', { mode: 0o755 })

    await expect(
      openBrowserPageInChrome(
        { profileId: 'default', url: 'https://example.com/' },
        {
          platform: 'linux',
          posixRootPrefix: emptyFsRoot,
          userDataRoot: userData,
          homeDir: home,
          spawn: mockSpawn.spawn,
          assertStillValid: () => {
            throw new Error('Tab changed mid-flight')
          },
        },
      ),
    ).rejects.toThrow('Tab changed mid-flight')
    expect(mockSpawn.calls).toEqual([])

    await openBrowserPageInChrome(
      { profileId: 'default', url: 'https://example.com/page' },
      {
        platform: 'linux',
        posixRootPrefix: emptyFsRoot,
        userDataRoot: userData,
        homeDir: home,
        spawn: mockSpawn.spawn,
      },
    )
    expect(mockSpawn.calls).toHaveLength(1)
    expect(mockSpawn.calls[0]?.options.shell).toBe(false)
    expect(mockSpawn.calls[0]?.options.detached).toBe(true)
    expect(mockSpawn.calls[0]?.options.stdio).toBe('ignore')
    expect(mockSpawn.unref).toHaveBeenCalledOnce()
  })

  it('launches Chrome on Windows virtual fixture with isolated Dovo user-data dir', async () => {
    const chromeExe = 'C:\\Users\\Fixture\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe'
    const userData = 'C:\\Users\\Fixture\\AppData\\Roaming\\Dovo Studio'
    const { fs } = createWindowsVirtualFs({
      'C:\\Users\\Fixture\\AppData\\Local': { kind: 'dir' },
      'C:\\Users\\Fixture\\AppData\\Local\\Google': { kind: 'dir' },
      'C:\\Users\\Fixture\\AppData\\Local\\Google\\Chrome': { kind: 'dir' },
      'C:\\Users\\Fixture\\AppData\\Local\\Google\\Chrome\\Application': { kind: 'dir' },
      [chromeExe]: { kind: 'file' },
      [userData]: { kind: 'dir' },
    })
    const mockSpawn = createMockSpawn()

    const plan = await openBrowserPageInChrome(
      { profileId: 'work', url: 'https://example.com/dashboard' },
      {
        platform: 'win32',
        userDataRoot: userData,
        homeDir: 'C:\\Users\\Fixture',
        env: {
          PROGRAMFILES: 'C:\\Program Files',
          'PROGRAMFILES(X86)': 'C:\\Program Files (x86)',
          LOCALAPPDATA: 'C:\\Users\\Fixture\\AppData\\Local',
        },
        fs,
        spawn: mockSpawn.spawn,
      },
    )

    const expectedDir =
      'C:\\Users\\Fixture\\AppData\\Roaming\\Dovo Studio\\browser-chrome\\profiles\\profile-work'
    expect(plan.executable).toBe(chromeExe)
    expect(plan.userDataDir).toBe(expectedDir)
    expect(mockSpawn.calls).toHaveLength(1)
    expect(mockSpawn.calls[0]?.command).toBe(chromeExe)
    expect(mockSpawn.calls[0]?.args).toEqual([
      `--user-data-dir=${expectedDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--',
      'https://example.com/dashboard',
    ])
    expect(mockSpawn.calls[0]?.options.shell).toBe(false)
    expect(plan.mode).toBe('browser')
  })
})

describe('Chrome app window handoff (--app=...)', () => {
  it('validates launch modes and rejects unknown or injected values', () => {
    expect(validateChromeLaunchMode()).toBe('browser')
    expect(validateChromeLaunchMode(undefined)).toBe('browser')
    expect(validateChromeLaunchMode('browser')).toBe('browser')
    expect(validateChromeLaunchMode('app')).toBe('app')

    for (const invalid of [
      '',
      'tab',
      'window',
      'kiosk',
      '--app=https://example.com',
      'app ',
      null,
      123,
      {},
    ]) {
      expect(() => validateChromeLaunchMode(invalid as unknown as 'browser' | 'app')).toThrow(
        /Invalid Google Chrome launch mode/i,
      )
    }
  })

  it('builds safe --app=... args for HTTPS and LAN/VPN HTTP URLs and rejects unsafe inputs', () => {
    const httpsArgs = buildChromeAppLaunchArgs(
      '/tmp/dovo/profile-default',
      'https://example.com/app?x=1#section',
    )
    expect(httpsArgs).toEqual([
      '--user-data-dir=/tmp/dovo/profile-default',
      '--no-first-run',
      '--no-default-browser-check',
      '--app=https://example.com/app?x=1#section',
    ])
    expect(httpsArgs).not.toContain('--')
    expect(httpsArgs.join(' ')).not.toMatch(
      /remote-debugging|inspect|disable-web-security|no-sandbox/i,
    )

    // buildChromeLaunchArgs with explicit mode: 'app' produces identical args
    expect(
      buildChromeLaunchArgs('/tmp/dovo/profile-default', 'http://100.64.0.2:4000/status', 'app'),
    ).toEqual([
      '--user-data-dir=/tmp/dovo/profile-default',
      '--no-first-run',
      '--no-default-browser-check',
      '--app=http://100.64.0.2:4000/status',
    ])

    // Reject unsafe URLs in app mode
    for (const badUrl of [
      '',
      'file:///etc/passwd',
      'chrome://settings',
      'chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html',
      'javascript:alert(1)',
      'data:text/html,<h1>hi</h1>',
      'https://user:secret@example.com/',
      'https://example.com/\n--remote-debugging-port=9222',
      'https://example.com/\0foo',
      `https://example.com/${'a'.repeat(4090)}`,
    ]) {
      expect(() => buildChromeAppLaunchArgs('/tmp/dovo/profile-default', badUrl)).toThrow(
        /HTTP and HTTPS/i,
      )
    }

    // Reject unsafe userDataDir values in both browser and app modes
    for (const badDir of [
      '',
      '   ',
      ' /tmp/dovo/profile-default',
      '/tmp/dovo/profile-default ',
      'relative/profile-default',
      '../escape',
      '/tmp/dovo/../escape',
      '--remote-debugging-port=9222',
      '\\\\attacker\\share',
      '/tmp/dovo\n--no-sandbox',
      '/tmp/dovo\0profile',
    ]) {
      expect(() => buildChromeLaunchArgs(badDir, 'https://example.com/')).toThrow(
        /dedicated Chrome profile directory is invalid/i,
      )
      expect(() => buildChromeAppLaunchArgs(badDir, 'https://example.com/')).toThrow(
        /dedicated Chrome profile directory is invalid/i,
      )
    }
  })

  it('spawns a real fixture executable in --app mode without a shell, reuses the per-profile dir, and passes metacharacters literally', async () => {
    const fsRoot = makeTempDir('dovo-chrome-app-e2e-fs-')
    const userData = makeTempDir('dovo-chrome-app-e2e-userdata-')
    const home = makeTempDir('dovo-chrome-app-e2e-home-')
    const captureFile = join(userData, 'launched-app.json')
    const captureTempFile = `${captureFile}.tmp`
    const pwnedFile = join(userData, 'pwned-app')

    mkdirSync(join(fsRoot, 'opt', 'google', 'chrome'), { recursive: true })
    const fixtureChrome = join(fsRoot, 'opt', 'google', 'chrome', 'google-chrome')
    writeFileSync(
      fixtureChrome,
      `#!${process.execPath}\n` +
        `const fs = require('node:fs');\n` +
        `fs.writeFileSync(${JSON.stringify(captureTempFile)}, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), token: process.env.DOVO_OWNER_TOKEN ?? null }));\n` +
        `fs.renameSync(${JSON.stringify(captureTempFile)}, ${JSON.stringify(captureFile)});\n`,
      { mode: 0o755 },
    )

    const targetUrl = `https://example.com/workspace?q=1&cmd=$(touch ${pwnedFile});echo#panel`
    const plan = await openBrowserPageInChromeApp(
      { profileId: 'work', url: targetUrl },
      {
        platform: 'linux',
        posixRootPrefix: fsRoot,
        userDataRoot: userData,
        homeDir: home,
        env: { ...process.env, DOVO_OWNER_TOKEN: 'must-not-leak' },
      },
    )

    const deadline = Date.now() + 3000
    while (!existsSync(captureFile) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }

    expect(existsSync(captureFile)).toBe(true)
    expect(existsSync(pwnedFile)).toBe(false)
    const captured = JSON.parse(readFileSync(captureFile, 'utf8')) as {
      argv: string[]
      cwd: string
      token: string | null
    }
    const expectedDir = join(realpathSync(userData), 'browser-chrome', 'profiles', 'profile-work')
    expect(plan.mode).toBe('app')
    expect(plan.executable).toBe(realpathSync(fixtureChrome))
    expect(plan.userDataDir).toBe(expectedDir)
    expect(captured.cwd).toBe(expectedDir)
    expect(captured.token).toBeNull()
    expect(captured.argv).toEqual([
      `--user-data-dir=${expectedDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      `--app=${new URL(targetUrl).href}`,
    ])

    // Ordinary launch for the same profile targets the exact same dedicated directory
    const mockSpawn = createMockSpawn()
    const browserPlan = await openBrowserPageInChrome(
      { profileId: 'work', url: 'https://example.com/tab' },
      {
        platform: 'linux',
        posixRootPrefix: fsRoot,
        userDataRoot: userData,
        homeDir: home,
        spawn: mockSpawn.spawn,
      },
    )
    expect(browserPlan.mode).toBe('browser')
    expect(browserPlan.userDataDir).toBe(plan.userDataDir)
  })

  it('rejects private profiles, invalid modes, spoofed modes, missing Chrome, and mid-flight invalidation in app mode', async () => {
    const emptyFsRoot = makeTempDir('dovo-chrome-app-missing-')
    const userData = makeTempDir('dovo-chrome-app-no-mkdir-')
    const home = makeTempDir('dovo-chrome-app-home-')
    const mockSpawn = createMockSpawn()

    await expect(
      openBrowserPageInChrome(
        {
          profileId: 'default',
          url: 'https://example.com/',
          mode: 'kiosk' as unknown as 'app',
        },
        {
          platform: 'linux',
          posixRootPrefix: emptyFsRoot,
          userDataRoot: userData,
          homeDir: home,
          spawn: mockSpawn.spawn,
        },
      ),
    ).rejects.toThrow(/Invalid Google Chrome launch mode/i)

    await expect(
      openBrowserPageInChromeApp(
        { profileId: 'private-00000000-0000-4000-8000-000000000001', url: 'https://example.com/' },
        {
          platform: 'linux',
          posixRootPrefix: emptyFsRoot,
          userDataRoot: userData,
          homeDir: home,
          spawn: mockSpawn.spawn,
        },
      ),
    ).rejects.toThrow(/Private tabs/i)

    await expect(
      openBrowserPageInChromeApp(
        { profileId: 'default', url: 'file:///etc/passwd' },
        {
          platform: 'linux',
          posixRootPrefix: emptyFsRoot,
          userDataRoot: userData,
          homeDir: home,
          spawn: mockSpawn.spawn,
        },
      ),
    ).rejects.toThrow(/HTTP and HTTPS/i)

    await expect(
      openBrowserPageInChromeApp(
        { profileId: 'default', url: 'https://example.com/' },
        {
          platform: 'linux',
          posixRootPrefix: emptyFsRoot,
          userDataRoot: userData,
          homeDir: home,
          spawn: mockSpawn.spawn,
        },
      ),
    ).rejects.toThrow(/Google Chrome was not found/i)

    expect(existsSync(join(userData, 'browser-chrome'))).toBe(false)
    expect(mockSpawn.calls).toEqual([])

    mkdirSync(join(emptyFsRoot, 'opt', 'google', 'chrome'), { recursive: true })
    writeFileSync(join(emptyFsRoot, 'opt', 'google', 'chrome', 'google-chrome'), '#!/bin/sh\n', {
      mode: 0o755,
    })

    await expect(
      openBrowserPageInChromeApp(
        { profileId: 'default', url: 'https://example.com/' },
        {
          platform: 'linux',
          posixRootPrefix: emptyFsRoot,
          userDataRoot: userData,
          homeDir: home,
          spawn: mockSpawn.spawn,
          assertStillValid: () => {
            throw new Error('Tab navigated before app launch')
          },
        },
      ),
    ).rejects.toThrow('Tab navigated before app launch')
    expect(mockSpawn.calls).toEqual([])

    // Spoofed runtime mode property on openBrowserPageInChromeApp is ignored; always launches --app=
    const spoofedRequest = {
      profileId: 'default',
      url: 'https://example.com/standalone',
      mode: 'browser',
    } as unknown as { profileId: string; url: string }
    const plan = await openBrowserPageInChromeApp(spoofedRequest, {
      platform: 'linux',
      posixRootPrefix: emptyFsRoot,
      userDataRoot: userData,
      homeDir: home,
      spawn: mockSpawn.spawn,
    })
    expect(plan.mode).toBe('app')
    expect(mockSpawn.calls).toHaveLength(1)
    expect(mockSpawn.calls[0]?.args.at(-1)).toBe('--app=https://example.com/standalone')
    expect(mockSpawn.calls[0]?.options.shell).toBe(false)
    expect(mockSpawn.calls[0]?.options.detached).toBe(true)
    expect(mockSpawn.calls[0]?.options.stdio).toBe('ignore')
  })

  it('launches Chrome app windows on macOS and Windows fixtures with isolated per-profile user-data dirs', async () => {
    // macOS fixture
    const macFsRoot = makeTempDir('dovo-chrome-app-mac-fs-')
    const macUserData = makeTempDir('dovo-chrome-app-mac-userdata-')
    const macHome = makeTempDir('dovo-chrome-app-mac-home-')
    const macBinary = join(
      macFsRoot,
      'Applications',
      'Google Chrome.app',
      'Contents',
      'MacOS',
      'Google Chrome',
    )
    mkdirSync(join(macFsRoot, 'Applications', 'Google Chrome.app', 'Contents', 'MacOS'), {
      recursive: true,
    })
    writeFileSync(macBinary, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    const macSpawn = createMockSpawn()

    const macPlan = await openBrowserPageInChromeApp(
      { profileId: 'studio', url: 'https://example.com/mac-app' },
      {
        platform: 'darwin',
        posixRootPrefix: macFsRoot,
        userDataRoot: macUserData,
        homeDir: macHome,
        env: {},
        spawn: macSpawn.spawn,
      },
    )
    const expectedMacDir = join(
      realpathSync(macUserData),
      'browser-chrome',
      'profiles',
      'profile-studio',
    )
    expect(macPlan.mode).toBe('app')
    expect(macPlan.executable).toBe(realpathSync(macBinary))
    expect(macSpawn.calls[0]?.args).toEqual([
      `--user-data-dir=${expectedMacDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--app=https://example.com/mac-app',
    ])

    // Windows virtual fixture
    const chromeExe = 'C:\\Users\\Fixture\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe'
    const winUserData = 'C:\\Users\\Fixture\\AppData\\Roaming\\Dovo Studio'
    const { fs } = createWindowsVirtualFs({
      'C:\\Users\\Fixture\\AppData\\Local': { kind: 'dir' },
      'C:\\Users\\Fixture\\AppData\\Local\\Google': { kind: 'dir' },
      'C:\\Users\\Fixture\\AppData\\Local\\Google\\Chrome': { kind: 'dir' },
      'C:\\Users\\Fixture\\AppData\\Local\\Google\\Chrome\\Application': { kind: 'dir' },
      [chromeExe]: { kind: 'file' },
      [winUserData]: { kind: 'dir' },
    })
    const winSpawn = createMockSpawn()

    const winPlan = await openBrowserPageInChrome(
      { profileId: 'work', url: 'http://192.168.1.50:3000/board', mode: 'app' },
      {
        platform: 'win32',
        userDataRoot: winUserData,
        homeDir: 'C:\\Users\\Fixture',
        env: {
          PROGRAMFILES: 'C:\\Program Files',
          'PROGRAMFILES(X86)': 'C:\\Program Files (x86)',
          LOCALAPPDATA: 'C:\\Users\\Fixture\\AppData\\Local',
        },
        fs,
        spawn: winSpawn.spawn,
      },
    )
    const expectedWinDir =
      'C:\\Users\\Fixture\\AppData\\Roaming\\Dovo Studio\\browser-chrome\\profiles\\profile-work'
    expect(winPlan.mode).toBe('app')
    expect(winPlan.executable).toBe(chromeExe)
    expect(winPlan.userDataDir).toBe(expectedWinDir)
    expect(winSpawn.calls[0]?.args).toEqual([
      `--user-data-dir=${expectedWinDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--app=http://192.168.1.50:3000/board',
    ])
    expect(winSpawn.calls[0]?.options.shell).toBe(false)
  })
})
