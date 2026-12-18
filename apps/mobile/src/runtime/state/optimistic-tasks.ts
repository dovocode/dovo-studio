import type { RuntimeConnection, RuntimeOverview, Task, WorkspacePatchResult } from '@dovo/protocol'
import { Effect } from 'effect'

export type TaskPreview = Partial<
  Pick<
    Task,
    | 'pinned'
    | 'archived'
    | 'snoozedUntil'
    | 'repositoryId'
    | 'autoProject'
    | 'autoProjectExecution'
    | 'execution'
    | 'setupCommand'
    | 'worktreeFromOrigin'
    | 'worktreeIncludeChanges'
    | 'existingWorktreePath'
    | 'worktreeBaseBranch'
    | 'agentId'
    | 'harness'
    | 'harnessCustomized'
    | 'modelSelection'
    | 'modelSelectionDifficulty'
    | 'agentOverrides'
  >
>
export type OptimisticTask = {
  id: symbol
  connection: RuntimeConnection
  taskId: string
  changes: TaskPreview
  runtimeInstanceId?: string
  acknowledged?: WorkspacePatchResult
}

function canPreviewOnInstance(pending: OptimisticTask, runtimeInstanceId?: string) {
  return (
    !runtimeInstanceId ||
    !pending.runtimeInstanceId ||
    pending.runtimeInstanceId === runtimeInstanceId ||
    pending.acknowledged?.runtimeInstanceId === runtimeInstanceId
  )
}

export function optimisticTaskConfirmed(
  pending: OptimisticTask,
  entry: RuntimeOverview,
  items: readonly OptimisticTask[] = [],
) {
  const ack = pending.acknowledged,
    snapshot = entry.snapshot
  if (!ack || !snapshot) return false
  if (
    items
      .slice(0, items.indexOf(pending))
      .some(
        (older) =>
          !older.acknowledged &&
          canPreviewOnInstance(older, snapshot.runtimeInstanceId) &&
          older.taskId === pending.taskId &&
          older.connection.address === pending.connection.address &&
          older.connection.token === pending.connection.token &&
          Object.keys(older.changes).some((field) => Object.hasOwn(pending.changes, field)),
      )
  )
    return false
  if (ack.runtimeInstanceId && snapshot.runtimeInstanceId !== ack.runtimeInstanceId)
    return (
      !!pending.runtimeInstanceId &&
      !!snapshot.runtimeInstanceId &&
      snapshot.runtimeInstanceId !== pending.runtimeInstanceId
    )
  return snapshot.revision >= ack.revision
}

/** Overlays are presentation only: never mutate snapshots or the persisted offline cache. */
export function previewTasks(
  entry: RuntimeOverview,
  pending: readonly OptimisticTask[],
): RuntimeOverview {
  if (!entry.snapshot) return entry
  const byTask = new Map<string, TaskPreview>()
  const connection = entry.profile.connection
  for (const item of pending) {
    if (
      item.connection.address !== connection.address ||
      item.connection.token !== connection.token ||
      !canPreviewOnInstance(item, entry.snapshot.runtimeInstanceId)
    )
      continue
    byTask.set(item.taskId, { ...byTask.get(item.taskId), ...item.changes })
  }
  if (!byTask.size) return entry
  let changed = false
  const tasks = entry.snapshot.workspace.tasks.map((task) => {
    const patch = byTask.get(task.id)
    if (
      !patch ||
      !Object.entries(patch).some(([key, value]) => !Object.is(task[key as keyof Task], value))
    )
      return task
    changed = true
    return { ...task, ...patch }
  })
  if (!changed) return entry
  return {
    ...entry,
    snapshot: {
      ...entry.snapshot,
      workspace: {
        ...entry.snapshot.workspace,
        tasks,
      },
    },
  }
}

export function optimisticTaskEffect<A extends WorkspacePatchResult, E>(
  pending: OptimisticTask,
  publish: (change: (items: OptimisticTask[]) => OptimisticTask[]) => void,
  request: Effect.Effect<A, E>,
): Effect.Effect<A, E> {
  return Effect.sync(() => publish((items) => [...items, pending])).pipe(
    Effect.andThen(request),
    Effect.tap((acknowledged) =>
      Effect.sync(() =>
        publish((items) =>
          items.map((item) => (item.id === pending.id ? { ...item, acknowledged } : item)),
        ),
      ),
    ),
    Effect.onExit((exit) =>
      exit._tag === 'Failure'
        ? Effect.sync(() => publish((items) => items.filter((item) => item.id !== pending.id)))
        : Effect.void,
    ),
  )
}
