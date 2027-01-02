import { describe, expect, it, vi } from 'vite-plus/test'

const mockStorage = new Map<string, string>()
vi.mock('../../runtime/state/detail-draft-storage', () => ({
  detailDraftStorage: {
    getAllKeys: async () => [...mockStorage.keys()],
    getItem: async (key: string) => mockStorage.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      mockStorage.set(key, value)
    },
    removeItem: async (key: string) => {
      mockStorage.delete(key)
    },
  },
}))
import type {
  DirectorCrewCounts,
  DirectorCrewMember,
  PendingQuestion,
  RuntimeOverview,
  RuntimeSnapshot,
  Task,
} from '@dovo/protocol'
import {
  DIRECTOR_ENDPOINTS,
  claimDirectorThreads,
  executeMobileDirectorMove,
  initDirectorBrief,
  isComposerActivityInputVisible,
  isDirectorBlockingQuestion,
  listActiveDirectors,
  manageDirectorNotes,
  mergeDirectorPeerGrantResult,
  mobileDirectorCrewSources,
  planMobileDirectorMove,
  releaseDirectorThread,
  setDirectorQuiet,
  type DirectorApiClient,
  type DirectorMoveTarget,
} from './director-api'
import {
  DIRECTOR_PRESETS,
  applyDirectorPresetToDraft,
  buildDirectorStartIntent,
  clearMobileDirectorDraft,
  getMobileDirectorDraft,
  isTemporaryDirectorDraft,
  setMobileDirectorDraft,
} from './director-draft'
import {
  collectMobileDirectorDecisions,
  computeDirectorRequestsMaxHeight,
  decisionGraceRemainingSeconds,
  filterDirectorThreads,
  followOwnDirectorSettingsRevision,
  goalProgressRatio,
  groupDirectorThreads,
  isDecisionInDirectorGrace,
  markDirectorSettingsDraftRejected,
  resolveDirectorExecutionMode,
  resolveDirectorSettingsDraft,
  resolveDirectorStatusLine,
  selectRunningCrewChips,
  sharedDirectorModel,
  shouldShowExpiredDirectorDecision,
  updateDirectorSettingsDraft,
} from './director-helpers'

const NOW_ISO = '2027-01-02T09:00:00.000Z'

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    title: 'Director thread',
    repositoryId: 'repo-1',
    status: 'done',
    draft: '',
    messages: [],
    createdAt: NOW_ISO,
    updatedAt: NOW_ISO,
    ...overrides,
  } as Task
}

function makeDirectorTask(overrides: Partial<Task> = {}): Task {
  return makeTask({
    id: 'dir-1',
    title: 'Release Director',
    captain: {
      enabled: true,
      revision: 'rev-1',
      updatedAt: NOW_ISO,
    },
    ...overrides,
  })
}

function makePromptQuestion(id: string, question: string) {
  return {
    id,
    header: id,
    question,
    options: [],
    multiple: false,
    custom: true,
    secret: false,
    required: false,
    inputType: 'text' as const,
  }
}

function makeQuestion(overrides: Partial<PendingQuestion> = {}): PendingQuestion {
  return {
    id: 'q-1',
    taskId: 'dir-1',
    createdAt: NOW_ISO,
    prompt: {
      title: 'Confirm step',
      blocking: true,
      questions: [makePromptQuestion('a', 'Continue?')],
    },
    ...overrides,
  } as PendingQuestion
}

function makeMember(overrides: Partial<DirectorCrewMember> = {}): DirectorCrewMember {
  return {
    key: 'r1:t1',
    tier: 'crew',
    mode: 'crew',
    runtimeId: 'r1',
    computerName: 'Work Mac',
    threadId: 't1',
    title: 'Crew worker',
    phase: 'running',
    needsInputCount: 0,
    offline: false,
    local: true,
    canStop: true,
    canRemoveWatch: false,
    ...overrides,
  }
}

