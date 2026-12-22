import {
  applySubthreadPromotionToTask,
  buildSubthreadPromotionInput,
  createThreadGroupSchema,
  decode,
  evaluateSubthreadPromotion,
  linkSubthreadsRequestSchema,
  promoteSubthreadRequestSchema,
  removableThreadParent,
  threadGroupingToolInputSchema,
  unlinkSubthreadsRequestSchema,
  updateThreadGroupSchema,
  wouldCreateThreadParentCycle,
  type LinkSubthreadsRequest,
  type PreviousThreadParent,
  type PromoteSubthreadRequest,
  type PromoteSubthreadResult,
  type ThreadGroupedParent,
  type ThreadParentLinkKind,
  type UnlinkSubthreadsRequest,
} from '@dovo/protocol'
import { HttpError } from '../../errors.js'
import type { Services } from '../../services.js'

/** Link one or more normal threads as subthreads under `parentTaskId` (reversible, cycle-checked). */
export function linkSubthreadsUnderParent(
  s: Services,
  input: LinkSubthreadsRequest,
): {
  ok: true
  parentTaskId: string
  parentRuntimeId?: string
  label?: string
  linkedTaskIds: string[]
} {
  const uniqueIds = [...new Set(input.taskIds.filter((id) => id.trim().length > 0))]
  if (uniqueIds.length === 0) {
    throw new HttpError(400, 'Select at least one thread to link.')
  }
  const tasks = s.store.get().tasks
  if (!input.parentRuntimeId && !tasks.some((t) => t.id === input.parentTaskId)) {
    throw new HttpError(404, `Parent thread ${input.parentTaskId} not found.`)
  }
  const cycle = wouldCreateThreadParentCycle(tasks, uniqueIds, input.parentTaskId)
  if (cycle.cycle) {
    throw new HttpError(
      409,
      `Cannot link ${cycle.offendingTaskId ?? 'thread'} under ${input.parentTaskId}: that would create a cycle.`,
    )
  }
  const groupedParent: ThreadGroupedParent = {
    threadId: input.parentTaskId,
    ...(input.parentRuntimeId ? { runtimeId: input.parentRuntimeId } : {}),
    ...(input.label?.trim() ? { label: input.label.trim() } : {}),
  }
  const linked: string[] = []
  const now = new Date().toISOString()
  s.store.update((workspace) => ({
    ...workspace,
    tasks: workspace.tasks.map((task) => {
      if (!uniqueIds.includes(task.id)) return task
      linked.push(task.id)
      return {
        ...task,
        groupedParent,
        updatedAt: now,
      }
    }),
  }))
  if (linked.length === 0) {
    throw new HttpError(404, 'None of the requested threads were found on this computer.')
  }
  return {
    ok: true,
    parentTaskId: input.parentTaskId,
    ...(input.parentRuntimeId ? { parentRuntimeId: input.parentRuntimeId } : {}),
    ...(groupedParent.label ? { label: groupedParent.label } : {}),
    linkedTaskIds: linked,
  }
}

/** Unlink one or more subthreads back to top-level threads without losing history or worktrees. */
export function unlinkSubthreadsFromParent(
  s: Services,
  input: UnlinkSubthreadsRequest,
): { ok: true; unlinkedTaskIds: string[] } {
  const uniqueIds = new Set(input.taskIds.filter((id) => id.trim().length > 0))
  if (uniqueIds.size === 0) {
    throw new HttpError(400, 'Select at least one thread to unlink.')
  }
  const unlinked: string[] = []
  const now = new Date().toISOString()
  s.store.update((workspace) => ({
    ...workspace,
    tasks: workspace.tasks.map((task) => {
      if (!uniqueIds.has(task.id) || !task.groupedParent) return task
      unlinked.push(task.id)
      return {
        ...task,
        groupedParent: undefined,
        updatedAt: now,
      }
    }),
  }))
  return { ok: true, unlinkedTaskIds: unlinked }
}

