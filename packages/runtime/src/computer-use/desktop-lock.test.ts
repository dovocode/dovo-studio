import { afterEach, expect, it, vi } from 'vite-plus/test'
import process from 'node:process'
import { desktopLocked, desktopReadiness, windowsDesktopState } from './desktop-lock.js'
import { exec } from '../process.js'

vi.mock('../process.js', () => ({ exec: vi.fn<typeof exec>() }))
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('does not run a macOS probe on Windows', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  vi.mocked(exec).mockClear()
  expect(await desktopLocked()).toBe(false)
  expect(exec).not.toHaveBeenCalled()
})

it.each([
  ['true\n', true],
  ['false\n', false],
] as const)('reads the native console lock flag %s', async (stdout, locked) => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  vi.mocked(exec).mockResolvedValue({ stdout, stderr: '' })
  expect(await desktopLocked()).toBe(locked)
})

it('does not treat a failed or unrecognized probe as an unlocked Mac', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  vi.mocked(exec).mockResolvedValue({ stdout: 'unavailable', stderr: '' })
  await expect(desktopLocked()).rejects.toThrow('unrecognized desktop lock state')
  vi.mocked(exec).mockRejectedValue(new Error('Console unavailable'))
  await expect(desktopLocked()).rejects.toThrow('Console unavailable')
})

it('separates a headless Linux runtime from a locked graphical session', async () => {
  vi.stubGlobal('process', { ...process, platform: 'linux', getuid: () => 1000 })
  vi.stubEnv('DISPLAY', undefined)
  vi.stubEnv('WAYLAND_DISPLAY', undefined)
  vi.stubEnv('XDG_SESSION_ID', undefined)
  vi.mocked(exec).mockResolvedValueOnce({ stdout: '', stderr: '' })
  expect(await desktopReadiness()).toMatchObject({ state: 'no_graphical_session' })
  const session = (locked: 'yes' | 'no') => ({
    stdout: `User=1000\nType=wayland\nActive=yes\nCanLock=yes\nLockedHint=${locked}`,
    stderr: '',
  })
  vi.stubEnv('XDG_SESSION_ID', 'ssh-session')
  vi.mocked(exec)
    .mockResolvedValueOnce({ stdout: '2', stderr: '' })
    .mockResolvedValueOnce(session('yes'))
  expect(await desktopReadiness()).toMatchObject({ state: 'locked' })
  expect(exec).toHaveBeenLastCalledWith(
    'loginctl',
    ['show-session', '2', '--property=User,Type,Active,CanLock,LockedHint', '--no-pager'],
    expect.any(Object),
  )
  vi.mocked(exec)
    .mockResolvedValueOnce({ stdout: '2', stderr: '' })
    .mockResolvedValueOnce(session('no'))
  expect(await desktopReadiness()).toMatchObject({ state: 'ready' })
})

const wts = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    session: 2,
    console: 2,
    level: 1,
    reported: 2,
    connection: 0,
    flags: 1,
    ...overrides,
  })

it.each([
  ['an unlocked console', wts(), 'ready'],
  ['an unlocked Remote Desktop session', wts({ console: 5 }), 'ready'],
  ['a locked session', wts({ flags: 0 }), 'locked'],
  ['a locked session without a display', wts({ flags: 0, connection: 4 }), 'locked'],
  ['a disconnected session', wts({ connection: 4 }), 'no_graphical_session'],
  ['a service session', wts({ session: 0, reported: 0 }), 'no_graphical_session'],
  ['an unknown lock flag', wts({ flags: -1 }), 'unknown'],
  ['a session still connecting', wts({ connection: 2 }), 'unknown'],
  ['a reply for another session', wts({ reported: 3 }), 'unknown'],
  ['an unsupported info level', wts({ level: 2 }), 'unknown'],
  ['a partial reply', '{"session":2,"flags":1}', 'unknown'],
  ['a reply that is not an object', 'null', 'unknown'],
] as const)('maps %s', (_name, output, state) => {
  expect(windowsDesktopState(output)).toBe(state)
})

it('reports the Windows session state and fails closed when the probe fails', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  vi.mocked(exec).mockResolvedValueOnce({ stdout: wts({ flags: 0 }), stderr: '' })
  expect(await desktopReadiness()).toEqual({ platform: 'win32', state: 'locked' })
  vi.mocked(exec).mockResolvedValueOnce({ stdout: 'Add-Type : blocked', stderr: '' })
  expect(await desktopReadiness()).toEqual({ platform: 'win32', state: 'unknown' })
  vi.mocked(exec).mockRejectedValueOnce(new Error('powershell.exe is missing'))
  expect(await desktopReadiness()).toEqual({ platform: 'win32', state: 'unknown' })
})

it('reports a running private desktop as ready while the physical session is locked', async () => {
  vi.stubGlobal('process', { ...process, platform: 'linux', getuid: () => 1000 })
  const locked = () =>
    vi.mocked(exec).mockResolvedValueOnce({ stdout: '2', stderr: '' }).mockResolvedValueOnce({
      stdout: 'User=1000\nType=wayland\nActive=yes\nCanLock=yes\nLockedHint=yes',
      stderr: '',
    })
  locked()
  expect(await desktopReadiness({ target: 'physical', privateDesktopRunning: true })).toEqual({
    platform: 'linux',
    state: 'locked',
    target: 'physical',
  })
  expect(
    await desktopReadiness({ target: 'private-desktop', privateDesktopRunning: true }),
  ).toEqual({ platform: 'linux', state: 'ready', target: 'private-desktop' })
  expect(await desktopReadiness({ target: 'private-desktop' })).toMatchObject({
    state: 'no_graphical_session',
  })
})
