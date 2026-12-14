import { afterEach, expect, it, vi } from 'vite-plus/test'
import type { ExecFileOptions } from 'node:child_process'
import * as files from 'node:fs/promises'
import { basename } from 'node:path'
import { previewDevices, previewDeviceAction } from './devices'
import * as native from './simulator-native'

const command = vi.hoisted(() =>
  vi.fn<
    (
      file: string,
      args: string[],
      options: ExecFileOptions,
    ) => Promise<{ stdout: string; stderr: string }>
  >(),
)
vi.mock('./apple-device-command', () => ({ appleDeviceCommand: command }))
vi.mock('node:child_process', async (original) => {
  const child = await original<typeof import('node:child_process')>()
  const { promisify } = await import('node:util')
  return { ...child, execFile: Object.assign(vi.fn(), { [promisify.custom]: command }) }
})
vi.mock('node:fs/promises', async (original) => {
  const files = await original<typeof import('node:fs/promises')>()
  return { ...files, access: vi.fn<typeof files.access>().mockResolvedValue(undefined) }
})
afterEach(() => {
  vi.restoreAllMocks()
  command.mockReset()
  vi.mocked(files.access).mockResolvedValue(undefined)
})
const physical = {
  result: {
    devices: [
      {
        identifier: 'phone',
        hardwareProperties: { reality: 'physical', platform: 'iOS', udid: 'phone' },
        deviceProperties: { name: 'Phone' },
        connectionProperties: { tunnelState: 'connected' },
      },
    ],
  },
}
async function respond(file: string, args: string[]) {
  let stdout = ''
  if (file === 'xcrun' && args[0] === 'devicectl') {
    await files.writeFile(args[args.indexOf('--json-output') + 1], JSON.stringify(physical))
  } else if (file === 'xcrun') {
    stdout = JSON.stringify({
      devices: { iOS: [{ udid: 'sim', name: 'Simulator', state: 'Booted', isAvailable: true }] },
    })
  } else if (basename(file) === 'emulator') {
    stdout = 'QA\nOther'
  } else if (args[0] === 'devices') {
    stdout =
      'List of devices attached\nemulator-5554 device\nemulator-5556 device\nusb device model:Pixel'
  } else if (args.includes('getprop')) {
    stdout = args[1] === 'emulator-5554' ? '1' : '0'
  } else if (args.includes('emu')) {
    stdout = args[1] === 'emulator-5554' ? 'QA\nOK' : 'Other\nOK'
  }
  return { stdout, stderr: '' }
}
function setup() {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  vi.spyOn(native, 'emulatorEndpoint').mockResolvedValue({
    address: '127.0.0.1:4321',
    token: 'fixture',
  })
}

it('starts independent discovery sources together and preserves device readiness and ordering', async () => {
  setup()
  let release = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  command.mockImplementation(async (file, args) => {
    await gate
    return respond(file, args)
  })
  const pending = previewDevices()
  try {
    // Android discovery proceeds alongside the shared Apple readiness check.
    await vi.waitFor(() => expect(command).toHaveBeenCalledTimes(4))
    release()
    const result = await pending
    expect(result.diagnostics).toEqual([])
    expect(result.devices.map(({ id, state }) => [id, state])).toEqual([
      ['physical-ios:phone', 'booted'],
      ['physical-android:usb', 'booted'],
      ['android:QA', 'booted'],
      ['ios:sim', 'booted'],
      ['android:Other', 'starting'],
    ])
    expect(native.emulatorEndpoint).toHaveBeenCalledTimes(1)
  } finally {
    release()
    await pending
  }
})

it('opening an iPhone skips simulator, Android and emulator discovery', async () => {
  setup()
  command.mockImplementation(respond)
  const result = await previewDevices('physical-ios:phone')
  expect(result.devices).toMatchObject([
    { id: 'physical-ios:phone', state: 'booted', liveSupported: true },
  ])
  expect(result.diagnostics).toEqual([])
  expect(command).toHaveBeenCalledTimes(2)
  expect(command.mock.calls[1].slice(0, 2)).toEqual([
    'xcrun',
    ['devicectl', 'list', 'devices', '--json-output', expect.any(String)],
  ])
  expect(native.emulatorEndpoint).not.toHaveBeenCalled()
})

