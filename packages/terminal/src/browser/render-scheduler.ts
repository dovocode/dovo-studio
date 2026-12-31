/** A program that stops inside a synchronized update must not freeze its terminal. */
export const SYNCHRONIZED_UPDATE_LIMIT_MS = 500
/** Output this soon after the user acts is most likely the echo they are waiting for. */
export const INTERACTIVE_OUTPUT_WINDOW_MS = 200
/** Collects the chunks of one burst into a single paint. */
export const OUTPUT_COALESCE_MS = 16

/**
 * What parsed output leaves on screen. Programs mark whole frames with DEC mode 2026:
 * `finished` ends such an update, `unfinished` stops inside one, `plain` has neither.
 */
export type ParsedOutput = 'plain' | 'finished' | 'unfinished'

/**
 * Decides when terminal changes reach the screen.
 *
 * | State     | Meaning                                            | Paints            |
 * | --------- | -------------------------------------------------- | ----------------- |
 * | `open`    | The screen is between DEC 2026 updates.            | As scheduled      |
 * | `held`    | An update is in progress. The last frame stays up. | At the deadline   |
 * | `overdue` | The update passed its deadline without ending.     | As scheduled      |
 */
export class RenderScheduler {
  private state: 'open' | 'held' | 'overdue' = 'open'
  private paintTimer: ReturnType<typeof setTimeout> | undefined
  private paintDueAt = Infinity
  private deadlineTimer: ReturnType<typeof setTimeout> | undefined
  private lastInputAt = -Infinity
  private lastPaintAt = -Infinity

  constructor(private readonly paint: () => void) {}

  /** The user sent something to the program. */
  input() {
    this.lastInputAt = performance.now()
  }

  output(parsed: ParsedOutput) {
    if (parsed === 'unfinished') {
      if (this.state === 'open') this.hold()
      else if (this.state === 'overdue') this.schedule(this.outputDelay())
      return
    }
    const frameIsComplete = parsed === 'finished' || this.state !== 'open'
    this.release()
    this.schedule(frameIsComplete ? this.completeFrameDelay() : this.outputDelay())
  }

  /** The user changed the view: scroll position, selection, focus or visibility. */
  viewChanged() {
    if (this.state !== 'held') this.schedule(0)
  }

  /**
   * Shows a finished frame that is already due. Without this, a program that sends
   * back-to-back updates split across chunks would stay held from one to the next.
   */
  paintIfDue() {
    if (this.paintDueAt <= performance.now()) this.paintNow()
  }

  /** The canvas lost its pixels, so there is no finished frame to keep on screen. */
  paintNow() {
    this.cancelPaint()
    this.lastPaintAt = performance.now()
    this.paint()
  }

  dispose() {
    this.cancelPaint()
    this.release()
  }

  private outputDelay() {
    const interactive = performance.now() - this.lastInputAt < INTERACTIVE_OUTPUT_WINDOW_MS
    return interactive ? 0 : OUTPUT_COALESCE_MS
  }

  /** Nothing is missing from a complete frame, so it waits only to keep the paint rate bounded. */
  private completeFrameDelay() {
    const sinceLastPaint = performance.now() - this.lastPaintAt
    return Math.min(this.outputDelay(), Math.max(0, OUTPUT_COALESCE_MS - sinceLastPaint))
  }

  private hold() {
    this.cancelPaint()
    this.state = 'held'
    this.deadlineTimer = setTimeout(() => {
      this.state = 'overdue'
      this.paintNow()
    }, SYNCHRONIZED_UPDATE_LIMIT_MS)
  }

  private release() {
    clearTimeout(this.deadlineTimer)
    this.state = 'open'
  }

  private schedule(delay: number) {
    const dueAt = performance.now() + delay
    if (this.paintDueAt <= dueAt) return
    clearTimeout(this.paintTimer)
    this.paintDueAt = dueAt
    this.paintTimer = setTimeout(() => this.paintNow(), delay)
  }

  private cancelPaint() {
    clearTimeout(this.paintTimer)
    this.paintDueAt = Infinity
  }
}
