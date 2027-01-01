import { errorMessage } from '../errors.js'

export type RuntimeLifecyclePhase =
  | 'initialize'
  | 'verify'
  | 'active'
  | 'stopping'
  | 'draining'
  | 'disposed'

export interface ManagedResourceLease {
  id: string
  kind: 'warm-process' | 'mcp-stdio' | 'session-desktop' | 'sandbox' | 'watcher' | 'other'
  ownerId?: string
  idleTtlMs?: number
  lastActivityAt: number
  isBusy?: () => boolean
  release: () => void | Promise<void>
}

export interface ScheduledJobInfo {
  id: string
  kind: 'interval' | 'deadline'
  intervalMs?: number
  dueAt?: number
  runs: number
  failures: number
  lastError?: string
  lastRunAt?: number
}

/**
 * Tracks live bounded resources (warm processes, stdio MCP servers, Xvfb/CUA sessions,
 * background watchers) with idle eviction and deterministic shutdown release.
 */
export class ResourceLeaseRegistry {
  private readonly leases = new Map<string, ManagedResourceLease>()

  register(
    lease: Omit<ManagedResourceLease, 'lastActivityAt'> & { lastActivityAt?: number },
  ): () => void {
    const entry: ManagedResourceLease = {
      ...lease,
      lastActivityAt: lease.lastActivityAt ?? Date.now(),
    }
    this.leases.set(entry.id, entry)
    return () => {
      if (this.leases.get(entry.id) === entry) {
        this.leases.delete(entry.id)
      }
    }
  }

  heartbeat(id: string, now = Date.now()): boolean {
    const lease = this.leases.get(id)
    if (!lease) return false
    lease.lastActivityAt = now
    return true
  }

  list(): Array<Omit<ManagedResourceLease, 'release' | 'isBusy'>> {
    return [...this.leases.values()].map(({ release: _r, isBusy: _b, ...rest }) => rest)
  }

  async evictIdle(now = Date.now()): Promise<string[]> {
    const evicted: string[] = []
    for (const [id, lease] of [...this.leases.entries()]) {
      if (!lease.idleTtlMs || lease.idleTtlMs <= 0) continue
      if (lease.isBusy?.()) continue
      if (now - lease.lastActivityAt < lease.idleTtlMs) continue
      this.leases.delete(id)
      try {
        await lease.release()
      } catch {
        // Best-effort release on idle eviction.
      }
      evicted.push(id)
    }
    return evicted
  }

  async releaseAll(): Promise<Array<{ id: string; error?: string }>> {
    const entries = [...this.leases.entries()]
    this.leases.clear()
    return Promise.all(
      entries.map(async ([id, lease]) => {
        try {
          await lease.release()
          return { id }
        } catch (error) {
          return { id, error: errorMessage(error) }
        }
      }),
    )
  }
}

/**
 * Activation-gated, error-isolated background scheduler for recurring sweeps and one-shot
 * deadlines. Nothing executes while the runtime is initializing or verifying; errors in one
 * job never crash or stall sibling jobs.
 */
export class DurableScheduler {
  private active = false
  private stopped = false
  private readonly intervals = new Map<
    string,
    {
      intervalMs: number
      fn: () => void | Promise<void>
      timer?: ReturnType<typeof setInterval>
      inFlight?: Promise<void>
      info: ScheduledJobInfo
    }
  >()
  private readonly deadlines = new Map<
    string,
    {
      dueAt: number
      fn: () => void | Promise<void>
      timer?: ReturnType<typeof setTimeout>
      inFlight?: Promise<void>
      info: ScheduledJobInfo
    }
  >()

  registerInterval(id: string, intervalMs: number, fn: () => void | Promise<void>): () => void {
    this.unregister(id)
    const entry = {
      intervalMs: Math.max(50, Math.trunc(intervalMs)),
      fn,
      info: { id, kind: 'interval' as const, intervalMs, runs: 0, failures: 0 },
    }
    this.intervals.set(id, entry)
    if (this.active && !this.stopped) {
      this.armInterval(entry)
    }
    return () => this.unregister(id)
  }

