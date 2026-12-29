import { afterEach, expect, it, vi } from 'vite-plus/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { BotDesktopApps } from '@dovo/protocol'
import { deferred } from '../testing/integration.js'
import * as desktop from './bot-desktop.js'
import * as remote from './remote-desktop.js'
import { BotDesktops } from './bot-desktop-sessions.js'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function fixture(enabled = () => true, settings: BotDesktopApps = {}) {
  const close = vi.fn<() => Promise<void>>(async () => {})
  const start = vi
    .spyOn(desktop, 'startBotDesktop')
    .mockImplementation(async ({ botId }, _signal, _progress, _apps, beforeStart) => {
      await beforeStart()
      return {
        id: botId,
        image: 'fixture',
        built: false,
        resolution: '1920x1080',
        close,
        exited: new Promise<void>(() => {}),
      }
    })
  const open = vi.spyOn(remote, 'openDesktopDriver').mockResolvedValue({
    close: async () => {},
    call: async () => ({ content: [] }),
  })
  const computers = new BotDesktops((id) =>
    enabled() ? (id === 'bot' ? settings : {}) : undefined,
  )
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

it('limits on-demand installs to selected apps, keeps them for the session and drops them when disabled', async () => {
  const settings: BotDesktopApps = { geany: 'always', office: 'on-demand' }
  const { computers, acquire, start, close, owner } = fixture(undefined, settings)
  const lease = await acquire()
  const token = lease.server.envValues!.DOVO_MCP_BRIDGE_TOKEN
  const install = (app: string) =>
    computers.rpc(token, 'tools/call', { name: 'install_app', arguments: { app } })
  expect(start.mock.calls[0][3]).toEqual(['geany'])
  await expect(install('media')).resolves.toMatchObject({ isError: true })
  await expect(install('office; exit')).resolves.toMatchObject({ isError: true })
  const viewer = await computers.takeOver(owner)
  await expect(install('office')).resolves.toMatchObject({ isError: true })
  await viewer.close()
  expect(start).toHaveBeenCalledTimes(1)
  start.mockRejectedValueOnce(new Error('download failed'))
  await expect(install('office')).resolves.toMatchObject({ isError: true })
  expect(close).not.toHaveBeenCalled()
  await install('office')
  expect(start.mock.calls.at(-1)?.[3]).toEqual(['office', 'geany'])
  expect(close).toHaveBeenCalledTimes(1)
  await install('office')
  await lease.close()
  const resumed = await acquire()
  expect(start).toHaveBeenCalledTimes(3)
  await resumed.close()
  delete settings.office
  const next = await acquire()
  expect(start.mock.calls.at(-1)?.[3]).toEqual(['geany'])
  await next.close()
  const other = await acquire('other')
  expect(start.mock.calls.at(-1)?.[3]).toEqual([])
  await other.close()
  await computers.dispose()
})

it('lets the owner undo an unavailable App Center selection after a cold start', async () => {
  const { computers, acquire, start, owner } = fixture(undefined, { center: 'always' })
  const selected = vi.spyOn(desktop, 'selectedDesktopPackages').mockResolvedValue(['missing'])
  start.mockRejectedValueOnce(new Error('Package unavailable'))
  await expect(acquire()).rejects.toThrow('Open Bot computer')
  expect(start.mock.calls.map((call) => call[5])).toEqual([['missing'], []])
  const viewer = await computers.takeOver(owner)
  selected.mockResolvedValue([])
  await viewer.close()
  const next = await acquire()
  expect(start).toHaveBeenCalledTimes(2)
  await next.close()
  await computers.dispose()
})

it('does not replace the live desktop if permission changes during an install', async () => {
  const settings: BotDesktopApps = { media: 'on-demand' }
  const { computers, acquire, start, close, owner } = fixture(undefined, settings)
  const turn = await acquire()
  const ready = deferred<void>()
  start.mockImplementationOnce(async (_owner, _signal, _progress, _apps, beforeStart) => {
    await ready.promise
    await beforeStart()
    throw new Error('Should not restart')
  })
  const install = computers.rpc(turn.server.envValues!.DOVO_MCP_BRIDGE_TOKEN, 'tools/call', {
    name: 'install_app',
    arguments: { app: 'media' },
  })
  await expect(computers.takeOver(owner)).rejects.toThrow('starting')
  delete settings.media
  ready.resolve()
  await expect(install).resolves.toMatchObject({
    isError: true,
    content: [{ text: expect.stringContaining('settings changed') }],
  })
  expect(close).not.toHaveBeenCalled()
  await turn.close()
  await computers.dispose()
})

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

it('previews, cancels and installs multiple allowed apps with one restart', async () => {
  const { computers, acquire, start, close } = fixture(undefined, {
    office: 'on-demand',
    geany: 'on-demand',
  })
  const lease = await acquire()
  const install = (apps: string[], preview = false) =>
    computers.rpc(lease.server.envValues!.DOVO_MCP_BRIDGE_TOKEN, 'tools/call', {
      name: 'install_app',
      arguments: { apps, preview },
    })
  await expect(install(['office', 'media'])).resolves.toMatchObject({ isError: true })
  await expect(install(['office', 'geany'], true)).resolves.toMatchObject({
    content: [{ text: expect.stringContaining('One desktop restart') }],
  })
  expect(start).toHaveBeenCalledTimes(1)
  await install(['office', 'geany'])
  await install(['geany', 'office'])
  expect(start).toHaveBeenCalledTimes(2)
  expect(start.mock.calls[1][3]).toEqual(['office', 'geany'])
  expect(close).toHaveBeenCalledTimes(1)
  await lease.close()
  await computers.dispose()
})
it('keeps Bot input blocked on disconnect until explicit handback and observation', async () => {
  const { computers, acquire, owner } = fixture()
  const lease = await acquire()
  const call = (name: string) =>
    computers.rpc(lease.server.envValues!.DOVO_MCP_BRIDGE_TOKEN, 'tools/call', {
      name,
      arguments: {},
    })
  vi.spyOn(Client.prototype, 'connect').mockResolvedValue()
  vi.spyOn(Client.prototype, 'close').mockResolvedValue()
  const tool = vi.spyOn(Client.prototype, 'callTool').mockResolvedValue({ content: [] })
  const viewer = await computers.takeOver(owner)
  viewer.setHumanControl?.(true)
  await viewer.close()
  await expect(call('click')).resolves.toMatchObject({ isError: true })
  const resumed = await computers.takeOver(owner)
  resumed.setHumanControl?.(false)
  await resumed.close()
  await expect(call('click')).resolves.toMatchObject({ isError: true })
  expect(tool).not.toHaveBeenCalled()
  await call('computer')
  await expect(call('click')).resolves.toMatchObject({ isError: true })
  tool.mockResolvedValueOnce({ content: [{ type: 'image', mimeType: 'image/png', data: 'AA==' }] })
  await call('computer')
  await call('click')
  expect(tool).toHaveBeenCalledTimes(3)
  await lease.close()
  await computers.dispose()
})

it('pauses the remaining idle time during viewing and extends from the paused value', async () => {
  vi.useFakeTimers()
  const { computers, owner, close, acquire } = fixture()
  vi.spyOn(desktop, 'desktopGauges').mockResolvedValue({
    pidCount: 2,
    memoryMb: 10,
    diskMb: 42,
    imageBuiltAt: null,
  })
  const lease = await acquire()
  await lease.close()
  await vi.advanceTimersByTimeAsync(120000)
  const viewer = await computers.takeOver(owner)
  await vi.advanceTimersByTimeAsync(900000)
  expect(await computers.details(owner)).toMatchObject({
    idleRemainingMs: 480000,
    idleDeadlineAt: null,
    viewerConnected: true,
  })
  await computers.manage(owner, 'extend-idle', async () => {}, { extraMinutes: 10 })
  await viewer.close()
  await vi.advanceTimersByTimeAsync(1079999)
  expect(close).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(close).toHaveBeenCalledOnce()
  await computers.dispose()
})
it('applies saved App Center choices without a prompt and clears choices while stopped', async () => {
  const { computers, owner, start } = fixture(undefined, { center: 'on-demand', office: 'always' })
  const select = vi.spyOn(desktop, 'selectedDesktopPackages').mockResolvedValue(['vlc'])
  const disconnect = vi.fn(async () => {})
  await computers.manage(owner, 'apply', disconnect, { packages: ['vlc'] })
  expect(disconnect).toHaveBeenCalledOnce()
  expect(start.mock.calls[0][5]).toEqual(['vlc'])
  await computers.manage(owner, 'stop', disconnect, {})
  await computers.manage(owner, 'clear', disconnect, {})
  expect(select.mock.calls.at(-1)?.[3]).toEqual([])
  expect(start).toHaveBeenCalledOnce()
  await computers.dispose()
})

it('prunes only obsolete Bot tags and keeps active, enabled and unrelated images', async () => {
  vi.stubEnv('PATH', '')
  const cli = vi.spyOn(await import('../sandbox/container-cli.js'), 'runCli')
  const image = (suffix: string) => 'dovo-bot-desktop:' + suffix.repeat(16)
  const tags = [image('a'), image('b'), image('c'), 'dovo-bot-desktop:custom', 'other:latest']
  cli.mockImplementation(async (_command, args) => ({
    stdout: args[0] === 'ps' ? image('a') : args[1] === 'ls' ? tags.join('\n') : '',
    stderr: '',
    code: 0,
  }))
  await desktop.pruneDesktopImages(new Set([image('b')]))
  expect(cli.mock.calls.filter(([, args]) => args[1] === 'rm').map(([, args]) => args)).toEqual([
    ['image', 'rm', image('c')],
  ])
})

it.each([true, false])(
  'removes only this Bot container and respects keepDesktopData=%s',
  async (keep) => {
    const owner = { botId: 'test', runtimeId: 'fixture' }
    const name = desktop.botDesktopName(owner)
    vi.stubEnv('PATH', '')
    const cli = vi
      .spyOn(await import('../sandbox/container-cli.js'), 'runCli')
      .mockResolvedValue({ stdout: '', stderr: 'No such container', code: 1 })
    await desktop.removeBotDesktop(owner, keep)
    expect(cli.mock.calls.map(([, args]) => args)).toEqual([
      ['rm', '-f', name],
      ...(keep ? [] : [['volume', 'rm', name]]),
    ])
  },
)
