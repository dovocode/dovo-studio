import { afterEach, expect, it, vi } from 'vite-plus/test'
import { randomUUID } from 'node:crypto'
import process from 'node:process'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import sharp from 'sharp'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import {
  decode,
  decodeRemoteDesktopFrame,
  remoteDesktopRequestSchema,
  runtimePreferencesSchema,
  taskSchema,
} from '@dovo/protocol'
import { RemoteDesktop, type DesktopDriver } from './remote-desktop.js'
import { startRuntime } from '../index.js'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  for (const close of cleanup.splice(0).reverse()) await close()
})
async function fixture(isLockedUseActive?: () => boolean) {
  const png = await sharp({
    create: { width: 200, height: 100, channels: 3, background: '#123456' },
  })
    .png()
    .toBuffer()
  let enabled = true
  const calls: Array<{ name: string; args: Record<string, unknown> }> = []
  const call = vi.fn<DesktopDriver['call']>(
    async (name: string, args: Record<string, unknown>): Promise<CallToolResult> => {
      calls.push({ name, args })
      return name === 'get_desktop_state'
        ? {
            content: [{ type: 'image', mimeType: 'image/png', data: png.toString('base64') }],
            structuredContent: { capture_id: 'native-capture' },
          }
        : { content: [] }
    },
  )
  const close = vi.fn<DesktopDriver['close']>(async () => {})
  const connect = vi.fn<() => Promise<DesktopDriver>>(async () => ({ call, close }))
  const isLocked = vi.fn<() => Promise<boolean>>(async () => false)
  const desktop = new RemoteDesktop(
    () => enabled,
    () => '',
    () => {},
    () => {},
    connect,
    isLocked,
    isLockedUseActive,
  )
  cleanup.push(() => desktop.dispose())
  const id = randomUUID()
  const request = (value: unknown, device = 'device') =>
    desktop.request(decode(remoteDesktopRequestSchema, value), device, device, () => {})
  const start = () => request({ action: 'start', id })
  return {
    desktop,
    id,
    request,
    start,
    calls,
    call,
    close,
    connect,
    isLocked,
    disable: () => {
      enabled = false
    },
  }
}
it('defaults off and blocks native capture while disabled', async () => {
  expect(decode(runtimePreferencesSchema, {}).enableRemoteDesktop).toBe(false)
  const f = await fixture()
  f.disable()
  await expect(f.start()).rejects.toThrow('disabled')
  expect(f.connect).not.toHaveBeenCalled()
})
it('starts view-only, binds pixels to a native capture and never accepts another viewer’s input', async () => {
  const f = await fixture()
  const started = await f.start()
  expect(started.session?.control).toBe(false)
  expect(started.frame?.width).toBe(200)
  const input = {
    action: 'input',
    id: f.id,
    requestId: randomUUID(),
    frameId: started.frame!.id,
    input: { type: 'click', x: 150, y: 50, button: 'right', count: 2 },
  }
  await expect(f.request(input)).rejects.toThrow('Enable control')
  await expect(
    f.request({ action: 'control', id: f.id, enabled: true }, 'another'),
  ).rejects.toThrow('another device')
  await f.request({ action: 'control', id: f.id, enabled: true })
  await f.request(input)
  expect(f.calls.find((call) => call.name === 'click')?.args).toMatchObject({
    target: { kind: 'desktop', display_id: 'primary' },
    capture_id: 'native-capture',
    x: 150,
    y: 50,
    button: 'right',
    count: 2,
  })
  await expect(f.request(input)).rejects.toThrow('already attempted')
  expect(f.calls.filter((call) => call.name === 'click')).toHaveLength(1)
})
it('preserves key modifiers, maps native drag/move and returns a new frame after input', async () => {
  const f = await fixture()
  let response = await f.start()
  await f.request({ action: 'control', id: f.id, enabled: true })
  for (const input of [
    { type: 'key', key: 'a', modifiers: ['ctrl'] },
    { type: 'drag', x: 1, y: 2, toX: 30, toY: 40 },
    { type: 'move', x: 3, y: 4 },
    { type: 'text', text: 'Hallo world' },
    { type: 'scroll', direction: 'down', amount: 3 },
  ]) {
    response = await f.request({
      action: 'input',
      id: f.id,
      requestId: randomUUID(),
      frameId: response.frame!.id,
      input,
    })
    expect(response.frame?.image).toMatch(/^data:image\/jpeg;base64,/)
  }
  expect(f.calls.find((call) => call.name === 'press_key')?.args).toMatchObject({
    key: 'a',
    modifiers: ['ctrl'],
  })
  expect(f.calls.find((call) => call.name === 'drag')?.args).toMatchObject({
    from_x: 1,
    from_y: 2,
    to_x: 30,
    to_y: 40,
  })
  expect(f.calls.find((call) => call.name === 'move_cursor')?.args).toMatchObject({ x: 3, y: 4 })
})
it('rejects stale/outside coordinates and drops native input after flag revocation', async () => {
  const f = await fixture()
  const first = await f.start()
  await f.request({ action: 'control', id: f.id, enabled: true })
  const next = await f.request({ action: 'frame', id: f.id })
  const action = {
    action: 'input',
    id: f.id,
    requestId: randomUUID(),
    frameId: first.frame!.id,
    input: { type: 'click', x: 1, y: 2, button: 'left', count: 1 },
  }
  await expect(f.request(action)).rejects.toThrow('stale')
  await expect(
    f.request({ ...action, frameId: next.frame!.id, input: { ...action.input, x: 200 } }),
  ).rejects.toThrow('outside')
  f.disable()
  await expect(f.request({ ...action, frameId: next.frame!.id })).rejects.toThrow('disabled')
  expect(f.calls.some((call) => call.name === 'click')).toBe(false)
})
it('reserves a single session during slow connection and confirms stop before a late start can return', async () => {
  const f = await fixture()
  let release!: () => void
  const blocked = new Promise<void>((resolve) => {
    release = resolve
  })
  f.connect.mockImplementationOnce(async () => {
    await blocked
    return { call: f.call, close: f.close }
  })
  const starting = f.start()
  await Promise.resolve()
  await Promise.resolve()
  await expect(f.request({ action: 'start', id: randomUUID() }, 'other')).rejects.toThrow(
    'Another desktop',
  )
  const stopped = f.request({ action: 'stop', id: f.id })
  release()
  await expect(starting).rejects.toThrow('ended')
  await stopped
  expect(f.desktop.status()).toBeNull()
  expect(f.close).toHaveBeenCalledOnce()
})
it('rechecks credentials after asynchronous driver connection', async () => {
  const f = await fixture()
  let authorized = true
  f.connect.mockImplementationOnce(async () => {
    authorized = false
    return { call: f.call, close: f.close }
  })
  await expect(
    f.desktop.request({ action: 'start', id: f.id }, 'device', 'Device', () => {
      if (!authorized) throw Error('Revoked device')
    }),
  ).rejects.toThrow('Revoked')
  expect(f.calls.some((call) => call.name === 'get_desktop_state')).toBe(false)
})
it('expires abandoned sessions and allows any paired human client to stop sharing', async () => {
  vi.useFakeTimers()
  const f = await fixture()
  await f.start()
  await f.request({ action: 'stop', id: f.id }, 'local-host')
  expect(f.desktop.status()).toBeNull()
  await f.start()
  await vi.advanceTimersByTimeAsync(31000)
  expect(f.desktop.status()).toBeNull()
  expect(f.close).toHaveBeenCalledTimes(2)
})
it('serves paired HTTP clients, advertises capability, enforces the flag and never records typed text', async () => {
  const token = 'remote-desktop-owner-token-at-least-32-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  cleanup.push(runtime.close)
  const f = await fixture()
  await runtime.services.remoteDesktop.dispose()
  runtime.services.remoteDesktop = new RemoteDesktop(
    () => runtime.services.preferences.get().enableRemoteDesktop,
    () => '',
    () => {},
    () => {},
    f.connect,
    f.isLocked,
  )
  const post = async (body: unknown, credential = token, path = '/api/remote-desktop') =>
    fetch(`http://127.0.0.1:${runtime.port}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${credential}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  expect((await post({ action: 'start', id: f.id }, 'invalid')).status).toBe(401)
  expect((await post({ action: 'start', id: f.id })).status).toBe(403)
  await post({ enableRemoteDesktop: true }, token, '/api/runtime/preferences/save')
  const taskId = randomUUID(),
    runId = randomUUID()
  runtime.services.store.update((workspace) => ({
    ...workspace,
    tasks: [
      decode(taskSchema, {
        id: taskId,
        activeRunId: runId,
        repositoryId: '',
        agentId: '',
        title: 'Agent denied desktop',
        status: 'running',
        createdAt: new Date().toISOString(),
        messages: [],
        files: [],
        draft: '',
        example: false,
      }),
    ],
  }))
  const agentToken = runtime.services.runCredentials.issue(
    {
      taskId,
      runId,
      permissions: { provider: 'codex', permission: 'ask' },
      readOnly: false,
      artifacts: false,
      pipelineWatching: false,
      pullRequestWatching: false,
      deviceHub: false,
      memoryScopes: [],
    },
    new AbortController().signal,
  )
  expect((await post({ action: 'start', id: f.id }, agentToken)).status).toBe(403)
  expect((await post({ id: f.id }, agentToken, '/api/remote-desktop/unlock-ticket')).status).toBe(
    403,
  )

  expect((await post({ action: 'start', id: f.id })).status).toBe(200)
  const frame = await post({ action: 'frame', id: f.id }).then((response) => response.json())
  await post({ action: 'control', id: f.id, enabled: true })
  const result = await post({
    action: 'input',
    id: f.id,
    requestId: randomUUID(),
    frameId: frame.frame.id,
    input: { type: 'text', text: 'never record this private input' },
  })
  expect(result.status).toBe(200)
  expect(JSON.stringify(runtime.services.activity.list('', '', 0))).not.toContain(
    'never record this',
  )
  // The unlock route remains paired-human-only and its tickets cannot outlive the session.
  f.isLocked.mockResolvedValue(true)
  await post({ action: 'frame', id: f.id })
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  expect((await post({ id: f.id }, 'invalid', '/api/remote-desktop/unlock-ticket')).status).toBe(
    401,
  )
  expect(
    (
      await fetch(`http://127.0.0.1:${runtime.port}/api/remote-desktop/unlock-ticket`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'x-dovo-agent-access': '1',
        },
        body: JSON.stringify({ id: f.id }),
      })
    ).status,
  ).toBe(403)
  const ticket = await post({ id: f.id }, token, '/api/remote-desktop/unlock-ticket').then(
    (response) => response.json(),
  )
  expect(typeof ticket.ticket).toBe('string')
  await post({ enableRemoteDesktop: false }, token, '/api/runtime/preferences/save')
  const denied = new WebSocket(
    `ws://127.0.0.1:${runtime.port}/ws/remote-desktop/unlock?ticket=${encodeURIComponent(ticket.ticket)}`,
  )
  await expect(once(denied, 'open')).rejects.toThrow('401')
  expect(() => runtime.services.tickets.consume(ticket.ticket)).toThrow('expired')
  expect(runtime.services.remoteDesktop.status()).toBeNull()
  expect(f.close).toHaveBeenCalledOnce()
})