describe('director blocking and activity input visibility', () => {
  it('blocks composer on Director threads ONLY for the Director own blocking question', () => {
    const director = makeDirectorTask({ id: 'dir-1' })
    const child = makeTask({
      id: 'crew-1',
      delegation: { parentTaskId: 'dir-1' } as Task['delegation'],
    })
    const snapshot = {
      workspace: { tasks: [director, child] },
    } as Pick<RuntimeSnapshot, 'workspace'>

    // Director's own blocking question replaces composer.
    expect(isDirectorBlockingQuestion(snapshot, director, makeQuestion({ taskId: 'dir-1' }))).toBe(
      true,
    )
    // Director's own non-blocking question does NOT replace composer.
    expect(
      isDirectorBlockingQuestion(
        snapshot,
        director,
        makeQuestion({
          taskId: 'dir-1',
          prompt: {
            title: 'Note',
            blocking: false,
            questions: [makePromptQuestion('a', 'Optional?')],
          },
        }),
      ),
    ).toBe(false)
    // Crew / watched blocking question NEVER replaces Director composer.
    expect(isDirectorBlockingQuestion(snapshot, director, makeQuestion({ taskId: 'crew-1' }))).toBe(
      false,
    )

    // Normal parent thread still blocks for delegated child questions.
    const normalParent = makeTask({ id: 'parent-1' })
    const normalChild = makeTask({
      id: 'child-1',
      delegation: { parentTaskId: 'parent-1' } as Task['delegation'],
    })
    const normalSnapshot = {
      workspace: { tasks: [normalParent, normalChild] },
    } as Pick<RuntimeSnapshot, 'workspace'>
    expect(
      isDirectorBlockingQuestion(normalSnapshot, normalParent, makeQuestion({ taskId: 'child-1' })),
    ).toBe(true)

    // Partial/null snapshots never throw.
    expect(isDirectorBlockingQuestion(null, director, makeQuestion({ taskId: 'dir-1' }))).toBe(true)
    expect(
      isDirectorBlockingQuestion(null, normalParent, makeQuestion({ taskId: 'child-1' })),
    ).toBe(false)
  })

  it('keeps only Director own inputs in ComposerActivity', () => {
    const director = makeDirectorTask({ id: 'dir-1' })
    const child = makeTask({
      id: 'crew-1',
      delegation: { parentTaskId: 'dir-1' } as Task['delegation'],
    })
    const snapshot = { workspace: { tasks: [director, child] } } as Pick<
      RuntimeSnapshot,
      'workspace'
    >
    expect(isComposerActivityInputVisible(snapshot, director, { taskId: 'dir-1' })).toBe(true)
    expect(isComposerActivityInputVisible(snapshot, director, { taskId: 'crew-1' })).toBe(false)
  })
})

describe('director drafts and presets', () => {
  it('applies editable presets and gates v2 fields by runtime capability', () => {
    const id = 'draft-test-thread'
    clearMobileDirectorDraft(id)
    expect(DIRECTOR_PRESETS.map((p) => p.id)).toEqual(['feature', 'triage', 'janitor'])

    const applied = applyDirectorPresetToDraft(id, 'feature')
    expect(applied.enabled).toBe(true)
    expect(applied.preset).toBe('feature')
    expect(applied.executionMode).toBe('coordinator')
    expect(applied.instructions.length).toBeGreaterThan(10)

    // User can edit fields after choosing a preset.
    const edited = setMobileDirectorDraft(id, {
      instructions: 'Custom Director plan.',
      rules: 'Always write tests.',
      executionMode: 'hybrid',
    })
    expect(getMobileDirectorDraft(id).instructions).toBe('Custom Director plan.')
    expect(edited.executionMode).toBe('hybrid')

    // v1 runtime receives only v1 fields.
    const v1Intent = buildDirectorStartIntent(edited, false)
    expect(v1Intent).toEqual({
      enabled: true,
      rules: 'Always write tests.',
      wake: 'on-finish',
    })

    // v2 runtime receives instructions, description, preset, executionMode.
    const v2Intent = buildDirectorStartIntent(edited, true)
    expect(v2Intent?.instructions).toBe('Custom Director plan.')
    expect(v2Intent?.preset).toBe('feature')
    expect(v2Intent?.executionMode).toBe('hybrid')

    clearMobileDirectorDraft(id)
    expect(getMobileDirectorDraft(id).enabled).toBe(false)
  })
})

