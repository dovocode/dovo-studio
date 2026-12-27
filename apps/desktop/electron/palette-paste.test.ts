import { afterEach, expect, it, vi } from 'vite-plus/test'
import { pasteToActiveApplication } from './palette-apps'

const run = vi.hoisted(() => vi.fn<(file: string, args: string[]) => Promise<{ stdout: string }>>())
vi.mock('electron', () => ({ app: {}, shell: {}, systemPreferences: {} }))
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  execFile: Object.assign(() => {}, { [Symbol.for('nodejs.util.promisify.custom')]: run }),
}))

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  run.mockReset()
})

function windowId(identity: object) {
  return (
    'dovo-win:v1:' +
    Buffer.from(JSON.stringify({ v: 1, pid: process.pid + 1, ...identity })).toString('base64url')
  )
}

it('uses a writable process ID variable when verifying a Windows paste target', async () => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  run.mockResolvedValueOnce({ stdout: '' })
  const result = await pasteToActiveApplication({
    windowId: windowId({
      platform: 'win32',
      hwnd: '0x123',
      startTicks: '123',
      className: 'Editor',
    }),
  })
  expect(result.status).toBe('pasted')
  const script = run.mock.calls[0]?.[1].at(-1)
  expect(script).toContain('GetWindowThreadProcessId')
  expect(script).not.toMatch(/\$pid\s*=/i)
})

it('reports accessibility denial after the Mac deactivation retry', async () => {
  vi.useFakeTimers()
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  run
    .mockResolvedValueOnce({ stdout: JSON.stringify({ ok: false, reason: 'still-self' }) })
    .mockResolvedValueOnce({
      stdout: JSON.stringify({ ok: false, reason: 'accessibility-denied' }),
    })
  const pending = pasteToActiveApplication({
    windowId: windowId({
      platform: 'darwin',
      bundleId: 'app.editor',
      launchTimeMs: 1,
      windowNumber: 2,
    }),
    deactivateApp: vi.fn(),
  })
  await vi.advanceTimersByTimeAsync(60)
  expect(await pending).toEqual({ status: 'copied-only', reason: 'automation-unavailable' })
  expect(run).toHaveBeenCalledTimes(2)
})