it('does not confirm Stop until in-flight native input has finished', async () => {
  const f = await fixture()
  const started = await f.start()
  await f.request({ action: 'control', id: f.id, enabled: true })
  let finish!: () => void
  const blocked = new Promise<void>((resolve) => {
    finish = resolve
  })
  const original = f.call.getMockImplementation()!
  f.call.mockImplementation(async (name, args) => {
    if (name === 'type_text') await blocked
    return original(name, args)
  })
  const sending = f.request({
    action: 'input',
    id: f.id,
    requestId: randomUUID(),
    frameId: started.frame!.id,
    input: { type: 'text', text: 'one action' },
  })
  await Promise.resolve()
  await Promise.resolve()
  let confirmed = false
  const stop = f.request({ action: 'stop', id: f.id }).then(() => {
    confirmed = true
  })
  await Promise.resolve()
  expect(confirmed).toBe(false)
  expect(f.desktop.status()).toBeNull()
  finish()
  await expect(sending).rejects.toThrow('ended')
  await stop
  expect(confirmed).toBe(true)
  expect(f.close).toHaveBeenCalledOnce()
})
it('retries a failed start without leaking a reservation or launching duplicate drivers', async () => {
  const f = await fixture()
  f.connect.mockRejectedValueOnce(new Error('Driver unavailable'))
  await expect(f.start()).rejects.toThrow('Driver unavailable')
  expect(f.desktop.status()).toBeNull()
  const first = await f.start()
  const retry = await f.start()
  expect(first.session?.id).toBe(retry.session?.id)
  expect(f.connect).toHaveBeenCalledTimes(2)
})

