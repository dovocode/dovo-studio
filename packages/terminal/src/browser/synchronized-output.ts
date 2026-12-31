/** DEC private mode 2026. Programs set it while they redraw and reset it when the frame is done. */
export const SYNCHRONIZED_OUTPUT_MODE = 2026

const ESCAPE = 0x1b
const MODE_PREFIX = Array.from('\x1b[?2026', (char) => char.charCodeAt(0))
const SET = 'h'.charCodeAt(0)
const RESET = 'l'.charCodeAt(0)

/** The last place in `data` where a synchronized update starts or ends. */
export function lastUpdateBoundary(
  data: Uint8Array,
): { action: 'start' | 'end'; at: number } | undefined {
  for (let at = data.lastIndexOf(ESCAPE); at >= 0; at = lastEscapeBefore(data, at)) {
    if (!MODE_PREFIX.every((byte, offset) => data[at + offset] === byte)) continue
    const action = data[at + MODE_PREFIX.length]
    if (action === SET) return { action: 'start', at }
    if (action === RESET) return { action: 'end', at }
  }
  return undefined
}

function lastEscapeBefore(data: Uint8Array, index: number) {
  // A negative start index counts from the end, so index 0 needs its own answer.
  return index === 0 ? -1 : data.lastIndexOf(ESCAPE, index - 1)
}
