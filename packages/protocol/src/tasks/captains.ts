import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'
import type { Task } from '../workspace.js'
import type { TaskMetadata } from './task-summary.js'
import type { Approval, RuntimeSnapshot } from '../runtime/connection/runtime.js'
import type { PendingQuestion } from '../conversation/workflow/questions.js'
import type { PendingSecureInput } from '../conversation/workflow/secure-input.js'
import type { ThreadWatchSummary } from './thread-watches.js'
import { taskFamilyIds } from './delegation.js'
import { taskIsWorking } from './task-working.js'
import {
  CAPTAIN_MAX_ATTACHED,
  CAPTAIN_MAX_RULES_CHARS,
  captainCrewRefInputSchema,
  captainCrewRefSchema,
  captainSchema,
  captainStartIntentSchema,
  captainWakeModeSchema,
  type CaptainConfig,
  type CaptainCrewRef,
  type CaptainCrewRefInput,
  type CaptainStartIntent,
  type CaptainWakeMode,
} from './captain-schema.js'

export {
  CAPTAIN_MAX_ATTACHED,
  CAPTAIN_MAX_RULES_CHARS,
  captainCrewRefInputSchema,
  captainCrewRefSchema,
  captainSchema,
  captainStartIntentSchema,
  captainWakeModeSchema,
  type CaptainConfig,
  type CaptainCrewRef,
  type CaptainCrewRefInput,
  type CaptainStartIntent,
  type CaptainWakeMode,
}

const id = maxValue(minValue(Schema.String, 1), 200)
const shortId = maxValue(minValue(Schema.String, 1), 100)
const rulesText = maxValue(Schema.String, 4000)

export const captainSetRequestSchema = mutableStruct({
  taskId: id,
  enabled: Schema.Boolean,
  rules: Schema.optional(Schema.NullOr(rulesText)),
  wake: Schema.optional(captainWakeModeSchema),
  briefId: Schema.optional(Schema.NullOr(id)),
  missionProgramId: Schema.optional(Schema.NullOr(id)),
  expectedRevision: Schema.optional(shortId),
})
export type CaptainSetRequest = Schema.Schema.Type<typeof captainSetRequestSchema>

export const captainCrewRequestSchema = mutableStruct({
  taskId: id,
  expectedRevision: Schema.optional(shortId),
  action: Schema.Literals(['attach', 'remove']),
  ref: captainCrewRefInputSchema,
})
export type CaptainCrewRequest = Schema.Schema.Type<typeof captainCrewRequestSchema>

export const captainWakeRequestSchema = mutableStruct({
  taskId: id,
  ref: Schema.optional(captainCrewRefInputSchema),
  prompt: Schema.optional(maxValue(Schema.String, 4000)),
})
export type CaptainWakeRequest = Schema.Schema.Type<typeof captainWakeRequestSchema>

export const captainMigrateBotRequestSchema = mutableStruct({
  botTaskId: id,
  title: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  repositoryId: Schema.optional(id),
  rules: Schema.optional(rulesText),
  wake: Schema.optional(captainWakeModeSchema),
  attachedRefs: Schema.optional(
    maxValue(mutableArray(captainCrewRefInputSchema), CAPTAIN_MAX_ATTACHED),
  ),
})
export type CaptainMigrateBotRequest = Schema.Schema.Type<typeof captainMigrateBotRequestSchema>

export const captainPeerGrantRequestSchema = mutableStruct({
  runtimeId: id,
  grant: Schema.Literals(['enable', 'revoke']),
  peer: Schema.optional(
    mutableStruct({
      runtimeId: id,
      name: maxValue(minValue(Schema.String, 1), 200),
      address: maxValue(minValue(Schema.String, 1), 2000),
      token: maxValue(minValue(Schema.String, 1), 500),
      alternateAddresses: Schema.optional(
        maxValue(mutableArray(maxValue(Schema.String, 2000)), 16),
      ),
    }),
  ),
})
export type CaptainPeerGrantRequest = Schema.Schema.Type<typeof captainPeerGrantRequestSchema>

