import { runtimeProfile } from '@dovo/protocol'
import { LauncherLayouts } from './launcher-layouts.js'
import { afterEach, beforeEach, it, expect, vi } from 'vite-plus/test'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DesktopPalette } from './desktop-palette.js'
const f = vi.hoisted(() => ({
  path: '',
  text: '',
  source: 'TextEdit',
  key: new Map<string, () => void>(),
  open: vi.fn<(url: string) => void>(),
  launch: vi.fn<(app: string) => void>(),
  read: vi.fn<() => void>(),
  discover: vi.fn<() => Promise<Array<{ id: string; name: string }>>>(async () => [
    { id: '/app', name: 'Test App' },
  ]),
}))
vi.mock('./palette-apps.js', () => ({
  discoverApplications: () => f.discover(),
  launchApplication: f.launch,
  clipboardSource: async () => f.source,
}))
vi.mock('electron', () => ({
  app: { getPath: () => f.path },
  clipboard: {
    readText: async () => {
      f.read()
      return f.text
    },
    writeText: async (text: string) => {
      f.text = text
    },
  },
  shell: { openExternal: f.open },
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString(),
  },
  globalShortcut: {
    register: (key: string, cb: () => void) => {
      if (key === 'Alt+G') return false
      f.key.set(key, cb)
      return true
    },
    unregister: (key: string) => f.key.delete(key),
  },
}))
const show = vi.fn<(target: unknown) => void>()
function start() {
  const instance = new DesktopPalette(show, () => ({ activeId: null, version: 1, profiles: [] }))
  instance.start()
  return instance
}
let palette: DesktopPalette
beforeEach(() => {
  vi.useFakeTimers()
  f.path = mkdtempSync(join(tmpdir(), 'palette-'))
  f.text = 'before opt-in'
  f.source = 'TextEdit'
  palette = start()
})
afterEach(() => {
  palette.dispose()
  vi.useRealTimers()
  vi.clearAllMocks()
  rmSync(f.path, { recursive: true, force: true })
})
const read = () => palette.request({ action: 'read' })
async function copy(text: string, source = 'TextEdit') {
  f.text = text
  f.source = source
  await vi.advanceTimersByTimeAsync(700)
}
it('skips the initial clipboard and excluded apps even after switching focus, expires and clears saved entries', async () => {
  await copy('disabled')
  expect(f.read).not.toHaveBeenCalled()
  const { settings } = await read()
  await palette.request({ action: 'save', settings: { ...settings, capture: true, days: 1 } })
  await vi.advanceTimersByTimeAsync(700)
  await copy('secret', '1Password · com.example')
  await copy('secret')
  await copy('concealed', '-')
  await copy('from-other-app', '')
  await copy('note')
  expect((await read()).history.map((c) => c.text)).toEqual(['note', 'from-other-app'])
  palette.dispose()
  palette = start()
  const [entry] = (await read()).history
  expect(entry.text).toBe('note')
  await vi.advanceTimersByTimeAsync(700)
  await copy('second')
  await palette.request({ action: 'copy', id: entry.id })
  expect(f.text).toBe('note')
  await vi.advanceTimersByTimeAsync(700)
  expect((await read()).history).toHaveLength(3)
  vi.setSystemTime(entry.created + 86400000)
  expect((await read()).history.map((c) => c.text)).toEqual(['second'])
  await palette.request({ action: 'clear' })
  palette.dispose()
  palette = start()
  expect((await read()).history).toEqual([])
})
it('rolls back hotkey conflicts and blocks hidden apps, arbitrary paths and unsafe links', async () => {
  const { settings } = await read()
  const link = {
    id: randomUUID(),
    name: 'App',
    value: 'http://example.test/one',
    kind: 'link' as const,
    shortcut: 'Alt+J',
  }
  const next = {
    ...settings,
    shortcut: 'Alt+P',
    commands: [link],
    appKeys: [{ id: '/app', shortcut: 'Alt+U' }],
  }
  await palette.request({ action: 'save', settings: next })
  f.key.get('Alt+P')?.()
  expect(show).toHaveBeenCalledWith('search')
  f.key.get('Alt+J')?.()
  expect(f.open).toHaveBeenCalledWith(link.value)
  await expect(
    palette.request({
      action: 'save',
      settings: { ...next, shortcut: 'Alt+B', historyShortcut: 'Alt+G' },
    }),
  ).rejects.toThrow('unavailable')
  expect(f.key.has('Alt+B')).toBe(false)
  expect(f.key.has('Alt+P')).toBe(true)
  await expect(
    palette.request({
      action: 'save',
      settings: { ...next, commands: [{ ...link, value: 'file:///invalid' }] },
    }),
  ).rejects.toThrow('HTTP')
  await expect(palette.request({ action: 'run', id: '/other' })).rejects.toThrow(
    'App unavailable or hidden',
  )
  await palette.request({ action: 'save', settings: { ...next, hidden: ['/app'] } })
  expect(f.key.has('Alt+U')).toBe(false)
  await expect(palette.request({ action: 'run', id: '/app' })).rejects.toThrow(
    'App unavailable or hidden',
  )
  await palette.request({ action: 'save', settings: next })
  await palette.request({ action: 'run', id: '/app' })
  expect(f.launch).toHaveBeenCalledExactlyOnceWith('/app')
})
it('does not send clipboard data to a computer without the capability', async () => {
  await expect(
    palette.request({ action: 'sync', machine: 'old', passphrase: randomUUID() }),
  ).rejects.toThrow('supported')
})
it('restores a pending copy only after unlocking the same encrypted vault', async () => {
  const { settings } = await read()
  await palette.request({ action: 'save', settings: { ...settings, capture: true } })
  const machine = { id: 'offline', runtimeId: randomUUID() }
  const unlock = { action: 'sync' as const, machine: machine.id, passphrase: randomUUID() }
  palette.setTargets([machine])
  await palette.request(unlock)
  await copy('in transit')
  expect((await read()).history[0].shared).toBe(true)
  palette.dispose()
  palette = start()
  expect((await read()).history).toHaveLength(0)
  palette.setTargets([machine])
  await expect(palette.request({ ...unlock, passphrase: randomUUID() })).rejects.toThrow('pending')
  await palette.request(unlock)
  expect((await read()).history.map((item) => item.text)).toEqual(['in transit'])
  await palette.request({ action: 'sync', machine: '', passphrase: '' })
  expect((await read()).history).toHaveLength(0)
})