it('waits for unlock without capturing black images and resumes the same session view-only', async () => {
  const f = await fixture()
  f.isLocked.mockResolvedValue(true)
  const waiting = await f.start()
  expect(waiting).toMatchObject({ session: { id: f.id, locked: true, control: false } })
  expect(waiting.frame).toBeUndefined()
  await f.request({ action: 'frame', id: f.id })
  await f.request({ action: 'control', id: f.id, enabled: true })
  expect(f.desktop.status()?.control).toBe(false)
  expect(f.call).not.toHaveBeenCalled()
  expect(f.connect).not.toHaveBeenCalled()
  f.isLocked.mockResolvedValue(false)
  const resumed = await f.request({ action: 'frame', id: f.id })
  expect(resumed.frame?.width).toBe(200)
  expect(resumed.session).toMatchObject({ id: f.id, control: false })
  expect(resumed.session?.locked).not.toBe(true)
  expect(f.connect).toHaveBeenCalledOnce()
})

it('discards stale frames and suspends control when the host locks before queued input', async () => {
  const f = await fixture()
  const first = await f.start()
  await f.request({ action: 'control', id: f.id, enabled: true })
  f.isLocked.mockResolvedValue(true)
  const waiting = await f.request({
    action: 'input',
    id: f.id,
    requestId: randomUUID(),
    frameId: first.frame!.id,
    input: { type: 'text', text: 'do not replay after unlock' },
  })
  expect(waiting.session).toMatchObject({ locked: true, control: false })
  expect(waiting.frame).toBeUndefined()
  expect(f.calls.some((call) => call.name === 'type_text')).toBe(false)
  f.isLocked.mockResolvedValue(false)
  const resumed = await f.request({ action: 'frame', id: f.id })
  expect(resumed.frame?.id).not.toBe(first.frame?.id)
  expect(resumed.session?.control).toBe(false)
  expect(f.calls.some((call) => call.name === 'type_text')).toBe(false)
})