export const captainResultSchema = mutableStruct({
  ok: Schema.Literal(true),
  taskId: id,
  revision: shortId,
  captain: captainSchema,
})
export type CaptainResult = Schema.Schema.Type<typeof captainResultSchema>

export const captainWakeResultSchema = mutableStruct({
  ok: Schema.Literal(true),
  taskId: id,
  queued: Schema.Boolean,
  reason: Schema.optional(Schema.String),
})
export type CaptainWakeResult = Schema.Schema.Type<typeof captainWakeResultSchema>

export const captainMigrateBotResultSchema = mutableStruct({
  ok: Schema.Literal(true),
  taskId: id,
  revision: shortId,
  captain: captainSchema,
  attachedCount: Schema.Number,
  skippedRefs: mutableArray(
    mutableStruct({
      runtimeId: id,
      threadId: id,
      reason: Schema.String,
    }),
  ),
})
export type CaptainMigrateBotResult = Schema.Schema.Type<typeof captainMigrateBotResultSchema>

export const captainPeerGrantResultSchema = mutableStruct({
  ok: Schema.Literal(true),
  runtimeId: id,
  durable: Schema.Boolean,
  peers: mutableArray(
    mutableStruct({
      runtimeId: id,
      name: Schema.String,
      address: Schema.String,
      durable: Schema.Boolean,
      updatedAt: Schema.String,
    }),
  ),
})
export type CaptainPeerGrantResult = Schema.Schema.Type<typeof captainPeerGrantResultSchema>

export function isCaptain(task: Pick<TaskMetadata, 'captain' | 'bot'> | null | undefined): boolean {
  return Boolean(task?.captain?.enabled && !task.bot)
}

export function hasCaptainRecord(
  task: Pick<TaskMetadata, 'captain' | 'bot'> | null | undefined,
): boolean {
  return Boolean(task?.captain && !task.bot)
}

export function captainAttachedRefs(
  task: Pick<TaskMetadata, 'captain'> | null | undefined,
): readonly CaptainCrewRef[] {
  return task?.captain?.attached ?? []
}

export function sameCaptainCrewRef(
  a: Pick<CaptainCrewRefInput, 'runtimeId' | 'threadId'>,
  b: Pick<CaptainCrewRefInput, 'runtimeId' | 'threadId'>,
): boolean {
  return a.runtimeId === b.runtimeId && a.threadId === b.threadId
}

export type CaptainMemberPhase =
  | 'running'
  | 'needs-input'
  | 'failed'
  | 'completed'
  | 'waiting'
  | 'offline'
  | 'stopped'
  | 'draft'

export type CaptainCrewMember = {
  readonly key: string
  readonly tier: 'crew' | 'watching'
  readonly runtimeId: string
  readonly profileId?: string
  readonly computerName: string
  readonly threadId: string
  readonly title: string
  readonly phase: CaptainMemberPhase
  readonly status?: string
  readonly activity?: string
  readonly branch?: string
  readonly fileCount?: number
  readonly needsInputCount: number
  readonly offline: boolean
  readonly offlineReason?: ThreadWatchSummary['offlineReason']
  readonly paused?: boolean
  readonly pauseReason?: ThreadWatchSummary['pauseReason']
  readonly lastSuccessAt?: string
  readonly local: boolean
  readonly canStop: boolean
  readonly canRemoveWatch: boolean
}

export type CaptainCrewCounts = {
  readonly crewTotal: number
  readonly crewRunning: number
  readonly crewNeedsInput: number
  readonly crewFailed: number
  readonly crewCompleted: number
  readonly watchingTotal: number
  readonly watchingRunning: number
  readonly watchingNeedsInput: number
  readonly watchingOffline: number
  readonly totalNeedsInput: number
}

