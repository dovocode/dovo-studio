import type { ChildProcess } from 'node:child_process'
import {
  prewarm,
  type Options,
  type SpareProcess,
  type Query,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk/core'
import type { AgentRun } from '../../execution/types.js'
import {
  IdleProviders,
  releaseIdleProvider,
  stripVolatilePrewarmEnv,
} from '../../execution/warm-processes.js'
import { nativeWait } from '../shared/native.js'

export type ClaudeBinding = {
  child?: ChildProcess
  activeRun: (agentId?: string, signal?: AbortSignal) => AgentRun | undefined
  capabilities: { unanswered: boolean }
}

// Callbacks are rebound through a provider-owned closure, never shared across active sessions.
export class ClaudePrewarmer {
  private idle = new IdleProviders<{
    spare: SpareProcess
    key: string
    bind: (value: ClaudeBinding) => void
  }>(async ({ spare }) => spare.close())
  private pending = new Set<Promise<void>>()
  private slotSequence = 0
  private stopped = false
  private generation = 0
  private unavailableBackoff = new Map<string, { until: number; failures: number }>()
  private pendingKey?: string
  private template?: () => { options: Options; bind: (value: ClaudeBinding) => void }
  constructor(
    private start = prewarm,
    private maxSpares = 3,
    private now: () => number = Date.now,
    private baseCooldownMs = 60_000,
    private maxCooldownMs = 5 * 60_000,
  ) {}
  private host(options: Options): Options {
    const {
      cwd: _cwd,
      additionalDirectories: _directories,
      model: _model,
      effort: _effort,
      resume: _resume,
      abortController: _abort,
      ...host
    } = options
    return {
      ...host,
      ...(host.env ? { env: stripVolatilePrewarmEnv(host.env) } : {}),
      systemPrompt:
        typeof host.systemPrompt === 'object' &&
        !Array.isArray(host.systemPrompt) &&
        host.systemPrompt.type === 'preset'
          ? { ...host.systemPrompt, append: '' }
          : host.systemPrompt,
      extraArgs: Object.fromEntries(
        Object.entries(host.extraArgs ?? {}).filter(([key]) => key !== 'mcp-config'),
      ),
      mcpServers: {},
    }
  }
  private key(options: Options) {
    return JSON.stringify(this.host(options), (_key, value: unknown) =>
      typeof value === 'function' ? undefined : value,
    )
  }
  remember(template: () => { options: Options; bind: (value: ClaudeBinding) => void }) {
    this.template = template
  }
  prepare(targetCount = 1) {
    if (this.stopped || releaseIdleProvider() || !this.template) return
    const firstTemplate = this.template()
    const key = this.key(firstTemplate.options)
    const desired = Math.max(1, Math.min(this.maxSpares, targetCount))
    let matching = 0
    for (const [slotId, existing] of [...this.idle.entries()]) {
      if (existing.key === key) {
        matching++
      } else {
        this.idle.delete(slotId)
        existing.spare.close()
      }
    }
    if (this.pending.size > 0 && this.pendingKey !== key) {
      this.generation++
      this.pending.clear()
      this.pendingKey = undefined
    }
    const backoff = this.unavailableBackoff.get(key)
    if (backoff && this.now() < backoff.until) return
    const needed = desired - matching - this.pending.size
    if (needed <= 0) return
    this.pendingKey = key
    const generation = this.generation
    for (let i = 0; i < needed; i++) {
      const template = i === 0 ? firstTemplate : this.template()
      const promise = (async () => {
        try {
          const spare = await this.start({
            options: this.host(template.options),
            initializeTimeoutMs: 15_000,
          })
          // A parked process's rejected claim must always have an observer.
          void spare.claimed.catch(() => {})
          if (this.stopped || generation !== this.generation || releaseIdleProvider()) {
            spare.close()
            return
          }
          this.unavailableBackoff.delete(key)
          const slotId = `spare:${++this.slotSequence}`
          const record = { spare, key, bind: template.bind }
          this.idle.set(slotId, record)
          void spare.exited.then(() => {
            if (this.idle.get(slotId) === record) this.idle.delete(slotId)
          })
          await this.idle.prune()
        } catch (error) {
          const prev = this.unavailableBackoff.get(key)?.failures ?? 0
          const failures = prev + 1
          const delayMs = Math.min(this.maxCooldownMs, this.baseCooldownMs * 2 ** (failures - 1))
          this.unavailableBackoff.set(key, { until: this.now() + delayMs, failures })
          console.warn(
            'Claude prewarming unavailable:',
            error instanceof Error ? error.message : String(error),
          )
        }
      })().finally(() => {
        this.pending.delete(promise)
      })
      this.pending.add(promise)
    }
  }
  async claim(
    options: Options,
    binding: ClaudeBinding,
    prompt: string | AsyncIterable<SDKUserMessage>,
    signal?: AbortSignal,
  ): Promise<Query | undefined> {
    const wantedKey = this.key(options)
    let record:
      | { spare: SpareProcess; key: string; bind: (value: ClaudeBinding) => void }
      | undefined
    for (const [slotId, candidate] of [...this.idle.entries()]) {
      this.idle.delete(slotId)
      if (candidate.key === wantedKey && !releaseIdleProvider() && !options.resume) {
        record = candidate
        break
      }
      candidate.spare.close()
    }
    if (!record) return
    record.bind(binding)
    const abort = () => record.spare.close()
    if (signal?.aborted) {
      record.spare.close()
      signal.throwIfAborted()
    }
    signal?.addEventListener('abort', abort, { once: true })
    try {
      const stream = record.spare.claim({
        prompt,
        options: {
          cwd: options.cwd!,
          additionalDirectories: options.additionalDirectories,
          model: options.model,
          permissionMode: options.permissionMode,
          ...(options.effort ? { settings: { effortLevel: options.effort } } : {}),
          ...(typeof options.systemPrompt === 'object' &&
          !Array.isArray(options.systemPrompt) &&
          options.systemPrompt.type === 'preset'
            ? { appendSystemPrompt: options.systemPrompt.append }
            : {}),
        },
      })
      await nativeWait(record.spare.claimed, signal ?? new AbortController().signal, 15_000)
      signal?.throwIfAborted()
      return stream
    } catch (error) {
      record.spare.close()
      signal?.throwIfAborted()
      // This rejection means a session already started. Retrying could execute twice.
      if (error instanceof Error && error.message.startsWith('option_not_applied')) throw error
      console.warn(
        'Claude spare refused the session; starting normally:',
        error instanceof Error ? error.message : String(error),
      )
      return undefined
    } finally {
      signal?.removeEventListener('abort', abort)
    }
  }
  async dispose() {
    this.stopped = true
    this.generation++
    this.template = undefined
    for (const slotId of [...this.idle.entries()].map(([id]) => id)) await this.idle.release(slotId)
    const inflight = [...this.pending]
    this.pending.clear()
    if (inflight.length) {
      await Promise.race([Promise.allSettled(inflight), new Promise((r) => setTimeout(r, 1500))])
    }
  }
}
