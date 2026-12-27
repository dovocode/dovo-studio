import { stat } from 'node:fs/promises'
import type {
  DesktopReadiness,
  DesktopReadinessState as DesktopState,
  DesktopReadinessTarget,
} from '@dovo/protocol'
import { exec } from '../process.js'

const probeOptions = { timeout: 3000, maxBuffer: 4096 }
/** PowerShell compiles the Win32 declarations on every probe, so it needs longer than logind. */
const windowsProbeOptions = { timeout: 15_000, maxBuffer: 4096 }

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

/**
 * Reads WTSINFOEXW for the session this runtime belongs to. The level union is 8-byte aligned, so
 * SessionId, SessionState and SessionFlags sit at offsets 8, 12 and 16.
 */
const windowsSessionScript = `
$ErrorActionPreference = 'Stop'
Add-Type -Namespace Dovo -Name Wts -MemberDefinition @'
[DllImport("wtsapi32.dll", SetLastError = true)]
public static extern bool WTSQuerySessionInformationW(IntPtr server, uint session, int infoClass, out IntPtr buffer, out uint bytes);
[DllImport("wtsapi32.dll")]
public static extern void WTSFreeMemory(IntPtr memory);
[DllImport("kernel32.dll")]
public static extern uint WTSGetActiveConsoleSessionId();
'@
$session = [Diagnostics.Process]::GetCurrentProcess().SessionId
$buffer = [IntPtr]::Zero
$bytes = [uint32]0
if (-not [Dovo.Wts]::WTSQuerySessionInformationW([IntPtr]::Zero, $session, 25, [ref]$buffer, [ref]$bytes)) { throw 'WTS query failed' }
try {
  if ($bytes -lt 20) { throw 'WTS reply too short' }
  $marshal = [Runtime.InteropServices.Marshal]
  [Console]::Out.WriteLine((@{
    session = $session
    console = [Dovo.Wts]::WTSGetActiveConsoleSessionId()
    level = $marshal::ReadInt32($buffer, 0)
    reported = $marshal::ReadInt32($buffer, 8)
    connection = $marshal::ReadInt32($buffer, 12)
    flags = $marshal::ReadInt32($buffer, 16)
  } | ConvertTo-Json -Compress))
} finally { [Dovo.Wts]::WTSFreeMemory($buffer) }
`

const WTS_ACTIVE = 0
const WTS_DISCONNECTED = 4
const WTS_SESSION_LOCKED = 0
const WTS_SESSION_UNLOCKED = 1

/** Maps one WTS session reply. Everything Windows does not state clearly stays `unknown`. */
export function windowsDesktopState(output: string): DesktopState {
  const value: unknown = JSON.parse(output)
  if (!value || typeof value !== 'object') return 'unknown'
  const field = (name: string) => {
    const entry: unknown = Reflect.get(value, name)
    return typeof entry === 'number' && Number.isInteger(entry) ? entry : undefined
  }
  const session = field('session')
  // Session 0 hosts services. It has no desktop a person or an agent can use.
  if (session === 0) return 'no_graphical_session'
  if (session === undefined || field('level') !== 1 || field('reported') !== session)
    return 'unknown'
  const flags = field('flags')
  if (flags === WTS_SESSION_LOCKED) return 'locked'
  if (flags !== WTS_SESSION_UNLOCKED) return 'unknown'
  const connection = field('connection')
  // Fast user switching and closed Remote Desktop windows leave a session without a display.
  if (connection === WTS_DISCONNECTED) return 'no_graphical_session'
  if (connection !== WTS_ACTIVE) return 'unknown'
  // An active Remote Desktop session is usable while another session owns the console.
  return field('console') === undefined ? 'unknown' : 'ready'
}

async function windowsSessionState(): Promise<DesktopState> {
  const { stdout } = await exec(
    'powershell.exe',
    [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(windowsSessionScript, 'utf16le').toString('base64'),
    ],
    windowsProbeOptions,
  )
  return windowsDesktopState(stdout)
}

export async function desktopReadiness(options?: {
  target?: DesktopReadinessTarget
  privateDesktopRunning?: boolean
}): Promise<DesktopReadiness> {
  const platform = process.platform
  if (options?.target === 'private-desktop')
    return {
      platform,
      state:
        platform === 'linux' && options.privateDesktopRunning ? 'ready' : 'no_graphical_session',
      target: 'private-desktop',
    }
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
    else if (platform === 'win32') state = await windowsSessionState()
  } catch {
    // A missing logind, WTS failure or unreadable console flag cannot establish desktop readiness.
  }
  return { platform, state, ...(options?.target ? { target: options.target } : {}) }
}

export async function desktopLocked() {
  if (process.platform === 'darwin') return macDesktopLocked()
  // Remote desktop polls this for its unlock prompt, which Windows does not support.
  if (process.platform === 'win32') return false
  return (await desktopReadiness()).state === 'locked'
}
