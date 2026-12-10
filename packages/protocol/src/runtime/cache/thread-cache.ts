import { Effect, Semaphore } from 'effect'
import { copyRuntimeSnapshotTag, getRuntimeSnapshotTag } from '../../shared/client.js'
import type { Task } from '../../workspace.js'
import { taskBudgetUsage } from '../../tasks/task-budget.js'
import { changedFileFingerprint } from '../../scm/review.js'
import {
  filePreviewSchema,
  savedCheckpointTextPreview,
} from '../../scm/repositories/file-previews.js'
import { savedCheckpointPreviewKey } from './checkpoint-preview-cache.js'
import type { RuntimeSnapshot } from '../connection/runtime.js'
import { runtimeSnapshotCacheSchema, type RuntimeReadCache } from './read-cache.js'
const sizes = new WeakMap<Task, number>()
function taskBytes(task: Task) {
  let size = sizes.get(task)
  if (size === undefined) {
    size = new TextEncoder().encode(JSON.stringify(task)).byteLength
    sizes.set(task, size)
  }
  return size
}

/** Preserve only cached history, while using fresh shell fields for status, drafts and settings. */
export function cachedThread(summary: Task, cached: Task): Task {
  if ((summary.historyRevision ?? 0) !== (cached.historyRevision ?? 0)) return summary
  const messageIds = new Set(cached.messages.map((message) => message.id))
  const ownedTurns = new Set(
    cached.messages.flatMap((message) => (message.turnId ? [message.turnId] : [])),
  )
  const turns = new Map(
    cached.turns
      ?.filter((turn) => messageIds.has(turn.assistantId) || ownedTurns.has(turn.id))
      .map((turn) => [turn.id, turn]),
  )
  const summaryTurns = new Set(summary.turns?.map((turn) => turn.id))
  // A newer latest-only summary cannot tell us how an older running turn finished. Its
  // cached status and growing duration would contradict the authoritative aggregate totals.
  if ([...turns.values()].some((turn) => turn.status === 'running' && !summaryTurns.has(turn.id)))
    return summary
  // The wire summary's totals already include every turn before its latest one. Restoring
  // turn metadata alongside cached messages moves those turns out of the aggregate budget.
  const restoredUsage = taskBudgetUsage({
    turns: [...turns.values()].filter((turn) => !summaryTurns.has(turn.id)),
  })
  for (const turn of summary.turns ?? [])
    turns.set(turn.id, {
      ...turn,
      checkpoint: turn.checkpoint ?? turns.get(turn.id)?.checkpoint,
    })
  return {
    ...summary,
    messages: cached.messages,
    historyBefore: cached.historyBefore,
    sideChats: summary.sideChats?.map((chat) => ({
      ...chat,
      messages: cached.sideChats?.find((entry) => entry.id === chat.id)?.messages ?? [],
    })),
    files: summary.files.map((file) => {
      const previous = cached.files.find((entry) => entry.path === file.path)
      return previous ? { ...file, before: previous.before, after: previous.after } : file
    }),
    turns:
      summary.turns === undefined && cached.turns === undefined ? undefined : [...turns.values()],
    historyTotals: summary.historyTotals
      ? {
          ...summary.historyTotals,
          tokens:
            summary.historyTotals.tokens === undefined
              ? undefined
              : Math.max(0, summary.historyTotals.tokens - (restoredUsage.tokens ?? 0)),
          milliseconds: Math.max(
            0,
            summary.historyTotals.milliseconds - restoredUsage.minutes * 60000,
          ),
        }
      : undefined,
    forkedFrom: summary.forkedFrom
      ? { ...summary.forkedFrom, snapshot: cached.forkedFrom?.snapshot }
      : undefined,
  }
}
export function retainCachedThreads(
  previous: RuntimeSnapshot | undefined,
  next: RuntimeSnapshot,
): RuntimeSnapshot {
  if (!previous || !next.detailTaskIds) return next
  const old = new Map(previous.workspace.tasks.map((task) => [task.id, task]))
  const summaries = new Map(next.workspace.tasks.map((task) => [task.id, task]))
  const ids = new Set(next.detailTaskIds)
  const retained = new Map<string, Task>()
  let retainedBytes = 0
  // Stored detail order is most recently selected first, independently of workspace ordering.
  for (const id of previous.detailTaskIds ?? [...old.keys()]) {
    const task = summaries.get(id),
      cached = old.get(id)
    if (
      ids.has(id) ||
      !task ||
      !cached ||
      (task.historyRevision ?? 0) !== (cached.historyRevision ?? 0)
    )
      continue
    if (ids.size >= 20) break
    const size = taskBytes(cached)
    if (retainedBytes + size > 8 * 1024 * 1024) continue
    const restored = cachedThread(task, cached)
    if (restored === task) continue
    retainedBytes += size
    ids.add(id)
    retained.set(id, restored)
  }
  if (!retained.size) return next
  const tasks = next.workspace.tasks.map((task) => retained.get(task.id) ?? task)
  const snapshot = { ...next, detailTaskIds: [...ids], workspace: { ...next.workspace, tasks } }
  copyRuntimeSnapshotTag(next, snapshot)
  return snapshot
}