const PROMOTION_BLOCK_MESSAGES = {
  'bot-thread': 'Bot threads cannot be promoted as subthreads.',
  'replica-thread': 'Read-only replicated threads must be promoted on their owning computer.',
  'running-subthread':
    'Wait for this subthread to finish or stop it before promoting it to a normal thread.',
  'pending-parent-question':
    'Resolve or dismiss the pending parent-routed question before promoting this subthread.',
} as const

/**
 * Promote one or more subthreads (`groupedParent`, `sideThread`, `delegation`, `spawnParent`, or
 * local `spawned` parent watches) into normal top-level threads and remove their parent links.
 * Preserves history, worktrees, drafts, and permissions; atomic across all requested IDs.
 */
export function promoteSubthreadsToNormal(
  s: Services,
  input: PromoteSubthreadRequest,
): PromoteSubthreadResult {
  const uniqueIds = [...new Set(input.taskIds.filter((id) => id.trim().length > 0))]
  if (uniqueIds.length === 0) {
    throw new HttpError(400, 'Select at least one subthread to promote.')
  }
  const tasks = s.store.get().tasks
  const localRuntimeId = s.runtimeId
  const pendingQuestions = s.questions?.list?.() ?? []
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const found = uniqueIds.flatMap((id) => {
    const task = byId.get(id)
    return task ? [task] : []
  })
  if (found.length === 0) {
    throw new HttpError(404, 'None of the requested threads were found on this computer.')
  }

  const decisions = new Map<
    string,
    Extract<ReturnType<typeof evaluateSubthreadPromotion>, { allowed: true }>
  >()
  const previousParentsByTaskId: Record<string, PreviousThreadParent> = {}
  const removedLinksByTaskId: Record<string, ThreadParentLinkKind[]> = {}

  for (const task of found) {
    const hasLiveWatch = s.threadWatch?.hasSpawnedParentWatch?.(task.id, localRuntimeId) ?? false
    const hasInlineWatch = tasks.some(
      (owner) =>
        owner.id !== task.id &&
        owner.threadWatches?.some(
          (watch) =>
            watch.relation === 'spawned' &&
            !watch.steering &&
            watch.threadId === task.id &&
            (watch.runtimeId === 'local' ||
              (Boolean(localRuntimeId) &&
                (watch.runtimeId === localRuntimeId ||
                  watch.snapshot?.runtimeId === localRuntimeId))),
        ),
    )
    const hasParentWatch = hasLiveWatch || hasInlineWatch
    const hasParentRoutedQuestion = pendingQuestions.some(
      (q) => q.taskId === task.id && q.routing === 'parent',
    )
    const decision = evaluateSubthreadPromotion(
      buildSubthreadPromotionInput(task, { hasParentWatch, hasParentRoutedQuestion }),
    )
    if (!decision.allowed) {
      throw new HttpError(409, PROMOTION_BLOCK_MESSAGES[decision.reason])
    }
    if (
      !decision.alreadyTopLevel &&
      task.delegation?.role === 'agent-thread' &&
      !task.delegation.isolatedWorktree
    ) {
      const parent = byId.get(task.delegation.parentTaskId)
      if (parent?.execution === 'worktree' && !parent.existingWorktreePath) {
        throw new HttpError(
          409,
          'Cannot promote an Agent subthread that shares its Main Thread’s managed worktree. Keep it linked so its changes remain in the same checkout.',
        )
      }
    }
    decisions.set(task.id, decision)
    if (!decision.alreadyTopLevel) {
      removedLinksByTaskId[task.id] = decision.linksToRemove
      const prev = removableThreadParent(task)
      if (prev) {
        previousParentsByTaskId[task.id] = prev
      } else if (hasParentWatch) {
        const watchingParent = tasks.find((owner) =>
          owner.threadWatches?.some(
            (watch) =>
              watch.relation === 'spawned' && !watch.steering && watch.threadId === task.id,
          ),
        )
        if (watchingParent) {
          previousParentsByTaskId[task.id] = { parentTaskId: watchingParent.id }
        }
      }
    }
  }

  const promotedIds: string[] = []
  const now = new Date().toISOString()
  const runMutation = () => {
    const promotedSet = new Set<string>()
    const parentWorktreeByTaskId = new Map<string, string>()
    for (const task of found) {
      if (task.delegation?.role === 'agent-thread') {
        s.tasks?.abortCoordinator?.(task.delegation.parentTaskId)
        const parent = byId.get(task.delegation.parentTaskId)
        if (!task.existingWorktreePath && parent?.existingWorktreePath) {
          parentWorktreeByTaskId.set(task.id, parent.existingWorktreePath)
        }
      }
    }
    s.store.update((workspace) => ({
      ...workspace,
      tasks: workspace.tasks.map((task) => {
        const decision = decisions.get(task.id)
        if (decision && !decision.alreadyTopLevel) {
          promotedSet.add(task.id)
          promotedIds.push(task.id)
          const promoted = applySubthreadPromotionToTask(task, decision, now)
          const inheritedWorktree = parentWorktreeByTaskId.get(task.id)
          return inheritedWorktree
            ? { ...promoted, existingWorktreePath: inheritedWorktree }
            : promoted
        }
        return task
      }),
    }))
    if (promotedSet.size > 0) {
      s.store.update((workspace) => {
        let cleared = false
        const nextTasks = workspace.tasks.map((task) => {
          if (task.agentThreadId && promotedSet.has(task.agentThreadId)) {
            cleared = true
            return { ...task, agentThreadId: undefined, updatedAt: now }
          }
          return task
        })
        return cleared ? { ...workspace, tasks: nextTasks } : workspace
      })
    }

    for (const taskId of promotedSet) {
      const decision = decisions.get(taskId)
      if (!decision?.detachParentWatches) continue
      const detachedParents = s.threadWatch?.detachSpawnedChild?.(taskId, localRuntimeId) ?? []
      if (detachedParents.length > 0 && !previousParentsByTaskId[taskId]) {
        previousParentsByTaskId[taskId] = { parentTaskId: detachedParents[0]! }
      }
      // Also strip any inline `spawned` threadWatches on parent tasks (e.g. unit fixtures).
      s.store.update((workspace) => {
        let changed = false
        const nextTasks = workspace.tasks.map((owner) => {
          if (owner.id === taskId || !owner.threadWatches?.length) return owner
          const filtered = owner.threadWatches.filter(
            (watch) =>
              !(
                watch.relation === 'spawned' &&
                !watch.steering &&
                watch.threadId === taskId &&
                (watch.runtimeId === 'local' ||
                  (Boolean(localRuntimeId) &&
                    (watch.runtimeId === localRuntimeId ||
                      watch.snapshot?.runtimeId === localRuntimeId)))
              ),
          )
          if (filtered.length === owner.threadWatches.length) return owner
          changed = true
          return {
            ...owner,
            threadWatches: filtered.length ? filtered : undefined,
          }
        })
        return changed ? { ...workspace, tasks: nextTasks } : workspace
      })
    }
  }

  if (typeof s.store.transaction === 'function') {
    s.store.transaction(runMutation)
  } else {
    runMutation()
  }

  return {
    ok: true,
    promotedTaskIds: promotedIds,
    removedLinksByTaskId,
    previousParentsByTaskId,
  }
}

