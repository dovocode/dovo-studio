import { afterEach, expect, it, vi } from 'vite-plus/test'
import { readFileSync } from 'node:fs'
import { HttpError } from '../errors'
import { SimulatorPreviews } from './simulators'
import * as native from './simulator-native'
import * as discovery from './devices'

afterEach(() => vi.restoreAllMocks())

it('forwards a complete remote gesture once instead of sending timed pointer events over the network', async () => {
  const device = {
    id: 'remote:host:ios:qa',
    name: 'Remote iPhone',
    platform: 'ios' as const,
    state: 'booted' as const,
    runtime: 'iOS',
  }
  const input = vi.fn<native.NativeSimulator['input']>().mockResolvedValue(undefined)
  const sessions = new SimulatorPreviews({
    devices: async () => ({ devices: [device] }),
    driver: async () => ({
      input,
      start: () => () => {},
      release: async () => {},
      close: async () => {},
    }),
  })
  try {
    const { id } = await sessions.open('task', device.id)
    const gesture = {
      type: 'gesture' as const,
      gesture: 'long-press' as const,
      x: 20,
      y: 30,
      durationMs: 600,
    }
    await sessions.input(id, gesture, () => {})
    expect(input).toHaveBeenCalledTimes(1)
    expect(input.mock.calls[0]?.[0]).toEqual(gesture)
  } finally {
    await sessions.dispose()
  }
})

it('merges waiting wheel input without crossing a tap or controller boundary', async () => {
  let release = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const input = vi.fn<native.NativeSimulator['input']>().mockImplementationOnce(() => gate)
  vi.spyOn(native, 'iosSimulator').mockResolvedValue({
    input,
    start: () => () => {},
    release: async () => {},
    close: async () => {},
  })
  vi.spyOn(discovery, 'previewDevices').mockResolvedValue({
    host: 'qa',
    diagnostics: [],
    devices: [{ id: 'ios:qa', name: 'QA', platform: 'ios', state: 'booted', runtime: 'iOS' }],
  })
  const sessions = new SimulatorPreviews()
  const { id } = await sessions.open('task', 'ios:qa')
  const owner = vi.fn<() => void>(),
    other = vi.fn<() => void>()
  const scroll = { type: 'scroll' as const, x: 100, y: 200, deltaX: 0, deltaY: 10 }
  try {
    const first = sessions.input(id, scroll, owner)
    await vi.waitFor(() => expect(input).toHaveBeenCalledOnce())
    const waiting = Array.from({ length: 120 }, () => sessions.input(id, scroll, owner))
    const tap = {
      type: 'pointer' as const,
      phase: 'down' as const,
      x: 100,
      y: 200,
      button: 'left' as const,
    }
    waiting.push(sessions.input(id, tap, owner))
    waiting.push(sessions.input(id, scroll, owner))
    waiting.push(sessions.input(id, scroll, other))
    release()
    await Promise.all([first, ...waiting])
    expect(input.mock.calls.map(([value]) => value)).toEqual([
      scroll,
      { ...scroll, deltaY: 1200 },
      tap,
      scroll,
      scroll,
    ])
    expect(owner).toHaveBeenCalledTimes(4)
    expect(other).toHaveBeenCalledOnce()
  } finally {
    release()
    await sessions.close(id)
  }
})

it('waits for native teardown before reconnecting a physical device', async () => {
  const physical = await import('./physical-device')
  let finishClose = () => {}
  const closing = new Promise<void>((resolve) => {
    finishClose = resolve
  })
  const close = vi
    .fn<native.NativeSimulator['close']>()
    .mockImplementationOnce(() => closing)
    .mockResolvedValue(undefined)
  const create = vi.spyOn(physical, 'physicalDevice').mockImplementation(async () => ({
    input: async () => {},
    start: () => () => {},
    release: async () => {},
    close,
  }))
  vi.spyOn(discovery, 'previewDevices').mockResolvedValue({
    host: 'qa',
    diagnostics: [],
    devices: [
      {
        id: 'physical-ios:qa',
        kind: 'physical',
        name: 'Phone',
        platform: 'ios',
        state: 'booted',
        runtime: 'qa',
      },
    ],
  })
  const sessions = new SimulatorPreviews()
  try {
    const first = await sessions.open('task', 'physical-ios:qa')
    const teardown = sessions.close(first.id)
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
    const reconnect = sessions.open('task', 'physical-ios:qa')
    await Promise.resolve()
    expect(create).toHaveBeenCalledOnce()
    finishClose()
    await teardown
    const second = await reconnect
    expect(second.id).not.toBe(first.id)
    expect(create).toHaveBeenCalledTimes(2)
  } finally {
    finishClose()
    await sessions.dispose()
  }
})

