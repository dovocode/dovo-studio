import { spawn, type ChildProcess } from 'node:child_process'
import type { CuaDisplaySleepStatus } from '@dovo/protocol'
import { errorMessage } from '../errors.js'
import { processEnvironment } from '../process.js'

export type SleepAssertion = {
  /** Resolves with a reason when the assertion process ends, for any cause. */
  exited: Promise<string>
  stop(): Promise<void>
}
type AssertionCommand = { command: string; args: string[]; degraded?: boolean }
export type SleepAssertionAdapter = {
  /** Resolves once the process holds the assertion. Rejects when it cannot start or stay up. */
  start(command: string, args: string[]): Promise<SleepAssertion>
}

// 0x80000003 = ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED, 0x80000000 = ES_CONTINUOUS.
// Windows PowerShell reads 0x80000003 as a negative Int32, so the values are written in decimal.
// The flags belong to one thread, which must stay alive until the runtime closes stdin.
const windowsAssertionScript = `
$ErrorActionPreference = 'Stop'
Add-Type -Namespace Dovo -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
if ([Dovo.Power]::SetThreadExecutionState([uint32]2147483651) -eq 0) { throw 'SetThreadExecutionState failed' }
try { while ($null -ne [Console]::In.ReadLine()) { } }
finally { [void][Dovo.Power]::SetThreadExecutionState([uint32]2147483648) }
`

/**
 * Assertion commands in order of preference. Every command ends when the runtime exits.
 *
 * A one-shot `gdbus call ... ScreenSaver.Inhibit` cannot hold the display awake. Desktops drop the
 * inhibitor when its caller leaves the bus. The GNOME and KDE helpers stay connected instead.
 */
export function assertionCommands(
  platform: NodeJS.Platform,
  { pid, desktop = '' }: { pid: number; desktop?: string },
): AssertionCommand[] {
  if (platform === 'darwin')
    return [{ command: '/usr/bin/caffeinate', args: ['-d', '-i', '-w', String(pid)] }]
  if (platform === 'win32')
    return [
      {
        command: 'powershell.exe',
        args: [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-EncodedCommand',
          Buffer.from(windowsAssertionScript, 'utf16le').toString('base64'),
        ],
      },
    ]
  if (platform !== 'linux') return []
  const desktops = desktop.toLowerCase().split(':')
  const reason = 'Computer use is active'
  return [
    ...(desktops.includes('gnome')
      ? [
          {
            command: 'gnome-session-inhibit',
            args: ['--inhibit', 'idle', '--app-id', 'dovo', '--reason', reason, 'cat'],
          },
        ]
      : []),
    ...(desktops.includes('kde')
      ? [{ command: 'kde-inhibit', args: ['--power', '--screenSaver', 'cat'] }]
      : []),
    {
      command: 'systemd-inhibit',
      args: ['--what=idle', '--who=Dovo Studio', `--why=${reason}`, '--mode=block', 'cat'],
      degraded: true,
    },
  ]
}

const SETTLE_MS = 250
const STOP_MS = 2000

function signalTree(child: ChildProcess, signal: NodeJS.Signals) {
  try {
    if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, signal)
    else child.kill(signal)
  } catch {
    // The process group already ended.
  }
}

export const processAssertionAdapter: SleepAssertionAdapter = {
  async start(command, args) {
    const child = spawn(command, args, {
      // An inhibitor command also owns the `cat` child that keeps it open, so stop both together.
      detached: process.platform !== 'win32',
      env: processEnvironment(),
      stdio: ['pipe', 'ignore', 'pipe'],
      windowsHide: true,
    })
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-500)
    })
    child.stdin.on('error', () => {})
    const exited = new Promise<string>((resolve) => {
      child.once('error', (error) => resolve(error.message))
      child.once('exit', (code, signal) =>
        resolve(stderr.trim() || `${command} stopped (${signal ?? `code ${code}`}).`),
      )
    })
    const early = await Promise.race([
      exited,
      new Promise<null>((resolve) => {
        setTimeout(resolve, SETTLE_MS, null)
      }),
    ])
    if (early !== null) throw new Error(early)
    return {
      exited,
      async stop() {
        child.stdin.end()
        // Closing stdin lets PowerShell clear its execution state before it exits.
        if (process.platform !== 'win32') signalTree(child, 'SIGTERM')
        const force = setTimeout(() => signalTree(child, 'SIGKILL'), STOP_MS)
        await exited
        clearTimeout(force)
      },
    }
  },
}

/** Keeps the display awake while at least one computer-use turn holds a lease. */
export class DisplaySleepGuard {
  private readonly leases = new Set<symbol>()
  private readonly commands: AssertionCommand[]
  private readonly adapter: SleepAssertionAdapter
  private readonly changed: () => void
  private enabled: boolean
  private disposed = false
  private error: string | null = null
  private assertion: (SleepAssertion & { degraded: boolean }) | null = null
  private transition = Promise.resolve()

  constructor(
    options: {
      enabled?: boolean
      platform?: NodeJS.Platform
      pid?: number
      desktop?: string
      adapter?: SleepAssertionAdapter
      onChange?: () => void
    } = {},
  ) {
    this.enabled = options.enabled ?? false
    this.adapter = options.adapter ?? processAssertionAdapter
    this.changed = options.onChange ?? (() => {})
    this.commands = assertionCommands(options.platform ?? process.platform, {
      pid: options.pid ?? process.pid,
      desktop: options.desktop ?? process.env.XDG_CURRENT_DESKTOP,
    })
  }

  /** A failed assertion is reported by `status()`. It never blocks the turn that asked for it. */
  async acquire(ownerId: string): Promise<() => Promise<void>> {
    if (this.disposed) throw new Error('The display sleep guard is closed.')
    const lease = Symbol(ownerId)
    this.leases.add(lease)
    await this.reconcile()
    return async () => {
      if (this.leases.delete(lease)) await this.reconcile()
    }
  }

  async setEnabled(enabled: boolean): Promise<void> {
    this.enabled = enabled
    if (!enabled) this.error = null
    await this.reconcile()
  }

  status(): CuaDisplaySleepStatus {
    return {
      supported: this.commands.length > 0,
      enabled: this.enabled,
      active: this.assertion !== null,
      holders: this.leases.size,
      ...(this.assertion?.degraded ? { degraded: true } : {}),
      error: this.error,
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.leases.clear()
    await this.reconcile()
  }

  /** Transitions run one at a time and read the wanted state last, so quick toggles converge. */
  private reconcile() {
    this.transition = this.transition.then(async () => {
      const wanted = this.enabled && !this.disposed && this.leases.size > 0
      if (wanted && !this.assertion) await this.start()
      else if (!wanted && this.assertion) {
        const assertion = this.assertion
        this.assertion = null
        await assertion.stop()
      }
      this.changed()
    })
    return this.transition
  }

  private async start() {
    this.error = null
    for (const { command, args, degraded = false } of this.commands) {
      try {
        const assertion = { ...(await this.adapter.start(command, args)), degraded }
        this.assertion = assertion
        this.error = null
        void assertion.exited.then((reason) => {
          if (this.assertion !== assertion) return
          this.assertion = null
          this.error = reason
          this.changed()
        })
        return
      } catch (error) {
        this.error = errorMessage(error)
      }
    }
  }
}