export type CaptainCrewSource = {
  readonly profileId?: string
  readonly runtimeId: string
  readonly name: string
  readonly online: boolean
  readonly snapshot: Pick<
    RuntimeSnapshot,
    'runtimeId' | 'workspace' | 'approvals' | 'questions' | 'secureInputs'
  > | null
}

export type CaptainCrewDecisionKind = 'approval' | 'question' | 'secure-input'

export type CaptainCrewDecision = {
  readonly key: string
  readonly kind: CaptainCrewDecisionKind
  readonly tier: 'crew' | 'watching'
  readonly requestId: string
  readonly runtimeId: string
  readonly profileId?: string
  readonly computerName: string
  readonly threadId: string
  readonly threadTitle: string
  readonly title: string
  readonly approval?: Approval
  readonly question?: PendingQuestion
  readonly secureInput?: PendingSecureInput
  readonly local: boolean
}

function phaseFromTask(
  task: Pick<
    TaskMetadata,
    | 'status'
    | 'activeRunId'
    | 'subagents'
    | 'threadWatches'
    | 'queue'
    | 'subagentInbox'
    | 'archived'
    | 'archivedAt'
    | 'delegation'
  >,
  needsInputCount: number,
): CaptainMemberPhase {
  if (needsInputCount > 0) return 'needs-input'
  if (taskIsWorking(task)) return 'running'
  if (task.status === 'failed') return 'failed'
  if (task.status === 'cancelled') return 'stopped'
  if (task.status === 'draft') return 'draft'
  return 'completed'
}

function phaseFromWatch(watch: ThreadWatchSummary, needsInputCount: number): CaptainMemberPhase {
  if (watch.status === 'stopped') return 'stopped'
  if (watch.offline) return 'offline'
  if (needsInputCount > 0 || watch.snapshot?.phase === 'needs-input') return 'needs-input'
  if (watch.snapshot?.status === 'failed') return 'failed'
  if (watch.snapshot?.phase === 'running') return 'running'
  if (watch.snapshot?.phase === 'waiting') return 'waiting'
  if (watch.snapshot?.phase === 'draft') return 'draft'
  if (watch.snapshot?.phase === 'completed' || watch.status === 'completed') return 'completed'
  return 'waiting'
}

function countTaskPendingInputs(snapshot: CaptainCrewSource['snapshot'], taskId: string): number {
  if (!snapshot) return 0
  let total = 0
  for (const item of snapshot.approvals) if (item.taskId === taskId) total++
  for (const item of snapshot.questions)
    if (item.taskId === taskId && item.routing !== 'parent') total++
  for (const item of snapshot.secureInputs ?? []) if (item.taskId === taskId) total++
  return total
}

function countWatchPendingInputs(watch: ThreadWatchSummary): number {
  if (watch.offline || watch.paused) return 0
  const ids = new Set<string>()
  for (const item of watch.snapshot?.humanInputs ?? []) ids.add(`${item.kind}:${item.id}`)
  for (const item of watch.snapshot?.questions ?? [])
    if (item.routing !== 'parent') ids.add(`question:${item.id}`)
  for (const item of watch.snapshot?.secureInputs ?? []) ids.add(`secure-input:${item.id}`)
  return ids.size
}

function findSourceForRuntime(
  sources: readonly CaptainCrewSource[],
  runtimeId: string,
): CaptainCrewSource | undefined {
  return sources.find(
    (source) =>
      source.runtimeId === runtimeId ||
      source.snapshot?.runtimeId === runtimeId ||
      source.profileId === runtimeId,
  )
}

/** Pure two-tier Captain roster separating owned Crew (delegated children + delegated remote
 * watches) from Watching (attached independent threads that never share Stop or parent policy). */