describe('director thread grouping, running strip, and status line', () => {
  it('orders groups Needs you -> Failed -> Working -> Waiting -> Done -> Stopped and auto-folds during live work', () => {
    const members: DirectorCrewMember[] = [
      makeMember({
        key: 'done',
        threadId: 'done',
        title: 'Done',
        phase: 'completed',
        model: 'gpt-5',
      }),
      makeMember({
        key: 'stop',
        threadId: 'stop',
        title: 'Stopped',
        phase: 'stopped',
        model: 'gpt-5',
      }),
      makeMember({
        key: 'wait',
        threadId: 'wait',
        title: 'Waiting',
        phase: 'waiting',
        model: 'gpt-5',
      }),
      makeMember({
        key: 'run',
        threadId: 'run',
        title: 'Working',
        phase: 'running',
        model: 'gpt-5',
      }),
      makeMember({
        key: 'fail',
        threadId: 'fail',
        title: 'Failed',
        phase: 'failed',
        model: 'gpt-5',
      }),
      makeMember({
        key: 'need',
        threadId: 'need',
        title: 'Needs you',
        phase: 'needs-input',
        needsInputCount: 1,
        model: 'gpt-5',
      }),
    ]

    const grouped = groupDirectorThreads(members)
    expect(grouped.hasLiveWork).toBe(true)
    expect(grouped.groups.map((g) => g.key)).toEqual([
      'needs-input',
      'failed',
      'running',
      'waiting',
      'completed',
      'stopped',
    ])
    expect(grouped.groups.find((g) => g.key === 'completed')?.defaultFolded).toBe(true)
    expect(grouped.groups.find((g) => g.key === 'stopped')?.defaultFolded).toBe(true)
    expect(grouped.groups.find((g) => g.key === 'failed')?.defaultFolded).toBe(true)
    expect(grouped.groups.find((g) => g.key === 'running')?.defaultFolded).toBe(false)
    expect(sharedDirectorModel(members)).toBe('gpt-5')
    expect(filterDirectorThreads(members, 'fail').map((m) => m.key)).toEqual(['fail'])

    // When no live work is active, Done/Stopped/Failed stay expanded by default.
    const idleGrouped = groupDirectorThreads(
      members.filter((m) => m.phase === 'completed' || m.phase === 'failed'),
    )
    expect(idleGrouped.hasLiveWork).toBe(false)
    expect(idleGrouped.groups.every((g) => !g.defaultFolded)).toBe(true)
  })

  it('excludes managed and watched threads from Stop all count', () => {
    const crew = [
      makeMember({ key: 'c1', tier: 'crew', mode: 'crew', phase: 'running', canStop: true }),
      makeMember({ key: 'c2', tier: 'crew', mode: 'crew', phase: 'completed', canStop: true }),
    ]
    const watching = [
      makeMember({
        key: 'm1',
        tier: 'watching',
        mode: 'managed',
        phase: 'running',
        canStop: false,
        canRemoveWatch: true,
      }),
      makeMember({
        key: 'w1',
        tier: 'watching',
        mode: 'watch',
        phase: 'running',
        canStop: false,
        canRemoveWatch: true,
      }),
    ]
    const strip = selectRunningCrewChips(crew, watching)
    expect(strip.chips.map((c) => c.key)).toEqual(['c1', 'm1', 'w1'])
    expect(strip.stoppableCrewCount).toBe(1)
  })

  it('bounds DirectorRequests height and evaluates grace period & status precedence', () => {
    expect(computeDirectorRequestsMaxHeight(844, 0)).toBe(560)
    expect(computeDirectorRequestsMaxHeight(844, 320)).toBe(
      Math.min(Math.round(524 * 0.68), 524 - 140),
    )

    const nowMs = Date.parse(NOW_ISO)
    const graceDecision = {
      key: 'r1:question:q1',
      kind: 'question' as const,
      tier: 'crew' as const,
      requestId: 'q1',
      runtimeId: 'r1',
      computerName: 'Mac',
      threadId: 't1',
      threadTitle: 'Worker',
      title: 'Pick port',
      local: true,
      question: makeQuestion({
        graceEndsAt: new Date(nowMs + 18_500).toISOString(),
        directorAnswering: true,
      }),
    }
    expect(isDecisionInDirectorGrace(graceDecision, nowMs)).toBe(true)
    expect(decisionGraceRemainingSeconds(graceDecision, nowMs)).toBe(19)

    const counts: DirectorCrewCounts = {
      crewTotal: 2,
      crewRunning: 1,
      crewNeedsInput: 0,
      crewFailed: 0,
      crewCompleted: 1,
      watchingTotal: 1,
      watchingRunning: 0,
      watchingNeedsInput: 0,
      watchingOffline: 0,
      totalNeedsInput: 0,
    }
    const withLive = makeDirectorTask({
      captain: {
        enabled: true,
        revision: 'r1',
        updatedAt: NOW_ISO,
        status: { text: 'Reviewing PR #42', updatedAt: NOW_ISO },
      },
      statusCheckpoint: {
        summary: 'Fallback checkpoint',
        updatedAt: NOW_ISO,
      } as Task['statusCheckpoint'],
    })
    expect(resolveDirectorStatusLine(withLive, counts)).toEqual({
      kind: 'live-status',
      text: 'Reviewing PR #42',
    })

    const withUnanswered = makeDirectorTask({
      status: 'done',
      captain: {
        enabled: true,
        revision: 'r1',
        updatedAt: NOW_ISO,
        attention: { newsSequence: 2, unanswered: true },
      },
    })
    expect(resolveDirectorStatusLine(withUnanswered, counts)).toEqual({ kind: 'unanswered' })

    expect(
      goalProgressRatio({
        kind: 'metric',
        baseline: 0,
        current: 75,
        target: 100,
        targetOperator: 'gte',
      }),
    ).toBe(0.75)
    expect(
      goalProgressRatio({
        kind: 'metric',
        baseline: 500,
        current: 300,
        target: 100,
        targetOperator: 'lte',
      }),
    ).toBe(0.5)
  })
})