it('rejects disconnected phones and opens connected Android phones with the physical driver', async () => {
  const android = await import('./physical-android')
  const create = vi.spyOn(android, 'physicalAndroid').mockResolvedValue({
    input: async () => {},
    start: () => () => {},
    release: async () => {},
    close: async () => {},
  })
  const device = {
    id: 'physical-android:usb-qa',
    kind: 'physical' as const,
    name: 'Pixel',
    platform: 'android' as const,
    state: 'stopped' as const,
    runtime: 'usb-qa',
  }
  vi.spyOn(discovery, 'previewDevices')
    .mockResolvedValueOnce({ host: 'qa', diagnostics: [], devices: [device] })
    .mockResolvedValueOnce({
      host: 'qa',
      diagnostics: [],
      devices: [{ ...device, state: 'booted' }],
    })
  const sessions = new SimulatorPreviews()
  await expect(sessions.open('task', device.id)).rejects.toThrow(/Connect and authorize/)
  const { id } = await sessions.open('task', device.id)
  expect(create).toHaveBeenCalledOnce()
  await sessions.close(id)
})

it('shares physical phone reservations across local and foreign controllers without trusting task names', async () => {
  const physical = await import('./physical-device')
  const close = vi.fn<native.NativeSimulator['close']>(async () => {})
  vi.spyOn(physical, 'physicalDevice').mockResolvedValue({
    input: async () => {},
    start: () => () => {},
    release: async () => {},
    close,
  })
  vi.spyOn(discovery, 'previewDevices').mockResolvedValue({
    host: 'phone-host',
    diagnostics: [],
    devices: [
      {
        id: 'physical-ios:phone',
        kind: 'physical',
        name: 'iPhone',
        state: 'booted',
        platform: 'ios',
        runtime: 'phone',
      },
    ],
  })
  const sessions = new SimulatorPreviews()
  const scope = 'device-host:["paired-a","task"]'
  try {
    const foreign = await sessions.open(scope, 'physical-ios:phone', 'paired-a')
    expect(sessions.taskId(foreign.id, 'paired-a')).toBe(scope)
    expect(() => sessions.taskId(foreign.id)).toThrow('another paired device')
    expect(() => sessions.taskId(foreign.id, 'paired-b')).toThrow('another paired device')
    await expect(sessions.open(scope, 'physical-ios:phone')).rejects.toThrow(
      'already being controlled',
    )
    await sessions.closeTask(scope)
    await sessions.closeDevice(scope, 'physical-ios:phone')
    expect(close).not.toHaveBeenCalled()
    await sessions.close(foreign.id)
    const local = await sessions.open('local-task', 'physical-ios:phone')
    await expect(sessions.open(scope, 'physical-ios:phone', 'paired-a')).rejects.toThrow(
      'already being controlled',
    )
    await sessions.close(local.id)
  } finally {
    await sessions.dispose()
  }
})

it('does not fail host cleanup when a pending preview open rejects', async () => {
  let reject = (_error: Error) => {}
  const pending = new Promise<native.NativeSimulator>((_resolve, rejectPromise) => {
    reject = rejectPromise
  })
  const device = {
    id: 'remote:mac:ios:device',
    name: 'Remote',
    platform: 'ios' as const,
    state: 'booted' as const,
    runtime: 'iOS',
  }
  const previews = new SimulatorPreviews({
    devices: async () => ({ host: 'Mac', devices: [device], diagnostics: [] }),
    driver: async () => pending,
  })
  const outcome = previews.open('task', device.id).catch((error: unknown) => error)
  await Promise.resolve()
  const cleanup = previews.closeHost('mac')
  reject(new Error('Remote open failed'))
  expect(await outcome).toMatchObject({ message: 'Remote open failed' })
  await expect(cleanup).resolves.toBeUndefined()
  await previews.dispose()
})

