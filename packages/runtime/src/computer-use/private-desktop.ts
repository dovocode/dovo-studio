import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { accessSync, constants, statSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { Readable } from 'node:stream'
import type { CuaPrivateDesktopStatus } from '@dovo/protocol'
import { errorMessage } from '../errors.js'
import { processEnvironment } from '../process.js'

const requiredTools = ['Xvfb', 'xauth', 'dbus-run-session'] as const
const windowManagers = ['openbox', 'xfwm4', 'fluxbox', 'twm'] as const
const START_TIMEOUT_MS = 10_000
const STOP_TIMEOUT_MS = 2000

/** Variables that would lead an application back to the physical session. */
const physicalSessionKeys = [
  'WAYLAND_DISPLAY',
  'WAYLAND_SOCKET',
  'XDG_SESSION_ID',
  'SESSION_MANAGER',
  'AT_SPI_BUS_ADDRESS',
  'DBUS_SESSION_BUS_ADDRESS',
  'DISPLAY',
  'XAUTHORITY',
]

/**
 * Runs its arguments until they end or stdin closes, then ends the whole process group. The kernel
 * closes stdin when the runtime dies, so a crash cannot leave a private desktop behind. Signaling
 * the group matters because dbus-run-session leaves its bus and activated services running.
 */
const tetherScript = `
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
/** Reports the private bus address, then runs the window manager, or waits without one. */
const sessionScript = `
printf '%s\\n' "$DBUS_SESSION_BUS_ADDRESS" >&3
exec 3>&-
if [ "$#" -gt 0 ]; then exec "$@"; fi
exec tail -f /dev/null
`

function findExecutable(name: string, path = process.env.PATH ?? '') {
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

type Managed = { child: ChildProcess; exited: Promise<string> }
type Session = {
  directory: string
  display: string
  authority: string
  bus: string
  server: Managed
  session: Managed
}

/** Starts a tethered process whose fd 3 carries one line back to the runtime. */
function spawnTethered(args: string[], env: NodeJS.ProcessEnv): Managed {
  const child = spawn('/bin/sh', ['-c', tetherScript, 'dovo-private-desktop', ...args], {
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

async function readyLine({ child, exited }: Managed, name: string) {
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

function killGroup({ child }: Managed) {
  try {
    if (child.pid) process.kill(-child.pid, 'SIGKILL')
  } catch {
    // The process group already ended.
  }
}

async function stopManaged(managed: Managed) {
  const { child, exited } = managed
  child.stdin?.end()
  const force = setTimeout(() => killGroup(managed), STOP_TIMEOUT_MS)
  await exited
  clearTimeout(force)
  killGroup(managed)
  for (const stream of child.stdio) stream?.destroy()
}

/** Writes the cookie through stdin, because other users can read process arguments. */
async function authorize(xauth: string, file: string, display: string, cookie: string) {
  const child = spawn(xauth, ['-q', '-f', file, 'source', '-'], {
    stdio: ['pipe', 'ignore', 'pipe'],
    timeout: 5000,
  })
  let stderr = ''
  child.stderr.on('data', (chunk) => (stderr += String(chunk)))
  child.stdin.on('error', () => {})
  child.stdin.end(`add ${display} . ${cookie}\n`)
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', resolve)
  })
  if (code !== 0) throw new Error(`xauth failed: ${stderr.trim() || `code ${code}`}`)
}

/** One isolated Xvfb desktop with its own window manager and D-Bus session. */
export class PrivateDesktopManager {
  private readonly platform: NodeJS.Platform
  private readonly find: (name: string) => string | undefined
  private readonly changed: () => void
  private enabled: boolean
  private tools: { missing: string[]; windowManager: string | null } = {
    missing: [],
    windowManager: null,
  }
  private active: Session | null = null
  private starting: Promise<CuaPrivateDesktopStatus> | null = null
  private stopping = Promise.resolve()
  private generation = 0
  private disposed = false
  private error: string | null = null

  constructor(
    options: {
      enabled?: boolean
      platform?: NodeJS.Platform
      findExecutable?: (name: string) => string | undefined
      onChange?: () => void
    } = {},
  ) {
    this.enabled = options.enabled ?? false
    this.platform = options.platform ?? process.platform
    this.find = options.findExecutable ?? findExecutable
    this.changed = options.onChange ?? (() => {})
    this.detect()
  }

  detect(): CuaPrivateDesktopStatus {
    this.tools =
      this.platform === 'linux'
        ? {
            missing: requiredTools.filter((tool) => !this.find(tool)),
            windowManager: windowManagers.find((tool) => this.find(tool)) ?? null,
          }
        : { missing: [], windowManager: null }
    return this.status()
  }

  status(): CuaPrivateDesktopStatus {
    const supported = this.platform === 'linux'
    const { missing, windowManager } = this.tools
    const detail = !supported
      ? 'A private desktop needs a Linux computer.'
      : missing.length
        ? `Install ${missing.join(', ')} to use a private desktop.`
        : (this.error ??
          (windowManager
            ? null
            : 'No window manager was found. Install xfwm4 or openbox so windows can move and take focus.'))
    return {
      supported,
      available: supported && missing.length === 0,
      enabled: this.enabled,
      running: this.active !== null,
      display: this.active?.display ?? null,
      windowManager,
      detail,
    }
  }

  async setEnabled(enabled: boolean): Promise<void> {
    this.enabled = enabled
    if (!enabled) await this.stop()
    else this.detect()
  }

  ensureStarted(): Promise<CuaPrivateDesktopStatus> {
    if (this.disposed) return Promise.reject(new Error('The private desktop is closed.'))
    if (this.active) return Promise.resolve(this.status())
    if (this.starting) return this.starting
    const generation = ++this.generation
    const starting = this.start(generation).finally(() => {
      if (this.starting === starting) this.starting = null
    })
    this.starting = starting
    return starting
  }

  /**
   * Overrides for a process that must run on the private desktop, or null while it is stopped.
   *
   * The empty values are deliberate. Callers merge this over an inherited environment, where a
   * missing key would keep the physical session. An unset WAYLAND_DISPLAY also makes libwayland
   * try `wayland-0`, while an empty one connects to nothing.
   */
  launchEnv(): Record<string, string> | null {
    if (!this.active) return null
    return {
      ...Object.fromEntries(physicalSessionKeys.map((key) => [key, ''])),
      DISPLAY: this.active.display,
      XAUTHORITY: this.active.authority,
      DBUS_SESSION_BUS_ADDRESS: this.active.bus,
      XDG_SESSION_TYPE: 'x11',
      CUA_DRIVER_RS_ENABLE_WAYLAND: '0',
      ELECTRON_OZONE_PLATFORM_HINT: 'x11',
      GDK_BACKEND: 'x11',
      MOZ_ENABLE_WAYLAND: '0',
      QT_QPA_PLATFORM: 'xcb',
      SDL_VIDEODRIVER: 'x11',
    }
  }

  async stop(): Promise<void> {
    this.generation++
    const starting = this.starting
    const active = this.active
    this.starting = null
    this.active = null
    this.error = null
    if (active) {
      this.stopping = this.stopping.then(() => this.close(active))
      this.changed()
    }
    // A canceled start cleans up its own processes before it rejects.
    await starting?.catch(() => {})
    await this.stopping
  }

  async dispose(): Promise<void> {
    this.disposed = true
    await this.stop()
  }

  private async start(generation: number): Promise<CuaPrivateDesktopStatus> {
    const current = () => {
      if (generation !== this.generation) throw new Error('Private desktop start was canceled.')
    }
    const { available, detail } = this.detect()
    if (!available) throw new Error(detail ?? 'A private desktop is not available.')
    await this.stopping
    current()
    this.error = null
    const cleanup: (() => Promise<void>)[] = []
    try {
      const directory = await mkdtemp(
        join(process.env.XDG_RUNTIME_DIR || tmpdir(), 'dovo-desktop-'),
      )
      cleanup.push(() => rm(directory, { recursive: true, force: true }))
      const authority = join(directory, 'Xauthority')
      await writeFile(authority, '', { mode: 0o600 })
      const cookie = randomBytes(16).toString('hex')
      const xauth = this.find('xauth')!
      // Xvfb accepts the cookie whatever display it is filed under. Clients need the real number.
      await authorize(xauth, authority, ':0', cookie)
      const env: NodeJS.ProcessEnv = processEnvironment()
      for (const key of physicalSessionKeys) delete env[key]

      const server = spawnTethered(
        [
          this.find('Xvfb')!,
          '-displayfd',
          '3',
          '-screen',
          '0',
          '1920x1080x24',
          '-nolisten',
          'tcp',
          '-noreset',
          '-auth',
          authority,
        ],
        env,
      )
      cleanup.push(() => stopManaged(server))
      const number = await readyLine(server, 'Xvfb')
      if (!/^\d+$/.test(number)) throw new Error('Xvfb did not report a display number.')
      const display = `:${number}`
      await authorize(xauth, authority, display, cookie)
      current()

      const session = spawnTethered(
        [
          this.find('dbus-run-session')!,
          '--',
          '/bin/sh',
          '-c',
          sessionScript,
          'dovo-private-session',
          ...(await this.windowManagerCommand(directory)),
        ],
        { ...env, DISPLAY: display, XAUTHORITY: authority, XDG_SESSION_TYPE: 'x11' },
      )
      cleanup.push(() => stopManaged(session))
      const bus = await readyLine(session, 'The private D-Bus session')
      if (!bus) throw new Error('The private D-Bus session did not report an address.')
      current()

      const active: Session = { directory, display, authority, bus, server, session }
      this.active = active
      void Promise.race([server.exited, session.exited]).then((reason) => {
        if (this.active !== active) return
        this.active = null
        this.error = `The private desktop stopped: ${reason}`
        this.stopping = this.stopping.then(() => this.close(active))
        this.changed()
      })
      this.changed()
      return this.status()
    } catch (error) {
      for (const undo of cleanup.reverse()) await undo()
      if (generation === this.generation) {
        this.error = errorMessage(error)
        this.changed()
      }
      throw error
    }
  }

  private async windowManagerCommand(directory: string): Promise<string[]> {
    const name = this.tools.windowManager
    const path = name && this.find(name)
    if (!path) return []
    if (name === 'openbox') return [path, '--sm-disable']
    if (name === 'xfwm4') return [path, '--compositor=off', '--sm-client-disable']
    if (name !== 'twm') return [path]
    // Without RandomPlacement, twm waits for a person to click where each window belongs.
    const config = join(directory, 'twmrc')
    await writeFile(config, 'RandomPlacement\nNoGrabServer\n', { mode: 0o600 })
    return [path, '-f', config]
  }

  private async close({ directory, server, session }: Session) {
    await stopManaged(session)
    await stopManaged(server)
    await rm(directory, { recursive: true, force: true })
  }
}