describe('director API helpers and partial snapshot safety', () => {
  it('handles partial snapshots safely and lists active Directors with capability fallbacks', () => {
    const partialOverview = {
      profile: {
        id: 'p1',
        name: 'Office',
        connection: { address: 'http://100.64.0.2:51464', token: 'tok' },
      },
      connected: true,
      snapshot: {
        runtimeId: 'rt-1',
        directorTakeoverSupported: true,
        captainAttachSupported: true,
        workspace: { tasks: [makeDirectorTask({ id: 'dir-1', title: 'Alpha Director' })] },
      },
    } as unknown as RuntimeOverview

    const emptyOverview = {
      profile: {
        id: 'p2',
        name: 'Partial',
        connection: { address: 'http://100.64.0.3:51464', token: 'tok' },
      },
      connected: true,
      snapshot: { runtimeId: 'rt-2' },
    } as unknown as RuntimeOverview

    const sources = mobileDirectorCrewSources({
      profile: partialOverview.profile,
      activeId: 'p1',
      snapshot: null,
      overviews: [partialOverview, emptyOverview],
    })
    expect(sources.fleetSources).toHaveLength(2)

    const directors = listActiveDirectors([partialOverview, emptyOverview])
    expect(directors).toHaveLength(1)
    expect(directors[0]?.title).toBe('Alpha Director')
    expect(directors[0]?.takeoverSupported).toBe(true)
  })

  it('calls v2 Director endpoints with typed payloads', async () => {
    const calls: Array<{ path: string; input: unknown }> = []
    const client: DirectorApiClient = {
      request: vi.fn(async (path: string, input: unknown) => {
        calls.push({ path, input })
        if (path === DIRECTOR_ENDPOINTS.claim) {
          return {
            ok: true,
            taskId: 'dir-1',
            revision: 'rev-2',
            captain: { enabled: true, revision: 'rev-2', updatedAt: NOW_ISO },
            results: [
              { runtimeId: 'rt-1', threadId: 't-1', ok: true, claimId: 'c1', generation: 1 },
            ],
          } as never
        }
        if (path === DIRECTOR_ENDPOINTS.release) {
          return { ok: true, released: true } as never
        }
        if (path === DIRECTOR_ENDPOINTS.quiet) {
          return {
            ok: true,
            taskId: 'dir-1',
            revision: 'rev-3',
            captain: { enabled: true, revision: 'rev-3', updatedAt: NOW_ISO },
          } as never
        }
        if (path === DIRECTOR_ENDPOINTS.initBrief) {
          return {
            ok: true,
            taskId: 'dir-1',
            revision: 'rev-4',
            briefId: 'brief-1',
            captain: { enabled: true, revision: 'rev-4', updatedAt: NOW_ISO, briefId: 'brief-1' },
          } as never
        }
        return {
          ok: true,
          taskId: 'dir-1',
          revision: 1,
          markdown: '# Notes',
        } as never
      }),
    }

    await claimDirectorThreads(client, {
      taskId: 'dir-1',
      targets: [{ runtimeId: 'rt-1', threadId: 't-1' }],
    })
    await releaseDirectorThread(client, { target: { runtimeId: 'rt-1', threadId: 't-1' } })
    await setDirectorQuiet(client, { taskId: 'dir-1', action: 'quiet' })
    await initDirectorBrief(client, { taskId: 'dir-1', title: 'Playbook' })
    await manageDirectorNotes(client, { taskId: 'dir-1', action: 'read' })

    expect(calls.map((c) => c.path)).toEqual([
      DIRECTOR_ENDPOINTS.claim,
      DIRECTOR_ENDPOINTS.release,
      DIRECTOR_ENDPOINTS.quiet,
      DIRECTOR_ENDPOINTS.initBrief,
      DIRECTOR_ENDPOINTS.notes,
    ])
  })
})

