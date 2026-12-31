import { expect, it } from 'vite-plus/test'
import { parseIosDevices, parsePhysicalIosDevices, parsePhysicalAndroidDevices } from './devices'
import {
  parseAndroidBattery,
  parseIosRuntimeOsVersion,
  runDeviceUtilityAction,
} from './device-utilities'
it('only offers available simulators and preserves transition state', () => {
  const devices = parseIosDevices(
    JSON.stringify({
      devices: {
        'iOS 26': [
          { udid: 'one', name: 'Phone', state: 'Booted', isAvailable: true },
          { udid: 'two', name: 'Old', state: 'Shutdown', isAvailable: false },
          { udid: 'three', name: 'Tablet', state: 'Booting', isAvailable: true },
        ],
      },
    }),
  )
  expect(devices.map((d) => [d.id, d.state])).toEqual([
    ['ios:one', 'booted'],
    ['ios:three', 'starting'],
  ])
})
it('rejects malformed tool output instead of offering invalid device identifiers', () => {
  expect(() => parseIosDevices('{"devices":{"iOS":[{"name":"Phone"}]}}')).toThrow(/udid/)
})
it('discovers physical iPhones from modern and legacy Xcode output without duplicating simulators', () => {
  const modern = {
    identifier: 'phone',
    properties: {
      hardware: { reality: 'physical', platform: 'iOS', udid: 'usb-phone' },
      state: { name: 'My iPhone' },
      connection: { state: 'connected' },
    },
  }
  const legacy = {
    identifier: 'tablet',
    hardwareProperties: { reality: 'physical', platform: 'iOS', udid: 'usb-tablet' },
    deviceProperties: { name: 'iPad' },
    connectionProperties: { tunnelState: 'disconnected' },
  }
  const simulator = {
    ...modern,
    properties: {
      ...modern.properties,
      hardware: { ...modern.properties.hardware, reality: 'simulated' },
    },
  }
  expect(
    parsePhysicalIosDevices(JSON.stringify({ result: { devices: [modern, legacy, simulator] } })),
  ).toMatchObject([
    { id: 'physical-ios:usb-phone', kind: 'physical', connection: 'connected', state: 'booted' },
    {
      id: 'physical-ios:usb-tablet',
      kind: 'physical',
      connection: 'disconnected',
      state: 'stopped',
    },
  ])
})
it('treats CoreDevice available tunnel state as ready for physical iOS devices', () => {
  const available = {
    identifier: 'phone-idle',
    hardwareProperties: { reality: 'physical', platform: 'iOS', udid: 'usb-available' },
    deviceProperties: { name: 'Idle iPhone' },
    connectionProperties: { tunnelState: 'available', pairingState: 'paired' },
  }
  expect(
    parsePhysicalIosDevices(JSON.stringify({ result: { devices: [available] } })),
  ).toMatchObject([
    {
      id: 'physical-ios:usb-available',
      kind: 'physical',
      connection: 'available',
      state: 'booted',
    },
  ])
})
it('includes Android authorization problems without presenting phones as emulators', () => {
  expect(
    parsePhysicalAndroidDevices(
      'List of devices attached\nemulator-5554 device model:emulator\nusb-one device product:test model:Pixel_9 device:test\nusb-two unauthorized\nusb-three offline\n',
    ),
  ).toMatchObject([
    { id: 'physical-android:usb-one', name: 'Pixel 9', state: 'booted', liveSupported: true },
    { id: 'physical-android:usb-two', connection: 'unauthorized', state: 'stopped' },
    { id: 'physical-android:usb-three', connection: 'offline', state: 'stopped' },
  ])
})

