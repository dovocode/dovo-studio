import type { ProviderAcceptance } from './attempt.js'

export interface ProviderDriverCapabilities {
  readonly providerId: string
  readonly protocolVersion: string
  readonly streaming: boolean
  /** Emits independent background native agent work events beyond foreground turns. */
  readonly nativeWorkStream: boolean
  readonly resumeSession: boolean
  readonly midTurnSteer: boolean
  readonly explicitCompactionControl: boolean
  readonly toolCalling: boolean
}

export type TurnStreamEvent =
  | { type: 'accepted'; acceptance: ProviderAcceptance }
  | { type: 'delta'; text: string }
  | { type: 'tool_call'; callId: string; name: string; input: unknown }
  | { type: 'completed'; summary?: string }
  | { type: 'failed'; message: string; retryable?: boolean }
  | { type: 'cancelled' }

export type NativeWorkStreamEvent =
  | { type: 'writer_started'; writerId: string; checkoutDir: string; label?: string }
  | {
      type: 'files_changed'
      writerId: string
      checkoutDir: string
      files: readonly string[]
      afterForegroundTurn: boolean
    }
  | { type: 'writer_stopped'; writerId: string; checkoutDir: string }

/**
 * Dual-stream provider session separating foreground `turns` from background `nativeWork`.
 * Background native agents can continue writing with explicit checkout ownership even after
 * the foreground turn settles.
 */
export interface ProviderSession {
  readonly sessionId: string
  readonly providerId: string
  readonly turns: AsyncIterable<TurnStreamEvent>
  readonly nativeWork: AsyncIterable<NativeWorkStreamEvent>
  cancelTurn(turnId: string): Promise<void>
  close(): Promise<void>
}

export interface ProviderDriver {
  readonly capabilities: ProviderDriverCapabilities
  openSession?: (opts: {
    taskId: string
    cwd: string
    resumeSessionId?: string
  }) => Promise<ProviderSession>
}

export interface ProviderConformanceReport {
  providerId: string
  ok: boolean
  issues: string[]
}

/**
 * Capability-declared registry of agent provider drivers (Claude, Codex, ACP v1/v2, OpenCode v1/v2).
 */
export class ProviderDriverRegistry {
  private readonly drivers = new Map<string, ProviderDriver>()

  constructor() {
    const builtins: ProviderDriverCapabilities[] = [
      {
        providerId: 'claude',
        protocolVersion: 'claude-cli-v2',
        streaming: true,
        nativeWorkStream: true,
        resumeSession: true,
        midTurnSteer: true,
        explicitCompactionControl: true,
        toolCalling: true,
      },
      {
        providerId: 'codex',
        protocolVersion: 'codex-appserver-v2',
        streaming: true,
        nativeWorkStream: true,
        resumeSession: true,
        midTurnSteer: true,
        explicitCompactionControl: true,
        toolCalling: true,
      },
      {
        providerId: 'acp-v1',
        protocolVersion: 'acp-1',
        streaming: true,
        nativeWorkStream: false,
        resumeSession: true,
        midTurnSteer: false,
        explicitCompactionControl: false,
        toolCalling: true,
      },
      {
        providerId: 'acp-v2',
        protocolVersion: 'acp-2',
        streaming: true,
        nativeWorkStream: true,
        resumeSession: true,
        midTurnSteer: true,
        explicitCompactionControl: true,
        toolCalling: true,
      },
      {
        providerId: 'opencode-v1',
        protocolVersion: 'opencode-1',
        streaming: true,
        nativeWorkStream: false,
        resumeSession: true,
        midTurnSteer: false,
        explicitCompactionControl: false,
        toolCalling: true,
      },
      {
        providerId: 'opencode-v2',
        protocolVersion: 'opencode-2',
        streaming: true,
        nativeWorkStream: true,
        resumeSession: true,
        midTurnSteer: true,
        explicitCompactionControl: true,
        toolCalling: true,
      },
    ]
    for (const capabilities of builtins) {
      this.drivers.set(capabilities.providerId, { capabilities })
    }
  }

  register(driver: ProviderDriver): void {
    this.drivers.set(driver.capabilities.providerId, driver)
  }

  get(providerId: string): ProviderDriver | undefined {
    return this.drivers.get(providerId)
  }

  listCapabilities(): ProviderDriverCapabilities[] {
    return [...this.drivers.values()].map((d) => d.capabilities)
  }

  /** Verify driver capability contract invariants (conformance check). */
  verifyConformance(providerId: string): ProviderConformanceReport {
    const driver = this.drivers.get(providerId)
    if (!driver) {
      return { providerId, ok: false, issues: ['Driver not registered'] }
    }
    const issues: string[] = []
    const cap = driver.capabilities
    if (!cap.providerId.trim()) issues.push('Empty providerId')
    if (!cap.protocolVersion.trim()) issues.push('Empty protocolVersion')
    if (cap.midTurnSteer && !cap.streaming) {
      issues.push('midTurnSteer requires streaming=true')
    }
    return { providerId, ok: issues.length === 0, issues }
  }
}