describe('audit fixes: grace-window questions and expired recovery detection (P1 #3)', () => {
  it('includes routing:parent grace-window questions in DirectorRequests and ends grace after graceEndsAt', () => {
    const nowMs = Date.parse(NOW_ISO)
    const director = makeDirectorTask({ id: 'dir-1' })
    const crewChild = makeTask({
      id: 'crew-1',
      title: 'Crew worker',
      status: 'running',
      activeRunId: 'run-1',
      delegation: { parentTaskId: 'dir-1' } as Task['delegation'],
    })
    const graceQuestion = makeQuestion({
      id: 'q-grace',
      taskId: 'crew-1',
      routing: 'parent',
      directorAnswering: true,
      graceEndsAt: new Date(nowMs + 25_000).toISOString(),
    })
    const activeTimerOnlyQuestion = makeQuestion({
      id: 'q-timer',
      taskId: 'crew-1',
      routing: 'parent',
      graceEndsAt: new Date(nowMs + 15_000).toISOString(),
    })
    const plainParentQuestion = makeQuestion({
      id: 'q-parent-only',
      taskId: 'crew-1',
      routing: 'parent',
    })

    const localSnapshot = {
      runtimeId: 'rt-1',
      workspace: { tasks: [director, crewChild] },
      approvals: [],
      questions: [graceQuestion, activeTimerOnlyQuestion, plainParentQuestion],
      secureInputs: [],
    } as unknown as RuntimeSnapshot

    const decisions = collectMobileDirectorDecisions(
      {
        captainTask: director,
        localRuntimeId: 'rt-1',
        localComputerName: 'Office',
        localProfileId: 'p1',
        localSnapshot,
        includeSelf: false,
        includeWatching: true,
      },
      nowMs,
    )

    expect(decisions.map((d) => d.requestId)).toEqual(['q-grace', 'q-timer'])
    const graceDecision = decisions.find((d) => d.requestId === 'q-grace')!
    expect(isDecisionInDirectorGrace(graceDecision, nowMs)).toBe(true)
    expect(decisionGraceRemainingSeconds(graceDecision, nowMs)).toBe(25)
    // Once graceEndsAt has passed, grace ends even if directorAnswering is still true.
    expect(isDecisionInDirectorGrace(graceDecision, nowMs + 30_000)).toBe(false)
    expect(decisionGraceRemainingSeconds(graceDecision, nowMs + 30_000)).toBe(0)
  })

  it('never marks a vanished decision expired while the child thread still has an active run', () => {
    const decision = {
      key: 'rt-1:question:q-1',
      kind: 'question' as const,
      tier: 'crew' as const,
      requestId: 'q-1',
      runtimeId: 'rt-1',
      computerName: 'Office',
      threadId: 'crew-1',
      threadTitle: 'Crew worker',
      title: 'Confirm migration',
      local: true,
      question: makeQuestion({ id: 'q-1', taskId: 'crew-1' }),
    }

    // Answered from another device: worker keeps running -> NOT expired.
    expect(
      shouldShowExpiredDirectorDecision({
        decision,
        userSubmitted: false,
        hadDraft: true,
        cardOpen: true,
        ownerOnline: true,
        ownerTasks: [makeTask({ id: 'crew-1', status: 'running', activeRunId: 'run-2' })],
      }),
    ).toBe(false)

    // Still has activeRunId even if status transiently differs -> NOT expired.
    expect(
      shouldShowExpiredDirectorDecision({
        decision,
        userSubmitted: false,
        hadDraft: true,
        cardOpen: true,
        ownerOnline: true,
        ownerTasks: [makeTask({ id: 'crew-1', status: 'review', activeRunId: 'run-2' })],
      }),
    ).toBe(false)

    // Card closed and no draft -> NOT expired.
    expect(
      shouldShowExpiredDirectorDecision({
        decision,
        userSubmitted: false,
        hadDraft: false,
        cardOpen: false,
        ownerOnline: true,
        ownerTasks: [makeTask({ id: 'crew-1', status: 'failed' })],
      }),
    ).toBe(false)

    // Owner offline -> NOT expired.
    expect(
      shouldShowExpiredDirectorDecision({
        decision,
        userSubmitted: false,
        hadDraft: true,
        cardOpen: true,
        ownerOnline: false,
        ownerTasks: [makeTask({ id: 'crew-1', status: 'failed' })],
      }),
    ).toBe(false)

    // User submitted on this device -> NOT expired.
    expect(
      shouldShowExpiredDirectorDecision({
        decision,
        userSubmitted: true,
        hadDraft: true,
        cardOpen: true,
        ownerOnline: true,
        ownerTasks: [makeTask({ id: 'crew-1', status: 'done' })],
      }),
    ).toBe(false)

    // Child stopped with no active run AND user had card open or drafted -> show expired card.
    expect(
      shouldShowExpiredDirectorDecision({
        decision,
        userSubmitted: false,
        hadDraft: false,
        cardOpen: true,
        ownerOnline: true,
        ownerTasks: [makeTask({ id: 'crew-1', status: 'failed' })],
      }),
    ).toBe(true)
    expect(
      shouldShowExpiredDirectorDecision({
        decision,
        userSubmitted: false,
        hadDraft: true,
        cardOpen: false,
        ownerOnline: true,
        ownerTasks: [makeTask({ id: 'crew-1', status: 'done' })],
      }),
    ).toBe(true)
  })
})

