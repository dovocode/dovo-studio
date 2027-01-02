import {
  collectDirectorDecisions,
  directorNeedsUser,
  type DirectorCrewCounts,
  type DirectorCrewDecision,
  type DirectorCrewMember,
  type DirectorExecutionMode,
  type DirectorGoal,
  type PendingQuestion,
  type Task,
} from '@dovo/protocol'

export type DirectorThreadGroupKey =
  | 'needs-input'
  | 'failed'
  | 'running'
  | 'waiting'
  | 'completed'
  | 'stopped'

export const DIRECTOR_THREAD_GROUP_ORDER: readonly DirectorThreadGroupKey[] = [
  'needs-input',
  'failed',
  'running',
  'waiting',
  'completed',
  'stopped',
] as const

export const DIRECTOR_SEARCH_THRESHOLD = 8
export const DIRECTOR_PREVIEW_LIMIT = 8

export type DirectorThreadGroup = {
  readonly key: DirectorThreadGroupKey
  readonly members: readonly DirectorCrewMember[]
  readonly defaultFolded: boolean
}

export function memberGroupKey(member: DirectorCrewMember): DirectorThreadGroupKey {
  if (member.phase === 'needs-input' || member.needsInputCount > 0) return 'needs-input'
  if (member.phase === 'failed') return 'failed'
  if (member.phase === 'running') return 'running'
  if (member.phase === 'waiting' || member.phase === 'draft') return 'waiting'
  if (member.phase === 'completed') return 'completed'
  return 'stopped'
}

export function memberRoleKind(member: DirectorCrewMember): 'crew' | 'managed' | 'watching' {
  if (member.tier === 'crew' || member.mode === 'crew') return 'crew'
  if (member.mode === 'managed') return 'managed'
  return 'watching'
}

export function filterDirectorThreads(
  members: readonly DirectorCrewMember[],
  query: string,
): readonly DirectorCrewMember[] {
  const q = query.trim().toLowerCase()
  if (!q) return members
  return members.filter(
    (member) =>
      member.title.toLowerCase().includes(q) ||
      member.computerName.toLowerCase().includes(q) ||
      (member.branch?.toLowerCase().includes(q) ?? false) ||
      (member.model?.toLowerCase().includes(q) ?? false),
  )
}

export function groupDirectorThreads(members: readonly DirectorCrewMember[]): {
  readonly groups: readonly DirectorThreadGroup[]
  readonly hasLiveWork: boolean
} {
  const buckets = new Map<DirectorThreadGroupKey, DirectorCrewMember[]>()
  for (const key of DIRECTOR_THREAD_GROUP_ORDER) buckets.set(key, [])
  for (const member of members) {
    buckets.get(memberGroupKey(member))!.push(member)
  }
  const hasLiveWork =
    (buckets.get('needs-input')?.length ?? 0) > 0 ||
    (buckets.get('running')?.length ?? 0) > 0 ||
    (buckets.get('waiting')?.length ?? 0) > 0

  const groups: DirectorThreadGroup[] = []
  for (const key of DIRECTOR_THREAD_GROUP_ORDER) {
    const list = buckets.get(key)!
    if (!list.length) continue
    const defaultFolded =
      hasLiveWork && (key === 'completed' || key === 'stopped' || key === 'failed')
    groups.push({ key, members: list, defaultFolded })
  }
  return { groups, hasLiveWork }
}

/** Return a single model label for the header when every thread with a model shares it. */
export function sharedDirectorModel(members: readonly DirectorCrewMember[]): string | undefined {
  let shared: string | undefined
  for (const member of members) {
    const model = member.model?.trim()
    if (!model) continue
    if (shared === undefined) shared = model
    else if (shared !== model) return undefined
  }
  return shared
}

/**
 * Select running/waiting chips for the horizontal strip above the Director composer.
 * Stop-all ONLY counts owned delegated crew (`canStop && tier === 'crew'`),
 * never managed or watched threads.
 */
export function selectRunningCrewChips(
  crew: readonly DirectorCrewMember[],
  watching: readonly DirectorCrewMember[],
): {
  readonly chips: readonly DirectorCrewMember[]
  readonly stoppableCrewCount: number
} {
  const isActive = (member: DirectorCrewMember) =>
    member.phase === 'running' || member.phase === 'waiting' || member.phase === 'needs-input'
  const runningCrew = crew.filter(isActive)
  const runningOther = watching.filter(isActive)
  const stoppableCrewCount = runningCrew.filter(
    (member) => member.tier === 'crew' && member.canStop,
  ).length
  return {
    chips: [...runningCrew, ...runningOther],
    stoppableCrewCount,
  }
}

/** Bound DirectorRequests pill height to min(68% of visible, visible - 140, 560). */
export function computeDirectorRequestsMaxHeight(
  windowHeight: number,
  keyboardHeight: number,
): number {
  const visible = Math.max(320, windowHeight - Math.max(0, keyboardHeight))
  return Math.max(220, Math.min(Math.round(visible * 0.68), visible - 140, 560))
}