it('does not return a capture if the Mac locks while capture is in flight', async () => {
  const f = await fixture()
  const original = f.call.getMockImplementation()!
  f.call.mockImplementation(async (name, args) => {
    const result = await original(name, args)
    if (name === 'get_desktop_state') f.isLocked.mockResolvedValue(true)
    return result
  })
  const waiting = await f.start()
  expect(waiting.session?.locked).toBe(true)
  expect(waiting.frame).toBeUndefined()
  await f.request({ action: 'stop', id: f.id })
  expect(f.desktop.status()).toBeNull()
  expect(f.close).toHaveBeenCalledOnce()
})

it('rechecks revoked credentials after the lock-state probe', async () => {
  const f = await fixture()
  let authorized = true
  f.isLocked.mockImplementation(async () => {
    authorized = false
    return true
  })
  await expect(
    f.desktop.request({ action: 'start', id: f.id }, 'device', 'Device', () => {
      if (!authorized) throw Error('Revoked device')
    }),
  ).rejects.toThrow('Revoked')
  expect(f.connect).not.toHaveBeenCalled()
  expect(f.call).not.toHaveBeenCalled()
  expect(f.desktop.status()).toBeNull()
})

it('binds unlock to the locked session and viewer, and detaches it on completion or stop', async () => {
  const f = await fixture()
  await f.start()
  expect(() => f.desktop.authorizeUnlock(f.id, 'device', () => {})).toThrow('no longer locked')
  f.isLocked.mockResolvedValue(true)
  await f.request({ action: 'frame', id: f.id })
  expect(() => f.desktop.authorizeUnlock(f.id, 'another', () => {})).toThrow('another device')
  expect(() =>
    f.desktop.authorizeUnlock(f.id, 'device', () => {
      throw Error('revoked')
    }),
  ).toThrow('revoked')
  let detach = () => {}
  const close = vi.fn<() => void>(() => detach())
  detach = f.desktop.attachUnlock(f.id, 'device', () => {}, close)
  expect(f.desktop.status()).toMatchObject({ unlocking: true, control: false })
  expect(() =>
    f.desktop.attachUnlock(
      f.id,
      'device',
      () => {},
      () => {},
    ),
  ).toThrow('already active')
  f.isLocked.mockResolvedValue(false)
  await f.request({ action: 'frame', id: f.id })
  expect(close).toHaveBeenCalledOnce()
  expect(f.desktop.status()).toMatchObject({ control: false })
  expect(f.desktop.status()?.unlocking).not.toBe(true)
  f.isLocked.mockResolvedValue(true)
  await f.request({ action: 'frame', id: f.id })
  detach = f.desktop.attachUnlock(f.id, 'device', () => {}, close)
  await f.request({ action: 'stop', id: f.id }, 'host')
  expect(close).toHaveBeenCalledTimes(2)
  expect(() => f.desktop.authorizeUnlock(f.id, 'device', () => {})).toThrow('ended')
})

