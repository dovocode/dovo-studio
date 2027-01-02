import { describe, expect, it } from 'vite-plus/test'
import { Schema } from 'effect'
import {
  CAPTAIN_MAX_ATTACHED,
  CAPTAIN_MAX_RULES_CHARS,
  RUNTIME_CAPABILITY_CATALOG,
  applySnapshotDelta,
  applySubthreadPromotionToTask,
  buildSubthreadPromotionInput,
  captainCrewDecisions,
  captainCrewMembers,
  captainSchema,
  captainSetRequestSchema,
  captainStartIntentSchema,
  collectCaptainCrew,
  collectDirectorCrew,
  collectDirectorDecisions,
  decode,
  defaultTaskHarness,
  directorClaimRequestSchema,
  directorClaimResultSchema,
  directorConfig,
  directorGoalInputSchema,
  directorGoalSchema,
  directorHasUnreadNews,
  directorInitBriefRequestSchema,
  directorInitBriefResultSchema,
  directorIsQuiet,
  directorLiveStatusSchema,
  directorNeedsUser,
  directorNotesRequestSchema,
  directorNotesResultSchema,
  directorQuietRequestSchema,
  directorQuietResultSchema,
  directorReleaseRequestSchema,
  directorReleaseResultSchema,
  directorSchema,
  directorStartIntentSchema,
  directorTakeoverSupported,
  directorV2Supported,
  directorWatchingSupported,
  directorWorkerClaim,
  directorsSupported,
  evaluateSubthreadPromotion,
  formatCaptainOfflineReason,
  hasCaptainRecord,
  hasDirectorRecord,
  isCaptain,
  isDirector,
  isEligibleMainThreadForAgentRouting,
  pendingQuestionSchema,
  shouldUseMidTurnFork,
  snapshotDelta,
  snapshotDeltaSchema,
  snapshotSchema,
  startsCleanDraft,
  summarizeTask,
  taskHasParentLink,
  taskInputVisible,
  taskMessageSchema,
  taskMetadataSchema,
  taskSchema,
  threadStartMessage,
  type CaptainCrewSource,
  type DirectorClaim,
  type DirectorStartIntent,
  type RuntimeSnapshot,
  type Task,
} from '../index.js'

function makeTask(overrides: Partial<Task> = {}): Task {
  return decode(taskSchema, {
    id: 'task-1',
    title: 'Primary thread',
    repositoryId: 'repo-1',
    agentId: '',
    harness: defaultTaskHarness('codex'),
    execution: 'main',
    status: 'draft',
    createdAt: '2026-10-01T10:00:00.000Z',
    messages: [],
    files: [],
    draft: '',
    example: false,
    ...overrides,
  })
}

function makeSnapshot(tasks: Task[], extra: Partial<RuntimeSnapshot> = {}): RuntimeSnapshot {
  return decode(snapshotSchema, {
    revision: 1,
    runtimeId: 'rt-local',
    runtimeHost: 'Mac Studio',
    owner: true,
    captainsSupported: true,
    captainAttachSupported: true,
    workspace: {
      version: 1,
      runtimeAddress: 'http://127.0.0.1:4100',
      agents: [],
      repositories: [
        {
          id: 'repo-1',
          name: 'dovo-studio',
          path: '/tmp/dovo-studio',
          branch: 'main',
        },
      ],
      automations: [],
      tasks,
    },
    approvals: [],
    questions: [],
    secureInputs: [],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
    ...extra,
  })
}

const updatedAt = '2026-10-01T10:00:00.000Z'
const target = { runtimeId: 'rt-local', threadId: 'worker' }
const claim: DirectorClaim = {
  claimId: 'claim-1',
  generation: 1,
  directorRuntimeId: 'rt-local',
  directorTaskId: 'lead',
  directorTitle: 'Release lead',
  claimedAt: updatedAt,
  pausedByUser: true,
}

