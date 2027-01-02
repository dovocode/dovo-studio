import { Schema } from 'effect'
import {
  captainMigrateBotResultSchema,
  captainPeerGrantResultSchema,
  captainResultSchema,
  captainWakeResultSchema,
  mutableArray,
  mutableStruct,
  type CaptainCrewRefInput,
  type CaptainCrewSource,
  type CaptainResult,
  type CaptainSetRequest,
  type CaptainWakeMode,
  type RuntimeSnapshot,
  type Task,
} from '@dovo/protocol'
import type { useStudioHost, WorkspaceContextValue } from '@dovo/studio-core'
import type { TaskSource } from '../list/task-collection'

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