it('retains authenticated unlock while the first unlocked capture is slow or fails', async () => {
  const f = await fixture()
  f.isLocked.mockResolvedValue(true)
  await f.start()
  let detach = () => {}
  const close = vi.fn<() => void>(() => detach())
  detach = f.desktop.attachUnlock(f.id, 'device', () => {}, close)
  const original = f.call.getMockImplementation()!
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  f.call.mockImplementationOnce(async () => {
    await held
    throw Error('WindowServer capture is not ready')
  })
  f.isLocked.mockResolvedValue(false)
  const capture = f.request({ action: 'frame', id: f.id })
  await vi.waitFor(() => expect(f.call).toHaveBeenCalledOnce())
  expect(f.desktop.status()).toMatchObject({ unlocking: true, control: false })
  expect(() => f.desktop.authorizeUnlock(f.id, 'device', () => {})).not.toThrow()
  expect(() => f.desktop.authorizeUnlock(f.id, 'another', () => {})).toThrow('another device')
  expect(close).not.toHaveBeenCalled()
  release()
  await expect(capture).rejects.toThrow('WindowServer capture is not ready')
  expect(close).not.toHaveBeenCalled()
  f.call.mockImplementation(original)
  const resumed = await f.request({ action: 'frame', id: f.id })
  expect(resumed.frame).toBeDefined()
  expect(close).toHaveBeenCalledOnce()
  expect(resumed.session?.unlocking).not.toBe(true)
})

