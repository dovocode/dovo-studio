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
 * Bounded single-slot prewarmer for host ACP processes (such as `agy acp`).
 * Keeps an initialized process ready so new threads skip process spawn + `initialize` (~115ms)
 * and rebind their live `AcpClient` handlers before `session/new`.
 */
export class AcpPrewarmer {
  private idle = new IdleProviders<AcpSpare>(async (spare) => {
    await spare.connection.close().catch(() => undefined)
  })
  private pending?: Promise<void>
  private pendingAbort?: AbortController
  private stopped = false
  private generation = 0
  private unavailableKey?: string
  private template?: AcpSpareTemplate

  constructor(private start: StartAcpSpare = defaultStartAcpSpare) {}

  remember(template: AcpSpareTemplate) {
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
      if (existing.key === template.key && !existing.connection.signal.aborted) return
      this.idle.delete('spare')
      void existing.connection.close().catch(() => undefined)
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
        if (
          this.stopped ||
          generation !== this.generation ||
          releaseIdleProvider() ||
          spare.connection.signal.aborted
        ) {
          await spare.connection.close().catch(() => undefined)
          return
        }
        this.idle.set('spare', spare)
        void spare.connection.exited
          .catch(() => undefined)
          .finally(() => {
            if (this.idle.get('spare') === spare) this.idle.delete('spare')
          })
        await this.idle.prune()
      } catch (error) {
        if (!controller.signal.aborted && !this.stopped) {
          this.unavailableKey = template.key
          console.warn(
            'ACP prewarming unavailable:',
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

  claim(key: string): AcpSpare | undefined {
    const spare = this.idle.get('spare')
    this.idle.delete('spare')
    this.generation++
    if (!spare) return undefined
    if (spare.key !== key || spare.connection.signal.aborted || releaseIdleProvider()) {
      void spare.connection.close().catch(() => undefined)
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
      await spare.connection.close().catch(() => undefined)
    }
  }
}