it('refreshes idle reservations when reopening a foreign preview near expiry', async () => {
  vi.useFakeTimers()
  const close = vi.fn<native.NativeSimulator['close']>().mockResolvedValue()
  const device = {
    id: 'ios:device',
    name: 'Simulator',
    platform: 'ios' as const,
    state: 'booted' as const,
    runtime: 'iOS',
  }
  const previews = new SimulatorPreviews({
    devices: async () => ({ host: 'Mac', devices: [device], diagnostics: [] }),
    driver: async () => ({
      input: async () => {},
      release: async () => {},
      close,
      start: () => () => {},
    }),
  })
  try {
    const opened = await previews.open('foreign-task', device.id, 'paired')
    await vi.advanceTimersByTimeAsync(29000)
    expect((await previews.open('foreign-task', device.id, 'paired')).id).toBe(opened.id)
    await vi.advanceTimersByTimeAsync(2000)
    expect(close).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(28000)
    expect(close).toHaveBeenCalledOnce()
  } finally {
    await previews.dispose()
    vi.useRealTimers()
  }
})

type SharedOpenCase = {
  input: {
    resource: 'preview' | 'terminal'
    initiator: 'keeps' | 'cancels' | 'revoked'
    joiner: 'none' | 'authorized' | 'revoked'
  }
  final: {
    initiator: 'opened' | 'denied'
    joiner: 'opened' | 'denied' | 'absent'
    started: boolean
  }
}

it('matches the Lean SharedResourceOpen conformance cases for simulator previews', async () => {
  const fixture = new URL(
    '../../../../verification/shared-resource-open-cases.jsonl',
    import.meta.url,
  )
  const cases = readFileSync(fixture, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as SharedOpenCase)
    .filter(({ input }) => input.resource === 'preview')
  expect(cases.length).toBe(9)
  const device = {
    id: 'ios:shared',
    name: 'Shared iPhone',
    platform: 'ios' as const,
    state: 'booted' as const,
    runtime: 'iOS',
  }
  for (const { input, final } of cases) {
    const close = vi.fn<native.NativeSimulator['close']>().mockResolvedValue()
    let created = false
    let release = () => {}
    const startupGate = new Promise<void>((resolve) => {
      release = resolve
    })
    let driverCalled = () => {}
    const driverStarted = new Promise<void>((resolve) => {
      driverCalled = resolve
    })
    const previews = new SimulatorPreviews({
      devices: async () => ({ devices: [device] }),
      driver: async (_taskId, _device, authorize, signal) => {
        driverCalled()
        await startupGate
        authorize?.()
        signal?.throwIfAborted()
        created = true
        return { input: async () => {}, start: () => () => {}, release: async () => {}, close }
      },
    })
    const access = { initiator: true, joiner: true }
    const caller = (name: keyof typeof access) => () => {
      if (!access[name]) throw new HttpError(401, `${name} was revoked`)
    }
    const initiatorRequest = new AbortController()
    const outcome = (open: Promise<unknown>) =>
      open.then(
        () => 'opened' as const,
        () => 'denied' as const,
      )
    try {
      const initiator = outcome(
        previews.open('task', device.id, undefined, caller('initiator'), initiatorRequest.signal),
      )
      await driverStarted
      const joiner =
        input.joiner === 'none'
          ? Promise.resolve('absent' as const)
          : outcome(previews.open('task', device.id, undefined, caller('joiner')))
      if (input.initiator === 'cancels') initiatorRequest.abort()
      if (input.initiator === 'revoked') access.initiator = false
      if (input.joiner === 'revoked') access.joiner = false
      release()
      const result = {
        initiator: await initiator,
        joiner: await joiner,
        started: created && !close.mock.calls.length,
      }
      expect({ input, final: result }).toEqual({ input, final })
    } finally {
      release()
      await previews.dispose()
    }
  }
})

it('never arms the idle timer while a client watches a reopened preview', async () => {
  vi.useFakeTimers()
  const close = vi.fn<native.NativeSimulator['close']>().mockResolvedValue()
  const device = {
    id: 'ios:watched',
    name: 'Simulator',
    platform: 'ios' as const,
    state: 'booted' as const,
    runtime: 'iOS',
  }
  const previews = new SimulatorPreviews({
    devices: async () => ({ devices: [device] }),
    driver: async () => ({
      input: async () => {},
      release: async () => {},
      close,
      start: () => () => {},
    }),
  })
  try {
    const opened = await previews.open('task', device.id)
    const detach = await previews.attach(opened.id, () => {})
    expect((await previews.open('task', device.id)).id).toBe(opened.id)
    await vi.advanceTimersByTimeAsync(60000)
    expect(close).not.toHaveBeenCalled()
    detach()
    await vi.advanceTimersByTimeAsync(30000)
    expect(close).toHaveBeenCalledOnce()
  } finally {
    await previews.dispose()
    vi.useRealTimers()
  }
})
