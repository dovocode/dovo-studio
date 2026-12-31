import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import type { Schema } from 'effect'
import type { PreviewDevice, previewActionSchema, previewResultSchema } from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { androidTool } from './android-tool.js'
import { appleDeviceCommand } from './apple-device-command.js'
import { deviceReadiness } from './device-readiness.js'

const exec = promisify(execFile)

const ANDROID_METADATA_TTL_MS = 15_000
type AndroidMeta = {
  at: number
  osVersion?: string
  batteryLevel?: number
  batteryState?: 'charging' | 'discharging' | 'full' | 'unknown'
}
const androidMetaCache = new Map<string, AndroidMeta>()

/** Parse Xcode simulator runtime identifiers like `com.apple.CoreSimulator.SimRuntime.iOS-18-2`. */
export function parseIosRuntimeOsVersion(runtime: string): string | undefined {
  const match = /iOS[-_.\s]+(\d+(?:[-_.]\d+)*)/i.exec(runtime)
  if (!match) return undefined
  return `iOS ${match[1]!.replaceAll(/[-_]/g, '.')}`
}

/** Parse `adb shell dumpsys battery` output into battery level (0-100) and charging state. */
export function parseAndroidBattery(raw: string): {
  batteryLevel?: number
  batteryState?: 'charging' | 'discharging' | 'full' | 'unknown'
} {
  const levelMatch = /^\s*level:\s*(\d+)/m.exec(raw)
  const statusMatch = /^\s*status:\s*(\d+)/m.exec(raw)
  const level = levelMatch ? Number(levelMatch[1]) : undefined
  const status = statusMatch ? Number(statusMatch[1]) : undefined
  const batteryLevel =
    level !== undefined && Number.isFinite(level) && level >= 0 && level <= 100 ? level : undefined
  const batteryState =
    status === 2
      ? 'charging'
      : status === 3 || status === 4
        ? 'discharging'
        : status === 5
          ? 'full'
          : status !== undefined
            ? 'unknown'
            : undefined
  return { batteryLevel, batteryState }
}

/** Populate OS version and battery fields on booted Android devices with a short TTL cache. */
export async function enrichAndroidDeviceMetadata(devices: PreviewDevice[]): Promise<void> {
  const targets = devices.filter(
    (device) => device.platform === 'android' && device.state === 'booted',
  )
  if (!targets.length) return
  let adb: string
  try {
    adb = await androidTool('adb')
  } catch {
    return
  }
  const now = Date.now()
  await Promise.all(
    targets.map(async (device) => {
      const cached = androidMetaCache.get(device.runtime)
      if (cached && now - cached.at < ANDROID_METADATA_TTL_MS) {
        if (cached.osVersion) device.osVersion = cached.osVersion
        if (cached.batteryLevel !== undefined) device.batteryLevel = cached.batteryLevel
        if (cached.batteryState) device.batteryState = cached.batteryState
        return
      }
      const [releaseResult, batteryResult] = await Promise.allSettled([
        exec(adb, ['-s', device.runtime, 'shell', 'getprop', 'ro.build.version.release'], {
          timeout: 1500,
          maxBuffer: 16 * 1024,
          windowsHide: true,
        }),
        exec(adb, ['-s', device.runtime, 'shell', 'dumpsys', 'battery'], {
          timeout: 1500,
          maxBuffer: 64 * 1024,
          windowsHide: true,
        }),
      ])
      const release = releaseResult.status === 'fulfilled' ? releaseResult.value.stdout.trim() : ''
      const osVersion = release ? `Android ${release}` : undefined
      const battery =
        batteryResult.status === 'fulfilled' ? parseAndroidBattery(batteryResult.value.stdout) : {}
      const entry: AndroidMeta = {
        at: now,
        osVersion,
        batteryLevel: battery.batteryLevel,
        batteryState: battery.batteryState,
      }
      androidMetaCache.set(device.runtime, entry)
      if (osVersion) device.osVersion = osVersion
      if (battery.batteryLevel !== undefined) device.batteryLevel = battery.batteryLevel
      if (battery.batteryState) device.batteryState = battery.batteryState
    }),
  )
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

async function runText(
  file: string,
  args: string[],
  signal?: AbortSignal,
  timeout = 20000,
): Promise<string> {
  const runner = file === 'xcrun' && args[0] === 'devicectl' ? appleDeviceCommand : exec
  const { stdout } = await runner(file, args, {
    signal,
    windowsHide: true,
    timeout,
    maxBuffer: 12 * 1024 * 1024,
  })
  return stdout
}

async function runWithStdin(
  file: string,
  args: string[],
  stdin: string,
  signal?: AbortSignal,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(file, args, {
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'pipe'],
    })
    let stderr = ''
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-2048)
    })
    const onAbort = () => child.kill('SIGTERM')
    signal?.addEventListener('abort', onAbort, { once: true })
    if (signal?.aborted) onAbort()
    child.once('error', (error) => {
      signal?.removeEventListener('abort', onAbort)
      reject(error)
    })
    child.once('exit', (code) => {
      signal?.removeEventListener('abort', onAbort)
      if (code === 0) resolve()
      else reject(new HttpError(502, stderr.trim() || `${file} exited with code ${code}`))
    })
    child.stdin.end(stdin, 'utf8')
  })
}

