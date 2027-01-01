import type { Task } from '../workspace.js'
import { compareTaskActivity } from './task-priority.js'

export const settledSummaryPageSize = 25
/** Other orderings need complete summaries so the first page cannot omit their top rows. */
export function supportsSettledSummaryPaging(sort: string) {
  return sort === 'priority' || sort === 'activity'
}

/** The same logical thread can appear on its owner and on several replica hosts. */
export function settledThreadKey(task: Pick<Task, 'id' | 'replica'>, runtimeId: string) {
  return JSON.stringify([
    task.replica?.ownerRuntimeId ?? runtimeId,
    task.replica?.threadId ?? task.id,
  ])
}

/** Count omitted roots once, excluding copies already available from another computer. */
export function omittedSettledCount(
  sources: readonly {
    runtimeId: string
    tasks: readonly Pick<Task, 'id' | 'replica' | 'threadWatches'>[]
    page?: { omitted: number; threadKeys?: readonly string[] }
  }[],
) {
  const loaded = new Set(
    sources.flatMap((source) =>
      source.tasks.map((task) => settledThreadKey(task, source.runtimeId)),
    ),
  )
  const omitted = new Set<string>()
  const legacy = new Map<string, number>()
  for (const source of sources)
    for (const task of source.tasks)
      for (const watch of task.threadWatches ?? []) {
        if (watch.relation !== 'spawned') continue
        const runtimeId =
          watch.snapshot?.runtimeId ??
          (watch.runtimeId === 'local' ? source.runtimeId : watch.runtimeId)
        loaded.add(JSON.stringify([runtimeId, watch.threadId]))
      }
  for (const source of sources) {
    if (source.page?.threadKeys) {
      for (const key of source.page.threadKeys) if (!loaded.has(key)) omitted.add(key)
    } else {
      // Older runtimes report only a scalar. Do not add it twice for connection aliases.
      legacy.set(
        source.runtimeId,
        Math.max(legacy.get(source.runtimeId) ?? 0, source.page?.omitted ?? 0),
      )
    }
  }
  return omitted.size + [...legacy.values()].reduce((sum, count) => sum + count, 0)
}
/** Retain live/protected rows and ancestors even when their settled date is old.
 * Settled root families page together so finished delegated children do not prevent
 * old settled parents from leaving the default page, and unselected archived roots
 * do not pull their finished delegated children onto the wire. */
