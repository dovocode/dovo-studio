type Waiting = {
  signal: AbortSignal
  ready: () => void
  reject: (reason: unknown) => void
  position: (position: number) => void
  abort: () => void
}

/** Reserve one slot for direct conversation work. Never interrupt a running provider. */
export class WorkerCapacity {
  private waiting: Waiting[] = []
  private timer?: ReturnType<typeof setTimeout>
  constructor(private available: () => boolean) {}

  acquire(signal: AbortSignal, granted: () => void, position: (position: number) => void) {
    signal.throwIfAborted()
    return new Promise<void>((resolve, reject) => {
      const entry: Waiting = {
        signal,
        position,
        reject,
        ready: () => {
          granted()
          resolve()
        },
        abort: () => {
          this.waiting = this.waiting.filter((item) => item !== entry)
          signal.removeEventListener('abort', entry.abort)
          reject(signal.reason)
          this.drain()
        },
      }
      this.waiting.push(entry)
      signal.addEventListener('abort', entry.abort, { once: true })
      this.drain()
    })
  }
  drain() {
    clearTimeout(this.timer)
    this.timer = undefined
    try {
      while (this.waiting.length && this.available()) {
        const entry = this.waiting.shift()!
        entry.signal.removeEventListener('abort', entry.abort)
        try {
          entry.ready()
        } catch (error) {
          entry.reject(error)
        }
      }
      for (let index = 0; index < this.waiting.length;) {
        const entry = this.waiting[index]!
        try {
          entry.position(index + 1)
          index++
        } catch (error) {
          this.waiting.splice(index, 1)
          entry.signal.removeEventListener('abort', entry.abort)
          entry.reject(error)
        }
      }
    } finally {
      if (this.waiting.length && !this.timer) {
        this.timer = setTimeout(() => {
          try {
            this.drain()
          } catch (error) {
            console.error('[worker-capacity] drain failed:', error)
          }
        }, 1000)
        this.timer.unref()
      }
    }
  }
}
