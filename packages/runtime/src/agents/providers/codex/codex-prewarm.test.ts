import { EventEmitter } from 'node:events'
import type { ChildProcess } from 'node:child_process'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { CodexPrewarmer, type CodexSpare } from './codex-prewarm.js'
import * as warmProcesses from '../../execution/warm-processes.js'

function fakeSpare(key: string) {
  const raw = Object.assign(new EventEmitter(), {
    exitCode: null as number | null,
    killed: false,
    pid: undefined,
    kill: vi.fn(() => {
      raw.killed = true
      raw.exitCode = 0
      raw.emit('exit', 0, null)
      return true
    }),
  })
  const child = raw as unknown as ChildProcess
  const rpc = { dispose: vi.fn() } as unknown as CodexSpare['rpc']
  return {
    spare: { key, child, rpc, initialized: { userAgent: 'codex/test' } } satisfies CodexSpare,
    child,
    rpc,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

it('prepares, claims matching spare, rejects mismatched keys, and disposes cleanly', async () => {
  vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(false)
  const first = fakeSpare('key-a')
  const second = fakeSpare('key-a')
  const start = vi
    .fn<() => Promise<CodexSpare>>()
    .mockResolvedValueOnce(first.spare)
    .mockResolvedValueOnce(second.spare)
  const prewarmer = new CodexPrewarmer(start)
  prewarmer.remember({ key: 'key-a', endpoint: 'codex', args: [], cwd: '/tmp' })

  prewarmer.prepare()
  await prewarmer.waitForPending()
  expect(prewarmer.has('key-a')).toBe(true)

  // Claim with matching key succeeds and transfers the initialized spare.
  const claimed = prewarmer.claim('key-a')
  expect(claimed).toBe(first.spare)
  expect(prewarmer.has()).toBe(false)

  // Warm a second spare, then claim with a mismatched key — spare is disposed and undefined returned.
  prewarmer.prepare()
  await prewarmer.waitForPending()
  expect(prewarmer.claim('key-b')).toBeUndefined()
  expect(second.rpc.dispose).toHaveBeenCalledOnce()

  await prewarmer.dispose()
})

it('skips prewarming under memory pressure and caches failures per key', async () => {
  const pressure = vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(true)
  const start = vi.fn<() => Promise<CodexSpare>>().mockRejectedValue(new Error('missing codex'))
  const prewarmer = new CodexPrewarmer(start)
  prewarmer.remember({ key: 'key-fail', endpoint: 'codex', args: [], cwd: '/tmp' })

  prewarmer.prepare()
  await prewarmer.waitForPending()
  expect(start).not.toHaveBeenCalled()

  // Once pressure lifts, a failure caches `unavailableKey` so repeated prepare() calls do not thrash.
  pressure.mockReturnValue(false)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  prewarmer.prepare()
  await prewarmer.waitForPending()
  expect(start).toHaveBeenCalledTimes(1)

  prewarmer.prepare()
  await prewarmer.waitForPending()
  expect(start).toHaveBeenCalledTimes(1)

  await prewarmer.dispose()
})

it('handles ENOENT cleanly when the configured codex binary is missing', async () => {
  vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(false)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const prewarmer = new CodexPrewarmer()
  prewarmer.remember({
    key: 'key-enoent',
    endpoint: '__dovo_missing_codex_binary__',
    args: [],
    cwd: '/tmp',
  })

  prewarmer.prepare()
  await prewarmer.waitForPending()
  expect(prewarmer.has()).toBe(false)
  expect(warn).toHaveBeenCalledWith(
    'Codex prewarming unavailable:',
    expect.stringMatching(/ENOENT|__dovo_missing_codex_binary__/i),
  )

  await prewarmer.dispose()
})