export function decisionGraceRemainingSeconds(
  decision: DirectorCrewDecision,
  nowMs: number,
): number {
  const graceEndsAt = decision.question?.graceEndsAt
  if (!graceEndsAt) return 0
  const parsed = Date.parse(graceEndsAt)
  if (!Number.isFinite(parsed) || parsed <= nowMs) return 0
  return Math.ceil((parsed - nowMs) / 1000)
}

export function isDecisionInDirectorGrace(decision: DirectorCrewDecision, nowMs: number): boolean {
  if (decision.kind !== 'question' || !decision.question) return false
  const { directorAnswering, graceEndsAt } = decision.question
  if (directorAnswering === false) return false
  if (graceEndsAt) {
    const ends = Date.parse(graceEndsAt)
    if (Number.isFinite(ends)) return ends > nowMs
  }
  return directorAnswering === true
}

function isGraceRoutedQuestion(question: PendingQuestion, nowMs: number): boolean {
  if (question.routing !== 'parent' || question.directorAnswering === false) return false
  if (question.directorAnswering === true) return true
  if (!question.graceEndsAt) return false
  const ends = Date.parse(question.graceEndsAt)
  return Number.isFinite(ends) && ends > nowMs
}

/**
 * Collect crew and watched decisions while keeping grace-window (`routing: 'parent'`)
 * questions visible so the user sees "Director is answering" and can step in with "Answer now".
 */
export function collectMobileDirectorDecisions(
  input: Parameters<typeof collectDirectorDecisions>[0],
  nowMs = Date.now(),
): readonly DirectorCrewDecision[] {
  const revealSnapshot = <
    T extends Parameters<typeof collectDirectorDecisions>[0]['localSnapshot'],
  >(
    snapshot: T,
  ): T => {
    if (!snapshot?.questions?.some((q) => isGraceRoutedQuestion(q, nowMs))) return snapshot
    return {
      ...snapshot,
      questions: snapshot.questions.map((q) =>
        isGraceRoutedQuestion(q, nowMs) ? { ...q, routing: 'human' as const } : q,
      ),
    }
  }
  const captainTask = input.captainTask.threadWatches?.some((w) =>
    w.snapshot?.questions?.some((q) => isGraceRoutedQuestion(q, nowMs)),
  )
    ? {
        ...input.captainTask,
        threadWatches: input.captainTask.threadWatches.map((w) =>
          w.snapshot?.questions?.some((q) => isGraceRoutedQuestion(q, nowMs))
            ? {
                ...w,
                snapshot: {
                  ...w.snapshot,
                  questions: w.snapshot.questions.map((q) =>
                    isGraceRoutedQuestion(q, nowMs) ? { ...q, routing: 'human' as const } : q,
                  ),
                },
              }
            : w,
        ),
      }
    : input.captainTask
  return collectDirectorDecisions({
    ...input,
    captainTask,
    localSnapshot: revealSnapshot(input.localSnapshot),
    fleetSources: input.fleetSources?.map((source) => ({
      ...source,
      snapshot: revealSnapshot(source.snapshot),
    })),
  })
}

/**
 * Show an expired recovery card only when the user had the card open or drafted,
 * the owning computer is online, and the child thread no longer has an active run.
 * Questions answered from another device leave the worker running and never expire.
 */
export function shouldShowExpiredDirectorDecision(input: {
  readonly decision: DirectorCrewDecision
  readonly userSubmitted: boolean
  readonly hadDraft: boolean
  readonly cardOpen: boolean
  readonly ownerOnline: boolean
  readonly ownerTasks?: readonly Pick<Task, 'id' | 'status' | 'activeRunId'>[]
  readonly threadWatches?: Task['threadWatches']
}): boolean {
  const { decision, userSubmitted, hadDraft, cardOpen, ownerOnline, ownerTasks, threadWatches } =
    input
  if (userSubmitted) return false
  if (!hadDraft && !cardOpen) return false
  if (!ownerOnline) return false

  const childTask = ownerTasks?.find((item) => item.id === decision.threadId)
  if (childTask) {
    return childTask.status !== 'running' && !childTask.activeRunId
  }

  const watch = threadWatches?.find(
    (entry) => entry.runtimeId === decision.runtimeId && entry.threadId === decision.threadId,
  )
  if (watch) {
    if (watch.offline) return false
    const watchRunning =
      watch.status === 'watching' &&
      (watch.snapshot?.phase === 'running' || watch.snapshot?.status === 'running')
    return !watchRunning
  }

  return ownerTasks !== undefined
}

export type DirectorStatusLineState =
  | { readonly kind: 'live-status'; readonly text: string }
  | { readonly kind: 'checkpoint'; readonly text: string }
  | { readonly kind: 'unanswered' }
  | {
      readonly kind: 'crew-counts'
      readonly running: number
      readonly needsInput: number
      readonly watching: number
      readonly total: number
    }
  | { readonly kind: 'idle' }