  scheduleDeadline(id: string, dueAtMs: number, fn: () => void | Promise<void>): () => void {
    this.unregister(id)
    const entry = {
      dueAt: dueAtMs,
      fn,
      info: { id, kind: 'deadline' as const, dueAt: dueAtMs, runs: 0, failures: 0 },
    }
    this.deadlines.set(id, entry)
    if (this.active && !this.stopped) {
      this.armDeadline(entry)
    }
    return () => this.unregister(id)
  }

  unregister(id: string): void {
    const interval = this.intervals.get(id)
    if (interval) {
      if (interval.timer) clearInterval(interval.timer)
      this.intervals.delete(id)
    }
    const deadline = this.deadlines.get(id)
    if (deadline) {
      if (deadline.timer) clearTimeout(deadline.timer)
      this.deadlines.delete(id)
    }
  }

  activate(): void {
    if (this.stopped || this.active) return
    this.active = true
    for (const entry of this.intervals.values()) this.armInterval(entry)
    for (const entry of this.deadlines.values()) this.armDeadline(entry)
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.active = false
    const inFlight: Promise<void>[] = []
    for (const entry of this.intervals.values()) {
      if (entry.timer) clearInterval(entry.timer)
      entry.timer = undefined
      if (entry.inFlight) inFlight.push(entry.inFlight)
    }
    for (const entry of this.deadlines.values()) {
      if (entry.timer) clearTimeout(entry.timer)
      entry.timer = undefined
      if (entry.inFlight) inFlight.push(entry.inFlight)
    }
    await Promise.allSettled(inFlight)
    this.intervals.clear()
    this.deadlines.clear()
  }

  status(): ScheduledJobInfo[] {
    return [
      ...[...this.intervals.values()].map((e) => ({ ...e.info })),
      ...[...this.deadlines.values()].map((e) => ({ ...e.info })),
    ]
  }

  private armInterval(entry: {
    intervalMs: number
    fn: () => void | Promise<void>
    timer?: ReturnType<typeof setInterval>
    inFlight?: Promise<void>
    info: ScheduledJobInfo
  }) {
    if (entry.timer || this.stopped) return
    entry.timer = setInterval(() => {
      if (this.stopped || entry.inFlight) return
      entry.inFlight = Promise.resolve()
        .then(() => entry.fn())
        .then(() => {
          entry.info.runs += 1
          entry.info.lastRunAt = Date.now()
          entry.info.lastError = undefined
        })
        .catch((error) => {
          entry.info.failures += 1
          entry.info.lastRunAt = Date.now()
          entry.info.lastError = errorMessage(error)
        })
        .finally(() => {
          entry.inFlight = undefined
        })
    }, entry.intervalMs)
    entry.timer.unref?.()
  }

  private armDeadline(entry: {
    dueAt: number
    fn: () => void | Promise<void>
    timer?: ReturnType<typeof setTimeout>
    inFlight?: Promise<void>
    info: ScheduledJobInfo
  }) {
    if (entry.timer || this.stopped) return
    const delayMs = Math.max(0, Math.min(2_147_483_647, entry.dueAt - Date.now()))
    entry.timer = setTimeout(() => {
      entry.timer = undefined
      if (this.stopped) return
      if (Date.now() < entry.dueAt - 50) {
        this.armDeadline(entry)
        return
      }
      this.deadlines.delete(entry.info.id)
      entry.inFlight = Promise.resolve()
        .then(() => entry.fn())
        .then(() => {
          entry.info.runs += 1
          entry.info.lastRunAt = Date.now()
        })
        .catch((error) => {
          entry.info.failures += 1
          entry.info.lastRunAt = Date.now()
          entry.info.lastError = errorMessage(error)
        })
        .finally(() => {
          entry.inFlight = undefined
        })
    }, delayMs)
    entry.timer.unref?.()
  }
}

/**
 * Explicit runtime lifecycle coordinator:
 * `initialize -> verify -> active -> stopping -> draining -> disposed`.
 *
 * - Background hooks registered via `whenActive` never run during verification or paused startup.
 * - `shutdown()` runs admission stoppers, then drains workers/HTTP concurrently, then runs
 *   final disposers (SQLite last) even if an individual drainer rejects.
 */