export function captainCrewMembers(input: {
  readonly captainTask: TaskMetadata
  readonly localRuntimeId: string
  readonly localComputerName: string
  readonly localProfileId?: string
  readonly localSnapshot: CaptainCrewSource['snapshot']
  readonly fleetSources?: readonly CaptainCrewSource[]
}): {
  readonly crew: readonly CaptainCrewMember[]
  readonly watching: readonly CaptainCrewMember[]
  readonly counts: CaptainCrewCounts
} {
  const {
    captainTask,
    localRuntimeId,
    localComputerName,
    localProfileId,
    localSnapshot,
    fleetSources = [],
  } = input
  const localTasks = localSnapshot?.workspace.tasks ?? []
  const familyIds = taskFamilyIds(localTasks, captainTask.id)
  const crew: CaptainCrewMember[] = []
  const crewKeys = new Set<string>()

  // 1. Owned local delegated descendants.
  for (const child of localTasks) {
    if (child.id === captainTask.id || !familyIds.has(child.id)) continue
    const needsInputCount = countTaskPendingInputs(localSnapshot, child.id)
    const key = `${localRuntimeId}:${child.id}`
    crewKeys.add(key)
    crew.push({
      key,
      tier: 'crew',
      runtimeId: localRuntimeId,
      profileId: localProfileId,
      computerName: localComputerName,
      threadId: child.id,
      title: child.title,
      phase: phaseFromTask(child, needsInputCount),
      status: child.status,
      activity: child.activity,
      branch: child.checkoutBranch,
      fileCount: child.files?.length ?? 0,
      needsInputCount,
      offline: false,
      local: true,
      canStop: true,
      canRemoveWatch: false,
    })
  }

  // 2. Owned delegated remote thread watches.
  const watches = captainTask.threadWatches ?? []
  for (const watch of watches) {
    if (!watch.delegated) continue
    const source = findSourceForRuntime(fleetSources, watch.runtimeId)
    const remoteTask = source?.snapshot?.workspace.tasks.find((t) => t.id === watch.threadId)
    const needsInputCount = remoteTask
      ? countTaskPendingInputs(source?.snapshot ?? null, remoteTask.id)
      : countWatchPendingInputs(watch)
    const key = `${watch.runtimeId}:${watch.threadId}`
    if (crewKeys.has(key)) continue
    crewKeys.add(key)
    crew.push({
      key,
      tier: 'crew',
      runtimeId: watch.runtimeId,
      profileId: source?.profileId,
      computerName: source?.name ?? watch.computerName,
      threadId: watch.threadId,
      title: remoteTask?.title ?? watch.snapshot?.title ?? watch.threadId,
      phase: remoteTask
        ? phaseFromTask(remoteTask, needsInputCount)
        : phaseFromWatch(watch, needsInputCount),
      status: remoteTask?.status ?? watch.snapshot?.status,
      activity: remoteTask?.activity,
      branch: remoteTask?.checkoutBranch,
      fileCount: remoteTask?.files?.length,
      needsInputCount,
      offline: watch.offline && !source?.online,
      offlineReason: watch.offlineReason,
      paused: watch.paused,
      pauseReason: watch.pauseReason,
      lastSuccessAt: watch.lastSuccessAt,
      local: false,
      canStop: true,
      canRemoveWatch: false,
    })
  }

  // 3. Watching: attached independent threads (`captain.attached`), never merged into owned crew.
  const watching: CaptainCrewMember[] = []
  const watchingKeys = new Set<string>()
  for (const ref of captainTask.captain?.attached ?? []) {
    const key = `${ref.runtimeId}:${ref.threadId}`
    if (watchingKeys.has(key)) continue
    watchingKeys.add(key)
    const isLocal =
      ref.runtimeId === localRuntimeId ||
      (localSnapshot?.runtimeId !== undefined && ref.runtimeId === localSnapshot.runtimeId)
    const watch = watches.find(
      (entry) => entry.runtimeId === ref.runtimeId && entry.threadId === ref.threadId,
    )
    if (isLocal) {
      const localTarget = localTasks.find((t) => t.id === ref.threadId)
      const needsInputCount = localTarget
        ? countTaskPendingInputs(localSnapshot, localTarget.id)
        : 0
      watching.push({
        key,
        tier: 'watching',
        runtimeId: localRuntimeId,
        profileId: localProfileId,
        computerName: localComputerName,
        threadId: ref.threadId,
        title: localTarget?.title ?? watch?.snapshot?.title ?? ref.threadId,
        phase: localTarget
          ? phaseFromTask(localTarget, needsInputCount)
          : watch
            ? phaseFromWatch(watch, countWatchPendingInputs(watch))
            : 'offline',
        status: localTarget?.status ?? watch?.snapshot?.status,
        activity: localTarget?.activity,
        branch: localTarget?.checkoutBranch,
        fileCount: localTarget?.files?.length,
        needsInputCount,
        offline: !localTarget,
        offlineReason: localTarget ? undefined : 'not-found',
        lastSuccessAt: watch?.lastSuccessAt,
        local: true,
        canStop: false,
        canRemoveWatch: true,
      })
      continue
    }

    const source = findSourceForRuntime(fleetSources, ref.runtimeId)
    const remoteTask = source?.snapshot?.workspace.tasks.find((t) => t.id === ref.threadId)
    const needsInputCount = remoteTask
      ? countTaskPendingInputs(source?.snapshot ?? null, remoteTask.id)
      : watch
        ? countWatchPendingInputs(watch)
        : 0
    const offline = source ? !source.online && (watch?.offline ?? true) : (watch?.offline ?? true)
    watching.push({
      key,
      tier: 'watching',
      runtimeId: ref.runtimeId,
      profileId: source?.profileId,
      computerName: source?.name ?? watch?.computerName ?? ref.runtimeId,
      threadId: ref.threadId,
      title: remoteTask?.title ?? watch?.snapshot?.title ?? ref.threadId,
      phase: remoteTask
        ? phaseFromTask(remoteTask, needsInputCount)
        : watch
          ? phaseFromWatch(watch, needsInputCount)
          : 'offline',
      status: remoteTask?.status ?? watch?.snapshot?.status,
      activity: remoteTask?.activity,
      branch: remoteTask?.checkoutBranch,
      fileCount: remoteTask?.files?.length,
      needsInputCount,
      offline,
      offlineReason: watch?.offlineReason ?? (offline ? 'offline' : undefined),
      paused: watch?.paused,
      pauseReason: watch?.pauseReason,
      lastSuccessAt: watch?.lastSuccessAt,
      local: false,
      canStop: false,
      canRemoveWatch: true,
    })
  }

  let crewRunning = 0
  let crewNeedsInput = 0
  let crewFailed = 0
  let crewCompleted = 0
  for (const item of crew) {
    if (item.phase === 'running' || item.phase === 'waiting') crewRunning++
    if (item.phase === 'needs-input') crewNeedsInput++
    if (item.phase === 'failed') crewFailed++
    if (item.phase === 'completed') crewCompleted++
  }

  let watchingRunning = 0
  let watchingNeedsInput = 0
  let watchingOffline = 0
  for (const item of watching) {
    if (item.phase === 'running' || item.phase === 'waiting') watchingRunning++
    if (item.phase === 'needs-input') watchingNeedsInput++
    if (item.offline) watchingOffline++
  }

  return {
    crew,
    watching,
    counts: {
      crewTotal: crew.length,
      crewRunning,
      crewNeedsInput,
      crewFailed,
      crewCompleted,
      watchingTotal: watching.length,
      watchingRunning,
      watchingNeedsInput,
      watchingOffline,
      totalNeedsInput: crewNeedsInput + watchingNeedsInput,
    },
  }
}

