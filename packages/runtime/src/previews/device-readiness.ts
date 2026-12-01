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
  if (device.kind !== 'physical')
    return { state: device.state === 'booted' ? 'ready' : 'unavailable' } as const
  if (device.platform !== 'ios')
    return {
      state:
        device.state === 'booted'
          ? 'ready'
          : device.connection === 'unauthorized'
            ? 'trust_required'
            : 'unavailable',
    } as const
  const deployConfigured = iosDeploymentConfigured()
  if (!['paired', 'connected', 'available'].includes(device.connection ?? ''))
    return { state: 'unavailable', deployConfigured } as const
  let state: 'ready' | 'locked' | 'unknown' = 'unknown'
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
  } catch {
    // Pairing can outlive a reachable device. Leave that uncertainty visible to the caller.
  }
  authorize()
  signal?.throwIfAborted()
  return { state, deployConfigured }
}

export function requireInstallReady(state: Awaited<ReturnType<typeof deviceReadiness>>['state']) {
  if (state === 'ready') return
  throw new HttpError(
    409,
    state === 'locked'
      ? 'Unlock the iPhone on the device, then resume installation.'
      : state === 'trust_required'
        ? 'Accept USB debugging on the Android device, then resume installation.'
        : 'Connect the device and check its readiness before installing.',
  )
}
