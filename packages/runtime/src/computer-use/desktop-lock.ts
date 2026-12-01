import { stat } from 'node:fs/promises'
import { exec } from '../process.js'

const probeOptions = { timeout: 3000, maxBuffer: 4096 }
type DesktopState = 'ready' | 'locked' | 'no_graphical_session' | 'unknown'

/** WindowServer can answer this even when screen capture returns only black pixels. */
async function macDesktopLocked() {
  const { stdout } = await exec(
    '/bin/bash',
    [
      '-o',
      'pipefail',
      '-c',
      '/usr/sbin/ioreg -n Root -d1 -a | /usr/bin/plutil -extract IOConsoleLocked raw -o - -',
    ],
    probeOptions,
  )
  const value = stdout.trim()
  if (value !== 'true' && value !== 'false')
    throw new Error('macOS returned an unrecognized desktop lock state. Refresh to check again.')
  return value === 'true'
}

async function linuxDesktopState(): Promise<DesktopState> {
  const uid = process.getuid?.()
  if (uid === undefined) return 'unknown'
  const { stdout: display } = await exec(
    'loginctl',
    ['show-user', String(uid), '--property=Display', '--value', '--no-pager'],
    probeOptions,
  )
  const session = display.trim() || process.env.XDG_SESSION_ID?.trim()
  if (!session)
    return process.env.DISPLAY || process.env.WAYLAND_DISPLAY ? 'unknown' : 'no_graphical_session'
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(session)) return 'unknown'
  const { stdout } = await exec(
    'loginctl',
    ['show-session', session, '--property=User,Type,Active,CanLock,LockedHint', '--no-pager'],
    probeOptions,
  )
  const properties = new Map(
    stdout
      .trim()
      .split('\n')
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  )
  if (properties.get('User') !== String(uid)) return 'unknown'
  if (!['x11', 'wayland'].includes(properties.get('Type') ?? '')) return 'no_graphical_session'
  if (properties.get('LockedHint') === 'yes') return 'locked'
  return properties.get('Active') === 'yes' &&
    properties.get('CanLock') === 'yes' &&
    properties.get('LockedHint') === 'no'
    ? 'ready'
    : 'unknown'
}

export async function desktopReadiness() {
  const platform = process.platform
  let state: DesktopState = 'unknown'
  try {
    if (platform === 'darwin') {
      const uid = process.getuid?.()
      const console = await stat('/dev/console')
      state =
        uid !== undefined && uid !== 0 && console.uid === uid
          ? (await macDesktopLocked())
            ? 'locked'
            : 'ready'
          : 'no_graphical_session'
    } else if (platform === 'linux') state = await linuxDesktopState()
  } catch {
    // A missing logind or unreadable console flag cannot establish desktop readiness.
  }
  return { platform, state }
}

export async function desktopLocked() {
  if (process.platform === 'darwin') return macDesktopLocked()
  return (await desktopReadiness()).state === 'locked'
}