export const DEVICE_UTILITY_ACTIONS = new Set([
  'portrait',
  'landscape',
  'light',
  'dark',
  'home',
  'back',
  'shake',
  'wake',
  'logs',
  'clipboard_get',
  'clipboard_set',
  'location_set',
  'status_bar',
  'permissions',
  'erase',
  'wait_ready',
])

export async function runDeviceUtilityAction(
  device: PreviewDevice,
  input: Schema.Schema.Type<typeof previewActionSchema>,
  signal?: AbortSignal,
  authorize?: () => void,
): Promise<typeof previewResultSchema.Type> {
  const assertCurrent = () => {
    authorize?.()
    signal?.throwIfAborted()
  }
  const command = (file: string, args: string[], timeout?: number) => {
    assertCurrent()
    return runText(file, args, signal, timeout)
  }

  if (input.action === 'wait_ready') {
    const timeoutMs = Math.max(1000, Math.min(input.timeoutMs ?? 30_000, 60_000))
    const deadline = Date.now() + timeoutMs
    let latest = await deviceReadiness(device, signal, assertCurrent)
    while (latest.state !== 'ready' && Date.now() < deadline) {
      await delay(Math.min(1000, Math.max(100, deadline - Date.now())), undefined, { signal })
      assertCurrent()
      latest = await deviceReadiness(device, signal, assertCurrent)
    }
    return {
      ok: true as const,
      readiness: latest,
      ...(latest.state !== 'ready'
        ? { message: `Device did not reach ready state before timeout (current: ${latest.state}).` }
        : {}),
    }
  }

  const iosSimUdid =
    device.platform === 'ios' && device.kind !== 'physical' ? device.id.slice(4) : ''

  if (input.action === 'erase') {
    if (device.platform !== 'ios' || device.kind === 'physical')
      throw new HttpError(409, 'Factory erase is only supported on iOS Simulators.')
    if (device.state !== 'stopped') {
      await command('xcrun', ['simctl', 'shutdown', iosSimUdid])
    }
    await command('xcrun', ['simctl', 'erase', iosSimUdid], 60_000)
    return { ok: true as const, message: 'Simulator erased to factory defaults.' }
  }

  if (device.state !== 'booted')
    throw new HttpError(409, 'Start or connect this device and wait until it is ready.')

  if (input.action === 'portrait' || input.action === 'landscape') {
    if (device.platform === 'ios' && device.kind === 'physical') {
      await command('xcrun', [
        'devicectl',
        'device',
        'orientation',
        'set',
        '--device',
        device.runtime,
        '--timeout',
        '30',
        input.action === 'portrait' ? 'portrait' : 'landscapeLeft',
      ])
      return { ok: true as const }
    }
    if (device.platform === 'android') {
      const adb = await androidTool('adb')
      await command(adb, [
        '-s',
        device.runtime,
        'shell',
        'settings',
        'put',
        'system',
        'accelerometer_rotation',
        '0',
      ])
      await command(adb, [
        '-s',
        device.runtime,
        'shell',
        'settings',
        'put',
        'system',
        'user_rotation',
        input.action === 'portrait' ? '0' : '1',
      ])
      return { ok: true as const }
    }
    throw new HttpError(
      409,
      'Orientation control is supported on Android devices and physical iOS devices.',
    )
  }

  if (input.action === 'light' || input.action === 'dark') {
    if (device.platform === 'ios' && device.kind === 'physical') {
      await command('xcrun', [
        'devicectl',
        'device',
        'settings',
        'appearance',
        '--device',
        device.runtime,
        '--timeout',
        '30',
        '--mode',
        input.action,
      ])
      return { ok: true as const }
    }
    if (device.platform === 'ios') {
      await command('xcrun', ['simctl', 'ui', iosSimUdid, 'appearance', input.action])
      return { ok: true as const }
    }
    const adb = await androidTool('adb')
    await command(adb, [
      '-s',
      device.runtime,
      'shell',
      'cmd',
      'uimode',
      'night',
      input.action === 'dark' ? 'yes' : 'no',
    ])
    return { ok: true as const }
  }

  if (input.action === 'home') {
    if (device.platform === 'android') {
      const adb = await androidTool('adb')
      await command(adb, ['-s', device.runtime, 'shell', 'input', 'keyevent', '3'])
      return { ok: true as const }
    }
    throw new HttpError(409, 'Use the Home button inside the live preview session on iOS devices.')
  }

  if (input.action === 'back') {
    if (device.platform === 'android') {
      const adb = await androidTool('adb')
      await command(adb, ['-s', device.runtime, 'shell', 'input', 'keyevent', '4'])
      return { ok: true as const }
    }
    throw new HttpError(
      409,
      'Back button action is supported on Android devices; use an edge swipe on iOS.',
    )
  }

  if (input.action === 'shake') {
    if (device.platform === 'ios' && device.kind !== 'physical') {
      await command('xcrun', [
        'simctl',
        'spawn',
        iosSimUdid,
        'notifyutil',
        '-p',
        'com.apple.UIKit.SimulatorShake',
      ])
      return { ok: true as const }
    }
    if (device.platform === 'android') {
      const adb = await androidTool('adb')
      await command(adb, ['-s', device.runtime, 'shell', 'input', 'keyevent', '82'])
      return { ok: true as const }
    }
    throw new HttpError(409, 'Shake is supported on iOS Simulators and Android devices.')
  }

  if (input.action === 'wake') {
    if (device.platform === 'android') {
      const adb = await androidTool('adb')
      await command(adb, ['-s', device.runtime, 'shell', 'input', 'keyevent', '224'])
      await command(adb, ['-s', device.runtime, 'shell', 'wm', 'dismiss-keyguard']).catch(() => {})
      return { ok: true as const }
    }
    if (device.platform === 'ios' && device.kind !== 'physical') {
      return { ok: true as const, message: 'Simulator display is already awake.' }
    }
    throw new HttpError(409, 'Wake is supported on Android devices.')
  }

  if (input.action === 'logs') {
    const maxLines = Math.max(1, Math.min(input.lines ?? 200, 1000))
    const filter = input.filter?.trim().toLowerCase()
    const processFilter = input.process?.trim()
    if (device.platform === 'android') {
      const adb = await androidTool('adb')
      const levelSpec =
        input.level === 'error'
          ? '*:E'
          : input.level === 'warn'
            ? '*:W'
            : input.level === 'info'
              ? '*:I'
              : '*:D'
      const raw = await command(adb, [
        '-s',
        device.runtime,
        'logcat',
        '-d',
        '-v',
        'time',
        '-t',
        String(Math.min(maxLines * 3, 2000)),
        levelSpec,
      ])
      let lines = raw
        .split(/\r?\n/)
        .map((line) => line.trimEnd())
        .filter(Boolean)
      if (processFilter) {
        const needle = processFilter.toLowerCase()
        lines = lines.filter((line) => line.toLowerCase().includes(needle))
      }
      if (filter) {
        lines = lines.filter((line) => line.toLowerCase().includes(filter))
      }
      return { ok: true as const, logs: lines.slice(-maxLines) }
    }
    if (device.platform === 'ios' && device.kind !== 'physical') {
      const args = [
        'simctl',
        'spawn',
        iosSimUdid,
        'log',
        'show',
        '--last',
        '2m',
        '--style',
        'compact',
      ]
      const predicates: string[] = []
      if (processFilter) {
        if (!/^[a-zA-Z0-9_.\- ]+$/.test(processFilter))
          throw new HttpError(400, 'Process filter contains unsupported characters.')
        predicates.push(`process == "${processFilter}"`)
      }
      if (input.level === 'error') predicates.push('messageType >= error')
      else if (input.level === 'warn') predicates.push('messageType >= default')
      if (predicates.length) args.push('--predicate', predicates.join(' AND '))
      const raw = await command('xcrun', args, 15_000)
      let lines = raw
        .split(/\r?\n/)
        .map((line) => line.trimEnd())
        .filter(Boolean)
      if (filter) {
        lines = lines.filter((line) => line.toLowerCase().includes(filter))
      }
      return { ok: true as const, logs: lines.slice(-maxLines) }
    }
    return {
      ok: true as const,
      logs: [],
      message:
        'Live device logs are available on Android devices and iOS Simulators. On physical iOS, inspect Xcode Console or launch the app with console attached.',
    }
  }

  if (input.action === 'clipboard_get') {
    if (device.platform === 'ios' && device.kind !== 'physical') {
      const clipboard = await command('xcrun', ['simctl', 'pbpaste', iosSimUdid])
      return { ok: true as const, clipboard }
    }
    if (device.platform === 'android') {
      const adb = await androidTool('adb')
      try {
        const output = await command(adb, [
          '-s',
          device.runtime,
          'shell',
          'cmd',
          'clipboard',
          'get-text',
        ])
        if (/unknown command|can't find service/i.test(output)) {
          throw new HttpError(409, 'This Android version does not expose shell clipboard reads.')
        }
        return { ok: true as const, clipboard: output.replace(/\r?\n$/, '') }
      } catch (error) {
        if (error instanceof HttpError) throw error
        throw new HttpError(409, 'This Android version does not expose shell clipboard reads.')
      }
    }
    throw new HttpError(
      409,
      'Clipboard read is supported on iOS Simulators and compatible Android devices.',
    )
  }

  if (input.action === 'clipboard_set') {
    if (input.text === undefined)
      throw new HttpError(400, 'Provide text to copy to the device clipboard.')
    if (device.platform === 'ios' && device.kind !== 'physical') {
      assertCurrent()
      await runWithStdin('xcrun', ['simctl', 'pbcopy', iosSimUdid], input.text, signal)
      return { ok: true as const }
    }
    if (device.platform === 'android') {
      const adb = await androidTool('adb')
      try {
        const output = await command(adb, [
          '-s',
          device.runtime,
          'shell',
          'cmd',
          'clipboard',
          'set-text',
          shellQuote(input.text),
        ])
        if (/unknown command|can't find service/i.test(output)) {
          throw new HttpError(409, 'This Android version does not expose shell clipboard writes.')
        }
        return { ok: true as const }
      } catch (error) {
        if (error instanceof HttpError) throw error
        throw new HttpError(409, 'This Android version does not expose shell clipboard writes.')
      }
    }
    throw new HttpError(
      409,
      'Clipboard write is supported on iOS Simulators and compatible Android devices.',
    )
  }

  if (input.action === 'location_set') {
    if (input.latitude === undefined || input.longitude === undefined)
      throw new HttpError(400, 'Provide both latitude and longitude.')
    if (device.platform === 'ios' && device.kind !== 'physical') {
      await command('xcrun', [
        'simctl',
        'location',
        iosSimUdid,
        'set',
        `${input.latitude},${input.longitude}`,
      ])
      return { ok: true as const }
    }
    if (device.platform === 'android' && device.kind !== 'physical') {
      const adb = await androidTool('adb')
      // Android `emu geo fix` takes longitude first, then latitude.
      await command(adb, [
        '-s',
        device.runtime,
        'emu',
        'geo',
        'fix',
        String(input.longitude),
        String(input.latitude),
      ])
      return { ok: true as const }
    }
    throw new HttpError(
      409,
      'GPS location simulation is supported on iOS Simulators and Android Emulators.',
    )
  }

  if (input.action === 'status_bar') {
    const clean = input.clean !== false
    if (device.platform === 'ios' && device.kind !== 'physical') {
      await command(
        'xcrun',
        clean
          ? [
              'simctl',
              'status_bar',
              iosSimUdid,
              'override',
              '--time',
              '9:41',
              '--batteryState',
              'charged',
              '--batteryLevel',
              '100',
              '--wifiBars',
              '3',
              '--cellularMode',
              'active',
              '--cellularBars',
              '4',
            ]
          : ['simctl', 'status_bar', iosSimUdid, 'clear'],
      )
      return { ok: true as const }
    }
    if (device.platform === 'android') {
      const adb = await androidTool('adb')
      if (clean) {
        await command(adb, [
          '-s',
          device.runtime,
          'shell',
          'settings',
          'put',
          'global',
          'sysui_demo_allowed',
          '1',
        ])
        await command(adb, [
          '-s',
          device.runtime,
          'shell',
          'am',
          'broadcast',
          '-a',
          'com.android.systemui.demo',
          '-e',
          'command',
          'enter',
        ])
        await command(adb, [
          '-s',
          device.runtime,
          'shell',
          'am',
          'broadcast',
          '-a',
          'com.android.systemui.demo',
          '-e',
          'command',
          'clock',
          '-e',
          'hhmm',
          '0941',
        ])
        await command(adb, [
          '-s',
          device.runtime,
          'shell',
          'am',
          'broadcast',
          '-a',
          'com.android.systemui.demo',
          '-e',
          'command',
          'battery',
          '-e',
          'level',
          '100',
          '-e',
          'plugged',
          'false',
        ])
        await command(adb, [
          '-s',
          device.runtime,
          'shell',
          'am',
          'broadcast',
          '-a',
          'com.android.systemui.demo',
          '-e',
          'command',
          'network',
          '-e',
          'wifi',
          'show',
          '-e',
          'level',
          '4',
          '-e',
          'mobile',
          'show',
          '-e',
          'datatype',
          'none',
          '-e',
          'level',
          '4',
        ])
        await command(adb, [
          '-s',
          device.runtime,
          'shell',
          'am',
          'broadcast',
          '-a',
          'com.android.systemui.demo',
          '-e',
          'command',
          'notifications',
          '-e',
          'visible',
          'false',
        ])
      } else {
        await command(adb, [
          '-s',
          device.runtime,
          'shell',
          'am',
          'broadcast',
          '-a',
          'com.android.systemui.demo',
          '-e',
          'command',
          'exit',
        ])
      }
      return { ok: true as const }
    }
    throw new HttpError(
      409,
      'Status bar override is supported on iOS Simulators and Android devices.',
    )
  }

  if (input.action === 'permissions') {
    if (!input.bundleId || !input.permissionMode)
      throw new HttpError(400, 'Provide bundleId and permissionMode (grant, revoke, or reset).')
    if (device.platform === 'ios' && device.kind !== 'physical') {
      await command('xcrun', [
        'simctl',
        'privacy',
        iosSimUdid,
        input.permissionMode,
        input.permission ?? 'all',
        input.bundleId,
      ])
      return { ok: true as const }
    }
    if (device.platform === 'android') {
      const adb = await androidTool('adb')
      if (input.permissionMode === 'reset') {
        await command(adb, [
          '-s',
          device.runtime,
          'shell',
          'pm',
          'reset-permissions',
          input.bundleId,
        ])
        return { ok: true as const }
      }
      if (!input.permission)
        throw new HttpError(
          400,
          'Provide an Android permission name (e.g. android.permission.CAMERA).',
        )
      await command(adb, [
        '-s',
        device.runtime,
        'shell',
        'pm',
        input.permissionMode,
        input.bundleId,
        input.permission,
      ])
      return { ok: true as const }
    }
    throw new HttpError(
      409,
      'Permission management is supported on iOS Simulators and Android devices.',
    )
  }

  throw new HttpError(400, `Unsupported device action: ${input.action}`)
}