it('configures zero-glide human motion, deduplicates unchanged HTTP polls, and supports deep cua-driver tools', async () => {
  const pngA = await sharp({
    create: { width: 200, height: 100, channels: 3, background: '#112233' },
  })
    .png()
    .toBuffer()
  const pngB = await sharp({
    create: { width: 200, height: 100, channels: 3, background: '#445566' },
  })
    .png()
    .toBuffer()
  let currentPng = pngA
  let clipboardText = 'secret host clipboard text'
  const calls: Array<{ name: string; args: Record<string, unknown> }> = []
  const tools = new Set([
    'get_desktop_state',
    'start_session',
    'end_session',
    'set_agent_cursor_enabled',
    'click',
    'hotkey',
    'clipboard_read',
    'clipboard_write',
    'list_windows',
    'bring_to_front',
    'list_apps',
    'launch_app',
  ])
  const call = vi.fn<DesktopDriver['call']>(
    async (name: string, args: Record<string, unknown>): Promise<CallToolResult> => {
      calls.push({ name, args })
      if (name === 'get_desktop_state') {
        return {
          content: [{ type: 'image', mimeType: 'image/png', data: currentPng.toString('base64') }],
          structuredContent: { capture_id: 'cap-deep' },
        }
      }
      if (name === 'clipboard_read') {
        return {
          content: [],
          structuredContent: { text: clipboardText, types: ['public.utf8-plain-text'] },
        }
      }
      if (name === 'clipboard_write') {
        clipboardText = typeof args.text === 'string' ? args.text : ''
        return { content: [] }
      }
      if (name === 'list_windows') {
        return {
          content: [],
          structuredContent: {
            windows: [
              {
                window_id: 2,
                pid: 200,
                app: 'Safari',
                title: 'Docs',
                z_index: 5,
                minimized: false,
              },
              { window_id: 1, pid: 100, app: 'Code', title: 'main.ts', z_index: 1, focused: true },
            ],
          },
        }
      }
      if (name === 'list_apps') {
        return {
          content: [],
          structuredContent: {
            apps: [
              { name: 'Terminal', bundle_id: 'com.apple.Terminal', running: true },
              { name: 'Notes', bundle_id: 'com.apple.Notes', running: false },
            ],
          },
        }
      }
      return { content: [] }
    },
  )
  const close = vi.fn<DesktopDriver['close']>(async () => {})
  const desktop = new RemoteDesktop(
    () => true,
    () => '',
    () => {},
    () => {},
    async () => ({ call, close, tools }),
    async () => false,
  )
  cleanup.push(() => desktop.dispose())
  const id = randomUUID()
  const req = (value: unknown) =>
    desktop.request(decode(remoteDesktopRequestSchema, value), 'device', 'Mac', () => {})

  const started = await req({ action: 'start', id, format: 'webp', quality: 'sharp' })
  expect(started.frame?.image).toMatch(/^data:image\/webp;base64,/)
  expect(started.session?.capabilities).toEqual({
    clipboard: true,
    windows: true,
    apps: true,
    hotkey: true,
    platform: process.platform,
  })
  expect(calls.find((c) => c.name === 'start_session')?.args).toMatchObject({
    cursor_motion: { timing: 'fixed', glide_duration_ms: 0, dwell_after_click_ms: 0 },
  })
  expect(calls.find((c) => c.name === 'set_agent_cursor_enabled')?.args).toMatchObject({
    enabled: false,
    session: id,
  })

  // Conditional poll with knownFrameId skips re-encoding and omits frame payload when PNG is unchanged.
  const same = await req({
    action: 'frame',
    id,
    format: 'webp',
    knownFrameId: started.frame!.id,
  })
  expect(same.unchanged).toBe(true)
  expect(same.frame).toBeUndefined()

  // Changing the PNG yields a new frame immediately.
  currentPng = pngB
  const changed = await req({
    action: 'frame',
    id,
    knownFrameId: started.frame!.id,
    format: 'webp',
  })
  expect(changed.unchanged).not.toBe(true)
  expect(changed.frame?.id).not.toBe(started.frame!.id)

  // Clipboard read and windows/apps listing work while view-only; write/focus/launch require control.
  const clip = await req({ action: 'clipboard-read', id })
  expect(clip.clipboardText).toBe('secret host clipboard text')
  expect(clip.clipboardTypes).toEqual(['public.utf8-plain-text'])
  await expect(req({ action: 'clipboard-write', id, text: 'blocked' })).rejects.toThrow(
    'Enable control',
  )
  // Higher z_index is frontmost in cua-driver list_windows.
  const winList = await req({ action: 'windows', id })
  expect(winList.windows?.map((w) => w.app)).toEqual(['Safari', 'Code'])
  const appList = await req({ action: 'apps', id })
  expect(appList.apps?.map((a) => a.name)).toEqual(['Terminal', 'Notes'])

  await req({ action: 'control', id, enabled: true })
  await req({ action: 'clipboard-write', id, text: 'updated text' })
  expect(clipboardText).toBe('updated text')
  await req({ action: 'focus-window', id, pid: 200, windowId: 2 })
  expect(calls.find((c) => c.name === 'bring_to_front')?.args).toMatchObject({
    pid: 200,
    window_id: 2,
  })
  const launched = await req({
    action: 'launch-app',
    id,
    name: 'Notes',
    bundleId: 'com.apple.Notes',
  })
  expect(calls.find((c) => c.name === 'launch_app')?.args).toMatchObject({
    name: 'Notes',
    bundle_id: 'com.apple.Notes',
  })
  await req({
    action: 'input',
    id,
    requestId: randomUUID(),
    frameId: launched.frame!.id,
    input: { type: 'hotkey', keys: ['cmd', 'shift', 'p'] },
  })
  expect(calls.find((c) => c.name === 'hotkey')?.args).toMatchObject({
    keys: ['cmd', 'shift', 'p'],
  })

  await req({ action: 'stop', id })
  expect(calls.some((c) => c.name === 'end_session')).toBe(true)
})

