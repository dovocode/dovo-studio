import { snapshotDelta, type RuntimeSnapshot } from '@dovo/protocol'
import { snapshotTag } from './body.js'

type Baseline = { tag: string; snapshot: RuntimeSnapshot }
const baselines = new WeakMap<object, Map<string, Baseline>>()

/** Reuse the same per-device projection and patch format as live sync. Eviction or a
 * runtime restart simply costs a full overview on the next read. */
export function fleetOverview(
  runtime: object,
  deviceId: string,
  snapshot: RuntimeSnapshot,
  after?: string,
) {
  const cache = baselines.get(runtime) ?? new Map<string, Baseline>()
  const before = cache.get(deviceId)
  const tag = snapshotTag(snapshot)!
  cache.delete(deviceId)
  cache.set(deviceId, { tag, snapshot })
  if (cache.size > 4) cache.delete(cache.keys().next().value!)
  baselines.set(runtime, cache)
  if (after === undefined) return snapshot
  if (!before || before.tag !== after || before.snapshot.runtimeId !== snapshot.runtimeId)
    return { kind: 'baseline', tag, snapshot }
  if (tag === after) return { kind: 'unchanged', tag }
  return {
    kind: 'delta',
    base: after,
    tag,
    delta: snapshotDelta(before.snapshot, snapshot, true, true, true, true, true),
  }
}
