import { isAbsolute } from 'node:path'
import { Schema } from 'effect'
import { decode, mutableStruct, type PreviewDevice } from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { appleDeviceCommand } from './apple-device-command.js'

const lockStateSchema = mutableStruct({
  result: mutableStruct({ passcodeRequired: Schema.Boolean, unlockedSinceBoot: Schema.Boolean }),
})

export function iosDeploymentConfigured() {
  const repository = process.env.DOVO_IOS_DEPLOY_REPOSITORY
  return (
    !!repository &&
    isAbsolute(repository) &&
    process.platform === 'darwin' &&
    /^[A-Z0-9]{10}$/.test(process.env.DOVO_APPLE_TEAM_ID ?? '')
  )
}

export async function deviceReadiness(
  device: PreviewDevice,
  signal?: AbortSignal,
  authorize = () => {},
) {
  authorize()
  signal?.throwIfAborted()
  if (device.kind !== 'physical') {
    const state = device.state === 'booted' ? ('ready' as const) : ('unavailable' as const)
    return { state, installReady: state === 'ready' } as const
  }
  if (device.platform !== 'ios') {
    const state =
      device.state === 'booted'
        ? ('ready' as const)
        : device.connection === 'unauthorized'
          ? ('trust_required' as const)
          : ('unavailable' as const)
    return { state, installReady: state === 'ready' } as const
  }
  const deployConfigured = iosDeploymentConfigured()
  if (!['paired', 'connected', 'available'].includes(device.connection ?? ''))
    return { state: 'unavailable', installReady: false, deployConfigured } as const
  let state: 'ready' | 'locked' | 'unknown' = 'unknown'
  let installReady = false
  try {
    const { stdout } = await appleDeviceCommand(
      'xcrun',
      [
        'devicectl',
        'device',
        'info',
        'lockState',
        '--device',
        device.runtime,
        '--quiet',
        '--json-output',
        '-',
        '--timeout',
        '5',
      ],
      { signal, timeout: 8000, maxBuffer: 128 * 1024 },
    )
    const { result } = decode(lockStateSchema, JSON.parse(stdout))
    state = result.passcodeRequired || !result.unlockedSinceBoot ? 'locked' : 'ready'
    installReady = result.unlockedSinceBoot
  } catch {
    // Pairing can outlive a reachable device. Leave that uncertainty visible to the caller.
  }
  authorize()
  signal?.throwIfAborted()
  return { state, installReady, deployConfigured }
}

type DeviceReadinessState = Awaited<ReturnType<typeof deviceReadiness>>['state']

export function requireInstallReady(
  readiness: DeviceReadinessState | { state: DeviceReadinessState; installReady?: boolean },
) {
  const state = typeof readiness === 'string' ? readiness : readiness.state
  const installReady =
    typeof readiness === 'string'
      ? state === 'ready'
      : (readiness.installReady ?? state === 'ready')
  if (installReady) return
  throw new HttpError(
    409,
    state === 'locked'
      ? 'Unlock the iPhone after restarting, then resume installation.'
      : state === 'trust_required'
        ? 'Accept USB debugging on the Android device, then resume installation.'
        : 'Connect the device and check its readiness before installing.',
  )
}