describe('Captain protocol schemas and sync compatibility', () => {
  it('round-trips a v1 record without introducing v2 keys or a second Director record', () => {
    const captain = {
      enabled: true,
      revision: 'v1',
      updatedAt,
      attached: [{ ...target, addedAt: updatedAt }],
    }
    const task = makeTask({ captain })
    expect(directorSchema).toBe(captainSchema)
    expect(Schema.encodeSync(taskSchema)(task).captain).toStrictEqual(captain)
    expect(task).not.toHaveProperty('director')
    expect(task).not.toHaveProperty('directorClaim')
    expect(directorHasUnreadNews(task)).toBe(false)
    expect(directorIsQuiet(task)).toBe(false)
    expect(directorNeedsUser(task)).toBe(false)
  })

  it('clears worker claims and question grace fields without unknown removals for v1 clients', () => {
    const worker = makeTask({ id: target.threadId })
    const question = decode(pendingQuestionSchema, {
      id: 'q1',
      taskId: worker.id,
      createdAt: updatedAt,
      prompt: {
        title: 'Release',
        questions: [{ id: 'branch', header: 'Branch', question: 'Which branch?' }],
      },
    })
    const grace = { graceEndsAt: '2026-10-01T10:00:30.000Z', directorAnswering: true }
    const before = makeSnapshot([{ ...worker, directorClaim: claim }], {
      questions: [{ ...question, ...grace }],
    })
    expect(before.questions[0]).toMatchObject(grace)
    expect(() => decode(pendingQuestionSchema, { ...question, graceEndsAt: 'now' })).toThrow(
      /graceEndsAt/,
    )
    const next = makeSnapshot([worker], { revision: 2, questions: [question] })
    const delta = decode(
      snapshotDeltaSchema,
      JSON.parse(JSON.stringify(snapshotDelta(before, next, true, true, true, true, true))),
    )
    expect(delta.workspace.tasks?.changes[0]?.fieldDelta?.removed ?? []).not.toContain(
      'directorClaim',
    )
    expect(delta.stateCollections?.questions?.changes[0]?.fieldDelta?.removed ?? []).toEqual([])
    expect(applySnapshotDelta(before, delta)).toEqual(next)
  })

  it('keeps older sync clients compatible when adding, updating, and demoting task.captain', () => {
    // Model an older client whose task schema does not know about the `captain` field.
    const legacyTaskKeys = Object.keys(taskSchema.fields).filter((key) => key !== 'captain')
    const legacyRemovedKeySchema = Schema.Literals(legacyTaskKeys as [string, ...string[]])
    const legacyFieldDeltaSchema = Schema.Struct({
      values: Schema.Record(Schema.String, Schema.Unknown),
      removed: Schema.optional(Schema.Array(legacyRemovedKeySchema)),
    })

    const baseTask = makeTask({ id: 'cap-sync' })
    const before = makeSnapshot([baseTask], { revision: 1 })
    const enabledTask: Task = {
      ...baseTask,
      captain: {
        enabled: true,
        revision: 'rev-1',
        rules: 'Run tests before reporting done.',
        wake: 'manual',
        updatedAt: '2026-10-01T10:05:00.000Z',
      },
    }
    const enabledSnap = makeSnapshot([enabledTask], { revision: 2 })
    const demotedTask: Task = {
      ...enabledTask,
      captain: {
        ...enabledTask.captain!,
        enabled: false,
        revision: 'rev-2',
        updatedAt: '2026-10-01T10:06:00.000Z',
      },
    }
    const demotedSnap = makeSnapshot([demotedTask], { revision: 3 })

    // Adding `captain` and demoting `captain.enabled` to false never emits `removed: ['captain']`.
    const enableDelta = decode(
      snapshotDeltaSchema,
      JSON.parse(JSON.stringify(snapshotDelta(before, enabledSnap, false, true, true))),
    )
    const demoteDelta = decode(
      snapshotDeltaSchema,
      JSON.parse(JSON.stringify(snapshotDelta(enabledSnap, demotedSnap, false, true, true))),
    )

    const enableFieldDelta = enableDelta.workspace.tasks?.changes[0]?.fieldDelta
    const demoteFieldDelta = demoteDelta.workspace.tasks?.changes[0]?.fieldDelta
    expect(enableFieldDelta?.removed ?? []).not.toContain('captain')
    expect(demoteFieldDelta?.removed ?? []).not.toContain('captain')
    expect(() => decode(legacyFieldDeltaSchema, enableFieldDelta)).not.toThrow()
    expect(() => decode(legacyFieldDeltaSchema, demoteFieldDelta)).not.toThrow()

    const appliedEnable = applySnapshotDelta(before, enableDelta)
    const appliedDemote = applySnapshotDelta(appliedEnable, demoteDelta)
    expect(isCaptain(appliedEnable.workspace.tasks[0])).toBe(true)
    expect(isCaptain(appliedDemote.workspace.tasks[0])).toBe(false)
    expect(hasCaptainRecord(appliedDemote.workspace.tasks[0])).toBe(true)
    expect(appliedDemote.workspace.tasks[0]?.captain?.rules).toBe(
      'Run tests before reporting done.',
    )

    // By contrast, deleting `task.captain` emits `removed: ['captain']`, which older clients reject.
    const deletedSnap = makeSnapshot([baseTask], { revision: 4 })
    const deleteDelta = snapshotDelta(enabledSnap, deletedSnap, false, true, true)
    const deleteFieldDelta = deleteDelta.workspace.tasks?.changes[0]?.fieldDelta
    expect(deleteFieldDelta?.removed).toContain('captain')
    expect(() => decode(legacyFieldDeltaSchema, deleteFieldDelta)).toThrow(/removed\.0: Expected/)
  })

  it('requires createTask alongside captain on /api/tasks/message and keeps captain out of startsCleanDraft', () => {
    const draftTask = makeTask({ id: 'draft-1', status: 'draft' })
    expect(startsCleanDraft(draftTask)).toBe(true)

    const withCaptainField = makeTask({
      id: 'draft-2',
      status: 'draft',
      captain: {
        enabled: true,
        revision: 'r1',
        updatedAt: '2026-10-01T10:00:00.000Z',
      },
    })
    expect(startsCleanDraft(withCaptainField)).toBe(false)

    // `captain` without `createTask` is rejected by `taskMessageSchema`.
    expect(() =>
      decode(taskMessageSchema, {
        id: draftTask.id,
        messageId: 'msg-without-create',
        text: 'Coordinate the crew',
        captain: { enabled: true, rules: 'Small diffs' },
      }),
    ).toThrow(/Only a new draft/i)

    // `captain` with `createTask` succeeds and `threadStartMessage` preserves it.
    const wrapped = threadStartMessage(
      {
        id: draftTask.id,
        messageId: 'msg-1',
        text: 'Coordinate the crew',
        captain: decode(captainStartIntentSchema, {
          enabled: true,
          rules: 'Small diffs',
          wake: 'on-finish',
        }),
      },
      draftTask,
    )
    expect(wrapped).toBeDefined()
    const decoded = decode(taskMessageSchema, wrapped)
    expect(decoded.captain).toEqual({
      enabled: true,
      rules: 'Small diffs',
      wake: 'on-finish',
    })
    expect(CAPTAIN_MAX_ATTACHED).toBe(50)
    expect(CAPTAIN_MAX_RULES_CHARS).toBe(4000)
  })

  it('disables mid-turn fork and automatic agent main-thread routing for Captains', () => {
    const regular = makeTask({ id: 'regular', status: 'running', activeRunId: 'run-1' })
    const captain = makeTask({
      id: 'cap',
      status: 'running',
      activeRunId: 'run-2',
      captain: {
        enabled: true,
        revision: 'r1',
        updatedAt: '2026-10-01T10:00:00.000Z',
      },
    })
    const child = makeTask({
      id: 'child-running',
      status: 'running',
      activeRunId: 'run-child',
      delegation: {
        parentTaskId: 'regular',
        parentRunId: 'run-1',
        key: 'w1',
      },
    })

    expect(
      shouldUseMidTurnFork({
        userAgentThreadsSupported: true,
        task: regular,
        tasks: [regular, child],
        hasRunningChildTasks: true,
        endpoint: '/api/tasks/steer',
        mode: 'steer',
        attachmentCount: 0,
        text: 'Also check lint',
      }),
    ).toBe(true)
    expect(
      shouldUseMidTurnFork({
        userAgentThreadsSupported: true,
        task: captain,
        tasks: [captain, child],
        hasRunningChildTasks: true,
        endpoint: '/api/tasks/steer',
        mode: 'steer',
        attachmentCount: 0,
        text: 'Also check lint',
      }),
    ).toBe(false)

    const idleRegular = makeTask({ id: 'idle-regular', status: 'done' })
    const idleCaptain = makeTask({
      id: 'idle-cap',
      status: 'done',
      captain: {
        enabled: true,
        revision: 'r1',
        updatedAt: '2026-10-01T10:00:00.000Z',
      },
    })
    expect(isEligibleMainThreadForAgentRouting(idleRegular)).toBe(true)
    expect(isEligibleMainThreadForAgentRouting(idleCaptain)).toBe(false)
  })
})

