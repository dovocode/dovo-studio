/// <reference types="node" />
import { afterEach, expect, it, vi } from 'vite-plus/test'

const fixture = vi.hoisted(() => ({
  execute: vi.fn<() => Promise<{ stdout: string; stderr: string }>>(),
}))
vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util')
  return { execFile: Object.assign(vi.fn(), { [promisify.custom]: fixture.execute }) }
})
import { canSleepTerminal, stopUnixTerminal } from './stop-terminal'
afterEach(() => {
  vi.restoreAllMocks()
  fixture.execute.mockReset()
})
const row = (pid: number, parent: number, group: number, started: string) =>
  `${pid} ${parent} ${group} S ${started}\n`

it.skipIf(process.platform === 'win32')(
  'sleeps only a lone shell or idle agent without background jobs or helpers',
  async () => {
    for (const [stdout, expected] of [
      ['101 1 /bin/bash\n', true],
      ['101 1 /bin/bash\n102 101 /usr/bin/codex\n', true],
      ['101 1 /bin/bash\n102 101 /usr/bin/sleep\n', false],
      ['101 1 /bin/bash\n102 101 /usr/bin/codex\n103 101 /usr/bin/node\n', false],
      ['101 1 /bin/bash\n102 101 /usr/bin/codex\n103 102 /usr/bin/node\n', false],
      ['', false],
    ] as const) {
      fixture.execute.mockResolvedValueOnce({ stdout, stderr: '' })
      expect(await canSleepTerminal(101, 'codex')).toBe(expected)
    }
  },
)

it('checks process identity before signalling, leaving a recycled child PID alone', async () => {
  const root = row(101, 1, 101, 'Wed Oct 8 09:00:00 2026')
  const original = row(102, 101, 101, 'Wed Oct 8 09:00:01 2026')
  const recycled = row(102, 1, 102, 'Wed Oct 8 09:05:00 2026')
  let exited = false
  fixture.execute
    .mockResolvedValueOnce({ stdout: root + original, stderr: '' })
    .mockImplementation(async () => ({ stdout: (exited ? '' : root) + recycled, stderr: '' }))
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
  await stopUnixTerminal(
    {
      pid: 101,
      kill: () => {
        exited = true
      },
    },
    () => exited,
  )
  expect(kill).not.toHaveBeenCalled()
  expect(exited).toBe(true)
})

it('does not inspect or signal a terminal whose process already exited', async () => {
  const kill = vi.fn<() => void>()
  await stopUnixTerminal({ pid: 101, kill }, () => true)
  expect(kill).not.toHaveBeenCalled()
  expect(fixture.execute).not.toHaveBeenCalled()
})

it('does not signal a shell PID that was recycled during inspection', async () => {
  fixture.execute
    .mockResolvedValueOnce({ stdout: row(101, 1, 101, 'original'), stderr: '' })
    .mockResolvedValue({ stdout: row(101, 1, 101, 'replacement'), stderr: '' })
  const kill = vi.fn<() => void>()
  await stopUnixTerminal({ pid: 101, kill }, () => false)
  expect(kill).not.toHaveBeenCalled()
})

it('reports inspection failures without signalling unknown processes', async () => {
  fixture.execute.mockRejectedValue(new Error('ps unavailable'))
  const kill = vi.fn<() => void>()
  await expect(stopUnixTerminal({ pid: 101, kill }, () => false)).rejects.toThrow('ps unavailable')
  expect(kill).not.toHaveBeenCalled()
})

it('retries once when ps times out under load and completes shutdown', async () => {
  const timeoutError = Object.assign(new Error('Command failed: /bin/ps\n'), {
    killed: true,
    signal: 'SIGTERM',
  })
  const root = row(101, 1, 101, 'Wed Oct 8 09:00:00 2026')
  let exited = false
  fixture.execute
    .mockRejectedValueOnce(timeoutError)
    .mockResolvedValueOnce({ stdout: root, stderr: '' })
    .mockResolvedValueOnce({ stdout: root, stderr: '' })
  const kill = vi.fn<() => void>(() => {
    exited = true
  })
  await stopUnixTerminal({ pid: 101, kill }, () => exited)
  expect(kill).toHaveBeenCalledTimes(1)
  // Retried the timed-out first snapshot, verified identity, then skipped the post-exit poll because root had no children.
  expect(fixture.execute).toHaveBeenCalledTimes(3)
})

it('fails without signalling unknown processes when ps times out twice', async () => {
  const timeoutError = Object.assign(new Error('Command failed: /bin/ps\n'), {
    killed: true,
    signal: 'SIGTERM',
  })
  fixture.execute.mockRejectedValue(timeoutError)
  const kill = vi.fn<() => void>()
  await expect(stopUnixTerminal({ pid: 101, kill }, () => false)).rejects.toThrow(
    'Command failed: /bin/ps',
  )
  expect(kill).not.toHaveBeenCalled()
  expect(fixture.execute).toHaveBeenCalledTimes(2)
})

it('rechecks survivors after sending SIGKILL even when a slow ps call exceeds 3s', async () => {
  vi.useFakeTimers()
  try {
    const root = row(101, 1, 101, 'Wed Oct 8 09:00:00 2026')
    const child = row(102, 101, 101, 'Wed Oct 8 09:00:01 2026')
    let childAlive = true
    fixture.execute
      .mockResolvedValueOnce({ stdout: root + child, stderr: '' })
      .mockResolvedValueOnce({ stdout: root + child, stderr: '' })
      .mockImplementationOnce(async () => {
        // Simulate a slow ps snapshot taking 3500ms after SIGTERM.
        vi.advanceTimersByTime(3500)
        return { stdout: child, stderr: '' }
      })
      .mockImplementation(async () => ({ stdout: childAlive ? child : '', stderr: '' }))
    const kill = vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      if (pid === 102 && signal === 'SIGKILL') childAlive = false
      return true
    })
    const stopping = stopUnixTerminal({ pid: 101, kill: () => {} }, () => false)
    await vi.advanceTimersByTimeAsync(100)
    await stopping
    expect(kill).toHaveBeenCalledWith(102, 'SIGTERM')
    expect(kill).toHaveBeenCalledWith(102, 'SIGKILL')
  } finally {
    vi.useRealTimers()
  }
})
