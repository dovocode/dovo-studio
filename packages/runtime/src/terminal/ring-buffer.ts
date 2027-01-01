export interface TerminalOutputCursorInfo {
  baseOffset: number
  headOffset: number
  retainedBytes: number
  capacityBytes: number
}

export interface TerminalOutputSlice {
  mode: 'delta' | 'rebase'
  data: string
  baseOffset: number
  headOffset: number
  nextCursor: number
  droppedBytes: number
}

/**
 * Bounded per-PTY retained UTF-8 ring buffer with monotonic byte cursors.
 *
 * Guarantees:
 * - Strictly in memory (never written to SQLite or RuntimeSnapshot).
 * - Each subscriber tracks its own monotonic byte cursor independently.
 * - A slow subscriber that falls behind `baseOffset` receives `mode: 'rebase'` instead of
 *   pausing the PTY or stalling fast subscribers.
 */
export class TerminalOutputRingBuffer {
  private readonly chunks: Array<{ startOffset: number; buf: Buffer }> = []
  private _baseOffset = 0
  private _headOffset = 0
  private _retainedBytes = 0

  constructor(private readonly capacityBytes = 512 * 1024) {
    if (!Number.isInteger(capacityBytes) || capacityBytes < 1024) {
      throw new Error('TerminalOutputRingBuffer capacityBytes must be an integer >= 1024')
    }
  }

  get baseOffset(): number {
    return this._baseOffset
  }

  get headOffset(): number {
    return this._headOffset
  }

  get retainedBytes(): number {
    return this._retainedBytes
  }

  cursorInfo(): TerminalOutputCursorInfo {
    return {
      baseOffset: this._baseOffset,
      headOffset: this._headOffset,
      retainedBytes: this._retainedBytes,
      capacityBytes: this.capacityBytes,
    }
  }

  /** Discard retained history while advancing `baseOffset` to `headOffset` so stale cursors rebase. */
  reset(): void {
    this.chunks.length = 0
    this._baseOffset = this._headOffset
    this._retainedBytes = 0
  }

  append(chunk: string): { startOffset: number; endOffset: number } {
    if (!chunk.length) {
      return { startOffset: this._headOffset, endOffset: this._headOffset }
    }
    const raw = Buffer.from(chunk, 'utf8')
    const startOffset = this._headOffset
    const endOffset = startOffset + raw.length
    this._headOffset = endOffset

    if (raw.length >= this.capacityBytes) {
      const tail = raw.subarray(raw.length - this.capacityBytes)
      this.chunks.length = 0
      this._baseOffset = endOffset - tail.length
      this._retainedBytes = tail.length
      this.chunks.push({ startOffset: this._baseOffset, buf: Buffer.from(tail) })
      return { startOffset, endOffset }
    }

    this.chunks.push({ startOffset, buf: raw })
    this._retainedBytes += raw.length

    while (this._retainedBytes > this.capacityBytes && this.chunks.length > 0) {
      const overflow = this._retainedBytes - this.capacityBytes
      const first = this.chunks[0]!
      if (first.buf.length <= overflow) {
        this.chunks.shift()
        this._retainedBytes -= first.buf.length
        this._baseOffset = first.startOffset + first.buf.length
      } else {
        const sliced = Buffer.from(first.buf.subarray(overflow))
        this.chunks[0] = { startOffset: first.startOffset + overflow, buf: sliced }
        this._retainedBytes -= overflow
        this._baseOffset = first.startOffset + overflow
      }
    }
    return { startOffset, endOffset }
  }

  /**
   * Read retained output from `cursor`.
   * - When `cursor >= baseOffset`: returns incremental `delta` without data loss.
   * - When `cursor < baseOffset` (or omitted): returns `rebase` with current retained window and `droppedBytes`.
   */
  readFrom(cursor?: number): TerminalOutputSlice {
    if (cursor === undefined || cursor < this._baseOffset) {
      const droppedBytes =
        cursor === undefined ? 0 : Math.max(0, this._baseOffset - Math.max(0, cursor))
      const data = this.concatFrom(this._baseOffset)
      return {
        mode: 'rebase',
        data,
        baseOffset: this._baseOffset,
        headOffset: this._headOffset,
        nextCursor: this._headOffset,
        droppedBytes,
      }
    }
    if (cursor >= this._headOffset) {
      return {
        mode: 'delta',
        data: '',
        baseOffset: this._baseOffset,
        headOffset: this._headOffset,
        nextCursor: this._headOffset,
        droppedBytes: 0,
      }
    }
    const data = this.concatFrom(cursor)
    return {
      mode: 'delta',
      data,
      baseOffset: this._baseOffset,
      headOffset: this._headOffset,
      nextCursor: this._headOffset,
      droppedBytes: 0,
    }
  }

  private concatFrom(fromOffset: number): string {
    if (this.chunks.length === 0) return ''
    const parts: Buffer[] = []
    for (const chunk of this.chunks) {
      const chunkEnd = chunk.startOffset + chunk.buf.length
      if (chunkEnd <= fromOffset) continue
      const sliceStart = Math.max(0, fromOffset - chunk.startOffset)
      parts.push(sliceStart === 0 ? chunk.buf : chunk.buf.subarray(sliceStart))
    }
    if (parts.length === 0) return ''
    return Buffer.concat(parts).toString('utf8')
  }
}

/**
 * Strictly ephemeral drop-oldest media/frame channel for browser, simulator, and desktop streams.
 * Never buffers to disk or SQLite and never applies backpressure onto the producer.
 */
export class EphemeralFrameChannel<T> {
  private readonly queue: T[] = []
  private _dropped = 0

  constructor(private readonly maxFrames = 4) {
    if (maxFrames < 1) throw new Error('EphemeralFrameChannel maxFrames must be >= 1')
  }

  get dropped(): number {
    return this._dropped
  }

  get size(): number {
    return this.queue.length
  }

  push(frame: T): void {
    if (this.queue.length >= this.maxFrames) {
      this.queue.shift()
      this._dropped += 1
    }
    this.queue.push(frame)
  }

  shift(): T | undefined {
    return this.queue.shift()
  }

  drainLatest(): T | undefined {
    if (this.queue.length === 0) return undefined
    const droppedNow = this.queue.length - 1
    this._dropped += droppedNow
    const latest = this.queue[this.queue.length - 1]
    this.queue.length = 0
    return latest
  }
}
