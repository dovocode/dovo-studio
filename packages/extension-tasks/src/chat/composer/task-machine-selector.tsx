import { Schema } from 'effect'
import { useWorkspace, useStudioHost } from '@dovo/studio-core'
import { taskMachineDraft, taskMachineDraftState, taskSchema, type Task } from '@dovo/protocol'
import { taskSources } from '../../list/task-collection'
import { flushTaskComposerDraft } from './composer-draft-flusher'

export async function moveTaskDraft(
  store: ReturnType<typeof useWorkspace>,
  host: ReturnType<typeof useStudioHost>,
  task: Task,
  source: ReturnType<typeof taskSources>[number],
  target: import('@dovo/protocol').Repository,
  options?: {
    preserveAuto?: boolean
    getLatestStore?: () => ReturnType<typeof useWorkspace>
  },
) {
  const latest = () => options?.getLatestStore?.() ?? store
  const currentStore = latest()
  const profile = currentStore.runtimeRegistry.profiles.find((item) => item.id === source.runtimeId)
  const origin = currentStore.runtimeRegistry.profiles.find(
    (item) => item.id === currentStore.activeRuntimeId,
  )
  const repository = currentStore.workspace.repositories.find(
    (item) => item.id === task.repositoryId,
  )
  if (!profile || !repository) throw new Error('This computer or project is no longer available.')
  if (!source.online) throw new Error('This computer is offline.')
  if (
    currentStore.snapshot?.checkedDraftMoveSupported !== true ||
    source.snapshot?.checkedDraftMoveSupported !== true
  )
    throw new Error(
      'Update Dovo on both computers before moving drafts. The source draft has been preserved.',
    )
  // Flush any debounced text from the composer before flushing workspace patches so
  // both origin and destination observe the exact same draft text.
  const flushedText = flushTaskComposerDraft(task.id)
  await latest().flush(task.id)
  const flushedStore = latest()
  const latestTask = flushedStore.workspace.tasks.find((item) => item.id === task.id) ?? task
  const flushedSourceTask: Task =
    flushedText !== undefined && latestTask.draft !== flushedText
      ? { ...latestTask, draft: flushedText }
      : latestTask
  const effectiveTask: Task = {
    ...flushedSourceTask,
    autoProject: options?.preserveAuto ? flushedSourceTask.autoProject : undefined,
    autoProjectExecution: options?.preserveAuto
      ? flushedSourceTask.autoProjectExecution
      : undefined,
  }
  await flushedStore.readRuntime(
    profile,
    '/api/tasks/draft-receive',
    {
      task: taskMachineDraft(
        effectiveTask,
        target,
        source.snapshot?.defaults,
        flushedStore.workspace.agents,
      ),
      gitIdentity: target.gitIdentity ?? '',
      projectKind: target.kind,
    },
    taskSchema,
  )
  const request: typeof flushedStore.request = origin
    ? (path, input, schema, method) => flushedStore.readRuntime(origin, path, input, schema, method)
    : flushedStore.request
  await request(
    '/api/tasks/draft-moved',
    {
      id: flushedSourceTask.id,
      repositoryId: flushedSourceTask.repositoryId,
      draft: flushedSourceTask.draft,
      expected: taskMachineDraftState(flushedSourceTask),
      gitIdentity: repository.gitIdentity ?? '',
      projectKind: repository.kind,
    },
    Schema.Struct({ ok: Schema.Boolean }),
  )
  // Read the received draft before opening it, without waiting for unrelated servers or PRs.
  await flushedStore.refreshRuntime(profile)
  await flushedStore.switchRuntime(profile.id)
  host.navigate({ viewId: 'tasks', entityId: flushedSourceTask.id })
  if (origin)
    void flushedStore.refreshRuntime(origin).catch((error: unknown) => {
      console.error('Could not refresh the source server after moving the draft', error)
    })
}