it('opens Quick AI and custom instructions without reading the clipboard, including after restart', async () => {
  const { settings } = await read()
  const command = {
    kind: 'ai' as const,
    id: randomUUID(),
    name: 'Clean up',
    shortcut: 'Alt+W',
    value: 'Make this clearer',
  }
  const next = { ...settings, aiShortcut: 'Alt+I', commands: [command], pinned: [command.id] }
  await palette.request({ action: 'save', settings: next })
  palette.dispose()
  palette = start()
  expect((await read()).settings).toEqual(next)
  f.key.get('Alt+I')?.()
  expect(show).toHaveBeenLastCalledWith('ai')
  f.key.get('Alt+W')?.()
  expect(show).toHaveBeenLastCalledWith({ ai: command.value })
  expect(f.read).not.toHaveBeenCalled()
  await expect(
    palette.request({ action: 'save', settings: { ...next, shortcut: 'Alt+I' } }),
  ).rejects.toThrow(/same shortcut/)
  await palette.request({ action: 'save', settings })
  expect(f.key.has('Alt+I')).toBe(false)
  expect(f.key.has('Alt+W')).toBe(false)
})

it('asks for link arguments, encodes the query and copies snippets without capturing them', async () => {
  const { settings } = await read()
  const link = {
    id: randomUUID(),
    name: 'Search issues',
    kind: 'link' as const,
    value: 'http://example.test/issues?q={query}&view=list',
    shortcut: 'Alt+J',
  }
  const snippet = {
    id: randomUUID(),
    name: 'Greeting',
    kind: 'snippet' as const,
    value: 'Hello\nthere',
    shortcut: 'Alt+Y',
  }
  await palette.request({
    action: 'save',
    settings: { ...settings, capture: true, commands: [link, snippet] },
  })
  f.key.get('Alt+J')?.()
  expect(f.open).not.toHaveBeenCalled()
  expect(show).toHaveBeenCalledWith({ link: link.id })
  await palette.request({ action: 'search', id: link.id, query: 'A&B #1/?' })
  expect(f.open).toHaveBeenCalledExactlyOnceWith(
    'http://example.test/issues?q=A%26B%20%231%2F%3F&view=list',
  )
  await expect(
    palette.request({ action: 'search', id: snippet.id, query: 'ignored' }),
  ).rejects.toThrow('Search link unavailable')
  await expect(
    palette.request({
      action: 'save',
      settings: { ...settings, commands: [{ ...link, value: 'https://{query}.example.test/' }] },
    }),
  ).rejects.toThrow('query parameter')
  await vi.advanceTimersByTimeAsync(700)
  f.key.get('Alt+Y')?.()
  await vi.advanceTimersByTimeAsync(700)
  expect(f.text).toBe(snippet.value)
  expect((await read()).history).toHaveLength(0)
})

