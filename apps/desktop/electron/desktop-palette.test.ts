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
}))
vi.mock('./palette-apps.js', () => ({
  discoverApplications: async () => [{ id: '/app', name: 'Test App' }],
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
  await copy('unknown', '')
  await copy('note')
  expect((await read()).history.map((c) => c.text)).toEqual(['note'])
  palette.dispose()
  palette = start()
  const [entry] = (await read()).history
  expect(entry.text).toBe('note')
  await vi.advanceTimersByTimeAsync(700)
  await copy('second')
  await palette.request({ action: 'copy', id: entry.id })
  expect(f.text).toBe('note')
  await vi.advanceTimersByTimeAsync(700)
  expect((await read()).history).toHaveLength(2)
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
