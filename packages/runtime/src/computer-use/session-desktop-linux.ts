import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { accessSync, constants, statSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import type { Readable } from 'node:stream'
import type { SessionDesktopCapabilities, SessionDesktopResolution } from '@dovo/protocol'
import { errorMessage } from '../errors.js'
import { processEnvironment } from '../process.js'

const REQUIRED_TOOLS = ['Xvfb', 'xauth', 'dbus-run-session'] as const
const WINDOW_MANAGERS = ['openbox', 'xfwm4', 'fluxbox', 'twm'] as const
const START_TIMEOUT_MS = 10_000
const STOP_TIMEOUT_MS = 2_000

/** Environment variables that would leak a process back onto the host physical display. */
export const PHYSICAL_SESSION_ENV_KEYS = [
  'WAYLAND_DISPLAY',
  'WAYLAND_SOCKET',
  'XDG_SESSION_ID',
  'SESSION_MANAGER',
  'AT_SPI_BUS_ADDRESS',
  'DBUS_SESSION_BUS_ADDRESS',
  'DISPLAY',
  'XAUTHORITY',
] as const

/**
 * Tethered wrapper: keeps the child process group alive until it exits or stdin closes.
 * When the runtime process crashes or exits, the kernel closes stdin and the process group
 * receives SIGTERM so orphaned Xvfb and D-Bus daemons do not accumulate.
 */
const TETHER_SCRIPT = `
trap : TERM
exec 4<&0
"$@" 4<&- &
child=$!
{ cat <&4 >/dev/null; kill -TERM 0; } 2>/dev/null 3>&- &
exec 3>&-
wait "$child"
code=$?
kill -TERM 0
exit "$code"
`

const SESSION_SCRIPT = `
printf '%s\\n' "$DBUS_SESSION_BUS_ADDRESS" >&3
exec 3>&-
if [ "$#" -gt 0 ]; then exec "$@"; fi
exec tail -f /dev/null
`

export function findLinuxExecutable(
  name: string,
  path = process.env.PATH ?? '',
): string | undefined {
  return path
    .split(delimiter)
    .filter(Boolean)
    .map((directory) => join(directory, name))
    .find((file) => {
      try {
        accessSync(file, constants.X_OK)
        return statSync(file).isFile()
      } catch {
        return false
      }
    })
}

export function detectLinuxSessionDesktopCapabilities(
  findExecutable: (name: string) => string | undefined = findLinuxExecutable,
): SessionDesktopCapabilities {
  const missingTools = REQUIRED_TOOLS.filter((tool) => !findExecutable(tool))
  const windowManager = WINDOW_MANAGERS.find((tool) => findExecutable(tool)) ?? null
  const available = missingTools.length === 0
  const detail = !available
    ? `Install ${missingTools.join(', ')} to enable isolated per-session Xvfb desktops.`
    : windowManager
      ? `Isolated Xvfb display per session with ${windowManager}, separate D-Bus session, and per-session browser profile.`
      : 'Isolated Xvfb display per session is available, but no window manager (openbox, xfwm4, fluxbox, or twm) was found.'
  const fallback = available
    ? null
    : 'Use the Browser tab for isolated web pages, or install Xvfb, xauth, dbus-run-session, and xfwm4 or openbox for full per-session desktops.'
  return {
    platform: 'linux',
    isolation: available ? 'isolated' : 'unavailable',
    backend: available ? 'linux-xvfb' : 'none',
    supported: true,
    available,
    lazyAllocation: true,
    separateBrowserProfile: available,
    terminalRouting: available,
    cuaRouting: available,
    sharedInput: false,
    linux: {
      missingTools: [...missingTools],
      windowManager,
    },
    fallback,
    detail,
  }
}

export type LinuxSessionMetadata = {
  taskId: string
  sessionId: string
  display: string
  authority: string
  bus: string
  runtimeDir: string
  browserProfileDir: string
  xvfbPid?: number
  sessionPid?: number
  resolution: SessionDesktopResolution
  windowManager: string | null
  startedAt: string
}

type ManagedProcess = { child: ChildProcess; exited: Promise<string> }

export interface LinuxSessionDisplayHandle {
  readonly display: string
  readonly authority: string
  readonly bus: string
  readonly runtimeDir: string
  readonly browserProfileDir: string
  readonly windowManager: string | null
  readonly resolution: SessionDesktopResolution
  readonly xvfbPid: number | undefined
  readonly sessionPid: number | undefined
  readonly exited: Promise<string>
  launchEnv(): Record<string, string>
  stop(): Promise<void>
}

export interface LinuxSessionLauncher {
  detect(): SessionDesktopCapabilities
  start(options: {
    taskId: string
    sessionId: string
    sessionDir: string
    browserProfileDir: string
    resolution: SessionDesktopResolution
  }): Promise<LinuxSessionDisplayHandle>
  cleanupOrphan(metadata: Partial<LinuxSessionMetadata>): Promise<boolean | void>
}

function spawnTethered(args: string[], env: NodeJS.ProcessEnv): ManagedProcess {
  const child = spawn('/bin/sh', ['-c', TETHER_SCRIPT, 'dovo-session-desktop', ...args], {
    detached: true,
    env,
    stdio: ['pipe', 'ignore', 'pipe', 'pipe'],
  })
  let stderr = ''
  child.stderr!.setEncoding('utf8')
  child.stderr!.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-500)
  })
  child.stdin!.on('error', () => {})
  const exited = new Promise<string>((resolve) => {
    child.once('error', (error) => resolve(error.message))
    child.once('exit', (code, signal) =>
      resolve(stderr.trim() || `${args[0]} stopped (${signal ?? `code ${code}`}).`),
    )
  })
  return { child, exited }
}

