import { Schema } from 'effect'
import {
  directorAttachedRefs,
  directorClaimResultSchema,
  directorInitBriefResultSchema,
  directorMigrateBotResultSchema,
  directorNotesResultSchema,
  directorPeerGrantResultSchema,
  directorQuietResultSchema,
  directorReleaseResultSchema,
  directorResultSchema,
  directorTakeoverSupported,
  directorWakeResultSchema,
  directorWatchingSupported,
  directorWorkerClaim,
  isDirector,
  mutableArray,
  mutableStruct,
  runtimeComputerName,
  taskInputVisible,
  type DirectorClaimItemResult,
  type DirectorClaimRequest,
  type DirectorClaimResult,
  type DirectorCrewRef,
  type DirectorCrewRequest,
  type DirectorCrewSource,
  type DirectorInitBriefRequest,
  type DirectorInitBriefResult,
  type DirectorMigrateBotRequest,
  type DirectorMigrateBotResult,
  type DirectorNotesRequest,
  type DirectorNotesResult,
  type DirectorPeerGrantRequest,
  type DirectorPeerGrantResult,
  type DirectorQuietRequest,
  type DirectorQuietResult,
  type DirectorReleaseRequest,
  type DirectorReleaseResult,
  type DirectorResult,
  type DirectorSetRequest,
  type DirectorWakeRequest,
  type DirectorWakeResult,
  type PendingQuestion,
  type RuntimeProfile,
  type RuntimeSnapshot,
  type Task,
} from '@dovo/protocol'
import type { Runtime } from '../../runtime/connection/provider'

export const DIRECTOR_ENDPOINTS = {
  set: '/api/tasks/captain',
  crew: '/api/tasks/captain/crew',
  wake: '/api/tasks/captain/wake',
  migrateBot: '/api/tasks/captain/migrate-bot',
  peerGrant: '/api/tasks/captain/peer-grant',
  peers: '/api/tasks/captain/peers',
  claim: '/api/tasks/director/claim',
  release: '/api/tasks/director/release',
  quiet: '/api/tasks/director/quiet',
  initBrief: '/api/tasks/director/init-brief',
  notes: '/api/tasks/director/notes',
} as const

