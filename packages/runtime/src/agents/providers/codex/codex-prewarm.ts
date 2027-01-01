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
 * Bounded multi-slot prewarmer for host Codex `app-server` processes. Backed by the shared
 * `IdleProviders` memory-pressure pool so spares are evicted automatically under RAM pressure and
 * cleanly terminated on runtime shutdown. Never used for sandboxed runs.
 */
export class CodexPrewarmer {
  private idle = new IdleProviders<CodexSpare>(async (spare) => {
    spare.rpc.dispose()
    spare.child.stdin?.end()
    await stopOwnedChild(spare.child).catch(() => undefined)
  })
  private pending = new Set<Promise<void>>()
  private pendingAborts = new Set<AbortController>()
  private slotSequence = 0
  private stopped = false
  private generation = 0
  private unavailableBackoff = new Map<string, { until: number; failures: number }>()
  private pendingKey?: string
  private template?: CodexSpareTemplate

  constructor(
    private start: StartCodexSpare = defaultStartCodexSpare,
    private maxSpares = 2,
    private now: () => number = Date.now,
    private baseCooldownMs = 60_000,
    private maxCooldownMs = 5 * 60_000,
  ) {}

  remember(template: CodexSpareTemplate) {
    this.template = template
  }

  has(key?: string): boolean {
    for (const spare of this.idle.values()) {
      if (!key || spare.key === key) return true
    }
    return false
  }

  prepare(targetCount = 1) {
    if (this.stopped || releaseIdleProvider() || !this.template) return
    const template = this.template
    const desired = Math.max(1, Math.min(this.maxSpares, targetCount))
    let matching = 0
    for (const [slotId, existing] of [...this.idle.entries()]) {
      if (existing.key === template.key && existing.child.exitCode === null) {
        matching++
      } else {
        this.idle.delete(slotId)
        existing.rpc.dispose()
        void stopOwnedChild(existing.child).catch(() => undefined)
      }
    }
    if (this.pending.size > 0 && this.pendingKey !== template.key) {
      this.generation++
      for (const controller of this.pendingAborts) controller.abort()
      this.pendingAborts.clear()
      this.pending.clear()
      this.pendingKey = undefined
    }
    const backoff = this.unavailableBackoff.get(template.key)
    if (backoff && this.now() < backoff.until) return
    const needed = desired - matching - this.pending.size
    if (needed <= 0) return
    this.pendingKey = template.key
    const generation = this.generation
    for (let i = 0; i < needed; i++) {
      const controller = new AbortController()
      this.pendingAborts.add(controller)
      const promise = (async () => {
        try {
          const spare = await this.start(template, controller.signal)
          if (this.stopped || generation !== this.generation || releaseIdleProvider()) {
            spare.rpc.dispose()
            spare.child.stdin?.end()
            await stopOwnedChild(spare.child).catch(() => undefined)
            return
          }
          this.unavailableBackoff.delete(template.key)
          const slotId = `spare:${++this.slotSequence}`
          this.idle.set(slotId, spare)
          spare.child.once('exit', () => {
            if (this.idle.get(slotId) === spare) this.idle.delete(slotId)
          })
          await this.idle.prune()
        } catch (error) {
          if (!controller.signal.aborted && !this.stopped) {
            const prev = this.unavailableBackoff.get(template.key)?.failures ?? 0
            const failures = prev + 1
            const delayMs = Math.min(this.maxCooldownMs, this.baseCooldownMs * 2 ** (failures - 1))
            this.unavailableBackoff.set(template.key, { until: this.now() + delayMs, failures })
            console.warn(
              'Codex prewarming unavailable:',
              error instanceof Error ? error.message : String(error),
            )
          }
        }
      })().finally(() => {
        this.pendingAborts.delete(controller)
        this.pending.delete(promise)
      })
      this.pending.add(promise)
    }
  }

  claim(key: string): CodexSpare | undefined {
    for (const [slotId, spare] of [...this.idle.entries()]) {
      if (spare.key === key && spare.child.exitCode === null && !releaseIdleProvider()) {
        this.idle.delete(slotId)
        return spare
      }
      this.idle.delete(slotId)
      spare.rpc.dispose()
      void stopOwnedChild(spare.child).catch(() => undefined)
    }
    return undefined
  }

  async waitForPending(): Promise<void> {
    await Promise.allSettled([...this.pending])
  }

  async dispose(): Promise<void> {
    this.stopped = true
    this.generation++
    for (const controller of this.pendingAborts) controller.abort()
    this.pendingAborts.clear()
    const inflight = [...this.pending]
    this.pending.clear()
    if (inflight.length) {
      await Promise.race([Promise.allSettled(inflight), new Promise((r) => setTimeout(r, 1500))])
    }
    const spares = [...this.idle.values()]
    this.idle.clear()
    for (const spare of spares) {
      spare.rpc.dispose()
      spare.child.stdin?.end()
      await stopOwnedChild(spare.child).catch(() => undefined)
    }
  }
}