export function resolveDirectorStatusLine(
  task: Pick<Task, 'status' | 'captain' | 'bot' | 'statusCheckpoint'>,
  counts: DirectorCrewCounts,
): DirectorStatusLineState {
  const liveText = task.captain?.status?.text?.trim()
  if (liveText) return { kind: 'live-status', text: liveText }
  const checkpoint = task.statusCheckpoint?.summary?.trim()
  if (checkpoint) return { kind: 'checkpoint', text: checkpoint }
  if (directorNeedsUser(task) && task.status !== 'running') {
    return { kind: 'unanswered' }
  }
  const running = counts.crewRunning + counts.watchingRunning
  const total = counts.crewTotal + counts.watchingTotal
  if (counts.totalNeedsInput > 0 || running > 0 || total > 0) {
    return {
      kind: 'crew-counts',
      running,
      needsInput: counts.totalNeedsInput,
      watching: counts.watchingTotal,
      total,
    }
  }
  return { kind: 'idle' }
}

export function formatElapsedCompact(
  startedAt: string | undefined,
  nowMs: number,
  finishedAt?: string,
): string | undefined {
  if (!startedAt) return undefined
  const start = Date.parse(startedAt)
  if (!Number.isFinite(start)) return undefined
  const end = finishedAt ? Date.parse(finishedAt) : nowMs
  const deltaSec = Math.max(0, Math.floor(((Number.isFinite(end) ? end : nowMs) - start) / 1000))
  if (deltaSec < 60) return `${deltaSec}s`
  const mins = Math.floor(deltaSec / 60)
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`
}

export function goalProgressRatio(
  goal:
    | Pick<DirectorGoal, 'kind' | 'baseline' | 'current' | 'target' | 'targetOperator'>
    | undefined,
): number | undefined {
  if (!goal || goal.kind !== 'metric') return undefined
  if (typeof goal.current !== 'number' || typeof goal.target !== 'number') return undefined
  const baseline = typeof goal.baseline === 'number' ? goal.baseline : 0
  if (goal.targetOperator === 'lte') {
    if (baseline <= goal.target) return goal.current <= goal.target ? 1 : 0
    return Math.max(0, Math.min(1, (baseline - goal.current) / (baseline - goal.target)))
  }
  if (goal.target <= baseline) return goal.current >= goal.target ? 1 : 0
  return Math.max(0, Math.min(1, (goal.current - baseline) / (goal.target - baseline)))
}

/**
 * Default omitted `executionMode` (v1 Director records) to `'hybrid'` so opening settings
 * or saving an unrelated field never unexpectedly flips a v1 Director into `'coordinator'`.
 */
export function resolveDirectorExecutionMode(
  config: { readonly executionMode?: DirectorExecutionMode } | undefined,
): DirectorExecutionMode {
  return config?.executionMode ?? 'hybrid'
}

export type DirectorSettingsDraft<T extends Record<string, unknown>> = {
  /** Only the fields edited by the user; unedited fields continue to track saved settings. */
  readonly changes: Partial<T>
  /** Saved revision captured when this section first became dirty. */
  readonly baseRevision: string | undefined
  /** Set after a failed save so a newer revision triggers explicit conflict handling. */
  readonly rejected: boolean
}

export function resolveDirectorSettingsDraft<T extends Record<string, unknown>>(
  saved: T,
  draft: DirectorSettingsDraft<T> | undefined,
  currentRevision: string | undefined,
): {
  readonly value: T
  readonly dirty: boolean
  readonly conflict: boolean
  readonly expectedRevision: string | undefined
} {
  const value: T = draft ? { ...saved, ...draft.changes } : saved
  const normalize = (entry: unknown) => (typeof entry === 'string' ? entry.trim() : entry)
  const dirty = Boolean(
    draft &&
    Object.keys(draft.changes).some((key) => normalize(value[key]) !== normalize(saved[key])),
  )
  const conflict = Boolean(
    draft?.rejected && currentRevision !== undefined && draft.baseRevision !== currentRevision,
  )
  const expectedRevision = draft && !conflict ? draft.baseRevision : currentRevision
  return { value, dirty, conflict, expectedRevision }
}

export function updateDirectorSettingsDraft<T extends Record<string, unknown>>(
  current: DirectorSettingsDraft<T> | undefined,
  patch: Partial<T>,
  currentRevision: string | undefined,
): DirectorSettingsDraft<T> {
  return {
    changes: { ...current?.changes, ...patch },
    baseRevision: current ? current.baseRevision : currentRevision,
    rejected: current?.rejected ?? false,
  }
}

export function markDirectorSettingsDraftRejected<T extends Record<string, unknown>>(
  current: DirectorSettingsDraft<T> | undefined,
): DirectorSettingsDraft<T> | undefined {
  return current ? { ...current, rejected: true } : undefined
}

export function followOwnDirectorSettingsRevision<T extends Record<string, unknown>>(
  current: DirectorSettingsDraft<T> | undefined,
  fromRevision: string,
  toRevision: string,
): DirectorSettingsDraft<T> | undefined {
  if (!current || current.baseRevision !== fromRevision) return current
  return { ...current, baseRevision: toRevision }
}
