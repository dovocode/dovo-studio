export type WorkerPriority = 'interactive' | 'background'

type Waiting = {
  priority: WorkerPriority
  signal: AbortSignal
  ready: () => void
  reject: (reason: unknown) => void
  position: (position: number) => void
  abort: () => void
}

export interface WorkerCapacityOptions {
  /** Fallback safety timer interval in ms if an external signal is missed. Default: 1000. */
  fallbackPollMs?: number
  /** Optional event source that invokes `onChange` whenever capacity may have freed up. */
  subscribe?: (onChange: () => void) => () => void
}

/** Reserve slots with interactive priority ahead of background automation/Bot work.
 * Uses immediate event-driven wakeups via `notifyAvailable()`/`drain()` plus a safety timer.
 * Never interrupts a running provider. */
export class WorkerCapacity {
  private interactive: Waiting[] = []
  private background: Waiting[] = []
  private timer?: ReturnType<typeof setTimeout>
  private readonly fallbackPollMs: number
  private readonly unsubscribe?: () => void

  constructor(
    private available: () => boolean,
    options: WorkerCapacityOptions = {},
  ) {
    this.fallbackPollMs = options.fallbackPollMs ?? 1000
    if (options.subscribe) {
      this.unsubscribe = options.subscribe(() => this.notifyAvailable())
    }
  }

  get pendingCount(): number {
    return this.interactive.length + this.background.length
  }

  dispose(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.unsubscribe?.()
  }

  /** Event-driven wakeup called whenever a running worker releases a slot. */
  notifyAvailable(): void {
    if (this.pendingCount === 0) return
    this.drain()
  }

  private nextEntry(): Waiting | undefined {
    if (this.interactive.length) return this.interactive.shift()
    return this.background.shift()
  }

  private removeEntry(entry: Waiting): void {
    const lane = entry.priority === 'interactive' ? this.interactive : this.background
    const idx = lane.indexOf(entry)
    if (idx >= 0) lane.splice(idx, 1)
  }

  acquire(
    signal: AbortSignal,
    granted: () => void,
    position: (position: number) => void,
    priority: WorkerPriority = 'interactive',
  ) {
    signal.throwIfAborted()
    return new Promise<void>((resolve, reject) => {
      const entry: Waiting = {
        priority,
        signal,
        position,
        reject,
        ready: () => {
          granted()
          resolve()
        },
        abort: () => {
          this.removeEntry(entry)
          signal.removeEventListener('abort', entry.abort)
          reject(signal.reason)
          this.drain()
        },
      }
      if (priority === 'interactive') this.interactive.push(entry)
      else this.background.push(entry)
      signal.addEventListener('abort', entry.abort, { once: true })
      this.drain()
    })
  }

  drain() {
    clearTimeout(this.timer)
    this.timer = undefined
    try {
      while (this.pendingCount > 0 && this.available()) {
        const entry = this.nextEntry()!
        entry.signal.removeEventListener('abort', entry.abort)
        try {
          entry.ready()
        } catch (error) {
          entry.reject(error)
        }
      }
      let queuePosition = 1
      for (const lane of [this.interactive, this.background]) {
        for (let index = 0; index < lane.length;) {
          const entry = lane[index]!
          try {
            entry.position(queuePosition)
            queuePosition++
            index++
          } catch (error) {
            lane.splice(index, 1)
            entry.signal.removeEventListener('abort', entry.abort)
            entry.reject(error)
          }
        }
      }
    } finally {
      if (this.pendingCount > 0 && !this.timer) {
        this.timer = setTimeout(() => {
          try {
            this.drain()
          } catch (error) {
            console.error('[worker-capacity] drain failed:', error)
          }
        }, this.fallbackPollMs)
        this.timer.unref()
      }
    }
  }
}