export function settledSummaryPage<T extends Task>(
  tasks: readonly T[],
  limit: number,
  selected: readonly string[] = [],
  now = Date.now(),
  runtimeId = '',
) {
  const selectedIds = new Set(selected)
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const replicaTargets = new Map<string, string[]>()
  const parentOf = new Map<string, string>()
  const childrenOf = new Map<string, string[]>()
  const botCallers = new Set<string>()
  const addChild = (parentId: string, childId: string) => {
    if (parentId === childId) return
    const list = childrenOf.get(parentId)
    if (list) list.push(childId)
    else childrenOf.set(parentId, [childId])
  }
  const explicitParentId = (task: T) =>
    task.botConversation?.botId ??
    task.botJob?.botId ??
    task.delegation?.parentTaskId ??
    task.spawnParent?.threadId ??
    task.sideThread?.parentTaskId

  for (const task of tasks) {
    if (task.replica?.threadId) {
      const list = replicaTargets.get(task.replica.threadId)
      if (list) list.push(task.id)
      else replicaTargets.set(task.replica.threadId, [task.id])
    }
    if (task.botMention) {
      const callerRuntime =
        task.botMention.sourceRuntimeId ?? task.replica?.ownerRuntimeId ?? runtimeId
      botCallers.add(JSON.stringify([callerRuntime, task.botMention.sourceTaskId]))
    }
    const parentId = explicitParentId(task)
    if (parentId) {
      parentOf.set(task.id, parentId)
      addChild(parentId, task.id)
    }
    for (const child of task.subagents ?? [])
      if (child.taskId && byId.has(child.taskId)) {
        if (!parentOf.has(child.taskId)) parentOf.set(child.taskId, task.id)
        addChild(task.id, child.taskId)
      }
  }
  for (const task of tasks) {
    for (const watch of task.threadWatches ?? []) {
      if (watch.relation !== 'spawned') continue
      const targetIds = [
        ...(byId.has(watch.threadId) ? [watch.threadId] : []),
        ...(replicaTargets.get(watch.threadId) ?? []),
      ]
      for (const child of watch.snapshot?.threads ?? watch.snapshot?.entries ?? []) {
        if (byId.has(child.threadId)) targetIds.push(child.threadId)
        for (const replicaId of replicaTargets.get(child.threadId) ?? []) targetIds.push(replicaId)
      }
      for (const targetId of targetIds) {
        if (!parentOf.has(targetId)) parentOf.set(targetId, task.id)
        addChild(task.id, targetId)
      }
    }
  }

  const hasActiveSpawnedWatch = (task: T) =>
    task.threadWatches?.some(
      (watch) => watch.relation === 'spawned' && watch.status === 'watching' && !watch.paused,
    ) === true
  const isLocalChild = (task: T) => {
    const parentId = parentOf.get(task.id)
    return parentId !== undefined && byId.has(parentId)
  }
  const isRemoteChild = (task: T) => {
    const parentId = parentOf.get(task.id)
    return parentId !== undefined && !byId.has(parentId)
  }
  const isFinishedDelegatedChild = (task: T) =>
    task.delegation !== undefined &&
    task.status !== 'running' &&
    task.status !== 'draft' &&
    !task.activeRunId &&
    !task.waitingForFeedback &&
    !task.pinned &&
    !task.queue?.length

  const intrinsicKept = new Set<string>()
  for (const task of tasks) {
    const localChild = isLocalChild(task)
    const remoteChild = isRemoteChild(task)
    if (
      selectedIds.has(task.id) ||
      task.example ||
      task.pinned ||
      task.status === 'running' ||
      task.status === 'draft' ||
      task.waitingForFeedback ||
      !!task.botMention ||
      !!task.botJob ||
      !!task.botConversation ||
      (botCallers.size > 0 && botCallers.has(settledThreadKey(task, runtimeId))) ||
      (task.snoozedUntil && Date.parse(task.snoozedUntil) > now) ||
      hasActiveSpawnedWatch(task) ||
      remoteChild ||
      (!localChild && (!task.archived || !!task.archivedAt)) ||
      (localChild && !task.archived && !isFinishedDelegatedChild(task))
    ) {
      intrinsicKept.add(task.id)
    }
  }

  // A page must never turn a kept child into a root, or drop the target of a live watch.
  const queue = [...intrinsicKept]
  while (queue.length > 0) {
    const id = queue.pop()!
    const parentId = parentOf.get(id)
    if (parentId && byId.has(parentId) && !intrinsicKept.has(parentId)) {
      intrinsicKept.add(parentId)
      queue.push(parentId)
    }
    const task = byId.get(id)
    if (task && hasActiveSpawnedWatch(task)) {
      for (const childId of childrenOf.get(id) ?? []) {
        if (!intrinsicKept.has(childId)) {
          intrinsicKept.add(childId)
          queue.push(childId)
        }
      }
    }
  }

  // Keep the worst retained settled root at the heap root: selecting 25 from a large
  // workspace costs O(n log 25), without sorting the complete workspace.
  const heap: number[] = []
  const eligibleRoots = new Set<string>()
  const compare = (a: number, b: number) => compareTaskActivity(tasks[a]!, tasks[b]!) || a - b
  for (let index = 0; index < tasks.length; index++) {
    const task = tasks[index]!
    if (intrinsicKept.has(task.id) || isLocalChild(task)) continue
    eligibleRoots.add(task.id)
    if (limit <= 0) continue
    if (heap.length < limit) {
      let child = heap.length
      heap.push(index)
      while (child > 0) {
        const parent = (child - 1) >>> 1
        if (compare(heap[parent]!, index) >= 0) break
        heap[child] = heap[parent]!
        child = parent
      }
      heap[child] = index
    } else if (compare(index, heap[0]!) < 0) {
      let parent = 0
      while (parent * 2 + 1 < heap.length) {
        let child = parent * 2 + 1
        if (child + 1 < heap.length && compare(heap[child + 1]!, heap[child]!) > 0) child++
        if (compare(index, heap[child]!) >= 0) break
        heap[parent] = heap[child]!
        parent = child
      }
      heap[parent] = index
    }
  }

  const kept = new Set(intrinsicKept)
  for (const index of heap) kept.add(tasks[index]!.id)

  // Include local descendants for every kept parent, except unselected archived roots
  // whose finished delegated children are only needed when the archived thread is opened.
  const descend = [...kept]
  while (descend.length > 0) {
    const id = descend.pop()!
    const parent = byId.get(id)
    const skipArchivedDelegated = !!parent?.archivedAt && !selectedIds.has(id)
    for (const childId of childrenOf.get(id) ?? []) {
      if (kept.has(childId)) continue
      const child = byId.get(childId)
      if (!child) continue
      if (skipArchivedDelegated && isFinishedDelegatedChild(child)) continue
      kept.add(childId)
      descend.push(childId)
    }
  }

  const omittedTasks = tasks.filter((task) => eligibleRoots.has(task.id) && !kept.has(task.id))
  return {
    tasks: tasks.filter((task) => kept.has(task.id)),
    omitted: omittedTasks.length,
    omittedTasks,
  }
}