/** Bound the persistent aggregate too, including full snapshots from older runtimes. */
export function boundedSnapshotCache(snapshot: RuntimeSnapshot): RuntimeSnapshot {
  const ids = snapshot.detailTaskIds ?? snapshot.workspace.tasks.map((task) => task.id)
  const byId = new Map(snapshot.workspace.tasks.map((task) => [task.id, task]))
  const kept = new Set<string>()
  let bytes = 0
  for (const id of ids) {
    const task = byId.get(id)
    if (!task) continue
    if (kept.size >= 20) break
    const size = taskBytes(task)
    if (bytes + size > 8 * 1024 * 1024) continue
    kept.add(id)
    bytes += size
  }
  return {
    ...snapshot,
    detailTaskIds: [...kept],
    workspace: {
      ...snapshot.workspace,
      tasks: snapshot.workspace.tasks.map((task) =>
        kept.has(task.id)
          ? task
          : {
              ...task,
              messages: [],
              historyBefore: undefined,
              sideChats: task.sideChats?.map((chat) => ({ ...chat, messages: [] })),
              files: task.files.map((file) => ({
                ...file,
                before: '',
                after: '',
                diskContents: undefined,
              })),
              turns: task.turns?.map((turn) => ({ ...turn, checkpoint: undefined })),
              forkedFrom: task.forkedFrom ? { ...task.forkedFrom, snapshot: undefined } : undefined,
            },
      ),
    },
  }
}
type Envelope = typeof runtimeSnapshotCacheSchema.Type

/** When the runtime starts sending descriptors, preserve matching inline text already on disk. */
function retainInlineCheckpointPreviews(
  cache: RuntimeReadCache,
  previous: RuntimeSnapshot | undefined,
  next: RuntimeSnapshot,
) {
  return Effect.gen(function* () {
    if (!previous || !next.savedCheckpointPreviewSupported) return
    const saved = new Map(previous.workspace.tasks.map((task) => [task.id, task]))
    for (const task of next.workspace.tasks) {
      const old = saved.get(task.id)
      if (
        !old?.turns?.length ||
        old === task ||
        (old.historyRevision ?? 0) !== (task.historyRevision ?? 0)
      )
        continue
      const checkpoints = new Map(old.turns.map((turn) => [turn.id, turn.checkpoint]))
      for (const turn of task.turns ?? []) {
        const checkpoint = turn.checkpoint
        const prior = checkpoints.get(turn.id)
        if (!checkpoint || !prior || checkpoint === prior) continue
        for (const [current, original, checkoutId] of [
          [checkpoint, prior, undefined],
          ...(checkpoint.linked ?? []).map(
            (linked) =>
              [
                linked,
                prior.linked?.find((entry) => entry.checkoutId === linked.checkoutId),
                linked.checkoutId,
              ] as const,
          ),
        ] as const) {
          if (!original || original.files === current.files) continue
          for (const file of current.files) {
            const fingerprint = file.preview?.savedCheckpoint?.fingerprint
            if (!fingerprint) continue
            const inline = original.files.find((entry) => entry.path === file.path)
            if (!inline || inline.preview || changedFileFingerprint(inline) !== fingerprint)
              continue
            const key = savedCheckpointPreviewKey(
              task.id,
              turn.id,
              checkoutId,
              file.path,
              fingerprint,
            )
            yield* Effect.gen(function* () {
              const existing = yield* cache.readEffect(key, filePreviewSchema)
              if (!existing) yield* cache.writeEffect(key, savedCheckpointTextPreview(inline))
            }).pipe(Effect.ignore)
          }
        }
      }
    }
  })
}

