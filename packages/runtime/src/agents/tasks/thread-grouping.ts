import {
  createThreadGroupSchema,
  decode,
  linkSubthreadsRequestSchema,
  threadGroupingToolInputSchema,
  unlinkSubthreadsRequestSchema,
  updateThreadGroupSchema,
  wouldCreateThreadParentCycle,
  type LinkSubthreadsRequest,
  type ThreadGroupedParent,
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

  if (cmd.action === 'create_group') {
    const req = decode(createThreadGroupSchema, {
      name: cmd.name ?? '',
      pinned: cmd.pinned ?? false,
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
