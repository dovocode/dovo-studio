import { afterEach, expect, it, vi } from 'vite-plus/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { deferred } from '../testing/integration.js'
import * as desktop from './bot-desktop.js'
import * as remote from './remote-desktop.js'
import { BotDesktops } from './bot-desktop-sessions.js'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function fixture(enabled = () => true) {
  const close = vi.fn<() => Promise<void>>(async () => {})
  const start = vi.spyOn(desktop, 'startBotDesktop').mockImplementation(async ({ botId }) => ({
    id: botId,
    close,
    exited: new Promise<void>(() => {}),
  }))
  const open = vi.spyOn(remote, 'openDesktopDriver').mockResolvedValue({
    close: async () => {},
    call: async () => ({ content: [] }),
  })
  const computers = new BotDesktops(enabled)
  const owner = { runtimeId: 'one', botId: 'bot' }
  const acquire = (botId = owner.botId) =>
    computers.acquire(
      { ...owner, botId },
      'http://127.0.0.1/api/commands/cua/bot',
      new AbortController().signal,
      () => {},
    )
  return { close, start, open, computers, owner, acquire }
}

it('keeps Bot computers separate, rejects competing turns and expires only after the last viewer leaves', async () => {
  vi.useFakeTimers()
  const { computers, owner, close, start, acquire } = fixture()
  const first = await acquire()
  await expect(acquire()).rejects.toThrow('Another turn')
  const other = await acquire('other')
  expect(first.name).not.toBe(other.name)
  await first.close()
  await other.close()
  const viewer = await computers.takeOver(owner)
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  expect(close).toHaveBeenCalledTimes(1)
  await expect(computers.takeOver({ ...owner, botId: 'other' })).rejects.toThrow('start')
  await viewer.close()
  const next = await acquire()
  expect(start).toHaveBeenCalledTimes(2)
  await next.close()
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  expect(close).toHaveBeenCalledTimes(2)
  await computers.dispose()
})

it('drains in-flight input before showing a frame and never queues Bot actions during manual control', async () => {
  const { computers, owner, open, acquire } = fixture()
  const first = await acquire()
  const token = first.server.envValues!.DOVO_MCP_BRIDGE_TOKEN
  const apps = () => computers.rpc(token, 'tools/call', { name: 'apps', arguments: {} })
  vi.spyOn(Client.prototype, 'connect').mockResolvedValue()
  vi.spyOn(Client.prototype, 'close').mockResolvedValue()
  const busy = deferred<void>()
  const call = vi.spyOn(Client.prototype, 'callTool').mockImplementation(async () => {
    await busy.promise
    return { content: [] }
  })
  const inflight = apps()
  const waiting = computers.takeOver(owner)
  await expect(apps()).resolves.toMatchObject({ isError: true })
  expect(open).not.toHaveBeenCalled()
  busy.resolve()
  await inflight
  const viewer = await waiting
  await expect(apps()).resolves.toMatchObject({ isError: true })
  expect(call).toHaveBeenCalledTimes(1)
  await viewer.close()
  await apps()
  expect(call).toHaveBeenCalledTimes(2)
  await first.close()
  await expect(apps()).rejects.toThrow('ended')
  await computers.dispose()
})

it('checks current Bot access before calls, viewer connections and reusing a desktop', async () => {
  let enabled = true
  const { computers, acquire, owner } = fixture(() => enabled)
  const turn = await acquire()
  const token = turn.server.envValues!.DOVO_MCP_BRIDGE_TOKEN
  await expect(computers.rpc(token, 'tools/call', {})).rejects.toThrow('Invalid')
  enabled = false
  await expect(computers.rpc(token, 'tools/call', { name: 'apps' })).rejects.toThrow('disabled')
  await expect(computers.takeOver(owner)).rejects.toThrow('disabled')
  await turn.close()
  await expect(acquire()).rejects.toThrow('disabled')
  enabled = true
  const next = await acquire()
  await expect(computers.rpc(token, 'tools/list', {})).rejects.toThrow('ended')
  await next.close()
  await computers.dispose()
})

it('rejects concurrent starts and cancels in-progress startup when the runtime stops', async () => {
  const { computers, acquire, start } = fixture()
  const ready = deferred<void>()
  start.mockImplementationOnce(async (_, signal) => {
    await ready.promise
    signal.throwIfAborted()
    throw new Error('Expected startup cancellation')
  })
  const starting = acquire()
  await expect(acquire()).rejects.toThrow('Another turn')
  await computers.dispose()
  ready.resolve()
  await expect(starting).rejects.toMatchObject({ name: 'AbortError' })
  expect(start).toHaveBeenCalledTimes(1)
})