const replicas = new WeakMap<
  RuntimeReadCache,
  {
    snapshot?: RuntimeSnapshot
    input?: RuntimeSnapshot
    tag?: string
    pulls?: string
    cacheId?: string
    lastSeen?: string | null
    loaded: boolean
    lock: Semaphore.Semaphore
  }
>()
const MAX_RECENT_THREADS = 32
const recentThreads = new WeakMap<RuntimeReadCache, Map<string, Task>>()

/** Remember a recently loaded thread in memory so switching back paints synchronously on frame 0. */
export function rememberRecentRuntimeThread(cache: RuntimeReadCache | undefined, task: Task) {
  if (!cache || cache.closed) return
  let map = recentThreads.get(cache)
  if (!map) {
    map = new Map()
    recentThreads.set(cache, map)
  }
  map.delete(task.id)
  map.set(task.id, task)
  if (map.size > MAX_RECENT_THREADS) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
}

/** Read a recently loaded thread synchronously from the per-cache LRU. */
export function recentRuntimeThread(
  cache: RuntimeReadCache | undefined,
  taskId: string | undefined,
): Task | undefined {
  if (!cache || !taskId) return undefined
  if (cache.closed) {
    recentThreads.delete(cache)
    return undefined
  }
  return recentThreads.get(cache)?.get(taskId)
}

/** Reuse the writer's bounded, decoded replica instead of decoding it again on each selection. */
export function cachedRuntimeThread(cache: RuntimeReadCache, taskId: string): Task | undefined {
  if (cache.closed) {
    replicas.delete(cache)
    recentThreads.delete(cache)
    return undefined
  }
  const snapshot = replicas.get(cache)?.snapshot
  if (snapshot?.detailTaskIds && !snapshot.detailTaskIds.includes(taskId)) return undefined
  return snapshot?.workspace.tasks.find((task) => task.id === taskId)
}
export function writeRuntimeSnapshotCache(cache: RuntimeReadCache, envelope: Envelope) {
  let replica = replicas.get(cache)
  if (!replica) {
    replica = { loaded: false, lock: Effect.runSync(Semaphore.make(1)) }
    replicas.set(cache, replica)
  }
  const state = replica
  return state.lock.withPermits(1)(
    Effect.gen(function* () {
      if (cache.closed) return
      if (!state.loaded) {
        state.snapshot = (yield* cache.readEffect(
          'snapshot',
          runtimeSnapshotCacheSchema,
        ))?.value.snapshot
        state.loaded = true
      }
      const tag = getRuntimeSnapshotTag(envelope.snapshot)
      const pulls = JSON.stringify(envelope.pulls)
      if (
        state.cacheId &&
        state.pulls === pulls &&
        (state.input === envelope.snapshot || (tag !== undefined && state.tag === tag))
      ) {
        if (state.lastSeen !== envelope.lastSeen) {
          yield* cache.writeEffect('snapshot-freshness', {
            cacheId: state.cacheId,
            lastSeen: envelope.lastSeen,
          })
          state.lastSeen = envelope.lastSeen
        }
        return state.snapshot
      }
      const snapshot = boundedSnapshotCache(retainCachedThreads(state.snapshot, envelope.snapshot))
      yield* retainInlineCheckpointPreviews(cache, state.snapshot, snapshot)
      const cacheId = `${Date.now()}:${Math.random().toString(36).slice(2)}`
      yield* cache.writeEffect('snapshot', { ...envelope, snapshot, cacheId })
      if (cache.closed) return
      state.snapshot = snapshot
      state.input = envelope.snapshot
      state.tag = tag
      state.pulls = pulls
      state.cacheId = cacheId
      state.lastSeen = envelope.lastSeen
      return snapshot
    }),
  )
}
