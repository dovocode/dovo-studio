import { afterEach, expect, it, vi } from 'vite-plus/test'
import process from 'node:process'
import { desktopLocked, desktopReadiness } from './desktop-lock.js'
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
