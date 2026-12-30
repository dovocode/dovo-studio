import {
  workspacePatchResultSchema,
  type RuntimeOverview,
  type RuntimeSnapshot,
  type Task,
  type Workspace,
} from '@dovo/protocol'
import { updateTask, type WorkspaceContextValue } from '@dovo/studio-core'
import type { BrowserTab } from './shared-browser-tabs'

type Store = Pick<
  WorkspaceContextValue,
  | 'activeRuntimeId'
  | 'connected'
  | 'localRuntimeId'
  | 'readRuntime'
  | 'refreshRuntime'
  | 'request'
  | 'snapshot'
  | 'workspace'
> & { runtimes: readonly Pick<RuntimeOverview, 'profile' | 'connected' | 'snapshot'>[] }

/** The computer that a Browser tab belongs to. It can differ from the active computer. */
export type BrowserTabOwner = {
  runtimeId: string | null
  /** The active computer saves edits through the local outbox, so they also work offline. */
  active: boolean
  connected: boolean
  snapshot: RuntimeSnapshot | null
  workspace: Workspace | undefined
  request: WorkspaceContextValue['request']
  refresh: () => Promise<unknown>
}

export function browserTabOwner(
  tab: Pick<BrowserTab, 'kind' | 'runtimeId' | 'thread'>,
  shared: boolean,
  store: Store,
): BrowserTabOwner {
  // A web tab renders on this device, so its thread or the local computer keeps the results.
  const runtimeId = !shared
    ? store.activeRuntimeId
    : tab.kind === 'web'
      ? (tab.thread?.runtimeId ?? store.localRuntimeId ?? store.activeRuntimeId)
      : tab.runtimeId
  if (runtimeId === store.activeRuntimeId)
    return {
      runtimeId: store.activeRuntimeId,
      active: true,
      connected: store.connected,
      snapshot: store.snapshot,
      workspace: store.workspace,
      request: store.request,
      refresh: () => Promise.resolve(),
    }
  const owner = store.runtimes.find((entry) => entry.profile.id === runtimeId)
  return {
    runtimeId: runtimeId ?? null,
    active: false,
    connected: !!owner?.connected,
    snapshot: owner?.snapshot ?? null,
    workspace: owner?.snapshot?.workspace,
    request: (path, input, schema, method) =>
      owner?.connected
        ? store.readRuntime(owner.profile, path, input, schema, method)
        : Promise.reject(new Error('This tab’s computer is offline or no longer paired.')),
    refresh: () => (owner ? store.refreshRuntime(owner.profile) : Promise.resolve()),
  }
}

type Edits = Pick<WorkspaceContextValue, 'flush' | 'setWorkspace'>

async function patchOwner(owner: BrowserTabOwner, patch: object) {
  const result = await owner.request(
    '/api/workspace',
    { collection: 'tasks', changes: {}, ...patch },
    workspacePatchResultSchema,
    'PATCH',
  )
  if (result.outcome === 'rejected')
    throw new Error(result.reason || 'This edit no longer applies to that thread.')
  if (result.outcome === 'reconciled' && result.recoveryId)
    throw new Error(
      result.reason ||
        'The draft changed on that computer. Your text was saved in Recovered edits.',
    )
  // The edit is saved. A failed refresh only delays when this list shows it.
  await owner.refresh().catch(() => undefined)
}

export async function appendOwnerDraft(
  owner: BrowserTabOwner,
  { setWorkspace }: Edits,
  threadId: string,
  text: string,
) {
  const append = (draft: string | undefined) => [draft, text].filter(Boolean).join('\n\n')
  if (owner.active) {
    setWorkspace((workspace) =>
      updateTask(workspace, threadId, (task) => ({ ...task, draft: append(task.draft) })),
    )
    return
  }
  const thread = owner.workspace?.tasks.find((task) => task.id === threadId)
  if (!thread) throw new Error('This thread is not on the tab’s computer.')
  await patchOwner(owner, {
    id: threadId,
    changes: { draft: { before: thread.draft, after: append(thread.draft) } },
  })
}

export async function createOwnerThread(
  owner: BrowserTabOwner,
  { flush, setWorkspace }: Edits,
  task: Task,
) {
  if (!owner.active) return patchOwner(owner, { id: task.id, create: task })
  setWorkspace((workspace) => ({ ...workspace, tasks: [task, ...workspace.tasks] }))
  await flush()
}
