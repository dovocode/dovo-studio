import { androidTool } from './android-tool.js'
import { appleDeviceCommand } from './apple-device-command.js'
import { deviceApps, launchDeviceApp, manageDeviceApp } from './device-app-actions.js'
import { deviceReadiness } from './device-readiness.js'
import { deviceUi } from './device-ui.js'
import { deviceControls } from './device-controls.js'
import {
  DEVICE_UTILITY_ACTIONS,
  enrichAndroidDeviceMetadata,
  parseIosRuntimeOsVersion,
  runDeviceUtilityAction,
} from './device-utilities.js'
import { mutableStruct, mutableArray } from '@dovo/protocol'
import { decode } from '@dovo/protocol'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { promisify } from 'node:util'
import { hostname, tmpdir } from 'node:os'
import { join, resolve, delimiter, isAbsolute } from 'node:path'
import { constants } from 'node:fs'
import { emulatorEndpoint } from './simulator-native.js'
import { access, mkdtemp, readFile, rm } from 'node:fs/promises'
import { Schema } from 'effect'
import {
  defaultDeviceSupportedActions,
  deviceDeepLink,
  previewUrl,
  type PreviewDevice,
  type previewActionSchema,
  type previewResultSchema,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
const exec = promisify(execFile)
const run = async (file: string, args: string[], signal?: AbortSignal) =>
  (
    await (file === 'xcrun' && args[0] === 'devicectl' ? appleDeviceCommand : exec)(file, args, {
      signal,
      windowsHide: true,
      timeout: 30000,
      maxBuffer: 12 * 1024 * 1024,
    })
  ).stdout.trim()
const iosSchema = mutableStruct({
  devices: Schema.Record(
    Schema.String,
    Schema.mutableKey(
      mutableArray(
        mutableStruct({
          udid: Schema.String,
          name: Schema.String,
          state: Schema.String,
          isAvailable: Schema.Boolean,
        }),
      ),
    ),
  ),
})
export function parseIosDevices(raw: string): PreviewDevice[] {
  return Object.entries(decode(iosSchema, JSON.parse(raw)).devices)
    .filter(([runtime]) => runtime.includes('iOS'))
    .flatMap(([runtime, devices]) =>
      devices
        .filter((d) => d.isAvailable)
        .map((d) => {
          const state =
            d.state === 'Booted'
              ? ('booted' as const)
              : d.state === 'Shutdown'
                ? ('stopped' as const)
                : ('starting' as const)
          const osVersion = parseIosRuntimeOsVersion(runtime)
          return {
            id: `ios:${d.udid}`,
            name: d.name,
            platform: 'ios' as const,
            state,
            readinessState: state === 'booted' ? ('ready' as const) : ('unavailable' as const),
            ...(osVersion ? { osVersion } : {}),
            runtime,
          }
        }),
    )
}
const physicalIosSchema = mutableStruct({
  result: mutableStruct({
    devices: mutableArray(
      mutableStruct({
        identifier: Schema.String,
        hardwareProperties: Schema.optional(
          mutableStruct({
            reality: Schema.optional(Schema.String),
            platform: Schema.String,
            udid: Schema.String,
          }),
        ),
        deviceProperties: Schema.optional(
          mutableStruct({
            name: Schema.String,
            osVersionNumber: Schema.optional(Schema.String),
          }),
        ),
        connectionProperties: Schema.optional(
          mutableStruct({
            tunnelState: Schema.String,
            pairingState: Schema.optional(Schema.String),
          }),
        ),
        properties: Schema.optional(
          mutableStruct({
            hardware: mutableStruct({
              reality: Schema.optional(Schema.String),
              platform: Schema.String,
              udid: Schema.String,
            }),
            state: mutableStruct({
              name: Schema.String,
            }),
            connection: mutableStruct({
              state: Schema.String,
              pairingState: Schema.optional(Schema.String),
            }),
            software: Schema.optional(
              mutableStruct({
                osVersionNumber: Schema.optional(
                  mutableStruct({
                    stringValue: Schema.String,
                  }),
                ),
              }),
            ),
          }),
        ),
      }),
    ),
  }),
})
export function parsePhysicalIosDevices(raw: string): PreviewDevice[] {
  return decode(physicalIosSchema, JSON.parse(raw)).result.devices.flatMap((device) => {
    const hardware = device.properties?.hardware ?? device.hardwareProperties
    if (!hardware || hardware.platform !== 'iOS' || hardware.reality === 'simulated') return []
    // Recent CoreDevice omits reality for physical devices; require a hardware UDID.
    if (hardware.reality !== undefined && hardware.reality !== 'physical') return []
    if (
      hardware.reality === undefined &&
      !/^(?:[a-f0-9]{8}-[a-f0-9]{16}|[a-f0-9]{40})$/i.test(hardware.udid)
    )
      return []
    const state =
      device.properties?.connection.state ??
      device.connectionProperties?.tunnelState ??
      'disconnected'
    const paired =
      device.properties?.connection.pairingState ?? device.connectionProperties?.pairingState
    const connection = state === 'disconnected' && paired === 'paired' ? 'paired' : state
    const osNumber =
      device.properties?.software?.osVersionNumber?.stringValue ??
      device.deviceProperties?.osVersionNumber
    const booted = connection === 'connected' || connection === 'available'
    return [
      {
        id: `physical-ios:${hardware.udid}`,
        kind: 'physical' as const,
        liveSupported: true,
        name: device.properties?.state.name ?? device.deviceProperties?.name ?? 'iPhone',
        platform: 'ios' as const,
        state: booted ? ('booted' as const) : ('stopped' as const),
        readinessState: booted ? ('ready' as const) : ('unavailable' as const),
        ...(osNumber ? { osVersion: `iOS ${osNumber}` } : {}),
        connection,
        runtime: hardware.udid,
      },
    ]
  })
}
export function parsePhysicalAndroidDevices(raw: string): PreviewDevice[] {
  return raw.split('\n').flatMap((line) => {
    const match = line.match(/^(\S+)\s+(device|offline|unauthorized)(?:\s+(.*))?$/)
    if (!match || match[1].startsWith('emulator-')) return []
    return [
      {
        id: `physical-android:${match[1]}`,
        kind: 'physical' as const,
        liveSupported: true,
        name: match[3]?.match(/model:(\S+)/)?.[1].replaceAll('_', ' ') ?? match[1],
        platform: 'android' as const,
        state: match[2] === 'device' ? ('booted' as const) : ('stopped' as const),
        readinessState:
          match[2] === 'device'
            ? ('ready' as const)
            : match[2] === 'unauthorized'
              ? ('trust_required' as const)
              : ('unavailable' as const),
        connection: match[2] === 'device' ? 'connected' : match[2],
        runtime: match[1],
      },
    ]
  })
}
async function executableAvailable(name: string) {
  const paths =
    isAbsolute(name) || name.includes('/')
      ? [name]
      : (process.env.PATH ?? '')
          .split(delimiter)
          .filter(Boolean)
          .map((directory) => join(directory, name))
  for (const path of paths) {
    try {
      await access(path, constants.X_OK)
      return true
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        ['ENOENT', 'EACCES', 'ENOTDIR'].includes(String(error.code))
      ))
        throw error
    }
  }
  return false
}
const launching = new Map<string, ChildProcess>()
const launchErrors = new Map<string, string>()
async function discoverIosSimulators() {
  const devices: PreviewDevice[] = [],
    diagnostics: string[] = []
  try {
    devices.push(
      ...parseIosDevices(await run('xcrun', ['simctl', 'list', 'devices', 'available', '--json'])),
    )
  } catch (error) {
    diagnostics.push(
      `iOS simulator discovery failed: ${discoveryError(error)}. Check Xcode's selected developer directory and Simulator runtime on this host.`,
    )
  }
  if (
    devices.some((device) => device.platform === 'ios') &&
    !(await executableAvailable(process.env.DOVO_IDB_COMPANION || 'idb_companion'))
  ) {
    for (const device of devices)
      if (device.platform === 'ios' && device.kind !== 'physical') device.liveSupported = false
    diagnostics.push(
      'iOS simulator live previews: idb_companion is missing on this host. Start, screenshots and app installation remain available; physical iPhones do not use idb. Device Hub can use live previews on another authorized host.',
    )
  }
  return { devices, diagnostics }
}
async function discoverPhysicalIos() {
  const devices: PreviewDevice[] = [],
    diagnostics: string[] = []
  const directory = await mkdtemp(join(tmpdir(), 'dovo-devices-'))
  try {
    const output = join(directory, 'devices.json')
    await run('xcrun', ['devicectl', 'list', 'devices', '--json-output', output])
    devices.push(...parsePhysicalIosDevices(await readFile(output, 'utf8')))
    if (
      devices.some((device) => device.platform === 'ios' && device.kind === 'physical') &&
      !(await executableAvailable(process.env.DOVO_FFMPEG || 'ffmpeg'))
    ) {
      for (const device of devices)
        if (device.platform === 'ios' && device.kind === 'physical') device.liveSupported = false
      diagnostics.push(
        'Physical iPhone live previews: install FFmpeg on this Mac or set DOVO_FFMPEG. App installation and launch remain available.',
      )
    }
    if (
      devices.some((device) => device.platform === 'ios' && device.kind === 'physical') &&
      !process.env.DOVO_IOS_DEVICE_HELPER &&
      !(await executableAvailable('cargo'))
    ) {
      diagnostics.push(
        'Physical iPhone control needs Rust/Cargo for the first native helper build; an existing cached helper does not need Cargo. Install Rust or configure DOVO_IOS_DEVICE_HELPER if setup is incomplete.',
      )
    }
  } catch (error) {
    diagnostics.push(
      `Physical iPhone discovery failed: ${discoveryError(error)}. Check this Mac's Xcode environment and the iPhone's connection, trust and Developer Mode.`,
    )
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    })
  }
  return { devices, diagnostics }
}
function discoveryError(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).slice(0, 2000)
}
async function discoverAppleDevices(deviceId?: string) {
  try {
    // Apple's simctl/devicectl wrappers run first-launch setup when components are
    // outdated. In a desktop session this can wait for authorization indefinitely.
    await appleDeviceCommand('xcodebuild', ['-checkFirstLaunchStatus'], {
      timeout: 5000,
      maxBuffer: 64 * 1024,
      windowsHide: true,
    })
  } catch (error) {
    const incomplete = error instanceof Error && 'code' in error && error.code === 69
    return {
      devices: [] as PreviewDevice[],
      diagnostics: [
        incomplete
          ? 'Xcode first-launch setup is incomplete on this Mac. Open Xcode and finish installing its required components, then retry Device Hub. Device discovery was skipped to avoid waiting for an authorization dialog.'
          : `Xcode readiness check failed: ${discoveryError(error)}`,
      ],
    }
  }
  const results = await Promise.all([
    !deviceId || deviceId.startsWith('ios:') ? discoverIosSimulators() : undefined,
    !deviceId || deviceId.startsWith('physical-ios:') ? discoverPhysicalIos() : undefined,
  ])
  return {
    devices: results.flatMap((result) => result?.devices ?? []),
    diagnostics: results.flatMap((result) => result?.diagnostics ?? []),
  }
}
async function discoverPhysicalAndroid() {
  const devices: PreviewDevice[] = [],
    diagnostics: string[] = []
  try {
    if (!(await executableAvailable(await androidTool('adb')))) {
      diagnostics.push(
        'Android: adb is missing on this host. Device Hub can still use Android devices on an authorized remote host; local adb is not required for those devices.',
      )
      return { devices, diagnostics }
    }
    devices.push(
      ...parsePhysicalAndroidDevices(await run(await androidTool('adb'), ['devices', '-l'])),
    )
  } catch {
    diagnostics.push('Physical Android devices: install Platform Tools and enable USB debugging.')
  }
  return { devices, diagnostics }
}
async function discoverAndroidEmulators() {
  const devices: PreviewDevice[] = [],
    diagnostics: string[] = []
  try {
    const emulator = await androidTool('emulator'),
      adb = await androidTool('adb')
    if (!(await executableAvailable(adb)) || !(await executableAvailable(emulator))) {
      diagnostics.push(
        'Android emulators: adb or emulator is missing on this host. Use a device on an authorized Device Hub host, or configure this host’s Android SDK.',
      )
      return { devices, diagnostics }
    }
    const [avds, attached] = await Promise.all([
      run(emulator, ['-list-avds']),
      run(adb, ['devices']),
    ])
    const names = avds
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    const serials = attached
      .split('\n')
      .flatMap((line) => line.match(/^(emulator-\d+)\s+device$/)?.[1] ?? [])
    const running = new Map<string, { serial: string; ready: boolean }>()
    await Promise.all(
      serials.map(async (serial) => {
        const [name, ready] = await Promise.all([
          run(adb, ['-s', serial, 'emu', 'avd', 'name']).then((value) =>
            value.split('\n')[0]?.trim(),
          ),
          // A Booted emulator must have completed Android startup.
          run(adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'])
            .then((value) => value.trim() === '1')
            .catch(() => false),
        ])
        if (name) running.set(name, { serial, ready })
      }),
    )
    for (const name of names) {
      const emulator = running.get(name)
      const state = emulator?.ready
        ? ('booted' as const)
        : emulator || launching.has(name)
          ? ('starting' as const)
          : ('stopped' as const)
      devices.push({
        id: `android:${name}`,
        name,
        platform: 'android',
        state,
        readinessState: state === 'booted' ? 'ready' : 'unavailable',
        runtime: emulator?.serial ?? 'Android emulator',
      })
    }
  } catch {
    diagnostics.push(
      'Android: install SDK Platform Tools and Emulator, then create an AVD in Android Studio. Set ANDROID_HOME if needed.',
    )
  }
  return { devices, diagnostics }
}
/** Opening a selected device only discovers its own device type; listings discover all in parallel. */
export async function previewDevices(deviceId?: string) {
  const requested = (prefix: string) => !deviceId || deviceId.startsWith(prefix)
  const mac = process.platform === 'darwin'
  const results = await Promise.all([
    mac && (requested('ios:') || requested('physical-ios:'))
      ? discoverAppleDevices(deviceId)
      : undefined,
    requested('physical-android:') ? discoverPhysicalAndroid() : undefined,
    requested('android:') ? discoverAndroidEmulators() : undefined,
  ])
  const devices = results.flatMap((result) => result?.devices ?? [])
  const diagnostics = results.flatMap((result) => result?.diagnostics ?? [])
  if (!mac && (requested('ios:') || requested('physical-ios:')))
    diagnostics.unshift(
      'This host cannot build or run iOS apps. Use a macOS Device Hub host with Xcode; local Xcode, adb or idb is not required to control its devices.',
    )
  const endpointDiagnostics = await Promise.all(
    devices
      .filter(
        (device) =>
          device.platform === 'android' && device.kind !== 'physical' && device.state === 'booted',
      )
      .map(async (device) => {
        try {
          await emulatorEndpoint(device)
          return []
        } catch (error) {
          device.liveSupported = false
          return [
            `${device.name}: ${error instanceof HttpError ? error.message : 'Live preview control endpoint could not be checked.'}`,
          ]
        }
      }),
  )
  diagnostics.push(...endpointDiagnostics.flat())
  await enrichAndroidDeviceMetadata(devices)
  const priority = {
    booted: 0,
    starting: 1,
    stopped: 2,
  }
  devices.sort(
    (a, b) =>
      Number(b.kind === 'physical') - Number(a.kind === 'physical') ||
      priority[a.state] - priority[b.state] ||
      a.name.localeCompare(b.name),
  )
  diagnostics.push(...launchErrors.values())
  for (const device of devices) {
    if (!device.supportedActions?.length) {
      device.supportedActions = defaultDeviceSupportedActions(device)
    }
  }
  return {
    host: hostname(),
    devices,
    diagnostics,
  }
}
const pending = new Set<string>()
export async function previewDeviceAction(
  input: Schema.Schema.Type<typeof previewActionSchema>,
  signal?: AbortSignal,
  authorize?: () => void,
): Promise<typeof previewResultSchema.Type> {
  const assertCurrent = () => {
    authorize?.()
    signal?.throwIfAborted()
  }
  const command = (file: string, args: string[]) => {
    assertCurrent()
    return run(file, args, signal)
  }
  assertCurrent()
  if (pending.has(input.id))
    throw new HttpError(409, 'This device already has an operation in progress.')
  pending.add(input.id)
  try {
    const discovered = await previewDevices(input.id)
    const device = discovered.devices.find((d) => d.id === input.id)
    assertCurrent()
    if (!device) {
      const available = discovered.devices
        .slice(0, 8)
        .map((d) => `${d.id} (${d.name}, ${d.state})`)
        .join('; ')
      throw new HttpError(
        404,
        `Device is no longer available. Refresh the device list.${available ? ` Available: ${available}` : ''}`,
      )
    }
    if (input.action === 'readiness')
      return { ok: true as const, readiness: await deviceReadiness(device, signal, assertCurrent) }
    if (DEVICE_UTILITY_ACTIONS.has(input.action))
      return runDeviceUtilityAction(device, input, signal, assertCurrent)
    if (input.action === 'capabilities') {
      const nativeUi = device.kind !== 'physical' && (await executableAvailable('maestro'))
      assertCurrent()
      const result = deviceControls(device)
      return {
        ok: true as const,
        ...result,
        controls: [
          ...result.controls,
          'readiness',
          ...(nativeUi ? ['ui_snapshot', 'ui_tap', 'ui_wait'] : []),
        ],
      }
    }
    if (input.action === 'ui_snapshot' || input.action === 'ui_tap' || input.action === 'ui_wait') {
      if (!(await executableAvailable('maestro')))
        throw new HttpError(
          409,
          'Maestro is required on the owning device host for native UI inspection.',
        )
      return deviceUi(device, input, assertCurrent, signal)
    }
    if (input.action === 'stop' || input.action === 'uninstall') {
      if (!input.bundleId) throw new HttpError(400, 'Select an app by bundleId.')
      return manageDeviceApp(device, input.bundleId, input.action, signal, assertCurrent)
    }
    if (input.action === 'deep-link') {
      if (device.state !== 'booted') throw new HttpError(409, 'Start or connect this device first.')
      const url = deviceDeepLink(input.url ?? '')
      if (device.platform === 'android') {
        const output = await command(await androidTool('adb'), [
          '-s',
          device.runtime,
          'shell',
          'am',
          'start',
          '-a',
          'android.intent.action.VIEW',
          '-d',
          `'${url.replaceAll("'", "'\\''")}'`,
          ...(input.bundleId ? ['-p', input.bundleId] : []),
        ])
        if (/^(?:Error:|Exception)/m.test(output))
          throw new HttpError(409, `Android could not open this deep link: ${output}`)
      } else if (device.kind !== 'physical')
        await command('xcrun', ['simctl', 'openurl', device.id.slice(4), url])
      else {
        if (!input.bundleId)
          throw new HttpError(400, 'Deep links on physical iOS require the destination bundleId.')
        try {
          await command('xcrun', [
            'devicectl',
            'device',
            'process',
            'launch',
            '--device',
            device.runtime,
            '--timeout',
            '30',
            '--payload-url',
            url,
            input.bundleId,
          ])
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error)
          if (/0xFB0|locked|passcode/i.test(msg))
            throw new HttpError(409, `Device appears locked. Unlock the iPhone and retry. (${msg})`)
          throw error
        }
      }
      return { ok: true as const }
    }
    if (['devicehub', 'accessibility', 'screen-recording'].includes(input.action)) {
      if (process.platform !== 'darwin' || device.platform !== 'ios')
        throw new HttpError(409, 'Device Hub requires Xcode 27 on a Mac.')
      if (input.action === 'devicehub') {
        const tool = await command('xcrun', ['--find', 'devicectl'])
        await command('open', ['-a', resolve(tool, '../../../../Applications/DeviceHub.app')])
      } else
        await command('open', [
          input.action === 'accessibility'
            ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
            : 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
        ])
      return {
        ok: true as const,
      }
    }
    if (device.kind === 'physical' && input.action === 'boot') {
      if (device.state === 'booted') return { ok: true as const }
      throw new HttpError(
        409,
        'Physical device is disconnected. Reconnect it via USB or Wi-Fi; start and stop are only available for simulators.',
      )
    }
    if (device.kind === 'physical' && input.action === 'shutdown')
      throw new HttpError(409, 'Start and stop are only available for simulators.')
    if (
      ['apps', 'launch', 'relaunch'].includes(input.action) &&
      !(device.kind === 'physical' && device.platform === 'ios')
    ) {
      if (input.action === 'apps')
        return { ok: true as const, apps: await deviceApps(device, signal, assertCurrent) }
      if (!input.bundleId) throw new HttpError(400, 'Select an app to launch.')
      return launchDeviceApp(
        device,
        input.bundleId,
        input.action === 'relaunch',
        signal,
        assertCurrent,
      )
    }
    if (device.kind === 'physical' && device.platform === 'ios') {
      const native = ['devicectl', 'device']
      const target = ['--device', device.runtime, '--timeout', '30']
      if (input.action === 'apps') {
        const output = await command('xcrun', [
          ...native,
          'info',
          'apps',
          ...target,
          '--quiet',
          '--json-output',
          '-',
        ])
        const result = decode(
          mutableStruct({
            result: mutableStruct({
              apps: mutableArray(
                mutableStruct({
                  name: Schema.String,
                  bundleIdentifier: Schema.String,
                }),
              ),
            }),
          }),
          JSON.parse(output),
        )
        return {
          ok: true as const,
          apps: result.result.apps
            .map((app) => ({
              name: app.name,
              bundleId: app.bundleIdentifier,
            }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        }
      }
      if (['launch', 'relaunch', 'open'].includes(input.action)) {
        if (input.action !== 'open' && !input.bundleId)
          throw new HttpError(400, 'Select an app to launch.')
        try {
          await command('xcrun', [
            ...native,
            'process',
            'launch',
            ...target,
            ...(input.action === 'relaunch' ? ['--terminate-existing'] : []),
            ...(input.action === 'open' ? ['--payload-url', previewUrl(input.url ?? '')] : []),
            input.action === 'open' ? 'com.apple.mobilesafari' : input.bundleId!,
          ])
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error)
          if (/0xFB0|locked|passcode/i.test(msg))
            throw new HttpError(409, `Device appears locked. Unlock the iPhone and retry. (${msg})`)
          throw error
        }
        return {
          ok: true as const,
        }
      }
      if (input.action !== 'screenshot')
        throw new HttpError(409, 'Open this phone with Device Hub to interact with it.')
      const directory = await mkdtemp(join(tmpdir(), 'dovo-phone-'))
      try {
        const file = join(directory, 'screen.png')
        await command('xcrun', [
          'devicectl',
          'device',
          'capture',
          'screenshot',
          '--device',
          device.runtime,
          '--destination',
          file,
        ])
        return {
          ok: true as const,
          image: `data:image/png;base64,${(await readFile(file)).toString('base64')}`,
        }
      } finally {
        await rm(directory, {
          recursive: true,
          force: true,
        })
      }
    }
    const id = input.id.slice(input.id.indexOf(':') + 1)
    if (input.action === 'boot' && device.state !== 'stopped')
      return {
        ok: true as const,
      }
    if (input.action !== 'boot' && device.state !== 'booted')
      throw new HttpError(409, 'Start the device and wait until it is ready.')
    if (device.platform === 'ios') {
      if (input.action === 'boot') await command('xcrun', ['simctl', 'boot', id])
      if (input.action === 'shutdown') await command('xcrun', ['simctl', 'shutdown', id])
      if (input.action === 'open')
        await command('xcrun', ['simctl', 'openurl', id, previewUrl(input.url ?? '')])
      if (input.action === 'screenshot') {
        const dir = await mkdtemp(join(tmpdir(), 'dovo-preview-'))
        try {
          const file = join(dir, 'screen.png')
          await command('xcrun', ['simctl', 'io', id, 'screenshot', file])
          return {
            ok: true as const,
            image: `data:image/png;base64,${(await readFile(file)).toString('base64')}`,
          }
        } finally {
          await rm(dir, {
            recursive: true,
            force: true,
          })
        }
      }
    } else {
      const adb = await androidTool('adb')
      if (input.action === 'boot') {
        const emulator = await androidTool('emulator')
        assertCurrent()
        await new Promise<void>((resolve, reject) => {
          // Headless like `simctl boot`: the preview streams into Dovo, so no Mac window or
          // audio. Quick Boot snapshots still apply. Without a window the emulator falls back to
          // software rendering; on a Mac the host GPU keeps previews smooth.
          const child = spawn(
            emulator,
            [
              '-avd',
              id,
              '-grpc-use-token',
              '-no-window',
              '-no-audio',
              '-no-boot-anim',
              ...(process.platform === 'darwin' ? ['-gpu', 'host'] : []),
            ],
            {
              detached: true,
              windowsHide: true,
              stdio: 'ignore',
            },
          )
          launchErrors.delete(id)
          launching.set(id, child)
          child.once('exit', (code) => {
            launching.delete(id)
            if (code)
              launchErrors.set(
                id,
                `${device.name}: emulator exited with code ${code}. Start it in Android Studio to inspect its diagnostics.`,
              )
          })
          child.once('error', (error) => {
            launching.delete(id)
            reject(error)
          })
          child.once('spawn', () => {
            child.unref()
            resolve()
          })
        })
      }
      if (input.action === 'shutdown') await command(adb, ['-s', device.runtime, 'emu', 'kill'])
      if (input.action === 'open') {
        const url = new URL(previewUrl(input.url ?? ''))
        if (
          device.kind !== 'physical' &&
          ['localhost', '127.0.0.1', '0.0.0.0', '[::1]'].includes(url.hostname)
        )
          url.hostname = '10.0.2.2'
        // adb shell joins arguments into a remote shell command. Quote the URL there too.
        await command(adb, [
          '-s',
          device.runtime,
          'shell',
          'am',
          'start',
          '-a',
          'android.intent.action.VIEW',
          '-d',
          `'${url.href.replaceAll("'", "'\\''")}'`,
        ])
      }
      if (input.action === 'screenshot') {
        assertCurrent()
        const { stdout } = await exec(adb, ['-s', device.runtime, 'exec-out', 'screencap', '-p'], {
          windowsHide: true,
          signal,
          encoding: 'buffer',
          timeout: 30000,
          maxBuffer: 12 * 1024 * 1024,
        })
        return {
          ok: true as const,
          image: `data:image/png;base64,${stdout.toString('base64')}`,
        }
      }
    }
    return {
      ok: true as const,
    }
  } finally {
    pending.delete(input.id)
  }
}