it('streams raw binary WebP frames over /ws/remote-desktop/stream, deduplicates idle frames, and enforces auth', async () => {
  const token = 'remote-desktop-stream-owner-token-at-least-32-chars'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  cleanup.push(runtime.close)

  const pngA = await sharp({
    create: { width: 320, height: 200, channels: 3, background: '#1e293b' },
  })
    .png()
    .toBuffer()
  const pngB = await sharp({
    create: { width: 320, height: 200, channels: 3, background: '#0f766e' },
  })
    .png()
    .toBuffer()
  let currentPng = pngA
  const tools = new Set(['get_desktop_state', 'clipboard_read', 'hotkey', 'list_windows'])
  const calls: Array<{ name: string; args: Record<string, unknown> }> = []
  const call = vi.fn<DesktopDriver['call']>(
    async (name: string, args: Record<string, unknown>): Promise<CallToolResult> => {
      calls.push({ name, args })
      if (name === 'get_desktop_state') {
        return {
          content: [{ type: 'image', mimeType: 'image/png', data: currentPng.toString('base64') }],
          structuredContent: { capture_id: 'stream-cap' },
        }
      }
      if (name === 'clipboard_read') {
        return {
          content: [],
          structuredContent: { text: 'top-secret-stream-clipboard', types: ['text/plain'] },
        }
      }
      if (name === 'list_windows') {
        return {
          content: [],
          structuredContent: {
            windows: [{ window_id: 10, pid: 55, app: 'Ghostty', title: 'zsh', z_index: 0 }],
          },
        }
      }
      return { content: [] }
    },
  )
  const close = vi.fn<DesktopDriver['close']>(async () => {})
  await runtime.services.remoteDesktop.dispose()
  runtime.services.remoteDesktop = new RemoteDesktop(
    () => runtime.services.preferences.get().enableRemoteDesktop,
    () => '',
    () => {},
    () => {},
    async () => ({ call, close, tools }),
    async () => false,
  )

  const post = (body: unknown, path: string, credential = token, extra?: Record<string, string>) =>
    fetch(`http://127.0.0.1:${runtime.port}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${credential}`,
        'content-type': 'application/json',
        ...extra,
      },
      body: JSON.stringify(body),
    })

  // Runtime snapshot advertises binary stream capability.
  const snapRes = await fetch(`http://127.0.0.1:${runtime.port}/api/snapshot`, {
    headers: { authorization: `Bearer ${token}` },
  })
  const snapshot = await snapRes.json()
  expect(snapshot.remoteDesktopStreamSupported).toBe(true)

  await post({ enableRemoteDesktop: true }, '/api/runtime/preferences/save')
  const id = randomUUID()
  expect((await post({ action: 'start', id }, '/api/remote-desktop')).status).toBe(200)

  // Stream ticket rejects invalid token and agent-access header.
  expect((await post({ id }, '/api/remote-desktop/stream-ticket', 'bad-token')).status).toBe(401)
  expect(
    (
      await post({ id }, '/api/remote-desktop/stream-ticket', token, {
        'x-dovo-agent-access': '1',
      })
    ).status,
  ).toBe(403)

  const ticketRes = await post({ id }, '/api/remote-desktop/stream-ticket')
  expect(ticketRes.status).toBe(200)
  const { ticket } = (await ticketRes.json()) as { ticket: string }

  const ws = new WebSocket(
    `ws://127.0.0.1:${runtime.port}/ws/remote-desktop/stream?ticket=${encodeURIComponent(ticket)}`,
  )
  cleanup.push(async () => {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close()
  })

  const frames: Array<ReturnType<typeof decodeRemoteDesktopFrame>> = []
  const messages: Array<Record<string, unknown>> = []
  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      const buf = Array.isArray(data)
        ? Buffer.concat(data)
        : Buffer.isBuffer(data)
          ? data
          : Buffer.from(data)
      const decoded = decodeRemoteDesktopFrame(buf)
      frames.push(decoded)
      ws.send(JSON.stringify({ type: 'ack', sequence: decoded.sequence, decodeMs: 1 }))
    } else {
      const text = Array.isArray(data)
        ? Buffer.concat(data).toString('utf8')
        : Buffer.isBuffer(data)
          ? data.toString('utf8')
          : Buffer.from(data).toString('utf8')
      messages.push(JSON.parse(text) as Record<string, unknown>)
    }
  })

  await once(ws, 'open')
  await vi.waitFor(() => expect(frames.length).toBeGreaterThanOrEqual(1))
  expect(frames[0]!.mimeType).toBe('image/webp')
  expect(frames[0]!.width).toBe(320)
  expect(frames[0]!.height).toBe(200)

  // Wait briefly while screen is idle; unchanged frames are NOT pushed again.
  const countAfterInitial = frames.length
  await new Promise((resolve) => setTimeout(resolve, 260))
  expect(frames.length).toBe(countAfterInitial)

  // Mutate the screen PNG and verify a fresh binary WebP frame arrives quickly.
  currentPng = pngB
  await vi.waitFor(() => expect(frames.length).toBeGreaterThan(countAfterInitial), {
    timeout: 2000,
  })
  expect(frames.at(-1)!.frameId).not.toBe(frames[0]!.frameId)

  // Execute clipboard-read, windows, control, and hotkey over the stream socket.
  const clipReq = randomUUID()
  const winReq = randomUUID()
  const controlReq = randomUUID()
  const hotkeyReq = randomUUID()
  ws.send(JSON.stringify({ type: 'clipboard-read', requestId: clipReq }))
  ws.send(JSON.stringify({ type: 'windows', requestId: winReq }))
  ws.send(JSON.stringify({ type: 'control', requestId: controlReq, enabled: true }))
  await vi.waitFor(() =>
    expect(messages.some((m) => m.type === 'clipboard' && m.requestId === clipReq)).toBe(true),
  )
  await vi.waitFor(() =>
    expect(messages.some((m) => m.type === 'windows' && m.requestId === winReq)).toBe(true),
  )
  await vi.waitFor(() =>
    expect(
      messages.some(
        (m) =>
          m.type === 'session' && (m.session as { control?: boolean } | null)?.control === true,
      ),
    ).toBe(true),
  )
  expect(messages.find((m) => m.requestId === clipReq)).toMatchObject({
    type: 'clipboard',
    text: 'top-secret-stream-clipboard',
  })
  // Clipboard content is NEVER recorded in runtime activity logs.
  expect(JSON.stringify(runtime.services.activity.list('', '', 0))).not.toContain(
    'top-secret-stream-clipboard',
  )

  ws.send(
    JSON.stringify({
      type: 'input',
      requestId: hotkeyReq,
      frameId: frames.at(-1)!.frameId,
      input: { type: 'hotkey', keys: ['ctrl', 'c'] },
    }),
  )
  await vi.waitFor(() =>
    expect(
      messages.some((m) => m.type === 'action-result' && m.requestId === hotkeyReq && m.ok),
    ).toBe(true),
  )
  expect(calls.find((c) => c.name === 'hotkey')?.args).toMatchObject({ keys: ['ctrl', 'c'] })

  // Disabling Remote Desktop closes the stream immediately.
  const closedPromise = once(ws, 'close')
  await post({ enableRemoteDesktop: false }, '/api/runtime/preferences/save')
  await closedPromise
  expect(runtime.services.remoteDesktop.status()).toBeNull()
})
it('hands an agent viewer to a human without stopping other owners', async () => {
  const f = await fixture()
  await f.request({ action: 'start', id: f.id }, 'agent:task')
  expect(f.desktop.status()?.controlOwner).toBe('agent')
  expect(await f.desktop.releaseAgentSession('other')).toBe(false)
  expect(await f.desktop.releaseAgentSession('task')).toBe(true)
  await f.start()
  expect(f.desktop.status()?.controlOwner).toBe('human')
  expect(await f.desktop.releaseAgentSession()).toBe(false)
  expect(f.desktop.status()?.id).toBe(f.id)
})

it('blocks capture and unlock tickets for unattended grants even if the physical screen reports ready', async () => {
  let active = true
  const f = await fixture(() => active)
  await f.start()
  expect(f.desktop.status()).toMatchObject({
    locked: true,
    lockedUseActive: true,
    control: false,
    unlockSupported: false,
  })
  expect(f.connect).not.toHaveBeenCalled()
  expect(() => f.desktop.authorizeUnlock(f.id, 'device', () => {})).toThrow('Locked computer use')
  active = false
  expect(await f.request({ action: 'frame', id: f.id })).toHaveProperty('frame')
})

it('propagates stream takeover and explicit handback to the desktop driver', async () => {
  const f = await fixture()
  const setHumanControl = vi.fn<(enabled: boolean) => void>()
  f.connect.mockResolvedValue({ call: f.call, close: f.close, setHumanControl })
  await f.start()
  await f.desktop.streamCommand(f.id, 'device', () => {}, { type: 'control', enabled: true })
  expect(setHumanControl).toHaveBeenLastCalledWith(true)
  await f.desktop.streamCommand(f.id, 'device', () => {}, { type: 'control', enabled: false })
  expect(setHumanControl.mock.calls).toEqual([[true], [false]])
})