describe('audit fixes: Move/Watch Undo preservation, scoped forceTransfer, and mixed-version fallback (P1 #4, P1 #5, P2 #8)', () => {
  function makeOverview(
    profileId: string,
    runtimeId: string,
    tasks: Task[],
    caps: { takeover?: boolean; attach?: boolean } = {},
  ): RuntimeOverview {
    return {
      profile: {
        id: profileId,
        name: profileId,
        connection: { address: 'http://100.64.0.10:51464', token: 'tok', runtimeId },
      },
      connected: true,
      snapshot: {
        runtimeId,
        directorTakeoverSupported: caps.takeover ?? true,
        captainAttachSupported: caps.attach ?? true,
        workspace: { tasks },
      },
    } as unknown as RuntimeOverview
  }

  it('preserves pre-existing claims and watches on Undo and restores upgraded watches', async () => {
    const director = makeDirectorTask({
      id: 'dir-1',
      captain: {
        enabled: true,
        revision: 'rev-1',
        updatedAt: NOW_ISO,
        attached: [
          { runtimeId: 'rt-1', threadId: 't-already-managed', mode: 'managed', addedAt: NOW_ISO },
          { runtimeId: 'rt-1', threadId: 't-already-watched', mode: 'watch', addedAt: NOW_ISO },
        ],
      },
    })
    const alreadyManaged = makeTask({
      id: 't-already-managed',
      title: 'Already managed',
      directorClaim: {
        claimId: 'claim-existing',
        directorRuntimeId: 'rt-1',
        directorTaskId: 'dir-1',
        generation: 1,
        claimedAt: NOW_ISO,
      },
    })
    const alreadyWatched = makeTask({ id: 't-already-watched', title: 'Already watched' })
    const brandNew = makeTask({ id: 't-new', title: 'Brand new' })
    const overviews = [
      makeOverview('p1', 'rt-1', [director, alreadyManaged, alreadyWatched, brandNew]),
    ]

    const [option] = listActiveDirectors(overviews)
    expect(option).toBeDefined()

    const targets: DirectorMoveTarget[] = [
      {
        runtimeId: 'rt-1',
        profileId: 'p1',
        threadId: 't-already-managed',
        title: 'Already managed',
      },
      {
        runtimeId: 'rt-1',
        profileId: 'p1',
        threadId: 't-already-watched',
        title: 'Already watched',
      },
      { runtimeId: 'rt-1', profileId: 'p1', threadId: 't-new', title: 'Brand new' },
    ]
    const plan = planMobileDirectorMove(overviews, option!, targets)
    expect(plan.claimTransfers).toHaveLength(0)
    expect(plan.claimNormal).toHaveLength(3)

    const calls: Array<{ path: string; input: unknown }> = []
    const client: DirectorApiClient = {
      request: vi.fn<DirectorApiClient['request']>(async (path, input) => {
        calls.push({ path, input })
        if (path === DIRECTOR_ENDPOINTS.claim) {
          const req = input as { targets: Array<{ runtimeId: string; threadId: string }> }
          return {
            ok: true,
            taskId: 'dir-1',
            revision: 'rev-2',
            captain: { enabled: true, revision: 'rev-2', updatedAt: NOW_ISO },
            results: req.targets.map((t, idx) => ({
              runtimeId: t.runtimeId,
              threadId: t.threadId,
              ok: true,
              claimId: `claim-${idx}`,
              generation: 1,
            })),
          } as never
        }
        if (path === DIRECTOR_ENDPOINTS.release) return { ok: true, released: true } as never
        return {
          ok: true,
          taskId: 'dir-1',
          revision: 'rev-3',
          captain: { enabled: true, revision: 'rev-3', updatedAt: NOW_ISO },
        } as never
      }),
    }

    const execution = await executeMobileDirectorMove({ client, director: option!, plan })
    expect(execution.claimedCount).toBe(3)
    expect(calls).toHaveLength(1)
    expect((calls[0]?.input as { forceTransfer?: boolean } | undefined)?.forceTransfer).toBe(false)

    // Run Undo: must NOT release t-already-managed, MUST release t-new and t-already-watched,
    // and MUST restore the pre-existing watch on t-already-watched.
    calls.length = 0
    await execution.undo()
    expect(calls).toEqual([
      {
        path: DIRECTOR_ENDPOINTS.release,
        input: {
          taskId: 'dir-1',
          target: { runtimeId: 'rt-1', threadId: 't-already-watched' },
          claimId: 'claim-1',
        },
      },
      {
        path: DIRECTOR_ENDPOINTS.crew,
        input: {
          taskId: 'dir-1',
          action: 'attach',
          ref: { runtimeId: 'rt-1', threadId: 't-already-watched' },
        },
      },
      {
        path: DIRECTOR_ENDPOINTS.release,
        input: {
          taskId: 'dir-1',
          target: { runtimeId: 'rt-1', threadId: 't-new' },
          claimId: 'claim-2',
        },
      },
    ])
  })

  it('scopes forceTransfer:true strictly to explicitly confirmed transfer targets in a batch', async () => {
    const director = makeDirectorTask({ id: 'dir-1' })
    const freeTask = makeTask({ id: 't-free', title: 'Free worker' })
    const transferA = makeTask({
      id: 't-transfer-a',
      title: 'Transfer A',
      directorClaim: {
        claimId: 'other-claim-a',
        directorRuntimeId: 'rt-1',
        directorTaskId: 'dir-other',
        generation: 1,
        claimedAt: NOW_ISO,
      },
    })
    const transferB = makeTask({
      id: 't-transfer-b',
      title: 'Transfer B',
      directorClaim: {
        claimId: 'other-claim-b',
        directorRuntimeId: 'rt-1',
        directorTaskId: 'dir-other',
        generation: 1,
        claimedAt: NOW_ISO,
      },
    })
    const overviews = [makeOverview('p1', 'rt-1', [director, freeTask, transferA, transferB])]
    const [option] = listActiveDirectors(overviews)
    const targets: DirectorMoveTarget[] = [
      { runtimeId: 'rt-1', profileId: 'p1', threadId: 't-free', title: 'Free worker' },
      { runtimeId: 'rt-1', profileId: 'p1', threadId: 't-transfer-a', title: 'Transfer A' },
      { runtimeId: 'rt-1', profileId: 'p1', threadId: 't-transfer-b', title: 'Transfer B' },
    ]

    const plan = planMobileDirectorMove(overviews, option!, targets)
    expect(plan.claimNormal.map((item) => item.target.threadId)).toEqual(['t-free'])
    expect(plan.claimTransfers.map((item) => item.target.threadId)).toEqual([
      't-transfer-a',
      't-transfer-b',
    ])

    const claimCalls: Array<{
      targets: Array<{ runtimeId: string; threadId: string }>
      forceTransfer?: boolean
      expectedRevision?: string
    }> = []
    let revCounter = 1
    const client: DirectorApiClient = {
      request: vi.fn<DirectorApiClient['request']>(async (_path, input) => {
        const req = input as (typeof claimCalls)[number]
        claimCalls.push(req)
        revCounter++
        return {
          ok: true,
          taskId: 'dir-1',
          revision: `rev-${revCounter}`,
          captain: { enabled: true, revision: `rev-${revCounter}`, updatedAt: NOW_ISO },
          results: req.targets.map((t) => ({
            runtimeId: t.runtimeId,
            threadId: t.threadId,
            ok: true,
            claimId: `claim-${t.threadId}`,
            generation: 2,
          })),
        } as never
      }),
    }

    // Confirm ONLY transferA; transferB is unconfirmed and must NEVER be force-transferred.
    await executeMobileDirectorMove({
      client,
      director: option!,
      plan,
      confirmedTransferKeys: new Set(['rt-1:t-transfer-a']),
    })

    expect(claimCalls).toEqual([
      {
        taskId: 'dir-1',
        targets: [{ runtimeId: 'rt-1', threadId: 't-free' }],
        forceTransfer: false,
        expectedRevision: 'rev-1',
      },
      {
        taskId: 'dir-1',
        targets: [{ runtimeId: 'rt-1', threadId: 't-transfer-a' }],
        forceTransfer: true,
        expectedRevision: 'rev-2',
      },
    ])
  })

  it('falls back to Watch when the target worker runtime lacks directorTakeoverSupported and preserves pre-existing watches on Undo', async () => {
    const director = makeDirectorTask({
      id: 'dir-1',
      captain: {
        enabled: true,
        revision: 'rev-1',
        updatedAt: NOW_ISO,
        attached: [
          { runtimeId: 'rt-old', threadId: 't-old-watched', mode: 'watch', addedAt: NOW_ISO },
        ],
      },
    })
    const oldWatched = makeTask({ id: 't-old-watched', title: 'Old watched' })
    const oldNew = makeTask({ id: 't-old-new', title: 'Old new' })
    const overviews = [
      makeOverview('p-dir', 'rt-new', [director], { takeover: true, attach: true }),
      makeOverview('p-old', 'rt-old', [oldWatched, oldNew], { takeover: false, attach: true }),
    ]

    const targets: DirectorMoveTarget[] = [
      { runtimeId: 'rt-old', profileId: 'p-old', threadId: 't-old-watched', title: 'Old watched' },
      { runtimeId: 'rt-old', profileId: 'p-old', threadId: 't-old-new', title: 'Old new' },
    ]
    const options = listActiveDirectors(overviews, undefined, targets)
    expect(options).toHaveLength(1)
    expect(options[0]?.takeoverSupported).toBe(false)
    expect(options[0]?.watchingSupported).toBe(true)

    const plan = planMobileDirectorMove(overviews, options[0]!, targets)
    expect(plan.claimNormal).toHaveLength(0)
    expect(plan.claimTransfers).toHaveLength(0)
    expect(plan.watchTargets).toHaveLength(2)

    const calls: Array<{ path: string; input: unknown }> = []
    const client: DirectorApiClient = {
      request: vi.fn<DirectorApiClient['request']>(async (path, input) => {
        calls.push({ path, input })
        return {
          ok: true,
          taskId: 'dir-1',
          revision: 'rev-2',
          captain: { enabled: true, revision: 'rev-2', updatedAt: NOW_ISO },
        } as never
      }),
    }

    const execution = await executeMobileDirectorMove({ client, director: options[0]!, plan })
    expect(execution.watchedCount).toBe(1)
    expect(execution.alreadyPresentCount).toBe(1)
    // Only t-old-new was attached.
    expect(calls).toHaveLength(1)
    expect((calls[0]?.input as { ref?: { threadId: string } } | undefined)?.ref?.threadId).toBe(
      't-old-new',
    )

    // Undo removes ONLY t-old-new and preserves the pre-existing watch on t-old-watched.
    calls.length = 0
    await execution.undo()
    expect(calls).toEqual([
      {
        path: DIRECTOR_ENDPOINTS.crew,
        input: {
          taskId: 'dir-1',
          action: 'remove',
          ref: { runtimeId: 'rt-old', threadId: 't-old-new' },
        },
      },
    ])
  })
})