async function readyLine({ child, exited }: ManagedProcess, name: string): Promise<string> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      new Promise<string>((resolve) => {
        let output = ''
        const stream = child.stdio[3] as Readable
        stream.setEncoding('utf8')
        stream.on('data', (chunk: string) => {
          output += chunk
          if (output.includes('\n')) resolve(output.slice(0, output.indexOf('\n')).trim())
        })
      }),
      exited.then((reason) => Promise.reject(new Error(`${name} did not start: ${reason}`))),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${name} did not start in time.`)),
          START_TIMEOUT_MS,
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

function killGroup({ child }: ManagedProcess) {
  try {
    if (child.pid) process.kill(-child.pid, 'SIGKILL')
  } catch {
    // Process group already exited.
  }
}

async function stopManaged(managed: ManagedProcess) {
  const { child, exited } = managed
  child.stdin?.end()
  const force = setTimeout(() => killGroup(managed), STOP_TIMEOUT_MS)
  await exited
  clearTimeout(force)
  killGroup(managed)
  for (const stream of child.stdio) stream?.destroy()
}

/** Write MIT-MAGIC-COOKIE-1 over stdin so other local users cannot read it from /proc/pid/cmdline. */
async function writeXauthCookie(
  xauthPath: string,
  authorityFile: string,
  display: string,
  cookie: string,
) {
  const child = spawn(xauthPath, ['-q', '-f', authorityFile, 'source', '-'], {
    stdio: ['pipe', 'ignore', 'pipe'],
    timeout: 5000,
  })
  let stderr = ''
  child.stderr.on('data', (chunk) => {
    stderr += String(chunk)
  })
  child.stdin.on('error', () => {})
  child.stdin.end(`add ${display} . ${cookie}\n`)
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', resolve)
  })
  if (code !== 0) throw new Error(`xauth failed: ${stderr.trim() || `code ${code}`}`)
}

export async function buildLinuxWindowManagerCommand(
  windowManager: string | null,
  findExecutable: (name: string) => string | undefined,
  runtimeDir: string,
): Promise<string[]> {
  if (!windowManager) return []
  const path = findExecutable(windowManager)
  if (!path) return []
  if (windowManager === 'openbox') return [path, '--sm-disable']
  if (windowManager === 'xfwm4') return [path, '--compositor=off', '--sm-client-disable']
  if (windowManager !== 'twm') return [path]
  const config = join(runtimeDir, 'twmrc')
  await writeFile(config, 'RandomPlacement\nNoGrabServer\n', { mode: 0o600 })
  return [path, '-f', config]
}

export function buildLinuxSessionLaunchEnv(input: {
  sessionId: string
  display: string
  authority: string
  bus: string
  browserProfileDir: string
}): Record<string, string> {
  return {
    ...Object.fromEntries(PHYSICAL_SESSION_ENV_KEYS.map((key) => [key, ''])),
    DISPLAY: input.display,
    XAUTHORITY: input.authority,
    DBUS_SESSION_BUS_ADDRESS: input.bus,
    XDG_SESSION_TYPE: 'x11',
    CUA_DRIVER_RS_ENABLE_WAYLAND: '0',
    ELECTRON_OZONE_PLATFORM_HINT: 'x11',
    GDK_BACKEND: 'x11',
    MOZ_ENABLE_WAYLAND: '0',
    QT_QPA_PLATFORM: 'xcb',
    SDL_VIDEODRIVER: 'x11',
    DOVO_SESSION_DESKTOP_ID: input.sessionId,
    DOVO_SESSION_BROWSER_PROFILE_DIR: input.browserProfileDir,
  }
}

async function isMatchingOrphanAlive(pid: number, expectedMarker: string): Promise<boolean> {
  try {
    const cmdline = await readFile(`/proc/${pid}/cmdline`, 'utf8')
    return cmdline.includes('dovo-session-desktop') || cmdline.includes(expectedMarker)
  } catch {
    return false
  }
}

/** Verify a recorded PID still belongs to our session desktop, signal it, and confirm exit. */
async function killVerifiedOrphanProcess(pid: number, expectedMarker: string): Promise<boolean> {
  if (!Number.isInteger(pid) || pid <= 1) return true
  if (!(await isMatchingOrphanAlive(pid, expectedMarker))) return true
  const sendSignal = (signal: NodeJS.Signals) => {
    try {
      process.kill(-pid, signal)
    } catch {
      try {
        process.kill(pid, signal)
      } catch {
        // Process already exited.
      }
    }
  }
  sendSignal('SIGTERM')
  const termDeadline = Date.now() + 1500
  while (Date.now() < termDeadline) {
    if (!(await isMatchingOrphanAlive(pid, expectedMarker))) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  sendSignal('SIGKILL')
  const killDeadline = Date.now() + 500
  while (Date.now() < killDeadline) {
    if (!(await isMatchingOrphanAlive(pid, expectedMarker))) return true
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return !(await isMatchingOrphanAlive(pid, expectedMarker))
}

export function createLinuxSessionLauncher(
  findExecutable: (name: string) => string | undefined = findLinuxExecutable,
): LinuxSessionLauncher {
  return {
    detect: () => detectLinuxSessionDesktopCapabilities(findExecutable),

    async start({ taskId, sessionId, sessionDir, browserProfileDir, resolution }) {
      const capabilities = detectLinuxSessionDesktopCapabilities(findExecutable)
      if (!capabilities.available) {
        throw new Error(capabilities.detail ?? 'Linux private Xvfb desktop is unavailable.')
      }

      const runtimeDir = join(sessionDir, 'runtime')
      await mkdir(sessionDir, { recursive: true, mode: 0o700 })
      await mkdir(browserProfileDir, { recursive: true, mode: 0o700 })
      await rm(runtimeDir, { recursive: true, force: true })
      await mkdir(runtimeDir, { recursive: true, mode: 0o700 })

      const authority = join(runtimeDir, 'Xauthority')
      await writeFile(authority, '', { mode: 0o600 })
      const cookie = randomBytes(16).toString('hex')
      const xauthPath = findExecutable('xauth')!
      const xvfbPath = findExecutable('Xvfb')!
      const dbusPath = findExecutable('dbus-run-session')!

      const cleanup: Array<() => Promise<void>> = [
        () => rm(runtimeDir, { recursive: true, force: true }),
      ]
      try {
        await writeXauthCookie(xauthPath, authority, ':0', cookie)
        const env: NodeJS.ProcessEnv = processEnvironment()
        for (const key of PHYSICAL_SESSION_ENV_KEYS) delete env[key]

        const server = spawnTethered(
          [
            xvfbPath,
            '-displayfd',
            '3',
            '-screen',
            '0',
            `${resolution}x24`,
            '-nolisten',
            'tcp',
            '-noreset',
            '-auth',
            authority,
          ],
          env,
        )
        cleanup.push(() => stopManaged(server))

        const displayNum = await readyLine(server, 'Xvfb')
        if (!/^\d+$/.test(displayNum)) {
          throw new Error('Xvfb did not report a display number.')
        }
        const display = `:${displayNum}`
        await writeXauthCookie(xauthPath, authority, display, cookie)

        const wmName = capabilities.linux?.windowManager ?? null
        const wmCmd = await buildLinuxWindowManagerCommand(wmName, findExecutable, runtimeDir)
        const session = spawnTethered(
          [dbusPath, '--', '/bin/sh', '-c', SESSION_SCRIPT, 'dovo-session-desktop-wm', ...wmCmd],
          { ...env, DISPLAY: display, XAUTHORITY: authority, XDG_SESSION_TYPE: 'x11' },
        )
        cleanup.push(() => stopManaged(session))

        const bus = await readyLine(session, 'The session D-Bus daemon')
        if (!bus) throw new Error('The session D-Bus daemon did not report an address.')

        const metadata: LinuxSessionMetadata = {
          taskId,
          sessionId,
          display,
          authority,
          bus,
          runtimeDir,
          browserProfileDir,
          xvfbPid: server.child.pid,
          sessionPid: session.child.pid,
          resolution,
          windowManager: wmName,
          startedAt: new Date().toISOString(),
        }
        await writeFile(join(sessionDir, 'metadata.json'), JSON.stringify(metadata, null, 2), {
          mode: 0o600,
        })

        let stopped = false
        let stopPromise: Promise<void> | undefined
        const stop = () =>
          (stopPromise ??= (async () => {
            stopped = true
            await stopManaged(session)
            await stopManaged(server)
            await rm(runtimeDir, { recursive: true, force: true })
          })())

        const exited = Promise.race([server.exited, session.exited]).then(async (reason) => {
          if (!stopped) await stop().catch(() => {})
          return reason
        })

        const launchEnv = () =>
          buildLinuxSessionLaunchEnv({
            sessionId,
            display,
            authority,
            bus,
            browserProfileDir,
          })

        return {
          display,
          authority,
          bus,
          runtimeDir,
          browserProfileDir,
          windowManager: wmName,
          resolution,
          xvfbPid: server.child.pid,
          sessionPid: session.child.pid,
          exited,
          launchEnv,
          stop,
        }
      } catch (error) {
        for (const undo of cleanup.reverse()) {
          await undo().catch(() => {})
        }
        throw new Error(`Could not start Linux session desktop: ${errorMessage(error)}`, {
          cause: error,
        })
      }
    },

    async cleanupOrphan(metadata) {
      const marker = metadata.authority ?? metadata.sessionId ?? 'dovo-session-desktop'
      let allExited = true
      if (metadata.sessionPid) {
        if (!(await killVerifiedOrphanProcess(metadata.sessionPid, marker))) allExited = false
      }
      if (metadata.xvfbPid) {
        if (!(await killVerifiedOrphanProcess(metadata.xvfbPid, marker))) allExited = false
      }
      if (allExited && metadata.runtimeDir) {
        await rm(metadata.runtimeDir, { recursive: true, force: true }).catch(() => {})
      }
      return allExited
    },
  }
}