describe('Directors v2', () => {
  const intent = {
    enabled: true,
    description: 'Coordinate the release',
    preset: 'feature',
    rules: 'Run the tests',
    instructions: 'Report progress to the release owner',
    executionMode: 'hybrid',
    crewDefaults: {
      runtimeId: 'rt-local',
      agentId: 'agent-1',
      provider: 'codex',
      model: 'default',
      execution: 'worktree',
    },
    goal: {
      kind: 'metric',
      title: 'Reduce open issues',
      status: 'active',
      baseline: 15,
      current: 8,
      target: 5,
      targetOperator: 'lte',
      unit: 'issues',
      guardrail: 'Keep release blockers open',
      acceptanceCriteria: 'Verify all fixes',
    },
  } satisfies DirectorStartIntent
  const captain = {
    ...intent,
    revision: 'r1',
    updatedAt,
    goal: { ...intent.goal, updatedAt },
    status: { text: 'Verifying fixes', updatedAt },
    attention: { newsSequence: 4, lastViewedSequence: 3, lastNewsAt: updatedAt, unanswered: true },
    attached: [{ ...target, addedAt: updatedAt, mode: 'managed' as const, claimId: claim.claimId }],
  }
  const taskId = claim.directorTaskId
  const result = { ok: true, taskId, revision: captain.revision, captain }

  it('uses the existing flags for v1 and gates v2 and takeover independently', () => {
    const v1 = makeSnapshot([])
    expect(directorsSupported(v1)).toBe(true)
    expect(directorWatchingSupported(v1)).toBe(true)
    expect(directorV2Supported(v1)).toBe(false)
    expect(directorTakeoverSupported(v1)).toBe(false)
    const v2 = makeSnapshot([], { directorV2Supported: true })
    expect(directorV2Supported(v2)).toBe(true)
    expect(directorTakeoverSupported(v2)).toBe(false)
    expect(directorTakeoverSupported(makeSnapshot([], { directorTakeoverSupported: true }))).toBe(
      true,
    )
    for (const flag of [
      'captainsSupported',
      'captainAttachSupported',
      'directorV2Supported',
      'directorTakeoverSupported',
    ]) {
      expect(RUNTIME_CAPABILITY_CATALOG.find((item) => item.flag === flag)?.label).toContain(
        'Director',
      )
    }
  })

  it('can withdraw v2 capabilities without sending v1 clients unknown removal keys', () => {
    const before = makeSnapshot([], { directorV2Supported: true, directorTakeoverSupported: true })
    const next = makeSnapshot([], { revision: 2 })
    const delta = snapshotDelta(before, next, true, true, true, true, true)
    expect(delta.stateDelta?.removed ?? []).toEqual([])
    expect(applySnapshotDelta(before, delta)).toEqual(next)
  })

  it('reports claims per target and accepts release from either computer', () => {
    const other = { runtimeId: 'remote', threadId: 'busy' }
    const request = {
      taskId,
      targets: [target, other],
      forceTransfer: true,
      expectedRevision: 'r0',
    }
    expect(decode(directorClaimRequestSchema, request)).toEqual(request)
    expect(() => decode(directorClaimRequestSchema, { taskId, targets: [] })).toThrow(/targets/)
    const results = [
      { ...target, ok: true, claimId: claim.claimId, generation: 1 },
      { ...other, ok: false, reason: 'Offline' },
    ]
    expect(decode(directorClaimResultSchema, { ...result, results }).results).toEqual(results)
    const release = { target, claimId: claim.claimId, reason: 'Resume manually' }
    expect(decode(directorReleaseRequestSchema, release)).toEqual(release)
    expect(decode(directorReleaseRequestSchema, { taskId, ...release })).toEqual({
      taskId,
      ...release,
    })
    expect(() => decode(directorReleaseRequestSchema, { taskId })).toThrow(/target/)
    const local = { ok: true, released: true }
    expect(decode(directorReleaseResultSchema, local)).toEqual(local)
    expect(decode(directorReleaseResultSchema, { ...result, released: false }).released).toBe(false)
  })

  it('decodes attention, Brief and notes requests with distinct config and notes revisions', () => {
    for (const action of ['quiet', 'reopen', 'acknowledge']) {
      expect(decode(directorQuietRequestSchema, { taskId, action }).action).toBe(action)
    }
    expect(decode(directorQuietResultSchema, result)).toEqual(result)
    const init = { taskId, title: 'Release notes' }
    expect(decode(directorInitBriefRequestSchema, init)).toEqual(init)
    const brief = { ...result, briefId: 'brief-1' }
    expect(decode(directorInitBriefResultSchema, brief)).toEqual(brief)
    expect(decode(directorNotesRequestSchema, { taskId, action: 'read' }).taskId).toBe(taskId)
    const replace = { taskId, action: 'replace', expectedRevision: 1, markdown: '# Updates' }
    expect(decode(directorNotesRequestSchema, replace)).toEqual(replace)
    const notes = { ok: true, taskId, revision: 2, markdown: replace.markdown }
    expect(decode(directorNotesResultSchema, notes)).toEqual(notes)
    expect(() =>
      decode(directorNotesRequestSchema, { ...replace, expectedRevision: 'r1' }),
    ).toThrow(/expectedRevision/)
  })

  it('accepts an unstamped goal on start and update, and accepts explicit clears only on update', () => {
    expect(decode(directorStartIntentSchema, intent)).toStrictEqual(intent)
    const message = threadStartMessage(
      { id: taskId, messageId: 'start-1', text: 'Start the release', captain: intent },
      makeTask({ id: taskId }),
    )
    expect(decode(taskMessageSchema, message).captain).toStrictEqual(intent)
    expect(decode(captainSetRequestSchema, { taskId, ...intent })).toEqual({ taskId, ...intent })
    const clear = {
      taskId,
      enabled: true,
      instructions: null,
      description: null,
      preset: null,
      executionMode: null,
      goal: null,
      crewDefaults: null,
    }
    expect(decode(captainSetRequestSchema, clear)).toEqual(clear)
    expect(() => decode(directorStartIntentSchema, clear)).toThrow(/instructions/)
    expect(() => decode(directorGoalSchema, intent.goal)).toThrow(/updatedAt/)
    expect(decode(directorGoalInputSchema, captain.goal)).toEqual(captain.goal)
    expect(() => decode(directorGoalInputSchema, { ...intent.goal, target: Infinity })).toThrow(
      /target/,
    )
    expect(() => decode(directorLiveStatusSchema, { text: '', updatedAt })).toThrow(/text/)
  })

  it.each([
    ['instructions', 8000],
    ['description', 500],
    ['status', 60],
    ['acceptanceCriteria', 1500],
  ] as const)('enforces the %s limit on the wire', (field, limit) => {
    const record = (text: string) => {
      if (field === 'status') return { ...captain, status: { text, updatedAt } }
      if (field === 'acceptanceCriteria')
        return { ...captain, goal: { ...captain.goal, acceptanceCriteria: text } }
      return { ...captain, [field]: text }
    }
    const atLimit = record('x'.repeat(limit))
    expect(decode(directorSchema, atLimit)).toEqual(atLimit)
    expect(() => decode(directorSchema, record('x'.repeat(limit + 1)))).toThrow(
      `Expected at most ${limit}`,
    )
  })

  it('keeps quiet, read and unanswered state distinct and stops signaling after demotion', () => {
    const task = makeTask({ id: taskId, captain })
    expect(isDirector(task)).toBe(true)
    expect(directorConfig(task)).toStrictEqual(captain)
    expect(directorHasUnreadNews(task)).toBe(true)
    expect(directorNeedsUser(task)).toBe(true)
    expect(directorIsQuiet(task)).toBe(false)
    const attention = { newsSequence: 4, lastViewedSequence: 4, quietThroughSequence: 4 }
    const quiet = { captain: { ...captain, attention } }
    expect(directorHasUnreadNews(quiet)).toBe(false)
    expect(directorNeedsUser(quiet)).toBe(false)
    expect(directorIsQuiet(quiet)).toBe(true)
    const news = { captain: { ...captain, attention: { ...attention, newsSequence: 5 } } }
    expect(directorHasUnreadNews(news)).toBe(true)
    expect(directorIsQuiet(news)).toBe(false)
    const demoted = { captain: { ...captain, enabled: false } }
    expect(hasDirectorRecord(demoted)).toBe(true)
    expect(directorConfig(demoted)?.instructions).toBe(intent.instructions)
    expect(directorHasUnreadNews(demoted)).toBe(false)
    expect(directorNeedsUser(demoted)).toBe(false)
  })

  it('keeps claims on the worker across list, detail and promotion without granting parent rights', () => {
    const worker = makeTask({ id: target.threadId, directorClaim: claim })
    expect(directorWorkerClaim(worker)).toEqual(claim)
    expect(directorWorkerClaim(summarizeTask(worker))).toEqual(claim)
    expect(decode(taskMetadataSchema, worker).directorClaim).toEqual(claim)
    expect(isDirector(worker)).toBe(false)
    expect(hasDirectorRecord(worker)).toBe(false)
    expect(startsCleanDraft(worker)).toBe(false)
    expect(taskHasParentLink(worker)).toBe(false)
    const child = {
      ...worker,
      delegation: { parentTaskId: 'other', parentRunId: 'run', key: 'child' },
    }
    expect(
      evaluateSubthreadPromotion(buildSubthreadPromotionInput({ ...child, status: 'running' })),
    ).toEqual({
      allowed: false,
      reason: 'running-subthread',
    })
    const decision = evaluateSubthreadPromotion(buildSubthreadPromotionInput(child))
    if (!decision.allowed) throw new Error(decision.reason)
    const promoted = applySubthreadPromotionToTask(child, decision, updatedAt)
    expect(taskHasParentLink(promoted)).toBe(false)
    expect(directorWorkerClaim(promoted)).toEqual(claim)
  })

  it('shows a managed worker’s latest turn, pause and pull without giving it delegated Stop', () => {
    const director = makeTask({ id: taskId, captain })
    const finishedAt = '2026-10-01T10:01:00.000Z'
    const pull = { number: 42, url: 'https://example.com/pull/42', title: 'Fix', state: 'open' }
    const worker = makeTask({
      id: target.threadId,
      status: 'done',
      directorClaim: claim,
      turns: [
        {
          id: 'turn',
          assistantId: 'answer',
          agentId: 'agent',
          status: 'completed',
          provider: 'codex',
          model: 'requested',
          executedModel: 'actual',
          startedAt: updatedAt,
          finishedAt,
        },
      ],
      pullStatus: { ...pull, checkedAt: finishedAt },
    })
    const input = {
      captainTask: director,
      localRuntimeId: target.runtimeId,
      localComputerName: 'Local',
      localSnapshot: makeSnapshot([director, worker]),
    }
    expect(collectDirectorCrew(input).watching[0]).toMatchObject({
      threadId: worker.id,
      mode: 'managed',
      claimId: claim.claimId,
      pausedByUser: true,
      provider: 'codex',
      model: 'actual',
      startedAt: updatedAt,
      finishedAt,
      pull,
      canStop: false,
    })
    const transferred = {
      ...worker,
      directorClaim: { ...claim, directorTaskId: 'new-lead', claimId: 'claim-2', generation: 2 },
    }
    const afterTransfer = collectDirectorCrew({
      ...input,
      localSnapshot: makeSnapshot([director, transferred]),
    })
    expect(afterTransfer.watching[0]?.pausedByUser).toBeUndefined()
    expect(afterTransfer.watching[0]?.claimId).toBe(claim.claimId)
  })
})

