import type { ClickCount } from './types'

const LINE_MODE = 1
const PAGE_MODE = 2
const MULTI_CLICK_MS = 500
const MULTI_CLICK_DISTANCE_PX = 4

/** Turns wheel deltas into whole lines and carries the rest, so slow trackpad drags still move. */
export class WheelLines {
  private remainder = 0

  take(
    { deltaY, deltaMode }: Pick<WheelEvent, 'deltaY' | 'deltaMode'>,
    { cellHeight, rows }: { cellHeight: number; rows: number },
  ): number {
    const lines =
      deltaMode === LINE_MODE
        ? deltaY
        : deltaMode === PAGE_MODE
          ? deltaY * rows
          : deltaY / cellHeight
    const reversed = lines * this.remainder < 0
    const total = reversed ? lines : this.remainder + lines
    const whole = Math.trunc(total)
    this.remainder = total - whole
    return whole
  }
}

/** Pointer events carry no click count, so this counts presses that land together. */
export class ClickCounter {
  private last: { at: number; x: number; y: number; clicks: ClickCount } | undefined

  press({ timeStamp, clientX, clientY }: Pick<MouseEvent, 'timeStamp' | 'clientX' | 'clientY'>) {
    const { last } = this
    const repeated =
      last !== undefined &&
      timeStamp - last.at < MULTI_CLICK_MS &&
      Math.abs(clientX - last.x) <= MULTI_CLICK_DISTANCE_PX &&
      Math.abs(clientY - last.y) <= MULTI_CLICK_DISTANCE_PX
    const clicks = repeated ? NEXT_CLICK[last.clicks] : 1
    this.last = { at: timeStamp, x: clientX, y: clientY, clicks }
    return clicks
  }

  /** A press that does not select, such as one the program receives, ends the sequence. */
  reset() {
    this.last = undefined
  }
}

const NEXT_CLICK: Record<ClickCount, ClickCount> = { 1: 2, 2: 3, 3: 1 }