describe('audit fixes: temporary draft detection, settings draft preservation, peers, and composer inputs (P1 #6, P2 #6, P2 #7)', () => {
  it('detects temporary Director drafts even when projected into snapshot.workspace.tasks', () => {
    expect(
      isTemporaryDirectorDraft(
        { isTemporaryTask: (id) => id === 'draft-1', localAttachmentDraft: () => undefined },
        'draft-1',
      ),
    ).toBe(true)
    expect(
      isTemporaryDirectorDraft(
        { isTemporaryTask: () => false, localAttachmentDraft: () => undefined },
        'draft-1',
      ),
    ).toBe(false)
    expect(isTemporaryDirectorDraft({}, 'hosted-1')).toBe(false)
  })

  it('defaults omitted v1 executionMode to hybrid, preserves dirty drafts across revisions, and freezes expectedRevision', () => {
    expect(resolveDirectorExecutionMode(undefined)).toBe('hybrid')
    expect(resolveDirectorExecutionMode({})).toBe('hybrid')
    expect(resolveDirectorExecutionMode({ executionMode: 'coordinator' })).toBe('coordinator')

    const savedV1 = { description: 'Initial', executionMode: resolveDirectorExecutionMode({}) }
    const clean = resolveDirectorSettingsDraft(savedV1, undefined, 'rev-1')
    expect(clean.dirty).toBe(false)
    expect(clean.expectedRevision).toBe('rev-1')

    // User starts editing description at rev-1.
    const dirtyDraft = updateDirectorSettingsDraft<typeof savedV1>(
      undefined,
      { description: 'Unsaved edit' },
      'rev-1',
    )
    // Background update moves saved record to rev-2.
    const afterBgUpdate = resolveDirectorSettingsDraft(
      { description: 'Remote edit', executionMode: 'hybrid' },
      dirtyDraft,
      'rev-2',
    )
    expect(afterBgUpdate.dirty).toBe(true)
    expect(afterBgUpdate.value.description).toBe('Unsaved edit')
    expect(afterBgUpdate.expectedRevision).toBe('rev-1')
    expect(afterBgUpdate.conflict).toBe(false)

    // Own accepted write from rev-1 -> rev-2 advances matching baseRevision cleanly.
    const followed = followOwnDirectorSettingsRevision(dirtyDraft, 'rev-1', 'rev-2')
    expect(followed?.baseRevision).toBe('rev-2')

    // Rejected save against rev-2 exposes conflict and allows explicit overwrite with rev-2.
    const rejected = markDirectorSettingsDraftRejected(dirtyDraft)
    const conflicted = resolveDirectorSettingsDraft(
      { description: 'Remote edit', executionMode: 'hybrid' },
      rejected,
      'rev-2',
    )
    expect(conflicted.conflict).toBe(true)
    expect(conflicted.expectedRevision).toBe('rev-2')
  })

  it('preserves non-durable peers when toggling peer grants', () => {
    const existing = [
      {
        runtimeId: 'rt-a',
        name: 'Office Mac',
        address: 'http://100.64.0.2:51464',
        durable: true,
        updatedAt: NOW_ISO,
      },
      {
        runtimeId: 'rt-b',
        name: 'Linux Box',
        address: 'http://100.64.0.3:51464',
        durable: false,
        updatedAt: NOW_ISO,
      },
    ]

    // Revoking rt-a leaves result.peers empty (server returns durable peers only),
    // but both rt-a and rt-b remain visible with durable: false.
    const afterRevoke = mergeDirectorPeerGrantResult(existing, {
      runtimeId: 'rt-a',
      durable: false,
      peers: [],
    })
    expect(afterRevoke).toEqual([
      { ...existing[0]!, durable: false },
      { ...existing[1]!, durable: false },
    ])

    // Enabling rt-b keeps rt-a visible with durable: false and updates rt-b to durable: true.
    const afterEnable = mergeDirectorPeerGrantResult(afterRevoke, {
      runtimeId: 'rt-b',
      durable: true,
      peers: [{ ...existing[1]!, durable: true }],
    })
    expect(afterEnable).toEqual([
      { ...existing[0]!, durable: false },
      { ...existing[1]!, durable: true },
    ])
  })

  it('keeps ComposerActivity expanded forms scoped to Director own inputs only', () => {
    const director = makeDirectorTask({ id: 'dir-1' })
    const child = makeTask({
      id: 'crew-1',
      delegation: { parentTaskId: 'dir-1' } as Task['delegation'],
    })
    const snapshot = { workspace: { tasks: [director, child] } } as Pick<
      RuntimeSnapshot,
      'workspace'
    >
    expect(isComposerActivityInputVisible(snapshot, director, { taskId: 'dir-1' }, 'dir-1')).toBe(
      true,
    )
    expect(
      isComposerActivityInputVisible(
        snapshot,
        director,
        { taskId: 'dir-1', routing: 'parent' },
        'dir-1',
      ),
    ).toBe(false)
    expect(isComposerActivityInputVisible(snapshot, director, { taskId: 'crew-1' }, 'dir-1')).toBe(
      false,
    )
  })
})
