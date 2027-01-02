import { workspacePatchResultSchema } from '@dovo/protocol'
import {
  createTask,
  resolveTaskDefaults,
  type useStudioHost,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import type { TaskEntry, TaskSource } from '../list/task-collection'
import { taskActionClient } from '../list/task-row-actions'
import { canonicalRuntimeIdForSource, setCaptainMode, updateCaptainCrew } from './captain-actions'

/** Create a new Director on the active computer watching all selected threads. */
export async function startCaptainWatchingThreads(input: {
  store: Pick<
    WorkspaceContextValue,
    | 'activeRuntimeId'
    | 'connection'
    | 'previewTask'
    | 'runtimeRegistry'
    | 'request'
    | 'readRuntime'
    | 'refreshRuntime'
    | 'refreshRuntimes'
  >
  activeSource: TaskSource
  entries: readonly TaskEntry[]
  host: Pick<ReturnType<typeof useStudioHost>, 'navigate'>
}): Promise<string> {
  const { store, activeSource, entries, host } = input
  const eligible = entries.filter(({ task }) => !task.bot && !task.replica && !task.archivedAt)
  const localRepo =
    activeSource.workspace.repositories.find(
      (repo) => repo.id === eligible[0]?.task.repositoryId && repo.kind !== 'scratch',
    ) ??
    activeSource.workspace.repositories.find((repo) => repo.kind !== 'scratch' && !repo.archived) ??
    activeSource.workspace.repositories[0]
  const title =
    eligible.length === 1
      ? `Director: ${eligible[0]!.task.title}`.slice(0, 80)
      : `Director (${eligible.length} threads)`
  const draft = createTask({
    title,
    objective: '',
    agentId: '',
    ...resolveTaskDefaults(activeSource.snapshot?.defaults, localRepo),
    repositoryId: localRepo?.id ?? '',
  })
  const client = taskActionClient(store, activeSource)
  await client.request(
    '/api/workspace',
    { collection: 'tasks', record: draft },
    workspacePatchResultSchema,
    'PATCH',
  )
  let revision: string | undefined
  const enabled = await setCaptainMode(client, {
    taskId: draft.id,
    enabled: true,
  })
  revision = enabled.revision
  for (const entry of eligible) {
    const runtimeId = canonicalRuntimeIdForSource(entry.source)
    const attached = await updateCaptainCrew(client, {
      taskId: draft.id,
      expectedRevision: revision,
      action: 'attach',
      ref: { runtimeId, threadId: entry.task.id },
    })
    revision = attached.revision
  }
  await client.refresh().catch(() => undefined)
  host.navigate({ viewId: 'tasks', entityId: draft.id })
  return draft.id
}
