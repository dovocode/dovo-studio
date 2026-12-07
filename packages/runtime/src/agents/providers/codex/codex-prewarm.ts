import type { ChildProcess } from 'node:child_process'
import { createMessageConnection } from 'vscode-jsonrpc/node'
import { IdleProviders, releaseIdleProvider } from '../../execution/warm-processes.js'
import { stopOwnedChild } from '../../execution/stop-owned-child.js'
import { spawnHarness } from '../../../sandbox/launcher.js'
import { processEnvironment } from '../../../process.js'
import { JsonLineReader, JsonLineWriter } from './codex-transport.js'

export interface CodexSpareTemplate {
  key: string
  endpoint: string
  args: string[]
  cwd: string
  env?: Record<string, string>
}

export interface CodexSpare {
  key: string
  child: ChildProcess
  rpc: ReturnType<typeof createMessageConnection>
  initialized: unknown
}

type StartCodexSpare = (template: CodexSpareTemplate, signal: AbortSignal) => Promise<CodexSpare>

async function defaultStartCodexSpare(
  template: CodexSpareTemplate,
  signal: AbortSignal,
): Promise<CodexSpare> {
  signal.throwIfAborted()
  const child = spawnHarness(
    undefined,
    template.endpoint,
    ['app-server', '--listen', 'stdio://', ...template.args],
    {
      windowsHide: true,
      cwd: template.cwd,
      detached: process.platform !== 'win32',
      env: processEnvironment(template.env),
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  )
  let rejectSpawn!: (error: Error) => void
  const spawnFailed = new Promise<never>((_resolve, reject) => {
    rejectSpawn = reject
  })
  spawnFailed.catch(() => {})
  const onSpawnError = (error: Error) => rejectSpawn(error)
  const onEarlyExit = (code: number | null, sig: NodeJS.Signals | null) =>
    rejectSpawn(new Error(`Codex prewarm exited early (${code ?? sig ?? 'unknown'})`))
  child.on('error', onSpawnError)
  child.once('exit', onEarlyExit)
  if (!child.stdout || !child.stdin || !child.stderr) {
    await stopOwnedChild(child).catch(() => undefined)
    throw new Error('Codex prewarm stdio pipes are unavailable')
  }
  // Prevent EPIPE/pipe error events from becoming uncaught exceptions when the binary is absent.
  child.stdin.on('error', () => {})
  child.stdout.on('error', () => {})
  child.stderr.on('error', () => {})
  child.stderr.resume()
  const rpc = createMessageConnection(
    new JsonLineReader(child.stdout),
    new JsonLineWriter(child.stdin),
  )
  rpc.listen()
  const shutdown = () => {
    rpc.dispose()
    child.stdin?.end()
    void stopOwnedChild(child).catch(() => undefined)
  }
  const timeout = AbortSignal.timeout(10_000)
  const combined = AbortSignal.any([signal, timeout])
  let rejectAbort!: (error: Error) => void
  const aborted = new Promise<never>((_resolve, reject) => {
    rejectAbort = reject
  })
  aborted.catch(() => {})
  const onAbort = () => {
    shutdown()
    rejectAbort(new Error('Codex prewarm aborted'))
  }
  combined.addEventListener('abort', onAbort, { once: true })
  try {
    if (combined.aborted) throw new Error('Codex prewarm aborted')
    const initialized = await Promise.race([
      rpc.sendRequest('initialize', {
        clientInfo: { name: 'dovo_studio', title: 'Dovo Studio', version: '0.1.0' },
        capabilities: { experimentalApi: true },
      }),
      aborted,
      spawnFailed,
    ])
    if (combined.aborted) throw new Error('Codex prewarm aborted')
    await Promise.race([rpc.sendNotification('initialized', {}), aborted, spawnFailed])
    child.off('exit', onEarlyExit)
    child.off('error', onSpawnError)
    // Keep a fallback error listener while parked so unexpected child errors never crash the host.
    child.on('error', () => {})
    return { key: template.key, child, rpc, initialized }
  } catch (error) {
    child.off('exit', onEarlyExit)
    rpc.dispose()
    child.stdin?.end()
    await stopOwnedChild(child).catch(() => undefined)
    throw error
  } finally {
    combined.removeEventListener('abort', onAbort)
  }
}

/**
 * Bounded single-slot prewarmer for host Codex `app-server` processes. Backed by the shared
 * `IdleProviders` memory-pressure pool so spares are evicted automatically under RAM pressure and
 * cleanly terminated on runtime shutdown. Never used for sandboxed runs.
 */
export class CodexPrewarmer {
  private idle = new IdleProviders<CodexSpare>(async (spare) => {
    spare.rpc.dispose()
    spare.child.stdin?.end()
    await stopOwnedChild(spare.child).catch(() => undefined)
  })
  private pending?: Promise<void>
  private pendingAbort?: AbortController
  private stopped = false
  private generation = 0
  private unavailableKey?: string
  private template?: CodexSpareTemplate

  constructor(private start: StartCodexSpare = defaultStartCodexSpare) {}

  remember(template: CodexSpareTemplate) {
    this.template = template
  }

  has(key?: string): boolean {
    const spare = this.idle.get('spare')
    if (!spare) return false
    return key ? spare.key === key : true
  }

  prepare() {
    if (this.stopped || releaseIdleProvider() || !this.template) return
    const template = this.template
    const existing = this.idle.get('spare')
    if (existing) {
      if (existing.key === template.key) return
      this.idle.delete('spare')
      existing.rpc.dispose()
      void stopOwnedChild(existing.child).catch(() => undefined)
    }
    if (this.pending) {
      this.generation++
      this.pendingAbort?.abort()
      this.pending = undefined
    }
    if (this.unavailableKey === template.key) return
    const generation = this.generation
    const controller = new AbortController()
    this.pendingAbort = controller
    this.pending = (async () => {
      try {
        const spare = await this.start(template, controller.signal)
        if (this.stopped || generation !== this.generation || releaseIdleProvider()) {
          spare.rpc.dispose()
          spare.child.stdin?.end()
          await stopOwnedChild(spare.child).catch(() => undefined)
          return
        }
        this.idle.set('spare', spare)
        spare.child.once('exit', () => {
          if (this.idle.get('spare') === spare) this.idle.delete('spare')
        })
        await this.idle.prune()
      } catch (error) {
        if (!controller.signal.aborted && !this.stopped) {
          this.unavailableKey = template.key
          console.warn(
            'Codex prewarming unavailable:',
            error instanceof Error ? error.message : String(error),
          )
        }
      } finally {
        if (this.pendingAbort === controller) {
          this.pendingAbort = undefined
          this.pending = undefined
        }
      }
    })()
  }

  claim(key: string): CodexSpare | undefined {
    const spare = this.idle.get('spare')
    this.idle.delete('spare')
    this.generation++
    if (!spare) return undefined
    if (spare.key !== key || spare.child.exitCode !== null || releaseIdleProvider()) {
      spare.rpc.dispose()
      void stopOwnedChild(spare.child).catch(() => undefined)
      return undefined
    }
    return spare
  }

  async waitForPending(): Promise<void> {
    await this.pending
  }

  async dispose(): Promise<void> {
    this.stopped = true
    this.generation++
    this.pendingAbort?.abort()
    this.pendingAbort = undefined
    const pending = this.pending
    this.pending = undefined
    if (pending) {
      await Promise.race([pending.catch(() => undefined), new Promise((r) => setTimeout(r, 1500))])
    }
    const spare = this.idle.get('spare')
    this.idle.clear()
    if (spare) {
      spare.rpc.dispose()
      spare.child.stdin?.end()
      await stopOwnedChild(spare.child).catch(() => undefined)
    }
  }
}