it('accepts physical CoreDevice entries without reality while excluding simulators', () => {
  expect(
    parsePhysicalIosDevices(
      JSON.stringify({
        result: {
          devices: [
            {
              identifier: 'phone',
              hardwareProperties: { platform: 'iOS', udid: '00008140-001248612E44801C' },
              deviceProperties: { name: 'iPhone' },
            },
            {
              identifier: 'sim',
              hardwareProperties: { platform: 'iOS', udid: 'sim', reality: 'simulated' },
            },
            {
              identifier: 'unknown-reality',
              hardwareProperties: { platform: 'iOS', udid: 'BBAEC153-BE35-4E35-94DA-977683EFA659' },
            },
          ],
        },
      }),
    ),
  ).toMatchObject([{ id: 'physical-ios:00008140-001248612E44801C', name: 'iPhone' }])
})

it('parses iOS runtime versions, Android battery status, and simulator/physical readiness metadata', () => {
  expect(parseIosRuntimeOsVersion('com.apple.CoreSimulator.SimRuntime.iOS-18-2')).toBe('iOS 18.2')
  expect(parseIosRuntimeOsVersion('iOS 26.1')).toBe('iOS 26.1')
  expect(parseIosRuntimeOsVersion('watchOS-11-0')).toBeUndefined()

  expect(parseAndroidBattery('Current Battery Service state:\n  level: 84\n  status: 2\n')).toEqual(
    {
      batteryLevel: 84,
      batteryState: 'charging',
    },
  )
  expect(parseAndroidBattery('  level: 100\n  status: 5\n')).toEqual({
    batteryLevel: 100,
    batteryState: 'full',
  })
  expect(parseAndroidBattery('  level: 42\n  status: 3\n')).toEqual({
    batteryLevel: 42,
    batteryState: 'discharging',
  })

  const sims = parseIosDevices(
    JSON.stringify({
      devices: {
        'com.apple.CoreSimulator.SimRuntime.iOS-18-4': [
          { udid: 'sim-1', name: 'iPhone 16', state: 'Booted', isAvailable: true },
        ],
      },
    }),
  )
  expect(sims[0]).toMatchObject({
    id: 'ios:sim-1',
    osVersion: 'iOS 18.4',
    readinessState: 'ready',
  })

  const phones = parsePhysicalIosDevices(
    JSON.stringify({
      result: {
        devices: [
          {
            identifier: 'phone-1',
            hardwareProperties: { reality: 'physical', platform: 'iOS', udid: 'udid-1' },
            deviceProperties: { name: 'My iPhone', osVersionNumber: '18.4' },
            connectionProperties: { tunnelState: 'connected', pairingState: 'paired' },
          },
        ],
      },
    }),
  )
  expect(phones[0]).toMatchObject({
    id: 'physical-ios:udid-1',
    osVersion: 'iOS 18.4',
    readinessState: 'ready',
  })
})

it('validates utility action parameters and enforces platform guards cleanly', async () => {
  const physicalIos = {
    id: 'physical-ios:udid-1',
    name: 'My iPhone',
    platform: 'ios' as const,
    kind: 'physical' as const,
    runtime: 'udid-1',
    state: 'booted' as const,
  }
  const sim = {
    id: 'ios:sim-1',
    name: 'iPhone 16',
    platform: 'ios' as const,
    kind: 'simulator' as const,
    runtime: 'iOS 18.4',
    state: 'booted' as const,
  }
  await expect(
    runDeviceUtilityAction(physicalIos, { taskId: 't', id: physicalIos.id, action: 'logs' }),
  ).resolves.toMatchObject({
    ok: true,
    logs: [],
    message: expect.stringContaining('Xcode Console'),
  })
  await expect(
    runDeviceUtilityAction(physicalIos, { taskId: 't', id: physicalIos.id, action: 'erase' }),
  ).rejects.toThrow(/iOS Simulators/)
  await expect(
    runDeviceUtilityAction(sim, { taskId: 't', id: sim.id, action: 'location_set' }),
  ).rejects.toThrow(/latitude and longitude/)
  await expect(
    runDeviceUtilityAction(sim, { taskId: 't', id: sim.id, action: 'permissions' }),
  ).rejects.toThrow(/bundleId and permissionMode/)
})