export const directorPeerListSchema = mutableStruct({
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
export type DirectorPeerInfo = (typeof directorPeerListSchema.Type.peers)[number]

export type DirectorApiClient = {
  request: <T extends Schema.Codec<unknown, unknown>>(
    path: string,
    input: unknown,
    schema: T,
    method?: 'GET' | 'POST' | 'PATCH',
  ) => Promise<T['Type']>
}

export function directorClientFromRuntime(runtime: Pick<Runtime, 'call'>): DirectorApiClient {
  return {
    request: (path, input, schema, method) => runtime.call(path, input, schema, method),
  }
}

export function directorClientForProfile(
  runtime: Pick<Runtime, 'readRuntime'>,
  profile: RuntimeProfile,
): DirectorApiClient {
  return {
    request: (path, input, schema, method) =>
      runtime.readRuntime(profile, path, input, schema, method),
  }
}

export function setDirectorMode(
  client: DirectorApiClient,
  input: DirectorSetRequest,
): Promise<DirectorResult> {
  return client.request(DIRECTOR_ENDPOINTS.set, input, directorResultSchema)
}

export function updateDirectorCrew(
  client: DirectorApiClient,
  input: DirectorCrewRequest,
): Promise<DirectorResult> {
  return client.request(DIRECTOR_ENDPOINTS.crew, input, directorResultSchema)
}

export function wakeDirector(
  client: DirectorApiClient,
  input: DirectorWakeRequest,
): Promise<DirectorWakeResult> {
  return client.request(DIRECTOR_ENDPOINTS.wake, input, directorWakeResultSchema)
}

export function migrateBotToDirector(
  client: DirectorApiClient,
  input: DirectorMigrateBotRequest,
): Promise<DirectorMigrateBotResult> {
  return client.request(DIRECTOR_ENDPOINTS.migrateBot, input, directorMigrateBotResultSchema)
}

export function setDirectorPeerGrant(
  client: DirectorApiClient,
  input: DirectorPeerGrantRequest,
): Promise<DirectorPeerGrantResult> {
  return client.request(DIRECTOR_ENDPOINTS.peerGrant, input, directorPeerGrantResultSchema)
}

export function listDirectorPeers(
  client: DirectorApiClient,
): Promise<Schema.Schema.Type<typeof directorPeerListSchema>> {
  return client.request(DIRECTOR_ENDPOINTS.peers, {}, directorPeerListSchema)
}

export function claimDirectorThreads(
  client: DirectorApiClient,
  input: DirectorClaimRequest,
): Promise<DirectorClaimResult> {
  return client.request(DIRECTOR_ENDPOINTS.claim, input, directorClaimResultSchema)
}

export function releaseDirectorThread(
  client: DirectorApiClient,
  input: DirectorReleaseRequest,
): Promise<DirectorReleaseResult> {
  return client.request(DIRECTOR_ENDPOINTS.release, input, directorReleaseResultSchema)
}

export function setDirectorQuiet(
  client: DirectorApiClient,
  input: DirectorQuietRequest,
): Promise<DirectorQuietResult> {
  return client.request(DIRECTOR_ENDPOINTS.quiet, input, directorQuietResultSchema)
}

export function initDirectorBrief(
  client: DirectorApiClient,
  input: DirectorInitBriefRequest,
): Promise<DirectorInitBriefResult> {
  return client.request(DIRECTOR_ENDPOINTS.initBrief, input, directorInitBriefResultSchema)
}

export function manageDirectorNotes(
  client: DirectorApiClient,
  input: DirectorNotesRequest,
): Promise<DirectorNotesResult> {
  return client.request(DIRECTOR_ENDPOINTS.notes, input, directorNotesResultSchema)
}

export function mobileDirectorCrewSources(
  runtime: Pick<Runtime, 'profile' | 'activeId' | 'snapshot' | 'overviews'>,
): {
  localRuntimeId: string
  localComputerName: string
  localProfileId: string | undefined
  fleetSources: DirectorCrewSource[]
} {
  const localProfileId = runtime.profile?.id ?? runtime.activeId ?? undefined
  const localRuntimeId =
    runtime.snapshot?.runtimeId ??
    runtime.profile?.connection.runtimeId ??
    localProfileId ??
    'local'
  const localComputerName = runtimeComputerName({
    profile: runtime.profile,
    snapshot: runtime.snapshot,
  })
  const fleetSources: DirectorCrewSource[] = (runtime.overviews ?? []).map((entry) => ({
    profileId: entry.profile.id,
    runtimeId: entry.snapshot?.runtimeId ?? entry.profile.connection.runtimeId ?? entry.profile.id,
    name: runtimeComputerName(entry),
    online: entry.connected,
    snapshot: entry.snapshot,
  }))
  return { localRuntimeId, localComputerName, localProfileId, fleetSources }
}

export function findOverviewForRuntime(
  overviews: Runtime['overviews'],
  runtimeId: string,
  profileId?: string,
) {
  return overviews.find(
    (entry) =>
      (profileId && entry.profile.id === profileId) ||
      entry.snapshot?.runtimeId === runtimeId ||
      entry.profile.connection.runtimeId === runtimeId ||
      entry.profile.id === runtimeId,
  )
}

export type ActiveDirectorOption = {
  readonly key: string
  readonly taskId: string
  readonly title: string
  readonly description?: string
  readonly runtimeId: string
  readonly profileId: string
  readonly computerName: string
  readonly profile: RuntimeProfile
  readonly connected: boolean
  readonly takeoverSupported: boolean
  readonly watchingSupported: boolean
  readonly revision?: string
  readonly attached: readonly DirectorCrewRef[]
}

export type DirectorMoveTarget = {
  readonly runtimeId: string
  readonly profileId?: string
  readonly threadId: string
  readonly title: string
  readonly alreadyClaimed?: boolean
}

export function targetTakeoverSupported(
  overviews: Runtime['overviews'],
  target: Pick<DirectorMoveTarget, 'runtimeId' | 'profileId'>,
): boolean {
  const overview = findOverviewForRuntime(overviews, target.runtimeId, target.profileId)
  return directorTakeoverSupported(overview?.snapshot)
}

export function listActiveDirectors(
  overviews: Runtime['overviews'],
  excludeKeys?: ReadonlySet<string>,
  targets?: readonly Pick<DirectorMoveTarget, 'runtimeId' | 'profileId'>[],
): ActiveDirectorOption[] {
  const options: ActiveDirectorOption[] = []
  const anyTargetTakeover =
    !targets?.length || targets.some((target) => targetTakeoverSupported(overviews, target))
  for (const entry of overviews) {
    const tasks = entry.snapshot?.workspace?.tasks ?? []
    const runtimeId =
      entry.snapshot?.runtimeId ?? entry.profile.connection.runtimeId ?? entry.profile.id
    const computerName = runtimeComputerName(entry)
    const takeoverSupported = directorTakeoverSupported(entry.snapshot) && anyTargetTakeover
    const watchingSupported = directorWatchingSupported(entry.snapshot)
    if (!takeoverSupported && !watchingSupported) continue
    for (const candidate of tasks) {
      if (
        !isDirector(candidate) ||
        candidate.replica ||
        candidate.archived ||
        candidate.archivedAt
      ) {
        continue
      }
      const key = `${runtimeId}:${candidate.id}`
      if (excludeKeys?.has(key) || excludeKeys?.has(`${entry.profile.id}:${candidate.id}`)) {
        continue
      }
      options.push({
        key,
        taskId: candidate.id,
        title: candidate.title,
        description: candidate.captain?.description,
        runtimeId,
        profileId: entry.profile.id,
        computerName,
        profile: entry.profile,
        connected: entry.connected,
        takeoverSupported,
        watchingSupported,
        revision: candidate.captain?.revision,
        attached: directorAttachedRefs(candidate),
      })
    }
  }
  return options
}

export type ClassifiedDirectorMoveTarget = {
  readonly key: string
  readonly target: DirectorMoveTarget
  readonly canTakeover: boolean
  readonly alreadyClaimedByThisDirector: boolean
  readonly alreadyWatchedByThisDirector: boolean
  readonly claimedByOtherDirector: boolean
}

export type MobileDirectorMovePlan = {
  readonly claimNormal: readonly ClassifiedDirectorMoveTarget[]
  readonly claimTransfers: readonly ClassifiedDirectorMoveTarget[]
  readonly watchTargets: readonly ClassifiedDirectorMoveTarget[]
}

export function planMobileDirectorMove(
  overviews: Runtime['overviews'],
  director: Pick<
    ActiveDirectorOption,
    'taskId' | 'runtimeId' | 'profileId' | 'takeoverSupported' | 'watchingSupported' | 'attached'
  >,
  targets: readonly DirectorMoveTarget[],
): MobileDirectorMovePlan {
  const directorOverview = findOverviewForRuntime(overviews, director.runtimeId, director.profileId)
  const directorTask = directorOverview?.snapshot?.workspace?.tasks?.find(
    (item) => item.id === director.taskId,
  )
  const attachedRefs = directorTask ? directorAttachedRefs(directorTask) : director.attached
  const matchesRef = (
    ref: Pick<DirectorCrewRef, 'runtimeId' | 'threadId'>,
    target: Pick<DirectorMoveTarget, 'runtimeId' | 'threadId'>,
  ) => {
    const refRuntimeId = ref.runtimeId === 'local' ? director.runtimeId : ref.runtimeId
    return refRuntimeId === target.runtimeId && ref.threadId === target.threadId
  }

  const claimNormal: ClassifiedDirectorMoveTarget[] = []
  const claimTransfers: ClassifiedDirectorMoveTarget[] = []
  const watchTargets: ClassifiedDirectorMoveTarget[] = []

  for (const target of targets) {
    const targetOverview = findOverviewForRuntime(overviews, target.runtimeId, target.profileId)
    const targetTask = targetOverview?.snapshot?.workspace?.tasks?.find(
      (item) => item.id === target.threadId,
    )
    const workerClaim = targetTask ? directorWorkerClaim(targetTask) : undefined
    const existingRef = attachedRefs.find((ref) => matchesRef(ref, target))
    const claimOwnedByDirector = Boolean(
      workerClaim &&
      workerClaim.directorTaskId === director.taskId &&
      (workerClaim.directorRuntimeId === director.runtimeId ||
        (workerClaim.directorRuntimeId === 'local' && target.runtimeId === director.runtimeId)),
    )
    const alreadyClaimedByThisDirector = existingRef?.mode === 'managed' || claimOwnedByDirector
    const alreadyWatchedByThisDirector = Boolean(existingRef && existingRef.mode !== 'managed')
    const claimedByOtherDirector = workerClaim
      ? !claimOwnedByDirector
      : !targetTask && Boolean(target.alreadyClaimed) && !alreadyClaimedByThisDirector
    const canTakeover =
      director.takeoverSupported && directorTakeoverSupported(targetOverview?.snapshot)

    const classified: ClassifiedDirectorMoveTarget = {
      key: `${target.runtimeId}:${target.threadId}`,
      target,
      canTakeover,
      alreadyClaimedByThisDirector,
      alreadyWatchedByThisDirector,
      claimedByOtherDirector,
    }
    if (canTakeover) {
      if (claimedByOtherDirector) claimTransfers.push(classified)
      else claimNormal.push(classified)
    } else if (director.watchingSupported) {
      watchTargets.push(classified)
    }
  }

  return { claimNormal, claimTransfers, watchTargets }
}

export type MobileDirectorMoveExecution = {
  readonly claimedCount: number
  readonly watchedCount: number
  readonly alreadyPresentCount: number
  readonly failures: readonly string[]
  readonly undo: () => Promise<void>
}

/**
 * Execute Move/Watch for a batch of targets:
 * - Only explicitly confirmed transfer targets are sent with `forceTransfer: true`.
 * - Non-transfer targets are sent with `forceTransfer: false`.
 * - Undo only releases genuinely newly claimed/watched targets and restores any pre-existing watch.
 */
export async function executeMobileDirectorMove(input: {
  readonly client: DirectorApiClient
  readonly director: Pick<ActiveDirectorOption, 'taskId' | 'revision'>
  readonly plan: MobileDirectorMovePlan
  readonly confirmedTransferKeys?: ReadonlySet<string>
  readonly refresh?: () => Promise<void>
}): Promise<MobileDirectorMoveExecution> {
  const { client, director, plan, confirmedTransferKeys, refresh } = input
  let currentRevision = director.revision
  const failures: string[] = []

  const claimResults: Array<{
    readonly classified: ClassifiedDirectorMoveTarget
    readonly result: DirectorClaimItemResult
  }> = []

  const runClaimBatch = async (
    items: readonly ClassifiedDirectorMoveTarget[],
    forceTransfer: boolean,
  ) => {
    if (!items.length) return
    const res = await claimDirectorThreads(client, {
      taskId: director.taskId,
      targets: items.map((item) => ({
        runtimeId: item.target.runtimeId,
        threadId: item.target.threadId,
      })),
      forceTransfer,
      expectedRevision: currentRevision,
    })
    currentRevision = res.revision
    for (const result of res.results) {
      const classified = items.find(
        (item) =>
          item.target.runtimeId === result.runtimeId && item.target.threadId === result.threadId,
      )
      if (!result.ok) {
        failures.push(result.reason)
      } else if (classified) {
        claimResults.push({ classified, result })
      }
    }
  }

  await runClaimBatch(plan.claimNormal, false)

  const confirmedTransfers = confirmedTransferKeys?.size
    ? plan.claimTransfers.filter((item) => confirmedTransferKeys.has(item.key))
    : []
  await runClaimBatch(confirmedTransfers, true)

  const newlyWatched: Array<{ readonly runtimeId: string; readonly threadId: string }> = []
  let alreadyPresentCount = 0
  for (const item of plan.watchTargets) {
    if (item.alreadyWatchedByThisDirector || item.alreadyClaimedByThisDirector) {
      alreadyPresentCount++
      continue
    }
    try {
      const res = await updateDirectorCrew(client, {
        taskId: director.taskId,
        action: 'attach',
        ref: { runtimeId: item.target.runtimeId, threadId: item.target.threadId },
        expectedRevision: currentRevision,
      })
      currentRevision = res.revision
      newlyWatched.push({ runtimeId: item.target.runtimeId, threadId: item.target.threadId })
    } catch (cause) {
      failures.push(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const undoClaims = claimResults.flatMap(({ classified, result }) => {
    if (!result.ok || classified.alreadyClaimedByThisDirector) return []
    return [
      {
        runtimeId: result.runtimeId,
        threadId: result.threadId,
        claimId: result.claimId,
        restoreWatch: classified.alreadyWatchedByThisDirector,
      },
    ]
  })

  if (claimResults.length || newlyWatched.length) {
    await refresh?.().catch(() => undefined)
  }

  const undo = async () => {
    for (const item of undoClaims) {
      await releaseDirectorThread(client, {
        taskId: director.taskId,
        target: { runtimeId: item.runtimeId, threadId: item.threadId },
        claimId: item.claimId,
      })
      if (item.restoreWatch) {
        await updateDirectorCrew(client, {
          taskId: director.taskId,
          action: 'attach',
          ref: { runtimeId: item.runtimeId, threadId: item.threadId },
        })
      }
    }
    for (const ref of newlyWatched) {
      await updateDirectorCrew(client, {
        taskId: director.taskId,
        action: 'remove',
        ref,
      })
    }
    if (undoClaims.length || newlyWatched.length) {
      await refresh?.().catch(() => undefined)
    }
  }

  return {
    claimedCount: claimResults.length,
    watchedCount: newlyWatched.length,
    alreadyPresentCount,
    failures,
    undo,
  }
}

/** Merge a durable peer-grant update while keeping non-durable peers visible in the list. */
export function mergeDirectorPeerGrantResult(
  existing: readonly DirectorPeerInfo[],
  result: Pick<DirectorPeerGrantResult, 'runtimeId' | 'durable' | 'peers'>,
): DirectorPeerInfo[] {
  const byId = new Map<string, DirectorPeerInfo>()
  for (const peer of existing) {
    byId.set(peer.runtimeId, {
      ...peer,
      durable: peer.runtimeId === result.runtimeId ? result.durable : false,
    })
  }
  for (const durablePeer of result.peers) {
    byId.set(durablePeer.runtimeId, { ...durablePeer, durable: true })
  }
  return [...byId.values()]
}

/**
 * On Director threads, only the Director's own blocking questions replace the composer.
 * Crew and watched questions stay in DirectorRequests so the user can always keep typing.
 */
export function isDirectorBlockingQuestion(
  snapshot: Pick<RuntimeSnapshot, 'workspace'> | null | undefined,
  task: Pick<Task, 'id' | 'captain' | 'bot'>,
  question: PendingQuestion,
): boolean {
  if (question.prompt.blocking === false) return false
  if (isDirector(task)) return question.taskId === task.id
  return taskInputVisible(snapshot?.workspace?.tasks ?? [], task.id, question)
}

/**
 * On Director threads, ComposerActivity and its expanded forms only surface the Director's own
 * inputs. Crew and watched inputs live exclusively in DirectorRequests above the composer.
 */
export function isComposerActivityInputVisible(
  snapshot: Pick<RuntimeSnapshot, 'workspace'> | null | undefined,
  task: Pick<Task, 'id' | 'captain' | 'bot'> | undefined,
  item: { taskId: string; routing?: 'human' | 'parent' },
  fallbackTaskId?: string,
): boolean {
  if (task && isDirector(task)) return item.routing !== 'parent' && item.taskId === task.id
  const targetId = task?.id ?? fallbackTaskId
  if (!targetId) return false
  return taskInputVisible(snapshot?.workspace?.tasks ?? [], targetId, item)
}