it('keeps usable sources when an independent discovery command fails', async () => {
  setup()
  command.mockImplementation(async (file, args) => {
    if (file === 'xcrun' && args[0] === 'simctl') throw new Error('Xcode runtime missing')
    return respond(file, args)
  })
  const result = await previewDevices()
  expect(result.devices).toHaveLength(4)
  expect(result.diagnostics).toEqual([
    "iOS simulator discovery failed: Xcode runtime missing. Check Xcode's selected developer directory and Simulator runtime on this host.",
  ])
})

it('lists physical Android phones on a host with adb and no emulator', async () => {
  setup()
  command.mockImplementation(respond)
  vi.mocked(files.access).mockImplementation(async (path) => {
    if (basename(String(path)) === 'emulator')
      throw Object.assign(new Error('missing'), { code: 'ENOENT' })
  })
  const result = await previewDevices()
  expect(result.devices.filter((device) => device.platform === 'android')).toMatchObject([
    { id: 'physical-android:usb', kind: 'physical', state: 'booted' },
  ])
  expect(command.mock.calls.some(([file]) => basename(file) === 'emulator')).toBe(false)
})

it('reports the actual iPhone command failure while preserving simulator discovery', async () => {
  setup()
  command.mockImplementation(async (file, args) => {
    if (file === 'xcrun' && args[0] === 'devicectl')
      throw new Error('Apple device command timed out in the logged-in session')
    return respond(file, args)
  })
  const result = await previewDevices()
  expect(result.devices.some((device) => device.id === 'ios:sim')).toBe(true)
  expect(result.diagnostics).toEqual([
    expect.stringContaining('Physical iPhone discovery failed: Apple device command timed out'),
  ])
})

it('distinguishes invalid device output from a missing Xcode installation', async () => {
  setup()
  command.mockImplementation(async (file, args) => {
    if (file === 'xcrun' && args[0] === 'devicectl') {
      await files.writeFile(args[args.indexOf('--json-output') + 1], 'not JSON')
      return { stdout: '', stderr: '' }
    }
    return respond(file, args)
  })
  const result = await previewDevices('physical-ios:phone')
  expect(result.devices).toEqual([])
  expect(result.diagnostics).toEqual([
    expect.stringMatching(/Physical iPhone discovery failed:.*JSON/),
  ])
})

it('keeps physical iPhones available without idb and explains the simulator-only limitation', async () => {
  setup()
  command.mockImplementation(respond)
  vi.mocked(files.access).mockImplementation(async (path) => {
    if (String(path).endsWith('/idb_companion'))
      throw Object.assign(new Error('missing'), { code: 'ENOENT' })
  })
  const result = await previewDevices()
  expect(result.devices.find((device) => device.id === 'physical-ios:phone')?.liveSupported).toBe(
    true,
  )
  expect(result.devices.find((device) => device.id === 'ios:sim')?.liveSupported).toBe(false)
  expect(result.diagnostics).toEqual([expect.stringContaining('physical iPhones do not use idb')])
})

it('reports missing local Android tools with remote Hub guidance while keeping Apple devices usable', async () => {
  setup()
  command.mockImplementation(respond)
  vi.mocked(files.access).mockImplementation(async (path) => {
    if (['adb', 'emulator'].includes(basename(String(path))))
      throw Object.assign(new Error('missing'), { code: 'ENOENT' })
  })
  const result = await previewDevices()
  expect(result.devices.map((device) => device.id)).toEqual(['physical-ios:phone', 'ios:sim'])
  expect(result.diagnostics).toContainEqual(expect.stringContaining('adb is missing on this host'))
  expect(result.diagnostics).toContainEqual(expect.stringContaining('authorized remote host'))
  expect(command.mock.calls.every(([file]) => file === 'xcrun' || file === 'xcodebuild')).toBe(true)
})