export class RuntimeScope {
  private _phase: RuntimeLifecyclePhase = 'initialize'
  private readonly activationHooks: Array<{ name: string; fn: () => void | Promise<void> }> = []
  private readonly admissionStoppers: Array<{ name: string; fn: () => void | Promise<void> }> = []
  private readonly drainers: Array<{ name: string; fn: () => void | Promise<void> }> = []
  private readonly disposers: Array<{ name: string; fn: () => void | Promise<void> }> = []
  private readonly controller = new AbortController()
  private shutdownPromise?: Promise<{
    errors: Array<{ stage: string; name: string; error: string }>
  }>

  readonly scheduler = new DurableScheduler()
  readonly leases = new ResourceLeaseRegistry()

  get phase(): RuntimeLifecyclePhase {
    return this._phase
  }

  get signal(): AbortSignal {
    return this.controller.signal
  }

  get isActive(): boolean {
    return this._phase === 'active'
  }

  enterVerify(): void {
    if (this._phase === 'initialize') {
      this._phase = 'verify'
    }
  }

  whenActive(name: string, fn: () => void | Promise<void>): void {
    if (this._phase === 'stopping' || this._phase === 'draining' || this._phase === 'disposed') {
      return
    }
    if (this._phase === 'active') {
      void Promise.resolve()
        .then(fn)
        .catch((error) => {
          console.error(`[runtime-scope] activation hook "${name}" failed:`, errorMessage(error))
        })
      return
    }
    this.activationHooks.push({ name, fn })
  }

  onStopAdmission(name: string, fn: () => void | Promise<void>): void {
    this.admissionStoppers.push({ name, fn })
  }

  onDrain(name: string, fn: () => void | Promise<void>): void {
    this.drainers.push({ name, fn })
  }

  onDispose(name: string, fn: () => void | Promise<void>): void {
    this.disposers.push({ name, fn })
  }

  async activate(): Promise<Array<{ name: string; error: string }>> {
    if (this._phase !== 'initialize' && this._phase !== 'verify') return []
    this._phase = 'active'
    this.scheduler.activate()
    const hooks = this.activationHooks.splice(0, this.activationHooks.length)
    const errors: Array<{ name: string; error: string }> = []
    for (const hook of hooks) {
      if (this._phase !== 'active') break
      try {
        await hook.fn()
      } catch (error) {
        errors.push({ name: hook.name, error: errorMessage(error) })
      }
    }
    return errors
  }

  shutdown(): Promise<{ errors: Array<{ stage: string; name: string; error: string }> }> {
    if (this.shutdownPromise) return this.shutdownPromise
    this.shutdownPromise = this.runShutdown()
    return this.shutdownPromise
  }

  private async runShutdown(): Promise<{
    errors: Array<{ stage: string; name: string; error: string }>
  }> {
    const errors: Array<{ stage: string; name: string; error: string }> = []
    this.activationHooks.length = 0

    // Stage 1: Stop admission & cancel signal
    this._phase = 'stopping'
    this.controller.abort()
    await Promise.all(
      this.admissionStoppers.map(async (stopper) => {
        try {
          await stopper.fn()
        } catch (error) {
          errors.push({ stage: 'stopping', name: stopper.name, error: errorMessage(error) })
        }
      }),
    )

    // Stage 2: Drain schedulers, leases, and workers concurrently
    this._phase = 'draining'
    await Promise.all([
      this.scheduler.stop().catch((error) => {
        errors.push({ stage: 'draining', name: 'scheduler', error: errorMessage(error) })
      }),
      this.leases.releaseAll().then((results) => {
        for (const r of results) {
          if (r.error) errors.push({ stage: 'draining', name: `lease:${r.id}`, error: r.error })
        }
      }),
      ...this.drainers.map(async (drainer) => {
        try {
          await drainer.fn()
        } catch (error) {
          errors.push({ stage: 'draining', name: drainer.name, error: errorMessage(error) })
        }
      }),
    ])

    // Stage 3: Final disposers in LIFO order (SQLite closes last)
    for (const disposer of [...this.disposers].reverse()) {
      try {
        await disposer.fn()
      } catch (error) {
        errors.push({ stage: 'disposing', name: disposer.name, error: errorMessage(error) })
      }
    }
    this._phase = 'disposed'
    return { errors }
  }
}