it('skips likely secrets before storing, while letting users reverse the filter', async () => {
  const { settings } = await read()
  await palette.request({ action: 'save', settings: { ...settings, capture: true } })
  await vi.advanceTimersByTimeAsync(700)
  await copy('Bearer fake-sample-not-real-credential')
  expect((await read()).history).toHaveLength(0)
  await palette.request({
    action: 'save',
    settings: { ...settings, capture: true, skipSensitive: false },
  })
  await copy('Bearer another-fake-sample-for-test')
  expect((await read()).history).toHaveLength(1)
})
it('only learns repeated choices after opt-in and forgets them on disable, expiry and restart', async () => {
  const { settings } = await read()
  const pick = () => palette.request({ action: 'choose', id: '/app' })
  await pick()
  await palette.request({ action: 'save', settings: { ...settings, learn: true } })
  await pick()
  expect((await read()).predictions).toEqual([])
  await pick()
  palette.dispose()
  palette = start()
  expect((await read()).predictions?.[0]?.id).toBe('/app')
  vi.setSystemTime(Date.now() + 31 * 86400000)
  expect((await read()).predictions).toEqual([])
  await pick()
  await pick()
  await palette.request({ action: 'save', settings: { ...settings, learn: false } })
  await palette.request({ action: 'save', settings: { ...settings, learn: true } })
  expect((await read()).predictions).toEqual([])
})

it('shares only selected local copies and keeps the original through offline retry and disconnect', async () => {
  const { settings } = await read()
  await palette.request({
    action: 'save',
    settings: { ...settings, capture: true, selectiveSync: true },
  })
  const machine = { id: 'offline', runtimeId: randomUUID() }
  const unlock = { action: 'sync' as const, machine: machine.id, passphrase: randomUUID() }
  palette.setTargets([machine])
  await palette.request(unlock)
  await copy('Personal')
  await copy('Team')
  const history = (await read()).history
  expect(history.map((item) => item.shared)).toEqual([false, false])
  const request = {
    action: 'share' as const,
    ids: [history[0]!.id],
    session: (await read()).syncSession!,
  }
  await expect(palette.request({ ...request, session: randomUUID() })).rejects.toThrow('vault')
  await expect(
    palette.request({ ...request, ids: [history[0]!.id, randomUUID()] }),
  ).rejects.toThrow('available')
  expect((await read()).history.filter((c) => c.shared)).toHaveLength(0)
  await palette.request(request)
  await palette.request(request)
  const shared = async () => (await read()).history.filter((c) => c.shared).map((c) => c.text)
  expect(await shared()).toEqual(['Team'])
  palette.dispose()
  palette = start()
  palette.setTargets([machine])
  await palette.request(unlock)
  expect(await shared()).toEqual(['Team'])
  await copy('Still local')
  expect(await shared()).toEqual(['Team'])
  await palette.request({ action: 'sync', machine: '', passphrase: '' })
  expect((await read()).history.map((c) => c.text)).toEqual(['Still local', 'Team', 'Personal'])
})

it('keeps selected image regions and file clips separate from sync and expires or clears them', async () => {
  const content = { name: 'Screen', text: 'Dovo Launch', png: 'iVBORw0KGgoAAA==' }
  expect(palette.savedClips({ action: 'save', content }).items).toHaveLength(1)
  const again = palette.savedClips({ action: 'save', content })
  expect(again.items).toHaveLength(1)
  expect((await read()).history).toHaveLength(0)
  palette.dispose()
  palette = start()
  const id = again.items[0].id
  expect(palette.savedClips({ action: 'get', id }).content).toEqual(content)
  const { settings } = await read()
  await palette.request({ action: 'save', settings: { ...settings, days: 1 } })
  vi.setSystemTime(Date.now() + 86400001)
  expect(palette.savedClips({ action: 'list' }).items).toHaveLength(0)
  expect(() => palette.savedClips({ action: 'get', id })).toThrow('expired')
  palette.savedClips({ action: 'save', content: { name: 'notes.md', text: 'draft' } })
  await palette.request({ action: 'clear' })
  palette.dispose()
  palette = start()
  expect(palette.savedClips({ action: 'list' }).items).toEqual([])
})
it('restores saved thread windows after restart only for the paired computer', async () => {
  const profile = runtimeProfile({
    address: 'http://desktop.lan:8787',
    token: 'fixture-computer-token-one',
  })
  const registry = () => ({ version: 1 as const, profiles: [profile], activeId: profile.id })
  const target = { runtimeId: profile.id, taskId: 'example', title: 'Checkout' }
  const bounds = { x: 0, y: 0, width: 900, height: 600 }
  const restore = vi.fn<() => Promise<void>>().mockResolvedValue()
  const windows = { restore, capture: () => [{ target, bounds }] }
  const start = () => new LauncherLayouts(windows, registry)
  const {
    layouts: [{ id }],
  } = await start().request({ action: 'save', name: 'Review' })
  expect((await start().request({ action: 'list' })).layouts).toEqual([
    { id, name: 'Review', titles: ['Checkout'] },
  ])
  await start().request({ action: 'restore', id })
  expect(restore).toHaveBeenCalledWith(target, bounds)
  profile.connection.token = 'replacement-computer-token'
  await expect(start().request({ action: 'restore', id })).rejects.toThrow('changed')
  expect(restore).toHaveBeenCalledTimes(1)
  await start().request({ action: 'delete', id })
  expect((await start().request({ action: 'list' })).layouts).toEqual([])
})