describe('Captain Crew vs Watching selectors and decision routing', () => {
  it('clears answered watch requests when the online owner has no pending inputs', () => {
    const ref = { runtimeId: 'remote', threadId: 'watched' }
    const question = decode(pendingQuestionSchema, {
      id: 'answered',
      taskId: ref.threadId,
      createdAt: updatedAt,
      prompt: {
        title: 'Release',
        questions: [{ id: 'branch', header: 'Branch', question: 'Which branch?' }],
      },
    })
    const captainTask = makeTask({
      captain: {
        enabled: true,
        revision: 'r1',
        updatedAt,
        attached: [{ ...ref, addedAt: updatedAt }],
      },
      threadWatches: [
        {
          ...ref,
          computerName: 'Remote',
          relation: 'linked',
          status: 'watching',
          offline: false,
          snapshot: {
            runtimeId: ref.runtimeId,
            title: 'Release',
            revision: 'old',
            phase: 'needs-input',
            attention: [question.id],
            watches: { pipelines: 0, pullRequests: 0, failures: 0 },
            questions: [question],
            humanInputs: [
              {
                id: 'approved',
                runtimeId: ref.runtimeId,
                taskId: ref.threadId,
                title: 'Run checks',
                threadTitle: 'Release',
                kind: 'approval',
              },
            ],
          },
        },
      ],
    })
    const source = {
      name: 'Remote',
      runtimeId: ref.runtimeId,
      online: true,
      snapshot: { approvals: [], questions: [], secureInputs: [] },
    }
    const input = {
      captainTask,
      localRuntimeId: 'local',
      localComputerName: 'Local',
      localSnapshot: makeSnapshot([captainTask]),
      fleetSources: [source],
    }
    for (const fallback of [
      { ...source, online: false },
      { ...source, snapshot: null },
    ]) {
      const cached = { ...input, fleetSources: [fallback] }
      expect(collectDirectorDecisions(cached).map((d) => d.requestId)).toEqual([
        'answered',
        'approved',
      ])
      expect(collectDirectorCrew(cached).watching[0]?.needsInputCount).toBe(2)
    }
    expect(collectDirectorDecisions(input)).toEqual([])
    expect(collectDirectorCrew(input).watching[0]?.needsInputCount).toBe(0)
    expect(collectDirectorCrew(input).counts.totalNeedsInput).toBe(0)
  })

  it('treats missing request arrays in intermediate snapshots as empty', () => {
    const captainTask = makeTask({
      captain: {
        enabled: true,
        revision: 'r1',
        updatedAt,
        attached: [{ ...target, addedAt: updatedAt }],
      },
    })
    const localSnapshot = makeSnapshot([captainTask, makeTask({ id: target.threadId })])
    for (const key of ['questions', 'approvals', 'secureInputs'])
      Reflect.deleteProperty(localSnapshot, key)
    const input = {
      captainTask,
      localSnapshot,
      localRuntimeId: target.runtimeId,
      localComputerName: 'Local',
    }
    expect(collectDirectorDecisions(input)).toEqual([])
    expect(collectDirectorCrew(input).watching[0]?.needsInputCount).toBe(0)
  })

  it('keeps remote links and decisions available when snapshots omit workspace tasks', () => {
    const captainTask = makeTask({
      captain: {
        enabled: true,
        revision: 'r1',
        updatedAt: '2026-10-01T10:00:00.000Z',
        attached: [
          { runtimeId: 'remote', threadId: 'watched', addedAt: '2026-10-01T10:00:00.000Z' },
        ],
      },
    })
    const input = {
      captainTask,
      localRuntimeId: 'local',
      localComputerName: 'Local',
      localSnapshot: { approvals: [], questions: [], workspace: {} },
      fleetSources: [
        {
          runtimeId: 'remote',
          name: 'Remote',
          online: true,
          snapshot: {
            workspace: {},
            approvals: [
              {
                id: 'approval-1',
                taskId: 'watched',
                title: 'Run checks',
                detail: 'Run the test suite',
                scopes: { once: true, session: true, always: false },
                createdAt: '2026-10-01T10:00:00.000Z',
              },
            ],
            questions: [],
          },
        },
      ],
    }
    expect(collectCaptainCrew(input).watching[0]).toMatchObject({
      threadId: 'watched',
      mode: 'watch',
      needsInputCount: 1,
      phase: 'needs-input',
    })
    expect(collectDirectorDecisions(input)[0]?.threadTitle).toBe('watched')
  })

  it('separates owned Crew from attached Watching threads and formats offline diagnostics', () => {
    const captain = makeTask({
      id: 'cap-1',
      title: 'Release Captain',
      status: 'done',
      captain: {
        enabled: true,
        revision: 'r1',
        attached: [
          { runtimeId: 'rt-local', threadId: 'watched-local', addedAt: '2026-10-01T10:01:00.000Z' },
          {
            runtimeId: 'rt-remote',
            threadId: 'watched-remote',
            addedAt: '2026-10-01T10:02:00.000Z',
          },
        ],
        updatedAt: '2026-10-01T10:00:00.000Z',
      },
      threadWatches: [
        {
          runtimeId: 'rt-remote',
          threadId: 'remote-crew-1',
          computerName: 'Linux Box',
          status: 'watching',
          relation: 'spawned',
          delegated: true,
          observationOnly: false,
          offline: false,
          snapshot: {
            revision: 'rev-3',
            runtimeId: 'rt-remote',
            title: 'Remote Crew Worker',
            phase: 'running',
            attention: [],
            watches: { pipelines: 0, pullRequests: 0, failures: 0 },
          },
          checkedAt: '2026-10-01T10:03:00.000Z',
        },
        {
          runtimeId: 'rt-remote',
          threadId: 'watched-remote',
          computerName: 'Linux Box',
          status: 'watching',
          relation: 'linked',
          delegated: false,
          observationOnly: true,
          offline: true,
          offlineReason: 'peer-disabled',
          checkedAt: '2026-10-01T10:03:00.000Z',
        },
      ],
    })
    const localChild = makeTask({
      id: 'crew-local',
      title: 'Local Worker',
      status: 'running',
      activeRunId: 'run-child',
      delegation: {
        parentTaskId: 'cap-1',
        parentRunId: 'run-cap-1',
        key: 'worker-a',
      },
    })
    const watchedLocal = makeTask({
      id: 'watched-local',
      title: 'Independent Auth Fix',
      status: 'done',
    })

    const localSnapshot = makeSnapshot([captain, localChild, watchedLocal])
    const sources: CaptainCrewSource[] = [
      {
        profileId: 'profile-local',
        runtimeId: 'rt-local',
        name: 'Mac Studio',
        online: true,
        snapshot: localSnapshot,
      },
    ]

    const result = captainCrewMembers({
      captainTask: captain,
      localRuntimeId: 'rt-local',
      localComputerName: 'Mac Studio',
      localProfileId: 'profile-local',
      localSnapshot,
      fleetSources: sources,
    })
    expect(result.crew.map((m) => m.threadId).sort()).toEqual(['crew-local', 'remote-crew-1'])
    expect(result.watching.map((m) => m.threadId).sort()).toEqual([
      'watched-local',
      'watched-remote',
    ])
    expect(result.counts.crewRunning).toBe(2)
    expect(result.crew.map((member) => member.mode)).toEqual(['crew', 'crew'])
    expect(result.watching.map((member) => member.mode)).toEqual(['watch', 'watch'])

    const remoteWatched = result.watching.find((m) => m.threadId === 'watched-remote')
    expect(remoteWatched?.offline).toBe(true)
    expect(remoteWatched?.offlineReason).toBe('peer-disabled')
    expect(formatCaptainOfflineReason('peer-disabled')).toContain('headless sync')
    expect(formatCaptainOfflineReason('unauthorized')).toContain('rejected')
    expect(formatCaptainOfflineReason('offline')).toContain('offline')
    expect(formatCaptainOfflineReason('not-found')).toContain('deleted or moved')
    expect(formatCaptainOfflineReason('unsupported')).toContain('Update the remote computer')
  })

  it('aggregates local and remote approvals, questions, and secure inputs without widening taskInputVisible', () => {
    const captain = makeTask({
      id: 'cap-decisions',
      title: 'Captain',
      captain: {
        enabled: true,
        revision: 'r1',
        attached: [
          { runtimeId: 'rt-local', threadId: 'watched-1', addedAt: '2026-10-01T10:00:00.000Z' },
          {
            runtimeId: 'rt-remote',
            threadId: 'watched-remote',
            addedAt: '2026-10-01T10:00:00.000Z',
          },
        ],
        updatedAt: '2026-10-01T10:00:00.000Z',
      },
      threadWatches: [
        {
          runtimeId: 'rt-remote',
          threadId: 'watched-remote',
          computerName: 'Linux Box',
          status: 'watching',
          relation: 'linked',
          delegated: false,
          observationOnly: true,
          offline: false,
          snapshot: {
            revision: 'rev-7',
            runtimeId: 'rt-remote',
            title: 'Remote Deploy',
            phase: 'needs-input',
            attention: ['sec-remote-1'],
            watches: { pipelines: 0, pullRequests: 0, failures: 0 },
            secureInputs: [
              {
                id: 'sec-remote-1',
                taskId: 'watched-remote',
                title: 'Deploy signing key',
                prompt: 'Provide the release signing key for Linux Box.',
                destination: {
                  kind: 'command',
                  command: 'gpg',
                  args: ['--import'],
                  appendNewline: false,
                },
                directory: '/tmp/deploy',
                publicKey: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
                expiresAt: '2026-10-01T10:14:00.000Z',
                status: 'pending',
              },
            ],
          },
          checkedAt: '2026-10-01T10:04:00.000Z',
        },
      ],
    })
    const localChild = makeTask({
      id: 'crew-1',
      title: 'Worker',
      delegation: {
        parentTaskId: 'cap-decisions',
        parentRunId: 'run-cap-decisions',
        key: 'w1',
      },
    })
    const watchedLocal = makeTask({
      id: 'watched-1',
      title: 'Watched PR',
    })

    const localSnapshot = makeSnapshot([captain, localChild, watchedLocal], {
      approvals: [
        {
          id: 'appr-crew',
          taskId: 'crew-1',
          title: 'Run migration',
          detail: 'Run database migration',
          scopes: { once: true, session: true, always: false },
          createdAt: '2026-10-01T10:01:00.000Z',
        },
      ],
      questions: [
        {
          id: 'q-watched',
          taskId: 'watched-1',
          routing: 'human',
          prompt: {
            title: 'Target branch?',
            questions: [
              {
                id: 'branch',
                header: 'Branch',
                question: 'Which release branch?',
                options: [],
                multiple: false,
                custom: true,
                secret: false,
                required: true,
                inputType: 'text',
              },
            ],
          },
          createdAt: '2026-10-01T10:02:00.000Z',
        },
      ],
    })

    // Invariant: taskInputVisible stays scoped strictly to owned family, NOT watched threads.
    expect(
      taskInputVisible(localSnapshot.workspace.tasks, captain.id, {
        taskId: 'crew-1',
        routing: 'human',
      }),
    ).toBe(true)
    expect(
      taskInputVisible(localSnapshot.workspace.tasks, captain.id, {
        taskId: 'watched-1',
        routing: 'human',
      }),
    ).toBe(false)

    // Meanwhile captainCrewDecisions projects Crew + Watching decisions with owning runtime metadata.
    const decisions = captainCrewDecisions({
      captainTask: captain,
      localRuntimeId: 'rt-local',
      localComputerName: 'Mac Studio',
      localProfileId: 'profile-local',
      localSnapshot,
      fleetSources: [
        {
          profileId: 'profile-local',
          runtimeId: 'rt-local',
          name: 'Mac Studio',
          online: true,
          snapshot: localSnapshot,
        },
      ],
    })
    expect(decisions.map((d) => `${d.tier}:${d.kind}:${d.requestId}`).sort()).toEqual([
      'crew:approval:appr-crew',
      'watching:question:q-watched',
      'watching:secure-input:sec-remote-1',
    ])
    const remoteSec = decisions.find((d) => d.requestId === 'sec-remote-1')
    expect(remoteSec?.runtimeId).toBe('rt-remote')
    expect(remoteSec?.secureInput?.publicKey).toBe(
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    )
    const online = captainCrewDecisions({
      captainTask: captain,
      localRuntimeId: 'rt-local',
      localComputerName: 'Mac Studio',
      localSnapshot,
      fleetSources: [
        {
          runtimeId: 'rt-remote',
          name: 'Linux Box',
          online: true,
          snapshot: { approvals: [], questions: [], secureInputs: [] },
        },
      ],
    })
    expect(online.map((decision) => decision.requestId)).toEqual(['appr-crew', 'q-watched'])
  })
})