/** Dedicated selector for actionable Captain crew and watching decisions.
 * Deliberately separate from `taskInputVisible` so non-Captain threads keep exact blocking
 * composer semantics and keyboard shortcuts, while Captains surface approvals, questions, and
 * sealed-box secure inputs routed directly to each owning runtime client. */
export function captainCrewDecisions(input: {
  readonly captainTask: TaskMetadata
  readonly localRuntimeId: string
  readonly localComputerName: string
  readonly localProfileId?: string
  readonly localSnapshot: CaptainCrewSource['snapshot']
  readonly fleetSources?: readonly CaptainCrewSource[]
  readonly includeSelf?: boolean
  readonly includeWatching?: boolean
}): readonly CaptainCrewDecision[] {
  const {
    captainTask,
    localRuntimeId,
    localComputerName,
    localProfileId,
    localSnapshot,
    fleetSources = [],
    includeSelf = false,
    includeWatching = true,
  } = input
  const results: CaptainCrewDecision[] = []
  const seen = new Set<string>()
  const push = (decision: CaptainCrewDecision) => {
    if (seen.has(decision.key)) return
    seen.add(decision.key)
    results.push(decision)
  }

  const collectFromSnapshot = (
    snapshot: CaptainCrewSource['snapshot'],
    taskIds: ReadonlySet<string>,
    tier: 'crew' | 'watching',
    runtimeId: string,
    computerName: string,
    profileId: string | undefined,
    local: boolean,
  ) => {
    if (!snapshot) return
    const titles = new Map(snapshot.workspace.tasks.map((task) => [task.id, task.title]))
    for (const approval of snapshot.approvals) {
      if (!taskIds.has(approval.taskId)) continue
      push({
        key: `${runtimeId}:approval:${approval.id}`,
        kind: 'approval',
        tier,
        requestId: approval.id,
        runtimeId,
        profileId,
        computerName,
        threadId: approval.taskId,
        threadTitle: titles.get(approval.taskId) ?? approval.taskId,
        title: approval.title,
        approval,
        local,
      })
    }
    for (const question of snapshot.questions) {
      if (!taskIds.has(question.taskId) || question.routing === 'parent') continue
      push({
        key: `${runtimeId}:question:${question.id}`,
        kind: 'question',
        tier,
        requestId: question.id,
        runtimeId,
        profileId,
        computerName,
        threadId: question.taskId,
        threadTitle: titles.get(question.taskId) ?? question.taskId,
        title: question.prompt.questions[0]?.question ?? question.prompt.title ?? 'Question',
        question,
        local,
      })
    }
    for (const secureInput of snapshot.secureInputs ?? []) {
      if (!taskIds.has(secureInput.taskId)) continue
      push({
        key: `${runtimeId}:secure-input:${secureInput.id}`,
        kind: 'secure-input',
        tier,
        requestId: secureInput.id,
        runtimeId,
        profileId,
        computerName,
        threadId: secureInput.taskId,
        threadTitle: titles.get(secureInput.taskId) ?? secureInput.taskId,
        title: secureInput.title,
        secureInput,
        local,
      })
    }
  }

  // 1. Owned local delegated children (and optionally self).
  const localTasks = localSnapshot?.workspace.tasks ?? []
  const localFamily = taskFamilyIds(localTasks, captainTask.id)
  if (!includeSelf) localFamily.delete(captainTask.id)
  collectFromSnapshot(
    localSnapshot,
    localFamily,
    'crew',
    localRuntimeId,
    localComputerName,
    localProfileId,
    true,
  )

  // 2. Delegated remote watches (preferring live fleet snapshot for direct client submission,
  // falling back to watch snapshot questions/humanInputs/secureInputs when unpaired).
  const watches = captainTask.threadWatches ?? []
  const collectWatch = (watch: ThreadWatchSummary, tier: 'crew' | 'watching') => {
    if (watch.status !== 'watching' || watch.paused) return
    const source = findSourceForRuntime(fleetSources, watch.runtimeId)
    if (source?.online && source.snapshot) {
      const targetIds = new Set<string>([watch.threadId])
      // Also include any local delegated children of the remote thread if visible in its snapshot.
      for (const descendantId of taskFamilyIds(source.snapshot.workspace.tasks, watch.threadId)) {
        targetIds.add(descendantId)
      }
      collectFromSnapshot(
        source.snapshot,
        targetIds,
        tier,
        watch.runtimeId,
        source.name,
        source.profileId,
        false,
      )
    }
    if (watch.offline || !watch.snapshot) return
    const watchRuntime = watch.snapshot.runtimeId ?? watch.runtimeId
    for (const secureInput of watch.snapshot.secureInputs ?? []) {
      push({
        key: `${watchRuntime}:secure-input:${secureInput.id}`,
        kind: 'secure-input',
        tier,
        requestId: secureInput.id,
        runtimeId: watch.runtimeId,
        profileId: source?.profileId,
        computerName: source?.name ?? watch.computerName,
        threadId: secureInput.taskId,
        threadTitle: watch.snapshot.title,
        title: secureInput.title,
        secureInput,
        local: false,
      })
    }
    for (const question of watch.snapshot.questions ?? []) {
      if (question.routing === 'parent') continue
      push({
        key: `${watchRuntime}:question:${question.id}`,
        kind: 'question',
        tier,
        requestId: question.id,
        runtimeId: watch.runtimeId,
        profileId: source?.profileId,
        computerName: source?.name ?? watch.computerName,
        threadId: question.taskId,
        threadTitle: watch.snapshot.title,
        title: question.prompt.questions[0]?.question ?? question.prompt.title ?? 'Question',
        question,
        local: false,
      })
    }
    for (const inputItem of watch.snapshot.humanInputs ?? []) {
      push({
        key: `${inputItem.runtimeId}:${inputItem.kind}:${inputItem.id}`,
        kind: inputItem.kind,
        tier,
        requestId: inputItem.id,
        runtimeId: watch.runtimeId,
        profileId: source?.profileId,
        computerName: source?.name ?? watch.computerName,
        threadId: inputItem.taskId,
        threadTitle: inputItem.threadTitle,
        title: inputItem.title,
        local: false,
      })
    }
  }

  for (const watch of watches) {
    if (watch.delegated) collectWatch(watch, 'crew')
  }

  // 3. Attached Watching threads (local or remote).
  if (includeWatching) {
    for (const ref of captainTask.captain?.attached ?? []) {
      const isLocal =
        ref.runtimeId === localRuntimeId ||
        (localSnapshot?.runtimeId !== undefined && ref.runtimeId === localSnapshot.runtimeId)
      if (isLocal) {
        const ids = taskFamilyIds(localTasks, ref.threadId)
        collectFromSnapshot(
          localSnapshot,
          ids,
          'watching',
          localRuntimeId,
          localComputerName,
          localProfileId,
          true,
        )
        continue
      }
      const watch = watches.find(
        (entry) => entry.runtimeId === ref.runtimeId && entry.threadId === ref.threadId,
      )
      if (watch) {
        collectWatch(watch, 'watching')
        continue
      }
      const source = findSourceForRuntime(fleetSources, ref.runtimeId)
      if (source?.online && source.snapshot) {
        const ids = taskFamilyIds(source.snapshot.workspace.tasks, ref.threadId)
        collectFromSnapshot(
          source.snapshot,
          ids,
          'watching',
          ref.runtimeId,
          source.name,
          source.profileId,
          false,
        )
      }
    }
  }

  return results
}

export function formatCaptainOfflineReason(
  reason: ThreadWatchSummary['offlineReason'],
): string | undefined {
  switch (reason) {
    case 'offline':
      return 'Computer is offline'
    case 'peer-disabled':
      return 'Peer connection is not enabled for headless sync'
    case 'unauthorized':
      return 'Pairing token was rejected by the remote computer'
    case 'not-found':
      return 'Thread was deleted or moved'
    case 'unsupported':
      return 'Update the remote computer to support Captain watching'
    default:
      return undefined
  }
}

export type CaptainTaskLike = Pick<Task, 'id' | 'captain' | 'bot' | 'status'>
