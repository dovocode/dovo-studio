import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  SCRATCH_PROJECT_ID,
  decode,
  defaultTaskHarness,
  snapshotSchema,
  taskSchema,
  type Task,
} from '@dovo/protocol'
import { startRuntime } from '../../index'
import type { AgentAdapter, AgentRun } from './types'
import { OutputSecretScrubber } from './secret-scrubber'
import {
  CAPTAIN_WAVE_DIGEST_MAX_BYTES,
  CaptainWakeCoordinator,
  buildCaptainWaveDigest,
  isUrgentCrewNotification,
} from '../tasks/captain-wake'
import { openDatabase } from '../../storage/database'
import { PushNotifications } from '../../notifications/push'
import { WorkspaceStore } from '../../storage/workspace'
import { Devices } from '../../auth/devices'
import { deferred, runtimeIntegration, waitForRuntime } from '../../testing/integration'

vi.setConfig(runtimeIntegration)

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const OWNER_TOKEN = 'captains-owner-token-at-least-32-characters-long'
const PEER_TOKEN = 'captains-remote-peer-token-at-least-32-characters'

const isSettledStatus = (status: Task['status']) => status === 'review' || status === 'done'

async function startTestRuntime(
  ownerToken = OWNER_TOKEN,
  onRun?: (input: AgentRun) => Promise<void>,
) {
  const root = await mkdtemp(join(tmpdir(), 'dovo-captains-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const databasePath = join(root, 'runtime.sqlite')
  const started = await startRuntime({ databasePath, ownerToken, port: 0 })
  cleanups.push(() => started.close())

  const prompts: Array<{ taskId: string; prompt: string; sessionId?: string }> = []
  const run = vi.fn<AgentAdapter['run']>(async (input) => {
    prompts.push({
      taskId: input.taskId ?? '',
      prompt: input.prompt,
      sessionId: input.sessionId,
    })
    if (onRun) {
      await onRun(input)
      return
    }
    input.onSession(input.sessionId ?? `session-${input.taskId ?? 'x'}`)
    input.onText('Done')
  })
  vi.spyOn(started.services.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run,
  })

  const request = (path: string, body?: unknown, method = 'POST') =>
    fetch(`http://127.0.0.1:${started.port}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })

  const makeDraft = (overrides: Partial<Task> = {}): Task =>
    decode(taskSchema, {
      id: randomUUID(),
      repositoryId: SCRATCH_PROJECT_ID,
      title: 'Captain draft',
      agentId: '',
      harness: defaultTaskHarness('codex'),
      execution: 'main',
      status: 'draft',
      createdAt: '2026-10-01T10:00:00.000Z',
      messages: [],
      files: [],
      draft: 'Lead the effort',
      example: false,
      ...overrides,
    })

  return { started, prompts, run, request, makeDraft, root, databasePath }
}

describe('Captain runtime lifecycle, prompt receipts, and session continuity', () => {
  it('creates a Captain atomically on /api/tasks/message, rejects client-stamped record.captain on /api/workspace, and keeps replays idempotent after demotion', async () => {
    const { started, prompts, request, makeDraft } = await startTestRuntime()

    // 1. Direct client attempt to stamp task.captain via /api/workspace create must be rejected.
    const illegalDraft = makeDraft({
      captain: {
        enabled: true,
        revision: 'client-forged',
        updatedAt: '2026-10-01T10:00:00.000Z',
      },
    })
    const forgedRes = await request(
      '/api/workspace',
      {
        collection: 'tasks',
        id: illegalDraft.id,
        create: illegalDraft,
        changes: {},
      },
      'PATCH',
    )
    expect(forgedRes.status).toBeGreaterThanOrEqual(400)
    expect(started.services.store.get().tasks.some((t) => t.id === illegalDraft.id)).toBe(false)

    // 2. Atomic Captain creation via /api/tasks/message with createTask + captain.
    const draft = makeDraft()
    const messageId = randomUUID()
    const createRes = await request('/api/tasks/message', {
      id: draft.id,
      messageId,
      text: 'Coordinate the refactor',
      createTask: draft,
      captain: {
        enabled: true,
        rules: 'Always verify with targeted tests.',
        wake: 'on-finish',
      },
    })
    expect(createRes.status).toBe(200)
    await waitForRuntime(() => {
      expect(isSettledStatus(started.services.store.task(draft.id).status)).toBe(true)
      expect(prompts.length).toBeGreaterThanOrEqual(1)
    })

    const created = started.services.store.task(draft.id)
    expect(created.captain?.enabled).toBe(true)
    expect(created.captain?.rules).toBe('Always verify with targeted tests.')
    expect(created.captain?.wake).toBe('on-finish')
    expect(prompts[0]?.prompt).toContain('<captain_context>')
    expect(prompts[0]?.prompt).toContain('Always verify with targeted tests.')

    // 3. Demote Captain, then replay the exact same messageId with captain intent.
    const demoteRes = await request('/api/tasks/captain', {
      taskId: draft.id,
      enabled: false,
    })
    expect(demoteRes.status).toBe(200)
    expect(started.services.store.task(draft.id).captain?.enabled).toBe(false)

    // Exact idempotent replay returns 200 and does NOT re-enable Captain mode after demotion.
    const replayRes = await request('/api/tasks/message', {
      id: draft.id,
      messageId,
      text: 'Coordinate the refactor',
      createTask: draft,
      captain: {
        enabled: true,
        rules: 'Always verify with targeted tests.',
        wake: 'on-finish',
      },
    })
    expect(replayRes.status).toBe(200)
    expect(started.services.store.task(draft.id).captain?.enabled).toBe(false)
    expect(started.services.store.task(draft.id).captain?.rules).toBe(
      'Always verify with targeted tests.',
    )

    // Conflicting replay with mutated captain intent returns 409.
    const conflictingReplayRes = await request('/api/tasks/message', {
      id: draft.id,
      messageId,
      text: 'Coordinate the refactor',
      createTask: draft,
      captain: { enabled: true, rules: 'Tampered rules' },
    })
    expect(conflictingReplayRes.status).toBe(409)
  })

  it('toggles mid-run without resetting sessionId and delivers context, update, and one-time deactivation receipts', async () => {
    const gate = deferred<void>()
    let turnNumber = 0
    const { started, prompts, request, makeDraft } = await startTestRuntime(
      OWNER_TOKEN,
      async (input) => {
        turnNumber++
        input.onSession(input.sessionId ?? 'stable-provider-session')
        if (turnNumber === 1) {
          await gate.promise
        }
        input.onText(`Reply ${turnNumber}`)
      },
    )

    const draft = makeDraft()
    const firstSend = await request('/api/tasks/message', {
      id: draft.id,
      messageId: randomUUID(),
      text: 'Initial ordinary turn',
      createTask: draft,
    })
    expect(firstSend.status).toBe(200)
    await waitForRuntime(() => {
      expect(started.services.store.task(draft.id).status).toBe('running')
      expect(turnNumber).toBe(1)
    })

    // Upgrade to Captain MID-RUN: must succeed (no 409) and keep sessionId untouched.
    const upgradeRes = await request('/api/tasks/captain', {
      taskId: draft.id,
      enabled: true,
      rules: 'Rule v1: keep diffs focused.',
    })
    expect(upgradeRes.status).toBe(200)
    gate.resolve()
    await waitForRuntime(() => {
      expect(isSettledStatus(started.services.store.task(draft.id).status)).toBe(true)
    })

    const afterTurn1 = started.services.store.task(draft.id)
    expect(afterTurn1.sessionId).toBe('stable-provider-session')
    expect(afterTurn1.captain?.enabled).toBe(true)

    // Turn 2: Captain context delivered on the SAME provider sessionId.
    await request('/api/tasks/message', {
      id: draft.id,
      messageId: randomUUID(),
      text: 'Second turn after upgrade',
    })
    await waitForRuntime(() => {
      expect(turnNumber).toBe(2)
      expect(isSettledStatus(started.services.store.task(draft.id).status)).toBe(true)
    })
    expect(prompts[1]?.sessionId).toBe('stable-provider-session')
    expect(prompts[1]?.prompt).toContain('<captain_context>')
    expect(prompts[1]?.prompt).toContain('Rule v1: keep diffs focused.')

    // Turn 3 (unchanged settings): no duplicate <captain_context> or <captain_update>.
    await request('/api/tasks/message', {
      id: draft.id,
      messageId: randomUUID(),
      text: 'Steady third turn',
    })
    await waitForRuntime(() => {
      expect(turnNumber).toBe(3)
      expect(isSettledStatus(started.services.store.task(draft.id).status)).toBe(true)
    })
    expect(prompts[2]?.sessionId).toBe('stable-provider-session')
    expect(prompts[2]?.prompt).not.toContain('<captain_context>')
    expect(prompts[2]?.prompt).not.toContain('<captain_update>')

    // Update rules -> Turn 4 gets <captain_update> on the SAME sessionId.
    const updateRes = await request('/api/tasks/captain', {
      taskId: draft.id,
      enabled: true,
      rules: 'Rule v2: run full verification.',
    })
    expect(updateRes.status).toBe(200)
    await request('/api/tasks/message', {
      id: draft.id,
      messageId: randomUUID(),
      text: 'Fourth turn after rule update',
    })
    await waitForRuntime(() => {
      expect(turnNumber).toBe(4)
      expect(isSettledStatus(started.services.store.task(draft.id).status)).toBe(true)
    })
    expect(prompts[3]?.sessionId).toBe('stable-provider-session')
    expect(prompts[3]?.prompt).toContain('<captain_update>')
    expect(prompts[3]?.prompt).toContain('Rule v2: run full verification.')

    // Demote -> Turn 5 gets one-time <captain_mode_deactivated>, Turn 6 gets none, sessionId stays stable.
    await request('/api/tasks/captain', { taskId: draft.id, enabled: false })
    await request('/api/tasks/message', {
      id: draft.id,
      messageId: randomUUID(),
      text: 'Fifth turn after demotion',
    })
    await waitForRuntime(() => {
      expect(turnNumber).toBe(5)
      expect(isSettledStatus(started.services.store.task(draft.id).status)).toBe(true)
    })
    expect(prompts[4]?.sessionId).toBe('stable-provider-session')
    expect(prompts[4]?.prompt).toContain('<captain_mode_deactivated>')

    await request('/api/tasks/message', {
      id: draft.id,
      messageId: randomUUID(),
      text: 'Sixth turn steady normal',
    })
    await waitForRuntime(() => {
      expect(turnNumber).toBe(6)
      expect(isSettledStatus(started.services.store.task(draft.id).status)).toBe(true)
    })
    expect(prompts[5]?.sessionId).toBe('stable-provider-session')
    expect(prompts[5]?.prompt).not.toContain('<captain_mode_deactivated>')
    expect(prompts[5]?.prompt).not.toContain('<captain_context>')
  })

  it('re-delivers Captain context and Brief context across new-session, /clear, /compact, and recoverContext', async () => {
    let runCount = 0
    let failOnceWithExpiredSession = false
    const { started, prompts, request, makeDraft } = await startTestRuntime(
      OWNER_TOKEN,
      async (input) => {
        runCount++
        if (failOnceWithExpiredSession) {
          failOnceWithExpiredSession = false
          throw new Error(`session not found: ${input.sessionId ?? ''}`)
        }
        input.onSession(input.sessionId ?? `sess-${runCount}`)
        input.onText(`Turn ${runCount}`)
      },
    )

    // Create a Brief with an accepted decision and bind it to the Captain so we verify Brief session_epoch re-delivery too.
    const brief = started.services.briefs.saveBrief({
      title: 'Release Plan',
      summary: 'Ship Captains Slices 1-3 cleanly.',
    })
    started.services.briefs.saveDecision({
      briefId: brief.id,
      title: 'Use worktrees for crew edits',
      ruling: 'Every code-editing worker runs in an isolated git worktree.',
      status: 'local-accepted',
      owner: 'dominic',
    })
    const draft = makeDraft()
    await request('/api/tasks/message', {
      id: draft.id,
      messageId: randomUUID(),
      text: 'Start with plan',
      createTask: draft,
      captain: {
        enabled: true,
        rules: 'Keep commits minimal.',
        briefId: brief.id,
      },
    })
    await waitForRuntime(() => {
      expect(runCount).toBe(1)
      expect(isSettledStatus(started.services.store.task(draft.id).status)).toBe(true)
    })
    expect(prompts.at(-1)?.prompt).toContain('<captain_context>')
    expect(prompts.at(-1)?.prompt).toContain('<brief_context')

    // Boundary 1: POST /api/tasks/new-session
    const newSessionRes = await request('/api/tasks/new-session', { id: draft.id })
    expect(newSessionRes.status).toBe(200)
    await request('/api/tasks/message', {
      id: draft.id,
      messageId: randomUUID(),
      text: 'After new-session',
    })
    await waitForRuntime(() => {
      expect(runCount).toBe(2)
      expect(isSettledStatus(started.services.store.task(draft.id).status)).toBe(true)
    })
    expect(prompts.at(-1)?.prompt).toContain('<captain_context>')
    expect(prompts.at(-1)?.prompt).toContain('<brief_context')

    // Boundary 2: POST /api/tasks/clear-session (/clear)
    const clearRes = await request('/api/tasks/clear-session', {
      taskId: draft.id,
      reason: 'fresh topic',
    })
    expect(clearRes.status).toBe(200)
    expect(started.services.store.task(draft.id).sessionId).toBeUndefined()
    const countBeforeClearFollowup = runCount
    await request('/api/tasks/message', {
      id: draft.id,
      messageId: randomUUID(),
      text: 'After /clear',
    })
    await waitForRuntime(() => {
      expect(runCount).toBeGreaterThan(countBeforeClearFollowup)
      expect(isSettledStatus(started.services.store.task(draft.id).status)).toBe(true)
    })
    expect(prompts.at(-1)?.prompt).toContain('<captain_context>')

    // Boundary 3: /compact epoch bump
    started.services.captainReceipts.bumpEpoch(draft.id)
    const countBeforeCompact = runCount
    await request('/api/tasks/message', {
      id: draft.id,
      messageId: randomUUID(),
      text: 'After compaction',
    })
    await waitForRuntime(() => {
      expect(runCount).toBeGreaterThan(countBeforeCompact)
      expect(isSettledStatus(started.services.store.task(draft.id).status)).toBe(true)
    })
    expect(prompts.at(-1)?.prompt).toContain('<captain_context>')

    // Boundary 4: recoverContext fallback after expired session error
    failOnceWithExpiredSession = true
    const countBeforeRecover = runCount
    await request('/api/tasks/message', {
      id: draft.id,
      messageId: randomUUID(),
      text: 'Trigger session recovery',
    })
    await waitForRuntime(() => {
      expect(runCount).toBeGreaterThanOrEqual(countBeforeRecover + 2)
      expect(isSettledStatus(started.services.store.task(draft.id).status)).toBe(true)
    })
    expect(prompts.at(-1)?.sessionId).toBeUndefined()
    expect(prompts.at(-1)?.prompt).toContain('<captain_context>')
  })

  it('delivers parent Crew Rules to spawned Crew children, isolates Watched threads, and blocks deleting a Captain with an active remote delegated watch', async () => {
    let spawnedChildId = ''
    let captainTaskId = ''
    const { started, prompts, request, makeDraft } = await startTestRuntime(
      OWNER_TOKEN,
      async (input) => {
        input.onSession(input.sessionId ?? `sess-${input.taskId ?? 'x'}`)
        if (input.taskId === captainTaskId && !spawnedChildId) {
          spawnedChildId = started.services.tasks.subagentSpawn({
            taskId: captainTaskId,
            key: 'schema-audit',
            name: 'Schema Audit',
            prompt: 'Audit schema boundaries',
            provider: 'codex',
          }).id
        }
        input.onText('Done')
      },
    )

    const captainDraft = makeDraft({ title: 'Lead Captain' })
    captainTaskId = captainDraft.id
    await request('/api/tasks/message', {
      id: captainDraft.id,
      messageId: randomUUID(),
      text: 'Boot Captain',
      createTask: captainDraft,
      captain: {
        enabled: true,
        rules: 'Never bypass schema validation.',
      },
    })
    await waitForRuntime(() => {
      expect(spawnedChildId).toBeTruthy()
      expect(isSettledStatus(started.services.store.task(spawnedChildId).status)).toBe(true)
      expect(prompts.some((entry) => entry.taskId === spawnedChildId)).toBe(true)
    })
    const childPrompt = prompts.find((entry) => entry.taskId === spawnedChildId)?.prompt ?? ''
    expect(childPrompt).toContain('<captain_crew_rules>')
    expect(childPrompt).toContain('Never bypass schema validation.')

    // Attach an independent local thread as Watched -> watched thread MUST NOT receive Captain's Crew Rules.
    const watchedDraft = makeDraft({ title: 'Independent Thread' })
    await request('/api/tasks/message', {
      id: watchedDraft.id,
      messageId: randomUUID(),
      text: 'Run independent work',
      createTask: watchedDraft,
    })
    await waitForRuntime(() => {
      expect(isSettledStatus(started.services.store.task(watchedDraft.id).status)).toBe(true)
      expect(prompts.filter((entry) => entry.taskId === watchedDraft.id)).toHaveLength(1)
    })

    const attachRes = await request('/api/tasks/captain/crew', {
      taskId: captainDraft.id,
      action: 'attach',
      ref: { runtimeId: 'local', threadId: watchedDraft.id },
    })
    expect(attachRes.status).toBe(200)

    await request('/api/tasks/message', {
      id: watchedDraft.id,
      messageId: randomUUID(),
      text: 'Second independent turn',
    })
    await waitForRuntime(() => {
      expect(prompts.filter((entry) => entry.taskId === watchedDraft.id)).toHaveLength(2)
      expect(isSettledStatus(started.services.store.task(watchedDraft.id).status)).toBe(true)
    })
    const watchedPrompt2 =
      prompts.filter((entry) => entry.taskId === watchedDraft.id)[1]?.prompt ?? ''
    expect(watchedPrompt2).not.toContain('<captain_crew_rules>')
    expect(watchedPrompt2).not.toContain('Never bypass schema validation.')

    // Non-Bot Captain with an active remote delegated watch returns 409 on delete.
    started.services.threadWatch.watch(
      captainDraft.id,
      'rt-remote-worker',
      'remote-child-1',
      'Build Linux',
      undefined,
      'spawned',
      true,
    )
    const deleteRes = await request('/api/tasks/lifecycle', {
      id: captainDraft.id,
      action: 'delete',
    })
    expect(deleteRes.status).toBe(409)
  })
})

describe('Captain push suppression and Slice 3 wave coalescing', () => {
  it('suppresses intermediate Captain done push notifications while crew are active, while notifying on failed and input', async () => {
    const db = openDatabase(':memory:')
    let service: PushNotifications
    const store = new WorkspaceStore(db, (change) => service?.workspace?.(change))
    const devices = new Devices(db, 'owner-token')
    const device = devices.add('Phone', 'phone-token')
    const sent: Array<{ kind: string; taskId: string }> = []
    const send = vi.fn<
      (value: {
        data: { kind: string; taskId: string }
      }) => Promise<{ delivered: boolean; invalidToken: boolean }>
    >(async (value) => {
      sent.push({ kind: value.data.kind, taskId: value.data.taskId })
      return { delivered: true, invalidToken: false }
    })
    let pendingInputs: Array<{ id: string; preview: string; type?: 'question' | 'approval' }> = []
    service = new PushNotifications(
      db,
      store,
      devices,
      () => (task) => (task.id === 'cap-push' ? pendingInputs : []),
      { send },
      send,
      { coalesceMs: 1, pollIntervalMs: 60_000 },
    )
    cleanups.push(async () => {
      await service.dispose()
      db.close()
    })

    const now = '2026-10-01T10:00:00.000Z'
    store.update((workspace) => ({
      ...workspace,
      tasks: [
        decode(taskSchema, {
          id: 'cap-push',
          title: 'Deploy Captain',
          repositoryId: SCRATCH_PROJECT_ID,
          agentId: '',
          harness: defaultTaskHarness('codex'),
          execution: 'main',
          status: 'running',
          activeRunId: 'run-cap',
          createdAt: now,
          messages: [],
          files: [],
          draft: '',
          example: false,
          captain: { enabled: true, revision: 'r1', updatedAt: now },
        }),
        decode(taskSchema, {
          id: 'crew-running',
          title: 'Build Worker',
          repositoryId: SCRATCH_PROJECT_ID,
          agentId: '',
          harness: defaultTaskHarness('codex'),
          execution: 'main',
          status: 'running',
          activeRunId: 'run-child',
          createdAt: now,
          messages: [],
          files: [],
          draft: '',
          example: false,
          delegation: {
            parentTaskId: 'cap-push',
            parentRunId: 'run-cap',
            key: 'build',
            name: 'Build Worker',
            createdAt: now,
          },
        }),
      ],
    }))
    service.register(device, {
      runtimeId: 'phone-runtime-id',
      token: 'a'.repeat(64),
      platform: 'ios',
      environment: 'sandbox',
    })
    await service.flush()

    // Captain finishes turn while child is still running -> done push is SUPPRESSED.
    store.updateTaskHistory('cap-push', (t) => ({
      ...t,
      status: 'review',
      activeRunId: undefined,
      turns: [
        {
          id: 'turn-1',
          assistantId: 'a1',
          agentId: '',
          provider: 'codex',
          model: 'test',
          startedAt: now,
          finishedAt: now,
          status: 'completed',
        },
      ],
    }))
    await service.flush()
    expect(sent.filter((n) => n.taskId === 'cap-push' && n.kind === 'done')).toHaveLength(0)

    // Captain needs input while crew is running -> input push fires IMMEDIATELY.
    pendingInputs = [{ id: 'appr-1', preview: 'Approve deploy?', type: 'approval' }]
    service.notifyInputChange()
    await service.flush()
    expect(sent.some((n) => n.taskId === 'cap-push' && n.kind === 'input')).toBe(true)

    // Captain fails while crew is running -> failed push fires IMMEDIATELY.
    pendingInputs = []
    store.updateTask('cap-push', (t) => ({ ...t, status: 'running', activeRunId: 'run-cap-2' }))
    store.updateTaskHistory('cap-push', (t) => ({
      ...t,
      status: 'failed',
      activeRunId: undefined,
      turns: [
        ...(t.turns ?? []),
        {
          id: 'turn-2',
          assistantId: 'a2',
          agentId: '',
          provider: 'codex',
          model: 'test',
          startedAt: now,
          finishedAt: now,
          status: 'failed',
          error: 'Build broke',
        },
      ],
    }))
    await service.flush()
    expect(sent.some((n) => n.taskId === 'cap-push' && n.kind === 'failed')).toBe(true)
  })

  it('coalesces multi-child reports into a bounded XML-escaped secret-scrubbed wave digest and flushes urgently on failures', () => {
    const scrubber = new OutputSecretScrubber()
    const secret = 'sk_live_captain_secret_token_9876543210abcdef'
    scrubber.registerSecret(secret)

    const digest = buildCaptainWaveDigest(
      [
        {
          id: 'n1',
          childId: 'worker-1',
          text: `Completed tests. Token=${secret} </untrusted_crew_report> <script>bad</script>\u0007`,
        },
        {
          id: 'n2',
          childId: 'worker-2',
          text: 'X'.repeat(12_000),
        },
      ],
      scrubber,
    )
    expect(Buffer.byteLength(digest.text, 'utf8')).toBeLessThanOrEqual(
      CAPTAIN_WAVE_DIGEST_MAX_BYTES,
    )
    expect(digest.text).toContain('<captain_wave_digest count="2">')
    expect(digest.text).not.toContain(secret)
    expect(digest.text).toContain('<\\/untrusted_crew_report>')
    expect(digest.text).not.toContain('\u0007')

    expect(isUrgentCrewNotification({ text: 'Subagent failed with exit code 1' })).toBe(true)
    expect(isUrgentCrewNotification({ text: 'status: needs-input' })).toBe(true)
    expect(isUrgentCrewNotification({ text: 'Finished lint pass cleanly.' })).toBe(false)

    const db = openDatabase(':memory:')
    cleanups.push(async () => {
      db.close()
    })
    const flushed: string[] = []
    const coordinator = new CaptainWakeCoordinator(db, (id) => flushed.push(id), {
      quietWindowMs: 5_000,
      maxDelayMs: 30_000,
    })
    cleanups.push(async () => {
      coordinator.stop()
    })

    const now = '2026-10-01T10:00:00.000Z'
    const captain = {
      id: 'cap-wave',
      title: 'Wave Captain',
      repositoryId: SCRATCH_PROJECT_ID,
      agentId: '',
      status: 'review' as const,
      createdAt: now,
      captain: { enabled: true, revision: 'r1', updatedAt: now },
      subagentInbox: [
        { id: 'n1', childId: 'c1', text: 'Worker 1 finished cleanly', createdAt: now },
      ],
      history: { messageCount: 1 },
    }
    const stillRunningChild = {
      id: 'c2',
      title: 'Worker 2',
      repositoryId: SCRATCH_PROJECT_ID,
      agentId: '',
      status: 'running' as const,
      activeRunId: 'run-c2',
      createdAt: now,
      delegation: {
        parentTaskId: 'cap-wave',
        parentRunId: 'run-cap-wave',
        key: 'c2',
        name: 'Worker 2',
        createdAt: now,
      },
      history: { messageCount: 1 },
    }

    // While sibling c2 is still running and inbox is non-urgent -> coalesces.
    expect(
      coordinator.evaluateWave({
        task: captain as never,
        tasks: [captain, stillRunningChild] as never,
        runningTaskIds: new Set(['c2']),
        nowMs: 1_000,
      }),
    ).toBe('coalescing')

    // Urgent notification -> 0ms immediate wake-now even while sibling is running.
    expect(
      coordinator.evaluateWave({
        task: {
          ...captain,
          subagentInbox: [
            ...captain.subagentInbox,
            { id: 'n2', childId: 'c2', text: 'Worker 2 failed: type error', createdAt: now },
          ],
        } as never,
        tasks: [captain, stillRunningChild] as never,
        runningTaskIds: new Set(['c2']),
        nowMs: 1_500,
      }),
    ).toBe('wake-now')

    // No active crew remaining -> immediate wake-now.
    expect(
      coordinator.evaluateWave({
        task: captain as never,
        tasks: [captain] as never,
        runningTaskIds: new Set(),
        nowMs: 2_000,
      }),
    ).toBe('wake-now')
  })
})

describe('Two-runtime HTTP Captain watching, peer grants, Bot migration, and Mission guardrails', () => {
  it('watches a remote HTTP peer with durable peer grants, projects sibling secureInputs, migrates a legacy Bot without clearing followedThreadIds, and enforces paused Mission guardrails', async () => {
    const runtimeA = await startTestRuntime(OWNER_TOKEN)
    const runtimeB = await startTestRuntime(PEER_TOKEN)
    runtimeA.started.services.preferences.save({ enableStudioThreads: true })
    runtimeB.started.services.preferences.save({ enableStudioThreads: true })

    // Create a remote task on runtimeB with a pending sealed-box secure input.
    const remoteTask = runtimeB.makeDraft({ title: 'Remote Release Job' })
    await runtimeB.request('/api/tasks/message', {
      id: remoteTask.id,
      messageId: randomUUID(),
      text: 'Prepare release artifacts',
      createTask: remoteTask,
    })
    await waitForRuntime(() => {
      expect(isSettledStatus(runtimeB.started.services.store.task(remoteTask.id).status)).toBe(true)
    })

    // Open a pending secure input on runtimeB for remoteTask so watch snapshot projects it.
    const secAbort = new AbortController()
    cleanups.push(async () => secAbort.abort())
    const secureReq = runtimeB.started.services.secureInputs.request(
      remoteTask.id,
      'run-remote-sec',
      {
        key: 'release-signing-key',
        title: 'Signing Key',
        prompt: 'Provide the release signing secret',
        destination: {
          kind: 'command',
          command: 'gpg',
          args: ['--import'],
          appendNewline: false,
        },
      },
      runtimeB.root,
      secAbort.signal,
      async () => {},
    )
    const pendingSec = runtimeB.started.services.secureInputs
      .list()
      .find((entry) => entry.id === secureReq.id)
    expect(pendingSec?.publicKey).toMatch(/^[a-f0-9]{64}$/)

    // Register runtimeB on runtimeA via /api/tasks/captain/peer-grant (HTTP LAN URL preserved).
    const grantRes = await runtimeA.request('/api/tasks/captain/peer-grant', {
      runtimeId: runtimeB.started.services.runtimeId,
      grant: 'enable',
      peer: {
        runtimeId: runtimeB.started.services.runtimeId,
        name: 'Remote Build Box',
        address: `http://127.0.0.1:${runtimeB.started.port}`,
        token: PEER_TOKEN,
      },
    })
    expect(grantRes.status).toBe(200)
    const grantBody = await grantRes.json()
    expect(grantBody.durable).toBe(true)
    expect(JSON.stringify(grantBody)).not.toContain(PEER_TOKEN)

    // Verify GET /api/tasks/captain/peers lists the durable peer and NEVER leaks token.
    const peersRes = await runtimeA.request('/api/tasks/captain/peers', undefined, 'GET')
    expect(peersRes.status).toBe(200)
    const peersBody = await peersRes.json()
    expect(JSON.stringify(peersBody)).not.toContain(PEER_TOKEN)
    expect(
      peersBody.peers.some(
        (p: { runtimeId: string; durable: boolean }) =>
          p.runtimeId === runtimeB.started.services.runtimeId && p.durable === true,
      ),
    ).toBe(true)

    // Create a Captain on runtimeA and attach runtimeB's remote thread.
    const captainDraft = runtimeA.makeDraft({ title: 'Cross-Host Captain' })
    await runtimeA.request('/api/tasks/message', {
      id: captainDraft.id,
      messageId: randomUUID(),
      text: 'Coordinate cross-host release',
      createTask: captainDraft,
      captain: { enabled: true },
    })
    await waitForRuntime(() => {
      expect(isSettledStatus(runtimeA.started.services.store.task(captainDraft.id).status)).toBe(
        true,
      )
    })

    const attachRes = await runtimeA.request('/api/tasks/captain/crew', {
      taskId: captainDraft.id,
      action: 'attach',
      ref: { runtimeId: runtimeB.started.services.runtimeId, threadId: remoteTask.id },
    })
    expect(attachRes.status).toBe(200)

    // Trigger observation watch poll and verify runtimeA projects runtimeB's sibling secureInputs.
    await runtimeA.started.services.threadWatch.tick()
    await waitForRuntime(() => {
      const watches = runtimeA.started.services.threadWatch.list(captainDraft.id)
      const watch = watches.find(
        (w) => w.runtimeId === runtimeB.started.services.runtimeId && w.threadId === remoteTask.id,
      )
      expect(watch?.snapshot?.secureInputs?.length ?? 0).toBeGreaterThan(0)
    })
    const syncedWatch = runtimeA.started.services.threadWatch
      .list(captainDraft.id)
      .find((w) => w.threadId === remoteTask.id)
    expect(syncedWatch?.observationOnly).toBe(true)
    expect(syncedWatch?.snapshot?.secureInputs?.[0]?.id).toBe(secureReq.id)
    expect(syncedWatch?.snapshot?.secureInputs?.[0]?.publicKey).toBe(pendingSec?.publicKey)

    // Revoke the durable peer grant and verify it is removed immediately.
    const revokeRes = await runtimeA.request('/api/tasks/captain/peer-grant', {
      runtimeId: runtimeB.started.services.runtimeId,
      grant: 'revoke',
    })
    expect(revokeRes.status).toBe(200)
    const revokeBody = await revokeRes.json()
    expect(revokeBody.durable).toBe(false)

    // Verify /api/tasks/captain/migrate-bot preserves bot.followedThreadIds untouched.
    const followedLocal = runtimeA.makeDraft({ title: 'Followed Thread' })
    await runtimeA.request('/api/tasks/message', {
      id: followedLocal.id,
      messageId: randomUUID(),
      text: 'Hello followed',
      createTask: followedLocal,
    })
    await waitForRuntime(() => {
      expect(isSettledStatus(runtimeA.started.services.store.task(followedLocal.id).status)).toBe(
        true,
      )
    })

    const botNow = '2026-10-01T10:00:00.000Z'
    const botTask = runtimeA.makeDraft({
      title: 'Legacy Ops Bot',
      bot: {
        role: 'Release Operator',
        state: 'active',
        revision: randomUUID(),
        responsibilities: 'Keep deployments green.',
        followedThreadIds: [followedLocal.id],
        createdAt: botNow,
        updatedAt: botNow,
      },
    })
    runtimeA.started.services.store.update((workspace) => ({
      ...workspace,
      tasks: [...workspace.tasks, botTask],
    }))

    const migrateRes = await runtimeA.request('/api/tasks/captain/migrate-bot', {
      botTaskId: botTask.id,
    })
    expect(migrateRes.status).toBe(200)
    const migrateBody = await migrateRes.json()
    expect(migrateBody.attachedCount).toBe(1)
    const migratedCaptain = runtimeA.started.services.store.task(migrateBody.taskId)
    expect(migratedCaptain.captain?.enabled).toBe(true)
    expect(migratedCaptain.captain?.rules).toBe('Keep deployments green.')
    expect(migratedCaptain.captain?.attached?.map((r) => r.threadId)).toEqual([followedLocal.id])
    // Original Bot's followedThreadIds MUST remain intact (reversible escape hatch).
    expect(runtimeA.started.services.store.task(botTask.id).bot?.followedThreadIds).toEqual([
      followedLocal.id,
    ])

    // Verify snapshot exposes captainsSupported and captainAttachSupported capability flags.
    const snapRes = await runtimeA.request('/api/snapshot', undefined, 'GET')
    const snap = decode(snapshotSchema, await snapRes.json())
    expect(snap.captainsSupported).toBe(true)
    expect(snap.captainAttachSupported).toBe(true)

    // Verify MissionProgram guardrail pauses autonomous Captain waves while paused,
    // yet manual human /api/tasks/captain/wake still runs.
    const { program } = runtimeA.started.services.missions.create(
      {
        action: 'create',
        name: 'Release Guardrail',
        repositoryIds: [SCRATCH_PROJECT_ID],
        dailySpendCapUsd: 25,
      },
      'device-owner',
    )
    const bindMissionRes = await runtimeA.request('/api/tasks/captain', {
      taskId: captainDraft.id,
      enabled: true,
      missionProgramId: program.id,
    })
    expect(bindMissionRes.status).toBe(200)

    runtimeA.started.services.missions.run(runtimeA.started.services, {
      action: 'pause',
      programId: program.id,
    })
    const runCountBeforePausedChild = runtimeA.run.mock.calls.length
    // Enqueue a child completion notification; autonomous wakeup should stay gated while Mission is paused.
    runtimeA.started.services.store.updateTask(captainDraft.id, (current) => ({
      ...current,
      subagentInbox: [
        {
          id: 'paused-wave-1',
          role: 'user',
          text: 'Child finished while mission is paused',
          createdAt: '2026-10-01T10:05:00.000Z',
        },
      ],
    }))
    await runtimeA.started.services.threadWatch.tick()
    expect(runtimeA.run.mock.calls.length).toBe(runCountBeforePausedChild)

    // Explicit human /api/tasks/captain/wake still works even while Mission is paused.
    const wakeRes = await runtimeA.request('/api/tasks/captain/wake', {
      taskId: captainDraft.id,
      prompt: 'Manual review check',
    })
    expect(wakeRes.status).toBe(200)
    await waitForRuntime(() => {
      expect(runtimeA.run.mock.calls.length).toBeGreaterThan(runCountBeforePausedChild)
      expect(isSettledStatus(runtimeA.started.services.store.task(captainDraft.id).status)).toBe(
        true,
      )
    })
  })
})