/** Summarize explicit subthread links and named cross-project Thread Groups. */
export function listThreadGroupingTree(s: Services, options?: { rootTaskId?: string }) {
  const tasks = s.store.get().tasks
  const byParent = new Map<
    string,
    Array<{
      taskId: string
      title: string
      status: string
      label?: string
      parentRuntimeId?: string
    }>
  >()
  for (const task of tasks) {
    if (!task.groupedParent) continue
    if (options?.rootTaskId && task.groupedParent.threadId !== options.rootTaskId) continue
    const list = byParent.get(task.groupedParent.threadId) ?? []
    list.push({
      taskId: task.id,
      title: task.title,
      status: task.status,
      ...(task.groupedParent.label ? { label: task.groupedParent.label } : {}),
      ...(task.groupedParent.runtimeId ? { parentRuntimeId: task.groupedParent.runtimeId } : {}),
    })
    byParent.set(task.groupedParent.threadId, list)
  }
  const subthreadsByParent = Object.fromEntries(byParent.entries())
  const groups = s.threadGroups.list()
  return { subthreadsByParent, groups }
}

/** Execute the `thread_grouping` MCP tool call from an active agent run. */
export function runThreadGroupingTool(
  s: Services,
  callerTaskId: string,
  rawPayload: unknown,
  readOnly = false,
): unknown {
  const bodyObj =
    rawPayload && typeof rawPayload === 'object' && 'command' in rawPayload
      ? (rawPayload as { command: unknown }).command
      : rawPayload
  const cmd = decode(threadGroupingToolInputSchema, bodyObj)

  if (cmd.action === 'list_tree') {
    return listThreadGroupingTree(s, {
      ...(cmd.rootTaskId ? { rootTaskId: cmd.rootTaskId } : {}),
    })
  }

  if (readOnly) {
    throw new HttpError(403, `[READ_ONLY] thread_grouping.${cmd.action} requires write access.`)
  }

  if (cmd.action === 'link_subthreads') {
    const req = decode(linkSubthreadsRequestSchema, {
      taskIds: cmd.taskIds ?? [],
      parentTaskId: cmd.parentTaskId ?? callerTaskId,
      ...(cmd.parentRuntimeId ? { parentRuntimeId: cmd.parentRuntimeId } : {}),
      ...(cmd.label ? { label: cmd.label } : {}),
    })
    return linkSubthreadsUnderParent(s, req)
  }

  if (cmd.action === 'unlink_subthreads') {
    const req = decode(unlinkSubthreadsRequestSchema, {
      taskIds: cmd.taskIds ?? [],
    })
    return unlinkSubthreadsFromParent(s, req)
  }

  if (cmd.action === 'promote_subthread' || cmd.action === 'detach_subthread') {
    const req = decode(promoteSubthreadRequestSchema, {
      taskIds: cmd.taskIds?.length ? cmd.taskIds : [callerTaskId],
    })
    return promoteSubthreadsToNormal(s, req)
  }

  if (cmd.action === 'create_group') {
    const req = decode(createThreadGroupSchema, {
      name: cmd.name ?? '',
      pinned: cmd.pinned ?? false,
      ...(cmd.icon ? { icon: cmd.icon } : {}),
      ...(cmd.color ? { color: cmd.color } : {}),
      ...(cmd.tint !== undefined ? { tint: cmd.tint } : {}),
      members: cmd.members ?? [],
    })
    return { group: s.threadGroups.create(req) }
  }

  if (cmd.action === 'update_group') {
    if (!cmd.groupId) throw new HttpError(400, 'groupId is required for action="update_group".')
    const req = decode(updateThreadGroupSchema, {
      id: cmd.groupId,
      ...(cmd.name !== undefined ? { name: cmd.name } : {}),
      ...(cmd.pinned !== undefined ? { pinned: cmd.pinned } : {}),
      ...(cmd.icon !== undefined ? { icon: cmd.icon } : {}),
      ...(cmd.color !== undefined ? { color: cmd.color } : {}),
      ...(cmd.tint !== undefined ? { tint: cmd.tint } : {}),
      ...(cmd.members !== undefined ? { members: cmd.members } : {}),
    })
    return { group: s.threadGroups.update(req) }
  }

  if (cmd.action === 'delete_group') {
    if (!cmd.groupId) throw new HttpError(400, 'groupId is required for action="delete_group".')
    return { ok: s.threadGroups.remove(cmd.groupId) }
  }

  throw new HttpError(400, 'Unknown thread_grouping action.')
}