it('reports incomplete Xcode setup without starting wrappers that wait for authorization', async () => {
  setup()
  command.mockImplementation(async (file, args) => {
    if (file === 'xcodebuild') throw Object.assign(new Error('setup required'), { code: 69 })
    return respond(file, args)
  })
  const result = await previewDevices()
  expect(result.devices.some((device) => device.platform === 'android')).toBe(true)
  expect(command.mock.calls.some(([file]) => file === 'xcrun')).toBe(false)
  expect(result.diagnostics).toEqual([
    expect.stringContaining('Xcode first-launch setup is incomplete'),
  ])
})

it('opens native deep links with the correct platform transport and destination app', async () => {
  setup()
  command.mockImplementation(async (file, args) => {
    if (args.includes('openurl') || args.includes('start') || args.includes('launch'))
      return { stdout: '', stderr: '' }
    return respond(file, args)
  })
  const url = 'dovo://thread/123?runtime=http%3A%2F%2Fhost%3A8081'
  await previewDeviceAction({ taskId: 'task', id: 'ios:sim', action: 'deep-link', url })
  expect(command).toHaveBeenLastCalledWith(
    'xcrun',
    ['simctl', 'openurl', 'sim', url],
    expect.anything(),
  )
  await previewDeviceAction({
    taskId: 'task',
    id: 'physical-ios:phone',
    action: 'deep-link',
    url,
    bundleId: 'com.dovo.app',
  })
  expect(command).toHaveBeenLastCalledWith(
    'xcrun',
    [
      'devicectl',
      'device',
      'process',
      'launch',
      '--device',
      'phone',
      '--timeout',
      '30',
      '--payload-url',
      url,
      'com.dovo.app',
    ],
    expect.anything(),
  )
  await previewDeviceAction({
    taskId: 'task',
    id: 'physical-android:usb',
    action: 'deep-link',
    url,
    bundleId: 'com.dovo.app',
  })
  expect(command).toHaveBeenLastCalledWith(
    expect.any(String),
    [
      '-s',
      'usb',
      'shell',
      'am',
      'start',
      '-a',
      'android.intent.action.VIEW',
      '-d',
      "'" + url + "'",
      '-p',
      'com.dovo.app',
    ],
    expect.anything(),
  )
})

it('reports failed Android deep links and requires a target app on physical iOS', async () => {
  setup()
  command.mockImplementation(async (file, args) => {
    if (args.includes('start'))
      return { stdout: 'Error: Activity not started, unable to resolve Intent', stderr: '' }
    return respond(file, args)
  })
  await expect(
    previewDeviceAction({
      taskId: 'task',
      id: 'physical-android:usb',
      action: 'deep-link',
      url: 'missing://app',
    }),
  ).rejects.toThrow('could not open')
  await expect(
    previewDeviceAction({
      taskId: 'task',
      id: 'physical-ios:phone',
      action: 'deep-link',
      url: 'missing://app',
    }),
  ).rejects.toThrow('bundleId')
  expect(command.mock.calls.some(([, args]) => args.includes('launch'))).toBe(false)
})

it('scopes physical iOS actions to physical iOS discovery and passes --quiet for app listing', async () => {
  setup()
  command.mockImplementation(async (file, args) => {
    if (file === 'xcrun' && args[0] === 'devicectl' && args.includes('apps')) {
      return {
        stdout: JSON.stringify({
          result: { apps: [{ name: 'Dovo', bundleIdentifier: 'com.dovo.studio' }] },
        }),
        stderr: '',
      }
    }
    return respond(file, args)
  })
  const result = await previewDeviceAction({
    taskId: 'task',
    id: 'physical-ios:phone',
    action: 'apps',
  })
  expect(result).toEqual({
    ok: true,
    apps: [{ name: 'Dovo', bundleId: 'com.dovo.studio' }],
  })
  expect(command.mock.calls.some(([, args]) => args[0] === 'simctl')).toBe(false)
  expect(command.mock.calls.some(([file]) => basename(file) === 'adb')).toBe(false)
  expect(command).toHaveBeenLastCalledWith(
    'xcrun',
    [
      'devicectl',
      'device',
      'info',
      'apps',
      '--device',
      'phone',
      '--timeout',
      '30',
      '--quiet',
      '--json-output',
      '-',
    ],
    expect.anything(),
  )
})
