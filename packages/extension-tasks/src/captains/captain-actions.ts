import { Schema } from 'effect'
import {
  captainMigrateBotResultSchema,
  captainPeerGrantResultSchema,
  captainResultSchema,
  captainWakeResultSchema,
  directorClaimResultSchema,
  directorInitBriefResultSchema,
  directorNotesResultSchema,
  directorQuietResultSchema,
  directorReleaseResultSchema,
  mutableArray,
  mutableStruct,
  type CaptainCrewRefInput,
  type CaptainCrewSource,
  type CaptainResult,
  type CaptainSetRequest,
  type CaptainWakeMode,
  type DirectorClaimRequest,
  type DirectorInitBriefRequest,
  type DirectorNotesRequest,
  type DirectorQuietRequest,
  type DirectorReleaseRequest,
  type RuntimeSnapshot,
  type Task,
} from '@dovo/protocol'
import type { useStudioHost, WorkspaceContextValue } from '@dovo/studio-core'
import { withPendingLists } from '@dovo/studio-core/directors'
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

/** Live status, goals, instructions, quiet, and private notes. */
export function directorV2Supported(snapshot: RuntimeSnapshot | null | undefined): boolean {
  return snapshot?.directorV2Supported === true
}

/** Moving an existing thread to a Director. Older computers can only watch it. */
export function directorTakeoverSupported(snapshot: RuntimeSnapshot | null | undefined): boolean {
  return snapshot?.directorTakeoverSupported === true
}

/** A thread that a Director runs must be given back before it can direct others. */
export function canToggleCaptain(
  task: Pick<Task, 'bot' | 'replica' | 'archivedAt' | 'directorClaim' | 'captain'>,
  snapshot: RuntimeSnapshot | null | undefined,
): boolean {
  return (
    captainsSupported(snapshot) &&
    !task.bot &&
    !task.replica &&
    !task.archivedAt &&
    (!task.directorClaim || task.captain?.enabled === true)
  )
}

export function toCaptainCrewSources(sources: readonly TaskSource[]): CaptainCrewSource[] {
  return sources.map((source) => ({
    profileId: source.runtimeId ?? undefined,
    runtimeId: source.snapshot?.runtimeId ?? source.runtimeId ?? 'local',
    name: source.name,
    online: source.online,
    snapshot: source.snapshot && withPendingLists(source.snapshot),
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

/** Move threads to a Director. Each thread reports its own result, so some can fail. */
export async function claimDirectorThreads(
  client: CaptainRequestClient,
  input: DirectorClaimRequest,
) {
  const result = await client.request('/api/tasks/director/claim', input, directorClaimResultSchema)
  await client.refresh?.().catch(() => undefined)
  return result
}

/** Without `taskId` the thread's own computer releases it, even while the Director is offline. */
export async function releaseDirectorThread(
  client: CaptainRequestClient,
  input: DirectorReleaseRequest,
) {
  const result = await client.request(
    '/api/tasks/director/release',
    input,
    directorReleaseResultSchema,
  )
  await client.refresh?.().catch(() => undefined)
  return result
}

export async function setDirectorQuiet(client: CaptainRequestClient, input: DirectorQuietRequest) {
  const result = await client.request('/api/tasks/director/quiet', input, directorQuietResultSchema)
  await client.refresh?.().catch(() => undefined)
  return result
}

export async function initDirectorBrief(
  client: CaptainRequestClient,
  input: DirectorInitBriefRequest,
) {
  const result = await client.request(
    '/api/tasks/director/init-brief',
    input,
    directorInitBriefResultSchema,
  )
  await client.refresh?.().catch(() => undefined)
  return result
}

/** `replace` fails when the saved revision moved on, so two editors cannot overwrite each other. */
export async function manageDirectorNotes(
  client: CaptainRequestClient,
  input: DirectorNotesRequest,
) {
  return client.request('/api/tasks/director/notes', input, directorNotesResultSchema)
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

export {
  canToggleCaptain as canToggleDirector,
  captainAttachSupported as directorWatchingSupported,
  captainsSupported as directorsSupported,
  listCaptainPeers as listDirectorPeers,
  localCaptainIdentity as localDirectorIdentity,
  migrateBotToCaptain as migrateBotToDirector,
  openCaptainThread as openDirectorThread,
  setCaptainMode as setDirectorMode,
  setCaptainPeerGrant as setDirectorPeerGrant,
  toCaptainCrewSources as toDirectorCrewSources,
  updateCaptainCrew as updateDirectorCrew,
  wakeCaptain as wakeDirector,
}
export type { CaptainPeerInfo as DirectorPeerInfo, CaptainRequestClient as DirectorRequestClient }