it('learns normalized query prefixes across restarts only after opt-in', async () => {
  const { settings } = await read()
  const pick = (query: string) => palette.request({ action: 'choose', id: '/app', query })
  await pick('private')
  await palette.request({ action: 'save', settings: { ...settings, learn: true } })
  await pick(' CH ')
  await pick('Chr')
  palette.dispose()
  palette = start()
  expect((await read()).predictions?.[0]?.queries).toEqual({ c: 2, ch: 2, chr: 1 })
})

it('serves warm cached apps immediately while refreshing stale scans in the background without overlapping', async () => {
  const initial = await read()
  expect(initial.apps).toEqual([{ id: '/app', name: 'Test App' }])
  f.discover.mockClear()

  let finishRefresh!: (apps: Array<{ id: string; name: string }>) => void
  f.discover.mockImplementation(
    () =>
      new Promise((resolve) => {
        finishRefresh = resolve
      }),
  )

  // Advance past the 5-minute TTL and issue two concurrent read requests.
  vi.setSystemTime(Date.now() + 301_000)
  const [first, second] = await Promise.all([read(), read()])
  // Both resolve immediately with cached apps without blocking on discoverApplications.
  expect(first.apps).toEqual([{ id: '/app', name: 'Test App' }])
  expect(second.apps).toEqual([{ id: '/app', name: 'Test App' }])
  expect(f.discover).toHaveBeenCalledTimes(1)

  // Completing the background scan updates subsequent reads.
  finishRefresh([
    { id: '/app', name: 'Test App' },
    { id: '/app2', name: 'Fresh App' },
  ])
  await Promise.resolve()
  await Promise.resolve()
  expect((await read()).apps).toEqual([
    { id: '/app', name: 'Test App' },
    { id: '/app2', name: 'Fresh App' },
  ])
  f.discover.mockImplementation(async () => [{ id: '/app', name: 'Test App' }])
})

it('skips oversized clipboard payloads without dropping subsequent normal copies', async () => {
  const { settings } = await read()
  await palette.request({ action: 'save', settings: { ...settings, capture: true } })
  await copy('x'.repeat(20_000))
  await copy('normal copy after huge paste')
  expect((await read()).history.map((c) => c.text)).toEqual(['normal copy after huge paste'])
})

it('registers the system-wide dictation hotkey, persists auto-paste, and suppresses self-capture on writeClipboard', async () => {
  const { settings } = await read()
  await palette.request({
    action: 'save',
    settings: {
      ...settings,
      capture: true,
      dictationShortcut: 'Alt+D',
      dictationAutoPaste: false,
    },
  })
  f.key.get('Alt+D')?.()
  expect(show).toHaveBeenCalledWith('dictation')
  expect((await read()).settings.dictationAutoPaste).toBe(false)

  await palette.writeClipboard('dictated phrase')
  expect(f.text).toBe('dictated phrase')
  await vi.advanceTimersByTimeAsync(700)
  expect((await read()).history).toEqual([])
})

it('accepts Control+ and standalone F-key dictation shortcuts and keeps them registered on startup if another shortcut is unavailable', async () => {
  const { settings } = await read()
  for (const shortcut of ['Control+Space', 'Control+Alt+D', 'CommandOrControl+Control+D', 'F5']) {
    await palette.request({
      action: 'save',
      settings: { ...settings, dictationShortcut: shortcut },
    })
    show.mockClear()
    f.key.get(shortcut)?.()
    expect(show).toHaveBeenCalledWith('dictation')
  }
  await expect(
    palette.request({ action: 'save', settings: { ...settings, dictationShortcut: 'Shift+D' } }),
  ).rejects.toThrow(/function key|Command\/Ctrl or Alt/i)

  // Persist a settings file where an earlier shortcut is unavailable ('Alt+G') on next startup.
  const { writeFileSync } = await import('node:fs')
  writeFileSync(
    join(f.path, 'desktop-palette.bin'),
    JSON.stringify({
      settings: { ...settings, shortcut: 'Alt+G', dictationShortcut: 'Control+D' },
      local: [],
    }),
  )
  palette.dispose()
  f.key.clear()
  show.mockClear()
  palette = start()
  f.key.get('Control+D')?.()
  expect(show).toHaveBeenCalledWith('dictation')
  expect((await read()).status).toContain('Shortcut unavailable: Alt+G')
})
