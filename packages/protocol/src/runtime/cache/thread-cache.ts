import { Effect, Semaphore } from 'effect'
import { copyRuntimeSnapshotTag, getRuntimeSnapshotTag } from '../../shared/client.js'
import type { Task } from '../../workspace.js'
import { taskBudgetUsage } from '../../tasks/task-budget.js'
import {
  compactSummaryFiles,
  compactSummarySubagents,
  isFinishedDelegatedTask,
} from '../../tasks/task-summary.js'
import { changedFileFingerprint } from '../../scm/review.js'
import {
  filePreviewSchema,
  savedCheckpointTextPreview,
} from '../../scm/repositories/file-previews.js'
import { savedCheckpointPreviewKey } from './checkpoint-preview-cache.js'
import type { RuntimeSnapshot } from '../connection/runtime.js'
import { readCacheBytes, runtimeSnapshotCacheSchema, type RuntimeReadCache } from './read-cache.js'
const MAX_CACHED_THREADS = 20
const MAX_CACHED_THREAD_BYTES = 8 * 1024 * 1024
// Tasks are immutable. Reuse unchanged message and checkpoint sizes between streaming frames.
const sizes = new WeakMap<object, number>()
function taskBytes(value: unknown): number {
  if (typeof value === 'string') {
    if (value.length > MAX_CACHED_THREAD_BYTES) return value.length
    // JSON escapes control characters and lone surrogates.
    // oxlint-disable-next-line no-control-regex
    if (!/["\\\u0000-\u001f\ud800-\udfff]/u.test(value)) return readCacheBytes(value) + 2
    return readCacheBytes(JSON.stringify(value))
  }
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null).length
  const cached = sizes.get(value)
  if (cached !== undefined) return cached
  let size = 2
  if (Array.isArray(value)) {
    for (const entry of value) {
      size += taskBytes(entry) + (size > 2 ? 1 : 0)
      if (size > MAX_CACHED_THREAD_BYTES) break
    }
  } else {
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) continue
      size += taskBytes(key) + 1 + taskBytes(entry) + (size > 2 ? 1 : 0)
      if (size > MAX_CACHED_THREAD_BYTES) break
    }
  }
  sizes.set(value, size)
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
  const filesByPath = new Map<string, Task['files'][number]>()
  if (summary.files.length) {
    for (const file of cached.files)
      if (!filesByPath.has(file.path)) filesByPath.set(file.path, file)
  }
  const cachedSubagents =
    summary.subagents?.length && cached.subagents?.length
      ? new Map(
          cached.subagents.map((agent) => [
            `${agent.source ?? ''}:${agent.provider}:${agent.id}`,
            agent,
          ]),
        )
      : undefined
  const files =
    summary.files.length > 0
      ? summary.files.map((file) => {
          const previous = filesByPath.get(file.path)
          return previous ? { ...file, before: previous.before, after: previous.after } : file
        })
      : summary.archivedAt || isFinishedDelegatedTask(summary)
        ? cached.files
        : summary.files
  return {
    ...summary,
    messages: cached.messages,
    historyBefore: cached.historyBefore,
    subagents:
      cachedSubagents && summary.subagents
        ? summary.subagents.map((agent) => {
            if (agent.prompt !== undefined && agent.result !== undefined) return agent
            const previous = cachedSubagents.get(
              `${agent.source ?? ''}:${agent.provider}:${agent.id}`,
            )
            if (!previous || (previous.prompt === undefined && previous.result === undefined))
              return agent
            return {
              ...agent,
              ...(agent.prompt === undefined && previous.prompt !== undefined
                ? { prompt: previous.prompt }
                : {}),
              ...(agent.result === undefined && previous.result !== undefined
                ? { result: previous.result }
                : {}),
            }
          })
        : summary.subagents,
    sideChats: summary.sideChats?.map((chat) => ({
      ...chat,
      messages: cached.sideChats?.find((entry) => entry.id === chat.id)?.messages ?? [],
    })),
    files,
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
  for (const id of ids) {
    const live = summaries.get(id)
    if (live) retainedBytes += taskBytes(live)
  }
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
    if (ids.size >= MAX_CACHED_THREADS) break
    const restored = cachedThread(task, cached)
    if (restored === task) continue
    const size = taskBytes(restored)
    if (retainedBytes + size > MAX_CACHED_THREAD_BYTES) continue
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
    if (kept.size >= MAX_CACHED_THREADS) break
    const size = taskBytes(task)
    if (bytes + size > MAX_CACHED_THREAD_BYTES) continue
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
              subagents: compactSummarySubagents(task.subagents),
              sideChats: task.sideChats?.map((chat) => ({ ...chat, messages: [] })),
              files: compactSummaryFiles(task),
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

type ReplicaState = {
  snapshot?: RuntimeSnapshot
  input?: RuntimeSnapshot
  tag?: string
  pulls?: string
  cacheId?: string
  lastSeen?: string | null
  recentVersion: number
  taskSequences: Map<string, number>
  loaded: boolean
  lock: Semaphore.Semaphore
}
type RecentEntry = {
  task: Task
  bytes: number
  sequence: number
}
type RecentState = {
  entries: Map<string, RecentEntry>
  bytes: number
  version: number
}
let cacheSequence = 0
const replicas = new WeakMap<RuntimeReadCache, ReplicaState>()
const MAX_RECENT_THREADS = 32
const recentThreads = new WeakMap<RuntimeReadCache, RecentState>()

function deleteRecentEntry(state: RecentState, taskId: string) {
  const existing = state.entries.get(taskId)
  if (!existing) return false
  state.entries.delete(taskId)
  state.bytes = Math.max(0, state.bytes - existing.bytes)
  return true
}

function setRecentEntry(state: RecentState, task: Task, sequence: number) {
  const bytes = taskBytes(task)
  deleteRecentEntry(state, task.id)
  if (bytes > MAX_CACHED_THREAD_BYTES) return false
  state.entries.set(task.id, { task, bytes, sequence })
  state.bytes += bytes
  while (state.entries.size > MAX_RECENT_THREADS || state.bytes > MAX_CACHED_THREAD_BYTES) {
    const oldest = state.entries.keys().next().value
    if (oldest === undefined) break
    deleteRecentEntry(state, oldest)
  }
  return true
}

/** Remember a recently loaded thread in memory so switching back paints synchronously on frame 0. */
export function rememberRecentRuntimeThread(cache: RuntimeReadCache | undefined, task: Task) {
  if (!cache || cache.closed) return
  let state = recentThreads.get(cache)
  if (!state) {
    state = { entries: new Map(), bytes: 0, version: 0 }
    recentThreads.set(cache, state)
  }
  const existing = state.entries.get(task.id)
  const changed = existing?.task !== task
  setRecentEntry(state, task, ++cacheSequence)
  if (changed) state.version++
}

// Recent history is disposable. The durable replica, composer, and mutation outbox have separate owners.
export function releaseRecentRuntimeThreads(cache: RuntimeReadCache) {
  const state = recentThreads.get(cache)
  if (!state?.entries.size) return
  state.entries.clear()
  state.bytes = 0
  state.version++
}

/** Read a recently loaded thread synchronously from the per-cache LRU. */
export function recentRuntimeThread(
  cache: RuntimeReadCache | undefined,
  taskId: string | undefined,
): Task | undefined {
  if (!cache || !taskId) return undefined
  if (cache.closed) {
    replicas.delete(cache)
    recentThreads.delete(cache)
    return undefined
  }
  const state = recentThreads.get(cache)
  const entry = state?.entries.get(taskId)
  if (!state || !entry) return undefined
  state.entries.delete(taskId)
  state.entries.set(taskId, entry)
  return entry.task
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

/** When the live stream can fill a miss, avoid parsing the entire saved workspace
 * a second time. Offline recovery and explicit retries still check durable storage. */
export function needsThreadCacheRead(cache: RuntimeReadCache, connected: boolean, retry: boolean) {
  return !cache.closed && (!connected || retry || !replicas.get(cache)?.snapshot)
}

export function retainedThread(summary: Task, recent?: Task, replica?: Task) {
  const restored = recent ? cachedThread(summary, recent) : summary
  return restored === summary && replica ? cachedThread(summary, replica) : restored
}

function hasUnsavedRecentThreads(
  state: ReplicaState,
  recentState: RecentState | undefined,
  incoming: RuntimeSnapshot,
) {
  if (!recentState || recentState.version === state.recentVersion) return false
  const incomingDetailIds = incoming.detailTaskIds ? new Set(incoming.detailTaskIds) : null
  if (incomingDetailIds === null) return false
  const incomingTasks = new Map(incoming.workspace.tasks.map((task) => [task.id, task]))
  const persistedTasks = new Map(
    (state.snapshot?.workspace.tasks ?? []).map((task) => [task.id, task]),
  )
  for (const [id, entry] of recentState.entries) {
    if (entry.sequence <= (state.taskSequences.get(id) ?? 0)) continue
    if (incomingDetailIds.has(id)) continue
    const summary = incomingTasks.get(id)
    if (!summary) continue
    if (persistedTasks.get(id) === entry.task) continue
    if (cachedThread(summary, entry.task) !== summary) return true
  }
  return false
}

function mergeRecentIntoPreviousSnapshot(
  previous: RuntimeSnapshot | undefined,
  taskSequences: ReadonlyMap<string, number>,
  recentState: RecentState | undefined,
  incoming: RuntimeSnapshot,
): RuntimeSnapshot | undefined {
  if (!recentState?.entries.size) return previous
  const fresher: Task[] = []
  for (const [id, entry] of [...recentState.entries.entries()].reverse()) {
    if (entry.sequence > (taskSequences.get(id) ?? 0)) fresher.push(entry.task)
  }
  if (!fresher.length) return previous
  const fresherById = new Map(fresher.map((task) => [task.id, task]))
  const base = previous ?? incoming
  const orderedIds = new Set<string>(fresher.map((task) => task.id))
  for (const id of previous?.detailTaskIds ??
    previous?.workspace.tasks.map((task) => task.id) ??
    [])
    orderedIds.add(id)
  const mergedTasks = new Map<string, Task>()
  for (const task of previous?.workspace.tasks ?? []) mergedTasks.set(task.id, task)
  for (const [id, task] of fresherById) mergedTasks.set(id, task)
  return {
    ...base,
    detailTaskIds: [...orderedIds],
    workspace: { ...base.workspace, tasks: [...mergedTasks.values()] },
  }
}

function reconcileSnapshotState(
  state: ReplicaState,
  recentState: RecentState | undefined,
  incoming: RuntimeSnapshot,
  persisted: RuntimeSnapshot,
  writeSequence: number,
) {
  const incomingDetailIds = new Set(
    incoming.detailTaskIds ?? incoming.workspace.tasks.map((task) => task.id),
  )
  const nextSequences = new Map<string, number>()
  for (const id of persisted.detailTaskIds ?? persisted.workspace.tasks.map((task) => task.id)) {
    if (incomingDetailIds.has(id)) nextSequences.set(id, writeSequence)
    else
      nextSequences.set(
        id,
        Math.max(state.taskSequences.get(id) ?? 0, recentState?.entries.get(id)?.sequence ?? 0),
      )
  }
  state.taskSequences = nextSequences
  if (!recentState) return
  const incomingById = new Map(incoming.workspace.tasks.map((task) => [task.id, task]))
  for (const [id, entry] of [...recentState.entries.entries()]) {
    if (entry.sequence >= writeSequence) continue
    const current = incomingById.get(id)
    if (!current) {
      deleteRecentEntry(recentState, id)
    } else if (incomingDetailIds.has(id)) {
      if (current === entry.task) entry.sequence = writeSequence
      else setRecentEntry(recentState, current, writeSequence)
    } else if (cachedThread(current, entry.task) === current) {
      deleteRecentEntry(recentState, id)
    }
  }
}

export function writeRuntimeSnapshotCache(cache: RuntimeReadCache, envelope: Envelope) {
  let replica = replicas.get(cache)
  if (!replica) {
    replica = {
      recentVersion: 0,
      taskSequences: new Map(),
      loaded: false,
      lock: Effect.runSync(Semaphore.make(1)),
    }
    replicas.set(cache, replica)
  }
  const state = replica
  const writeSequence = ++cacheSequence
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
      const recentState = recentThreads.get(cache)
      const recentVersion = recentState?.version ?? 0
      const tag = getRuntimeSnapshotTag(envelope.snapshot)
      const pulls = JSON.stringify(envelope.pulls)
      if (
        state.cacheId &&
        !hasUnsavedRecentThreads(state, recentState, envelope.snapshot) &&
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
        state.recentVersion = recentVersion
        return state.snapshot
      }
      const previousSnapshot = mergeRecentIntoPreviousSnapshot(
        state.snapshot,
        state.taskSequences,
        recentState,
        envelope.snapshot,
      )
      const snapshot = boundedSnapshotCache(
        retainCachedThreads(previousSnapshot, envelope.snapshot),
      )
      yield* retainInlineCheckpointPreviews(cache, previousSnapshot, snapshot)
      const cacheId = `${Date.now()}:${Math.random().toString(36).slice(2)}`
      yield* cache.writeEffect('snapshot', { ...envelope, snapshot, cacheId })
      if (cache.closed) return
      state.snapshot = snapshot
      state.input = envelope.snapshot
      state.tag = tag
      state.pulls = pulls
      state.cacheId = cacheId
      state.lastSeen = envelope.lastSeen
      state.recentVersion = recentVersion
      reconcileSnapshotState(state, recentState, envelope.snapshot, snapshot, writeSequence)
      return snapshot
    }),
  )
}
