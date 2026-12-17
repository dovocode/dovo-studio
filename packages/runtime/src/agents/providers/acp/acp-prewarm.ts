import { tmpdir } from 'node:os'
import type { ClientCapabilities } from '@agentclientprotocol/sdk/unstable'
import type { AcpLaunch } from '../../execution/types.js'
import { IdleProviders, releaseIdleProvider } from '../../execution/warm-processes.js'
import type { AcpClient } from './acp-client.js'
import { initializeAcp, openAcpConnection, type AcpInitialization } from './acp-connection.js'

export interface AcpSpareTemplate {
  key: string
  launch: AcpLaunch
  capabilities: ClientCapabilities
}

export interface AcpSpare {
  key: string
  connection: ReturnType<typeof openAcpConnection>
  client: AcpClient
  initialization: AcpInitialization
}

type StartAcpSpare = (template: AcpSpareTemplate, signal: AbortSignal) => Promise<AcpSpare>

async function defaultStartAcpSpare(
  template: AcpSpareTemplate,
  signal: AbortSignal,
): Promise<AcpSpare> {
  signal.throwIfAborted()
  const client: AcpClient = {
    requestPermission: () => ({ outcome: { outcome: 'cancelled' } }),
    sessionUpdate: () => {},
  }
  const connection = openAcpConnection(template.launch, client, tmpdir(), signal)
  const onAbort = () => {
    void connection.close().catch(() => undefined)
  }
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    const initialization = await initializeAcp(connection, template.capabilities)
    if (signal.aborted) {
      await connection.close().catch(() => undefined)
      throw new Error('ACP prewarm aborted')
    }
    return { key: template.key, connection, client, initialization }
  } catch (error) {
    await connection.close().catch(() => undefined)
    throw error
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

/**
 * Bounded multi-slot prewarmer for host ACP processes (such as `agy acp`).
 * Keeps initialized processes ready so new threads and parallel subagents skip process spawn +
 * `initialize` (~115ms) and rebind their live `AcpClient` handlers before `session/new`.
 */
export class AcpPrewarmer {
  private idle = new IdleProviders<AcpSpare>(async (spare) => {
    await spare.connection.close().catch(() => undefined)
  })
  private pending = new Set<Promise<void>>()
  private pendingAborts = new Set<AbortController>()
  private slotSequence = 0
  private stopped = false
  private generation = 0
  private unavailableKey?: string
  private unavailableUntil = 0
  private pendingKey?: string
  private template?: AcpSpareTemplate

  constructor(
    private start: StartAcpSpare = defaultStartAcpSpare,
    private maxSpares = 2,
  ) {}

  remember(template: AcpSpareTemplate) {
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
      if (existing.key === template.key && !existing.connection.signal.aborted) {
        matching++
      } else {
        this.idle.delete(slotId)
        void existing.connection.close().catch(() => undefined)
      }
    }
    if (this.pending.size > 0 && this.pendingKey !== template.key) {
      this.generation++
      for (const controller of this.pendingAborts) controller.abort()
      this.pendingAborts.clear()
      this.pending.clear()
      this.pendingKey = undefined
    }
    if (this.unavailableKey === template.key && Date.now() < this.unavailableUntil) return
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
          if (
            this.stopped ||
            generation !== this.generation ||
            releaseIdleProvider() ||
            spare.connection.signal.aborted
          ) {
            await spare.connection.close().catch(() => undefined)
            return
          }
          const slotId = `spare:${++this.slotSequence}`
          this.idle.set(slotId, spare)
          void spare.connection.exited
            .catch(() => undefined)
            .finally(() => {
              if (this.idle.get(slotId) === spare) this.idle.delete(slotId)
            })
          await this.idle.prune()
        } catch (error) {
          if (!controller.signal.aborted && !this.stopped) {
            this.unavailableKey = template.key
            this.unavailableUntil = Date.now() + 60_000
            console.warn(
              'ACP prewarming unavailable:',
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

  claim(key: string): AcpSpare | undefined {
    for (const [slotId, spare] of [...this.idle.entries()]) {
      this.idle.delete(slotId)
      if (spare.key === key && !spare.connection.signal.aborted && !releaseIdleProvider()) {
        return spare
      }
      void spare.connection.close().catch(() => undefined)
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
      await spare.connection.close().catch(() => undefined)
    }
  }
}
