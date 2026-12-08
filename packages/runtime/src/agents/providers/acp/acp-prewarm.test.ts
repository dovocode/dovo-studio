import { afterEach, expect, it, vi } from 'vite-plus/test'
import { AcpPrewarmer, type AcpSpare } from './acp-prewarm.js'
import * as warmProcesses from '../../execution/warm-processes.js'

function fakeAcpSpare(key: string) {
  const controller = new AbortController()
  const close = vi.fn(async () => {
    controller.abort()
  })
  const connection = {
    signal: controller.signal,
    exited: new Promise<void>(() => {}),
    close,
  } as unknown as AcpSpare['connection']
  const spare: AcpSpare = {
    key,
    connection,
    client: {
      requestPermission: () => ({ outcome: { outcome: 'cancelled' } }),
      sessionUpdate: () => {},
    },
    initialization: {
      protocolVersion: 1,
      agentInfo: { name: 'Antigravity ACP Server', version: '1.5.24' },
    } as AcpSpare['initialization'],
  }
  return { spare, close }
}

afterEach(() => {
  vi.restoreAllMocks()
})

it('prepares, claims matching ACP spare, rejects mismatched keys, and disposes cleanly', async () => {
  vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(false)
  const first = fakeAcpSpare('agy-key-1')
  const second = fakeAcpSpare('agy-key-1')
  const start = vi
    .fn<() => Promise<AcpSpare>>()
    .mockResolvedValueOnce(first.spare)
    .mockResolvedValueOnce(second.spare)
  const prewarmer = new AcpPrewarmer(start)
  prewarmer.remember({
    key: 'agy-key-1',
    launch: { command: 'agy', args: ['acp'], env: {} },
    capabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true },
  })

  prewarmer.prepare()
  await prewarmer.waitForPending()
  expect(prewarmer.has('agy-key-1')).toBe(true)

  const claimed = prewarmer.claim('agy-key-1')
  expect(claimed).toBe(first.spare)
  expect(prewarmer.has()).toBe(false)

  prewarmer.prepare()
  await prewarmer.waitForPending()
  expect(prewarmer.claim('agy-key-other')).toBeUndefined()
  expect(second.close).toHaveBeenCalledOnce()

  await prewarmer.dispose()
})

it('warms multiple ACP spares for parallel spawns and serves them in FIFO order', async () => {
  vi.spyOn(warmProcesses, 'releaseIdleProvider').mockReturnValue(false)
  const first = fakeAcpSpare('agy-multi')
  const second = fakeAcpSpare('agy-multi')
  const start = vi
    .fn<() => Promise<AcpSpare>>()
    .mockResolvedValueOnce(first.spare)
    .mockResolvedValueOnce(second.spare)
  const prewarmer = new AcpPrewarmer(start, 2)
  prewarmer.remember({
    key: 'agy-multi',
    launch: { command: 'agy', args: ['acp'], env: {} },
    capabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: true },
  })

  prewarmer.prepare(2)
  prewarmer.prepare(2)
  await prewarmer.waitForPending()
  expect(start).toHaveBeenCalledTimes(2)
  expect(prewarmer.claim('agy-multi')).toBe(first.spare)
  expect(prewarmer.claim('agy-multi')).toBe(second.spare)
  expect(prewarmer.has()).toBe(false)

  await prewarmer.dispose()
})
