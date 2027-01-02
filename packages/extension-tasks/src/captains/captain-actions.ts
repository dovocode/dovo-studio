import { useCallback, useState } from 'react'
import { Schema } from 'effect'
import {
  captainMigrateBotResultSchema,
  captainPeerGrantResultSchema,
  captainResultSchema,
  captainWakeResultSchema,
  isCaptain,
  mutableArray,
  mutableStruct,
  workspacePatchResultSchema,
  type CaptainCrewRefInput,
  type CaptainCrewSource,
  type CaptainResult,
  type CaptainSetRequest,
  type CaptainWakeMode,
  type RuntimeSnapshot,
  type Task,
} from '@dovo/protocol'
import {
  createTask,
  resolveTaskDefaults,
  useStudioHost,
  useToast,
  type WorkspaceContextValue,
} from '@dovo/studio-core'
import { useInterfaceText } from '@dovo/studio-core/interface-language'
import type { TaskEntry, TaskSource } from '../list/task-collection'
import { taskActionClient } from '../list/task-row-actions'

export const captainPeerListSchema = mutableStruct({
  ok: Schema.Literal(true),
  peers: mutableArray(
    mutableStruct({
      runtimeId: Schema.String,
      name: Schema.String,
      address: Schema.String,
      durable: Schema.Boolean,
      updatedAt: Schema.String,
    }),
  ),
})
export type CaptainPeerInfo = (typeof captainPeerListSchema.Type.peers)[number]

export function captainsSupported(snapshot: RuntimeSnapshot | null | undefined): boolean {
  return snapshot?.captainsSupported === true
}

export function captainAttachSupported(snapshot: RuntimeSnapshot | null | undefined): boolean {
  return snapshot?.captainAttachSupported === true
}

export function canToggleCaptain(
  task: Pick<Task, 'bot' | 'replica' | 'archivedAt'>,
  snapshot: RuntimeSnapshot | null | undefined,
): boolean {
  return captainsSupported(snapshot) && !task.bot && !task.replica && !task.archivedAt
}

export function toCaptainCrewSources(sources: readonly TaskSource[]): CaptainCrewSource[] {
  return sources.map((source) => ({
    profileId: source.runtimeId ?? undefined,
    runtimeId: source.snapshot?.runtimeId ?? source.runtimeId ?? 'local',
    name: source.name,
    online: source.online,
    snapshot: source.snapshot,
  }))
}

export function localCaptainIdentity(
  snapshot: RuntimeSnapshot | null | undefined,
  activeRuntimeId: string | null,
  sources: readonly TaskSource[],
) {
  const activeSource = sources.find((entry) => entry.runtimeId === activeRuntimeId)
  return {
    localRuntimeId: snapshot?.runtimeId ?? activeRuntimeId ?? 'local',
    localComputerName: activeSource?.name ?? snapshot?.runtimeHost ?? 'This computer',
    localProfileId: activeRuntimeId ?? undefined,
  }
}

export function canonicalRuntimeIdForSource(source: TaskSource): string {
  return source.snapshot?.runtimeId ?? source.runtimeId ?? 'local'
}

export type CaptainRequestClient = {
  request: WorkspaceContextValue['request']
  refresh?: () => Promise<unknown>
}

export async function setCaptainMode(
  client: CaptainRequestClient,
  input: CaptainSetRequest,
): Promise<CaptainResult> {
  const result = await client.request('/api/tasks/captain', input, captainResultSchema)
  await client.refresh?.().catch(() => undefined)
  return result
}

export async function updateCaptainCrew(
  client: CaptainRequestClient,
  input: {
    taskId: string
    expectedRevision?: string
    action: 'attach' | 'remove'
    ref: CaptainCrewRefInput
  },
): Promise<CaptainResult> {
  const result = await client.request('/api/tasks/captain/crew', input, captainResultSchema)
  await client.refresh?.().catch(() => undefined)
  return result
}

export async function wakeCaptain(
  client: CaptainRequestClient,
  input: {
    taskId: string
    ref?: CaptainCrewRefInput
    prompt?: string
  },
) {
  const result = await client.request('/api/tasks/captain/wake', input, captainWakeResultSchema)
  await client.refresh?.().catch(() => undefined)
  return result
}

export async function migrateBotToCaptain(
  client: CaptainRequestClient,
  input: {
    botTaskId: string
    title?: string
    repositoryId?: string
    rules?: string
    wake?: CaptainWakeMode
    attachedRefs?: CaptainCrewRefInput[]
  },
) {
  const result = await client.request(
    '/api/tasks/captain/migrate-bot',
    input,
    captainMigrateBotResultSchema,
  )
  await client.refresh?.().catch(() => undefined)
  return result
}

export async function setCaptainPeerGrant(
  client: CaptainRequestClient,
  input: {
    runtimeId: string
    grant: 'enable' | 'revoke'
    peer?: {
      runtimeId: string
      name: string
      address: string
      token: string
      alternateAddresses?: string[]
    }
  },
) {
  return client.request('/api/tasks/captain/peer-grant', input, captainPeerGrantResultSchema)
}

export async function listCaptainPeers(client: CaptainRequestClient) {
  return client.request('/api/tasks/captain/peers', {}, captainPeerListSchema)
}

export function openCaptainThread(
  host: Pick<ReturnType<typeof useStudioHost>, 'openThread' | 'navigate'>,
  target: {
    runtimeId: string
    profileId?: string
    threadId: string
    title: string
    local: boolean
  },
) {
  if (target.local || !host.openThread) {
    host.navigate({ viewId: 'tasks', entityId: target.threadId })
    return
  }
  void host.openThread({
    runtimeId: target.profileId ?? target.runtimeId,
    runtimeIdentity: target.runtimeId,
    threadId: target.threadId,
    title: target.title,
  })
}

/** Toggle Captain mode with an immediate reversible Undo toast. Works mid-run. */
export function useToggleCaptainMode(
  task: Task,
  client: CaptainRequestClient,
  onError?: (message: string) => void,
) {
  const uiText = useInterfaceText()
  const toast = useToast()
  const [busy, setBusy] = useState(false)

  const toggle = useCallback(async () => {
    if (busy) return
    const nextEnabled = !isCaptain(task)
    setBusy(true)
    onError?.('')
    try {
      const updated = await setCaptainMode(client, {
        taskId: task.id,
        enabled: nextEnabled,
        expectedRevision: task.captain?.revision,
      })
      toast.notify({
        title: nextEnabled ? uiText('Thread is now a Captain') : uiText('Captain mode turned off'),
        description: nextEnabled
          ? uiText('Rules and watched threads are ready in the Crew panel.')
          : uiText('Rules and watched threads stay saved if you turn it back on.'),
        durationMs: 8000,
        action: {
          label: uiText('Undo'),
          onClick: () => {
            void setCaptainMode(client, {
              taskId: task.id,
              enabled: !nextEnabled,
              expectedRevision: updated.revision,
            }).catch((cause) => {
              onError?.(cause instanceof Error ? cause.message : String(cause))
            })
          },
        },
      })
    } catch (cause) {
      onError?.(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }, [busy, task, client, onError, toast, uiText])

  return { busy, toggle }
}

/** Create a new Captain on the active computer watching all selected threads. */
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
      ? `Captain: ${eligible[0]!.task.title}`.slice(0, 80)
      : `Captain (${eligible.length} threads)`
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
