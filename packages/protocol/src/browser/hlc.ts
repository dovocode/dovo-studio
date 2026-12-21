/**
 * Hybrid Logical Clock (HLC) for causal, drift-bounded ordering in offline-first encrypted sync.
 * Wire format: `<13-digit-ms>:<4-digit-counter>:<nodeId>` (lexicographically sortable!).
 */

export const MAX_HLC_FUTURE_DRIFT_MS = 60_000

export type HlcTimestamp = {
  readonly wallMs: number
  readonly counter: number
  readonly nodeId: string
}

const HLC_RE = /^(\d{13,16}):(\d{4,6}):([A-Za-z0-9_-]{1,64})$/

export function formatHlc(ts: HlcTimestamp): string {
  const ms = String(Math.max(0, Math.floor(ts.wallMs))).padStart(13, '0')
  const cnt = String(Math.max(0, Math.floor(ts.counter))).padStart(4, '0')
  return `${ms}:${cnt}:${ts.nodeId}`
}

export function parseHlc(raw: string): HlcTimestamp {
  const match = HLC_RE.exec(raw)
  if (!match) throw new Error(`Invalid HLC timestamp: ${raw}`)
  const wallMs = Number(match[1])
  const counter = Number(match[2])
  if (!Number.isSafeInteger(wallMs) || !Number.isSafeInteger(counter) || counter > 0xffff) {
    throw new Error(`HLC timestamp components out of range: ${raw}`)
  }
  return { wallMs, counter, nodeId: match[3]! }
}

/** Total strict order on HLC timestamps: wallMs -> counter -> nodeId. */
export function compareHlc(a: HlcTimestamp | string, b: HlcTimestamp | string): -1 | 0 | 1 {
  const lhs = typeof a === 'string' ? parseHlc(a) : a
  const rhs = typeof b === 'string' ? parseHlc(b) : b
  if (lhs.wallMs !== rhs.wallMs) return lhs.wallMs < rhs.wallMs ? -1 : 1
  if (lhs.counter !== rhs.counter) return lhs.counter < rhs.counter ? -1 : 1
  if (lhs.nodeId !== rhs.nodeId) return lhs.nodeId < rhs.nodeId ? -1 : 1
  return 0
}

export function createHlcClock(nodeId: string, nowFn: () => number = () => Date.now()) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(nodeId)) {
    throw new Error(`Invalid HLC nodeId: ${nodeId}`)
  }
  let state: HlcTimestamp = { wallMs: 0, counter: 0, nodeId }

  return {
    current: (): HlcTimestamp => state,
    tick(): HlcTimestamp {
      const physical = Math.max(0, Math.floor(nowFn()))
      if (physical > state.wallMs) {
        state = { wallMs: physical, counter: 0, nodeId }
      } else {
        if (state.counter >= 0xffff) {
          throw new Error('HLC logical counter overflow')
        }
        state = { wallMs: state.wallMs, counter: state.counter + 1, nodeId }
      }
      return state
    },
    receive(remoteRaw: HlcTimestamp | string): HlcTimestamp {
      const remote = typeof remoteRaw === 'string' ? parseHlc(remoteRaw) : remoteRaw
      const physical = Math.max(0, Math.floor(nowFn()))
      if (remote.wallMs > physical + MAX_HLC_FUTURE_DRIFT_MS) {
        throw new Error(
          `Rejected remote HLC timestamp too far in the future (${remote.wallMs - physical}ms drift)`,
        )
      }
      if (physical > state.wallMs && physical > remote.wallMs) {
        state = { wallMs: physical, counter: 0, nodeId }
      } else if (state.wallMs === remote.wallMs) {
        state = {
          wallMs: state.wallMs,
          counter: Math.max(state.counter, remote.counter) + 1,
          nodeId,
        }
      } else if (state.wallMs > remote.wallMs) {
        state = { wallMs: state.wallMs, counter: state.counter + 1, nodeId }
      } else {
        state = { wallMs: remote.wallMs, counter: remote.counter + 1, nodeId }
      }
      return state
    },
  }
}
