import { afterEach, expect, it, vi } from 'vite-plus/test'
import { runClientEffect } from '@dovo/client-runtime'
import { draftSyncState, latestCompletedTaskTurn, projectUserThread } from '@dovo/protocol'
import { startRuntime } from '../../index'
import { fixture } from '../../testing/fixture'
import { runtimeIntegration, waitForRuntime } from '../../testing/integration'
import { SessionForkUnsupportedError, type AgentAdapter, type AgentRun } from '../execution/types'
import { promoteSubthreadsToNormal } from './thread-grouping'

vi.setConfig(runtimeIntegration)

function barrier() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const OWNER_TOKEN = 'a'.repeat(64)

async function setupWithHttp() {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: OWNER_TOKEN,
    port: 0,
  })
  cleanups.push(() => runtime.close())
  runtime.services.store.update(() => f.workspace)
  const post = async (path: string, body: unknown) => {
    const response = await fetch(`http://127.0.0.1:${runtime.port}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${OWNER_TOKEN}`,
      },
      body: JSON.stringify(body),
    })
    const json = await response.json().catch(() => ({}))
    return { status: response.status, body: json as Record<string, unknown> }
  }
  return { s: runtime.services, post, baseUrl: `http://127.0.0.1:${runtime.port}` }
}

async function setup() {
  return (await setupWithHttp()).s
}

it('keeps spawn filler and intermediate subagent wakeups in the Agent lane and publishes only the settled final reply to User', async () => {
  const s = await setup()
  const releaseChild1 = barrier()
  const releaseChild2 = barrier()
  let parentTurn = 0

  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run: AgentRun) => {
      if (run.agent.provider === 'claude') {
        if (run.prompt.includes('Audit schema')) {
          await releaseChild1.promise
          run.onText('Schema audit complete.')
          return
        }
        await releaseChild2.promise
        run.onText('UI audit complete.')
        return
      }
      parentTurn += 1
      run.onSession('parent-session-1')
      if (parentTurn === 1) {
        s.tasks.subagentSpawn({
          taskId: run.taskId!,
          key: 'schema',
          name: 'Schema audit',
          prompt: 'Audit schema',
          provider: 'claude',
        })
        s.tasks.subagentSpawn({
          taskId: run.taskId!,
          key: 'ui',
          name: 'UI audit',
          prompt: 'Audit UI',
          provider: 'claude',
        })
        run.onText('Spawning 2 subagents to audit schema and UI.')
        return
      }
      if (parentTurn === 2) {
        run.onText('Received schema audit, still waiting on UI audit.')
        return
      }
      run.onText('Both audits are complete. Here is the clean final plan.')
    },
  })

  const parent = s.tasks.create({
    title: 'Dual-lane parent',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Audit schema and UI',
  })

  try {
    await (
      await s.tasks.start(parent.id)
    ).done
    // Turn 1 left 2 children working -> spawn filler marked audience='agent'
    let full = s.store.task(parent.id)
    let userView = projectUserThread(full)
    expect(userView.task.messages.map((m) => m.role)).toEqual(['user'])
    expect(userView.hiddenAssistantCount).toBe(1)

    // Finish child 1 while child 2 is still running -> intermediate wakeup stays in Agent lane
    releaseChild1.resolve()
    await waitForRuntime(() => expect(parentTurn).toBe(2))
    await waitForRuntime(() => expect(s.store.taskSummary(parent.id).status).toBe('review'))
    full = s.store.task(parent.id)
    userView = projectUserThread(full)
    expect(userView.task.messages.map((m) => m.role)).toEqual(['user'])
    expect(userView.hiddenAssistantCount).toBe(2)

    // Finish child 2 -> family settles -> final answer lands in User lane
    releaseChild2.resolve()
    await waitForRuntime(() => expect(parentTurn).toBe(3))
    await waitForRuntime(() => expect(s.store.taskSummary(parent.id).status).toBe('review'))
    full = s.store.task(parent.id)
    userView = projectUserThread(full)
    expect(userView.task.messages.map((m) => m.text)).toEqual([
      'Audit schema and UI',
      'Both audits are complete. Here is the clean final plan.',
    ])
    const events = s.agentThread.page(parent.id)
    expect(events.total).toBeGreaterThanOrEqual(4)
    expect(events.events.some((e) => e.kind === 'child-result')).toBe(true)
    expect(events.events.some((e) => e.kind === 'assistant-message')).toBe(true)
  } finally {
    releaseChild1.resolve()
    releaseChild2.resolve()
  }
})

it('answers mid-turn via an ephemeral read-only prefix fork and folds the delta onto the next Agent turn', async () => {
  const s = await setup()
  const parentStarted = barrier()
  const releaseParent = barrier()
  const capturedPrompts: string[] = []
  let forkCall: AgentRun | undefined
  let turnNumber = 0

  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run: AgentRun) => {
      if (run.forkSession) {
        forkCall = run
        run.onSession('forked-session-ephemeral')
        run.onText('We chose SQLite for transactional queue durability.')
        return
      }
      turnNumber += 1
      capturedPrompts.push(run.prompt)
      run.onSession('parent-session-warm')
      if (turnNumber === 1) {
        run.onText('Initial implementation complete.')
        return
      }
      if (turnNumber === 2) {
        parentStarted.resolve()
        await releaseParent.promise
        run.onText('Phase 1 finished.')
        return
      }
      run.onText('Phase 2 finished using SQLite context.')
    },
  })

  const task = s.tasks.create({
    title: 'Mid-turn fork task',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Start project',
  })

  try {
    // Establish warm parent session on turn 1
    await (
      await s.tasks.start(task.id)
    ).done
    expect(s.store.taskSummary(task.id).sessionId).toBe('parent-session-warm')

    // Start turn 2 and hold it in-flight
    await s.tasks.send(task.id, 'u-turn-2', 'Build Phase 1')
    await parentStarted.promise

    // Ask a question in User while turn 2 is mid-stream -> ephemeral read-only prefix fork
    const answer = await s.tasks.midTurnAnswer(task.id, 'u-mid-1', 'Why SQLite instead of MMKV?')
    expect(answer.mode).toBe('forked')
    expect(answer.forkSessionId).toBe('forked-session-ephemeral')
    expect(forkCall?.sessionId).toBe('parent-session-warm')
    expect(forkCall?.forkSession).toBe(true)
    expect(forkCall?.ephemeral).toBe(true)
    expect(forkCall?.disableSubagents).toBe(true)
    expect(forkCall?.agent.permission).toBe('read-only')

    // Release turn 2 and verify mid-turn Q&A folds into turn 3's prompt tail
    releaseParent.resolve()
    await waitForRuntime(() => expect(s.store.taskSummary(task.id).status).not.toBe('running'))
    await s.tasks.send(task.id, 'u-turn-3', 'Now build Phase 2')
    await waitForRuntime(() => expect(capturedPrompts).toHaveLength(3))
    await waitForRuntime(() => expect(s.store.taskSummary(task.id).status).not.toBe('running'))

    expect(capturedPrompts[2]).toContain('Why SQLite instead of MMKV?')
    expect(capturedPrompts[2]).toContain('We chose SQLite for transactional queue durability.')
    await waitForRuntime(() =>
      expect(s.store.taskSummary(task.id).pendingMidTurnContext ?? []).toEqual([]),
    )
  } finally {
    releaseParent.resolve()
  }
})

it('falls back cleanly to normal queueing when the provider does not support native session fork', async () => {
  const s = await setup()
  const parentStarted = barrier()
  const releaseParent = barrier()
  let turnNumber = 0

  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run: AgentRun) => {
      if (run.forkSession) {
        throw new SessionForkUnsupportedError('No session/fork on older harness')
      }
      turnNumber += 1
      run.onSession('legacy-session')
      if (turnNumber === 1) {
        run.onText('Ready')
        return
      }
      if (turnNumber === 2) {
        parentStarted.resolve()
        await releaseParent.promise
        run.onText('Turn 2 done')
        return
      }
      run.onText('Fallback queued turn done')
    },
  })

  const task = s.tasks.create({
    title: 'Fallback task',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Init',
  })

  try {
    await (
      await s.tasks.start(task.id)
    ).done
    await s.tasks.send(task.id, 'u-2', 'Run long step')
    await parentStarted.promise

    const result = await s.tasks.midTurnAnswer(task.id, 'u-fallback', 'Follow-up note')
    expect(result.mode).toBe('queued')

    releaseParent.resolve()
    await waitForRuntime(() => expect(turnNumber).toBe(3))
    await waitForRuntime(() => expect(s.store.taskSummary(task.id).status).not.toBe('running'))
  } finally {
    releaseParent.resolve()
  }
})

it('injects live in-flight context into mid-turn forks and automatically hands off directives without duplicating User bubbles', async () => {
  const s = await setup()
  const parentStarted = barrier()
  const releaseParent = barrier()
  const prompts: string[] = []
  let forkPrompt = ''
  let turnNumber = 0

  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run: AgentRun) => {
      if (run.forkSession) {
        forkPrompt = run.prompt
        run.onSession('fork-handoff-session')
        run.onText(
          'Got it — updating the inline error to show the expiry date.\n[[HANDOFF_TO_AGENT: Include the coupon expiry date in the EXPIRED inline error]]',
        )
        return
      }
      turnNumber += 1
      prompts.push(run.prompt)
      run.onSession('warm-parent-session')
      if (turnNumber === 1) {
        run.onText('Initialized workspace.')
        return
      }
      if (turnNumber === 2) {
        run.onText('Currently refactoring CouponRow.tsx to a single row...')
        parentStarted.resolve()
        await releaseParent.promise
        run.onText('Finished base layout.')
        return
      }
      run.onText('Done — added expiry date to EXPIRED inline errors.')
    },
  })

  const task = s.tasks.create({
    title: 'Smart handoff task',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Init',
  })

  try {
    await (
      await s.tasks.start(task.id)
    ).done
    await s.tasks.send(task.id, 'u-2', 'Refactor coupon row')
    await parentStarted.promise

    const answer = await s.tasks.midTurnAnswer(
      task.id,
      'u-mid-steer',
      'Also show the expiry date when a coupon is expired',
    )
    expect(answer.mode).toBe('steered')
    expect(answer.steered).toBe(true)

    // Fork saw live partial output from the running Agent turn
    expect(forkPrompt).toContain('Currently refactoring CouponRow.tsx to a single row...')

    // Handoff tag is stripped from User-visible reply and marked forkedSteered
    const midReply = s.store.task(task.id).messages.find((m) => m.id === answer.assistantMessageId)
    expect(midReply?.text).toBe('Got it — updating the inline error to show the expiry date.')
    expect(midReply?.forkedSteered).toBe(true)

    // Release turn 2: Agent automatically runs the queued handoff directive as turn 3
    releaseParent.resolve()
    await waitForRuntime(() => expect(turnNumber).toBe(3))
    await waitForRuntime(() => expect(s.store.taskSummary(task.id).status).not.toBe('running'))

    expect(prompts[2]).toContain('Include the coupon expiry date in the EXPIRED inline error')

    // User view has NO duplicate handoff user prompt, only the user's original mid-turn message + replies
    const projected = projectUserThread(s.store.task(task.id))
    const userTexts = projected.task.messages.filter((m) => m.role === 'user').map((m) => m.text)
    expect(userTexts).toContain('Also show the expiry date when a coupon is expired')
    expect(userTexts.some((t) => t.includes('User mid-turn course-correction'))).toBe(false)
    expect(projected.task.messages.map((m) => m.text)).toContain(
      'Done — added expiry date to EXPIRED inline errors.',
    )

    // Durable Agent log recorded the steered directive
    const events = s.agentThread.page(task.id).events
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: 'mid-turn-fork',
        steered: true,
        directive: 'Include the coupon expiry date in the EXPIRED inline error',
      }),
    )
  } finally {
    releaseParent.resolve()
  }
})

it('falls back to normal queueing instead of emitting a placeholder reply when a mid-turn fork returns empty output', async () => {
  const s = await setup()
  const parentStarted = barrier()
  const releaseParent = barrier()
  const prompts: string[] = []
  let turnNumber = 0

  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run: AgentRun) => {
      if (run.forkSession) {
        // Simulate a read-only fork that emits no text (e.g., tool denial or empty provider output).
        run.onSession('empty-fork-session')
        return
      }
      turnNumber += 1
      prompts.push(run.prompt)
      run.onSession('warm-session-empty-fork')
      if (turnNumber === 1) {
        run.onText('Initialized.')
        return
      }
      if (turnNumber === 2) {
        parentStarted.resolve()
        await releaseParent.promise
        run.onText('Turn 2 complete.')
        return
      }
      run.onText('Handled queued request cleanly.')
    },
  })

  const task = s.tasks.create({
    title: 'Empty fork fallback task',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Init',
  })

  try {
    await (
      await s.tasks.start(task.id)
    ).done
    await s.tasks.send(task.id, 'u-2', 'Run long step')
    await parentStarted.promise

    const result = await s.tasks.midTurnAnswer(
      task.id,
      'u-empty-fork',
      'Investigate why tools are missing',
    )
    expect(result.mode).toBe('queued')
    expect(result.assistantMessageId).toBeUndefined()

    const messagesBeforeRelease = s.store.task(task.id).messages
    expect(
      messagesBeforeRelease.some((m) => m.text.includes('Noted — the active Agent turn')),
    ).toBe(false)

    releaseParent.resolve()
    await waitForRuntime(() => expect(turnNumber).toBe(3))
    await waitForRuntime(() => expect(s.store.taskSummary(task.id).status).not.toBe('running'))
    expect(prompts[2]).toContain('Investigate why tools are missing')
  } finally {
    releaseParent.resolve()
  }
})

it('automatically routes Main Thread requests into a linked Agent subthread and recombines settled replies with zero extra turn', async () => {
  const s = await setup()
  let runCalls = 0
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run: AgentRun) => {
      runCalls += 1
      run.onSession(`agent-subthread-session-${runCalls}`)
      if (run.prompt.includes('First task')) {
        run.onText('Completed first task in Agent subthread.')
        return
      }
      run.onText('Completed second task in the same Agent subthread.')
    },
  })

  const main = s.tasks.create({
    title: 'Main feature thread',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })

  // First routed message lazily creates the primary Agent subthread
  const first = await runClientEffect(
    s.tasks.routeMainThreadMessageEffect(main.id, 'u-route-1', 'First task'),
  )
  expect(first.ok).toBe(true)
  expect(first.routedToAgentThreadId).toBeTruthy()
  const agentThreadId = first.routedToAgentThreadId!

  // Replay with the same messageId is idempotent and does not spawn another subthread
  const replay = await runClientEffect(
    s.tasks.routeMainThreadMessageEffect(main.id, 'u-route-1', 'First task'),
  )
  expect(replay.routedToAgentThreadId).toBe(agentThreadId)

  await waitForRuntime(() => {
    const child = s.store.taskSummary(agentThreadId)
    expect(child.status).toBe('review')
    expect(child.delegation?.parentTaskId).toBe(main.id)
    expect(child.delegation?.role).toBe('agent-thread')
    const mainTask = s.store.task(main.id)
    expect(mainTask.messages.map((m) => m.text)).toContain(
      'Completed first task in Agent subthread.',
    )
  })

  // Zero redundant coordinator LLM turn on Main Thread
  expect(runCalls).toBe(1)

  // Second request reuses the exact same Agent subthread
  const second = await runClientEffect(
    s.tasks.routeMainThreadMessageEffect(main.id, 'u-route-2', 'Second follow-up'),
  )
  expect(second.routedToAgentThreadId).toBe(agentThreadId)

  await waitForRuntime(() => {
    const mainTask = s.store.task(main.id)
    expect(mainTask.messages.map((m) => m.text)).toContain(
      'Completed second task in the same Agent subthread.',
    )
  })
  expect(runCalls).toBe(2)

  // Durable Agent thread log recorded routing and recombination events
  const events = s.agentThread.page(main.id).events
  expect(events.some((e) => e.kind === 'agent-routed' && e.delivery === 'started')).toBe(true)
  expect(events.some((e) => e.kind === 'agent-routed' && e.delivery === 'recombined')).toBe(true)
})

it('keeps Main Thread responsive with continuous memory while Agent subthread runs, and respects paused queues on handoff', async () => {
  const s = await setup()
  const agentStarted = barrier()
  const releaseAgent = barrier()
  const coordinatorPrompts: string[] = []
  let agentTurns = 0

  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run: AgentRun) => {
      if (run.agent.permission === 'read-only') {
        coordinatorPrompts.push(run.prompt)
        run.onSession('main-coordinator-session')
        if (run.prompt.endsWith('User: What file is being edited?')) {
          run.onText('The Agent subthread is currently updating the checkout flow.')
          return
        }
        run.onText(
          'Understood — queued the logging requirement for the Agent subthread.\n[[HANDOFF_TO_AGENT: Add structured timing logs to checkout flow]]',
        )
        return
      }
      agentTurns += 1
      run.onSession('agent-exec-session')
      if (agentTurns === 1) {
        run.onText('Updating checkout flow now...')
        agentStarted.resolve()
        await releaseAgent.promise
        run.onText('Finished updating checkout flow.')
        return
      }
      run.onText('Added structured timing logs.')
    },
  })

  const main = s.tasks.create({
    title: 'Checkout refactor',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })

  try {
    const first = await runClientEffect(
      s.tasks.routeMainThreadMessageEffect(main.id, 'u-main-1', 'Refactor checkout'),
    )
    const agentThreadId = first.routedToAgentThreadId!
    await agentStarted.promise

    // Pause the Agent subthread queue to verify mid-turn handoff does NOT silently unpause it
    s.store.updateTask(agentThreadId, (task) => ({ ...task, queuePaused: true }))

    // Question while Agent subthread is running -> answered immediately on Main Thread
    const q1 = await runClientEffect(
      s.tasks.routeMainThreadMessageEffect(main.id, 'u-main-q1', 'What file is being edited?'),
    )
    expect(q1.delivery).toBe('answered')
    expect(coordinatorPrompts[0]).toContain('Updating checkout flow now...')

    // Follow-up course-correction remembers earlier Main Thread conversation & queues truthfully
    const q2 = await runClientEffect(
      s.tasks.routeMainThreadMessageEffect(main.id, 'u-main-q2', 'Also add structured timing logs'),
    )
    expect(q2.delivery).toBe('queued')
    expect(coordinatorPrompts[1]).toContain(
      'The Agent subthread is currently updating the checkout flow.',
    )

    const midReply = s.store.task(main.id).messages.find((m) => m.id === 'midturn-reply:u-main-q2')
    expect(midReply?.forkedDelivery).toBe('queued')

    // Queue remains paused (user control preserved)
    expect(s.store.taskSummary(agentThreadId).queuePaused).toBe(true)

    // Release Agent subthread turn 1 -> recombines onto Main Thread
    releaseAgent.resolve()
    await waitForRuntime(() => {
      expect(
        s.store
          .task(main.id)
          .messages.some((m) => m.text.includes('Finished updating checkout flow.')),
      ).toBe(true)
    })
  } finally {
    releaseAgent.resolve()
  }
})

it('does not count primary agent-thread against child subagent nesting depth', async () => {
  const s = await setup()
  const agentStarted = barrier()
  const releaseAgent = barrier()
  const releaseWorker = barrier()

  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run: AgentRun) => {
      if (run.prompt.includes('Top-level work')) {
        agentStarted.resolve()
        await releaseAgent.promise
        run.onText('Agent subthread done.')
        return
      }
      await releaseWorker.promise
      run.onText('Worker done.')
    },
  })

  const main = s.tasks.create({
    title: 'Hierarchy depth test',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })

  try {
    const routed = await runClientEffect(
      s.tasks.routeMainThreadMessageEffect(main.id, 'u-depth-1', 'Top-level work'),
    )
    const agentThreadId = routed.routedToAgentThreadId!
    await agentStarted.promise

    // Agent subthread launches a worker at depth 0 (primary agent-thread does not consume depth)
    const scope = s.tasks.childLaunchScope(agentThreadId)
    expect(scope.depth).toBe(0)

    const worker = s.tasks.subagentSpawn({
      taskId: agentThreadId,
      key: 'worker-1',
      name: 'Worker 1',
      prompt: 'Inspect helper',
    })
    expect(worker.id).toBeTruthy()
    expect(s.store.taskSummary(worker.id).delegation?.parentTaskId).toBe(agentThreadId)

    releaseWorker.resolve()
    releaseAgent.resolve()
    await waitForRuntime(() => expect(s.store.taskSummary(agentThreadId).status).toBe('review'))
  } finally {
    releaseWorker.resolve()
    releaseAgent.resolve()
  }
})

it('keeps single-thread HTTP submission atomic on rejected sendNow, enforces idempotency receipts, and never spawns a Work subthread', async () => {
  const { s, post } = await setupWithHttp()
  s.preferences.save({ ...s.preferences.get(), enableAgentSubthreadRouting: true })
  const started = barrier()
  const release = barrier()
  const prompts: string[] = []

  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run: AgentRun) => {
      prompts.push(run.prompt)
      run.onSession('atomic-session-1')
      if (run.prompt.includes('Urgent second')) {
        run.onText('Second run done.')
        return
      }
      started.resolve()
      await release.promise
      run.onText('First run done.')
    },
  })

  const main = s.tasks.create({
    title: 'Atomic routing test',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  s.store.updateTask(main.id, (t) => ({ ...t, draft: 'First run' }))
  const initialDraftVersion = draftSyncState(s.store.taskSummary(main.id)).version

  try {
    const first = await post('/api/tasks/message', {
      id: main.id,
      messageId: 'm-atomic-1',
      text: 'First run',
      attachmentIds: [],
      draftSyncVersion: initialDraftVersion,
    })
    expect(first.status).toBe(200)
    await started.promise
    expect(s.store.taskSummary(main.id).agentThreadId).toBeUndefined()

    // Identical retry with original draftSyncVersion succeeds idempotently (no 409)
    const replaySame = await post('/api/tasks/message', {
      id: main.id,
      messageId: 'm-atomic-1',
      text: 'First run',
      attachmentIds: [],
      draftSyncVersion: initialDraftVersion,
    })
    expect(replaySame.status).toBe(200)

    // sendNow while thread is running rejects with 409 and MUST NOT commit message or clear draft
    s.store.updateTask(main.id, (t) => ({ ...t, draft: 'Urgent second' }))
    const rejectedSendNow = await post('/api/tasks/message', {
      id: main.id,
      messageId: 'm-atomic-2',
      text: 'Urgent second',
      attachmentIds: [],
      sendNow: true,
    })
    expect(rejectedSendNow.status).toBe(409)
    expect(s.store.task(main.id).messages.some((m) => m.id === 'm-atomic-2')).toBe(false)
    expect(s.store.taskSummary(main.id).draft).toBe('Urgent second')

    // After turn 1 settles, retrying m-atomic-2 actually delivers it directly on main
    release.resolve()
    await waitForRuntime(() => expect(s.store.taskSummary(main.id).status).toBe('review'))

    const retriedAfterSettle = await post('/api/tasks/message', {
      id: main.id,
      messageId: 'm-atomic-2',
      text: 'Urgent second',
      attachmentIds: [],
      sendNow: true,
    })
    expect(retriedAfterSettle.status).toBe(200)
    await waitForRuntime(() =>
      expect(s.store.task(main.id).messages.some((m) => m.text.includes('Second run done.'))).toBe(
        true,
      ),
    )
    expect(prompts.some((p) => p.includes('Urgent second'))).toBe(true)
    expect(s.store.taskSummary(main.id).agentThreadId).toBeUndefined()
  } finally {
    release.resolve()
  }
})

it('does not bypass container sandboxing with a host-side coordinator turn', async () => {
  const s = await setup()
  const started = barrier()
  const release = barrier()
  let hostReadOnlyCoordinatorCalls = 0

  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run: AgentRun) => {
      if (run.agent.permission === 'read-only') {
        hostReadOnlyCoordinatorCalls += 1
        run.onText('Host coordinator ran')
        return
      }
      started.resolve()
      await release.promise
      run.onText('Sandboxed agent done.')
    },
  })

  const main = s.tasks.create({
    title: 'Sandboxed main thread',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  const first = await runClientEffect(
    s.tasks.routeMainThreadMessageEffect(main.id, 'm-sbx-1', 'Run inside sandbox'),
  )
  const childId = first.routedToAgentThreadId!
  try {
    await started.promise
    // Enable container sandbox on parent thread before mid-turn follow-up
    s.store.updateTask(main.id, (t) => ({
      ...t,
      containerSandbox: { mode: 'mise' },
    }))
    const followUp = await runClientEffect(
      s.tasks.routeMainThreadMessageEffect(main.id, 'm-sbx-2', 'What is the status?'),
    )
    expect(followUp.delivery).toBe('queued')
    expect(hostReadOnlyCoordinatorCalls).toBe(0)
    expect(s.store.taskSummary(childId).queue?.some((q) => q.id === 'routed:m-sbx-2')).toBe(true)
  } finally {
    release.resolve()
  }
})

it('runs queued turns, viewed state, and failed turns directly in one thread without Work routing', async () => {
  const { s, post } = await setupWithHttp()
  s.preferences.save({ ...s.preferences.get(), enableAgentSubthreadRouting: true })
  const turnAStarted = barrier()
  const releaseA = barrier()
  let turnIndex = 0

  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run: AgentRun) => {
      turnIndex += 1
      if (turnIndex === 1) {
        turnAStarted.resolve()
        await releaseA.promise
        run.onText('Migration succeeded')
        return
      }
      if (turnIndex === 2) {
        run.onText('Turn B resumed and completed.')
        return
      }
      throw new Error('Synthetic provider failure on turn C')
    },
  })

  const main = s.tasks.create({
    title: 'Single-thread multi-turn test',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })

  try {
    await post('/api/tasks/message', {
      id: main.id,
      messageId: 'm-rec-a',
      text: 'Run A',
      attachmentIds: [],
    })
    await turnAStarted.promise
    expect(s.store.taskSummary(main.id).agentThreadId).toBeUndefined()

    // Pause thread queue and queue turn B explicitly
    s.store.updateTask(main.id, (t) => ({ ...t, queuePaused: true }))
    await post('/api/tasks/message', {
      id: main.id,
      messageId: 'm-rec-b',
      text: 'Run B',
      attachmentIds: [],
      queueOnly: true,
    })

    // Turn A finishes directly on the thread with a recorded turn
    releaseA.resolve()
    await waitForRuntime(() => {
      const m = s.store.task(main.id)
      expect(m.messages.some((msg) => msg.text === 'Migration succeeded')).toBe(true)
      expect(latestCompletedTaskTurn(m)).toBeTruthy()
    })

    // Marking the thread viewed updates its viewed state directly
    const mainSummary = s.store.taskSummary(main.id)
    const mainTurn = latestCompletedTaskTurn(mainSummary)!
    const viewedRes = await post('/api/tasks/viewed', {
      id: main.id,
      turnId: mainTurn.id,
      viewed: true,
      expectedRevision: mainSummary.viewedRevision ?? 0,
    })
    expect(viewedRes.status).toBe(200)
    expect(s.store.taskSummary(main.id).lastViewedTurnId).toBe(mainTurn.id)

    // Resume queue via /api/tasks/queue -> runs turn B directly
    const resumeRes = await post('/api/tasks/queue', { id: main.id, action: 'resume' })
    expect(resumeRes.status).toBe(200)
    await waitForRuntime(() =>
      expect(
        s.store.task(main.id).messages.some((msg) => msg.text === 'Turn B resumed and completed.'),
      ).toBe(true),
    )

    // Turn C fails without emitting text -> marks thread failed without leaking previous reply
    await post('/api/tasks/message', {
      id: main.id,
      messageId: 'm-rec-c',
      text: 'Run C',
      attachmentIds: [],
    })
    await waitForRuntime(() => expect(s.store.taskSummary(main.id).status).toBe('failed'))
    expect(s.store.taskSummary(main.id).error).toContain('Synthetic provider failure on turn C')
  } finally {
    releaseA.resolve()
  }
})

it('validates expectedRunId on steer and cancels the running thread directly in one thread', async () => {
  const { s, post } = await setupWithHttp()
  s.preferences.save({ ...s.preferences.get(), enableAgentSubthreadRouting: true })
  const started = barrier()
  const release = barrier()

  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run: AgentRun) => {
      run.onSteer?.(async () => {
        throw new Error('Native steer rejected by provider')
      })
      started.resolve()
      await release.promise
      run.onText('Done.')
    },
  })

  const main = s.tasks.create({
    title: 'Single-thread control test',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })

  try {
    await post('/api/tasks/message', {
      id: main.id,
      messageId: 'm-ctrl-1',
      text: 'Start work',
      attachmentIds: [],
    })
    await started.promise
    const runId = s.store.taskSummary(main.id).activeRunId!
    expect(s.store.taskSummary(main.id).agentThreadId).toBeUndefined()

    // Stale runId on steer MUST fail with 409
    const staleSteer = await post('/api/tasks/steer', {
      id: main.id,
      messageId: 'm-stale-steer',
      text: 'Stale change',
      attachmentIds: [],
      runId: 'stale-run-id',
    })
    expect(staleSteer.status).toBe(409)

    // Matching runId where provider rejects native steer falls back to queuing on the thread
    const rejectedNativeSteer = await post('/api/tasks/steer', {
      id: main.id,
      messageId: 'm-native-reject',
      text: 'Live steer',
      attachmentIds: [],
      runId,
    })
    expect(rejectedNativeSteer.status).toBe(200)
    expect(s.store.taskSummary(main.id).queue?.some((q) => q.id === 'm-native-reject')).toBe(true)

    // /api/tasks/cancel stops the running thread directly
    const cancelRes = await post('/api/tasks/cancel', {
      id: main.id,
      runId,
    })
    expect(cancelRes.status).toBe(200)
    release.resolve()
    await waitForRuntime(() => expect(s.store.taskSummary(main.id).status).toBe('cancelled'))
  } finally {
    release.resolve()
  }
})

it('preserves primary Agent subthreads across restart recovery, routes their questions to humans, and blocks managed-worktree promotion', async () => {
  const s = await setup()
  const main = s.tasks.create({
    title: 'Lifecycle test',
    repositoryId: 'repo',
    execution: 'worktree',
    agentId: 'agent',
    objective: '',
  })
  const child = s.tasks.ensureAgentSubthread(main.id)

  // Managed worktree promotion must be blocked so changes don't detach from the parent's worktree
  expect(() => promoteSubthreadsToNormal(s, { taskIds: [child.id] })).toThrow(/managed worktree/i)

  // Primary Agent subthread questions route to the human (never parent subagentInbox)
  const questionController = new AbortController()
  const pendingQuestion = s.questions.request(
    child.id,
    {
      title: 'Database choice',
      questions: [
        {
          id: 'db-choice',
          header: 'Confirm',
          question: 'Use Postgres or SQLite?',
          options: [
            { value: 'postgres', label: 'Postgres', description: 'Relational DB' },
            { value: 'sqlite', label: 'SQLite', description: 'Embedded DB' },
          ],
          multiple: false,
          custom: false,
          secret: false,
          required: true,
          inputType: 'text',
        },
      ],
    },
    questionController.signal,
  )
  const listed = s.questions.list().find((q) => q.taskId === child.id)
  expect(listed?.routing).not.toBe('parent')
  expect(s.store.taskSummary(main.id).subagentInbox ?? []).toHaveLength(0)
  questionController.abort()
  await pendingQuestion

  // Restart recovery must NOT orphan-cancel primary Agent subthreads
  s.store.updateTask(child.id, (t) => ({
    ...t,
    status: 'review',
    restartRecovery: { kind: 'turn', automatic: false },
  }))
  s.tasks.continueAfterRestart(() => false)
  expect(s.store.taskSummary(child.id).status).not.toBe('cancelled')
})

it('queues user instructions when coordinator fails mid-stream and aborts coordinator cleanly on Stop', async () => {
  const s = await setup()
  const agentStarted = barrier()
  const releaseAgent = barrier()
  const coordStarted = barrier()
  const releaseCoord = barrier()
  let coordAttempt = 0

  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run: AgentRun) => {
      if (run.agent.permission === 'read-only') {
        coordAttempt += 1
        if (coordAttempt === 1) {
          // Emit partial text, then fail before any [[HANDOFF_TO_AGENT]] tag arrives
          run.onText('I will update that right away')
          throw new Error('Stream disconnected mid-response')
        }
        coordStarted.resolve()
        await new Promise<void>((resolve, reject) => {
          run.signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true })
          void releaseCoord.promise.then(resolve)
        })
        run.onText('Late handoff\n[[HANDOFF_TO_AGENT: Restart work]]')
        return
      }
      agentStarted.resolve()
      await releaseAgent.promise
      run.onText('Agent finished.')
    },
  })

  const main = s.tasks.create({
    title: 'Coordinator resilience test',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })

  try {
    const first = await runClientEffect(
      s.tasks.routeMainThreadMessageEffect(main.id, 'm-res-1', 'Do initial work'),
    )
    const childId = first.routedToAgentThreadId!
    await agentStarted.promise

    // Partial failure MUST fall back to queueing instead of falsely reporting 'answered'
    const failedMid = await runClientEffect(
      s.tasks.routeMainThreadMessageEffect(main.id, 'm-res-2', 'Change DB to Postgres'),
    )
    expect(failedMid.delivery).toBe('queued')
    expect(s.store.taskSummary(childId).queue?.some((q) => q.id === 'routed:m-res-2')).toBe(true)

    // Start a second coordinator, then Stop the Main Thread while coordinator is pending
    const pendingCoord = runClientEffect(
      s.tasks.routeMainThreadMessageEffect(main.id, 'm-res-3', 'Also add metrics'),
    )
    await coordStarted.promise
    const childRunId = s.store.taskSummary(childId).activeRunId!
    s.tasks.cancel(main.id, childRunId)
    releaseAgent.resolve()
    releaseCoord.resolve()
    await pendingCoord

    await waitForRuntime(() => expect(s.store.taskSummary(childId).status).toBe('cancelled'))
    // Late coordinator must NOT have enqueued a handoff or restarted the stopped child
    expect(
      s.store.taskSummary(childId).queue?.some((q) => q.id === 'midturn-handoff:m-res-3'),
    ).toBe(false)
  } finally {
    releaseAgent.resolve()
    releaseCoord.resolve()
  }
})

it('steers the Main Thread directly when Main Thread is running and its linked Agent subthread is idle', async () => {
  const { s, post } = await setupWithHttp()
  s.preferences.save({ ...s.preferences.get(), enableAgentSubthreadRouting: true })
  const mainStarted = barrier()
  const releaseMain = barrier()
  let nativeSteerCalls = 0

  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run: AgentRun) => {
      run.onSteer?.(async () => {
        nativeSteerCalls += 1
      })
      mainStarted.resolve()
      await releaseMain.promise
      run.onText('Main finished.')
    },
  })

  const main = s.tasks.create({
    title: 'Main running with idle subthread',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  // Linked Agent subthread exists, but is idle ('draft'), while Main Thread itself is running
  s.tasks.ensureAgentSubthread(main.id)
  try {
    await s.tasks.send(main.id, 'm-direct-main-1', 'Run on main directly')
    await mainStarted.promise
    const mainRunId = s.store.taskSummary(main.id).activeRunId!

    const steerRes = await post('/api/tasks/steer', {
      id: main.id,
      messageId: 'm-steer-main-1',
      text: 'Course-correct main run',
      attachmentIds: [],
      runId: mainRunId,
    })
    expect(steerRes.status).toBe(200)
    expect(nativeSteerCalls).toBe(1)
  } finally {
    releaseMain.resolve()
  }
})

it('does not advertise Work-lane capability flags and queues messages directly on the single thread', async () => {
  const { s, post, baseUrl } = await setupWithHttp()
  s.preferences.save({ ...s.preferences.get(), enableAgentSubthreadRouting: true })
  const agentStarted = barrier()
  const releaseAgent = barrier()
  let coordinatorRuns = 0

  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run: AgentRun) => {
      if (run.agent.permission === 'read-only') {
        coordinatorRuns += 1
        run.onText('Coordinated reply')
        return
      }
      agentStarted.resolve()
      await releaseAgent.promise
      run.onText('Agent completed.')
    },
  })

  const snapshotRes = await fetch(`${baseUrl}/api/snapshot`, {
    headers: { Authorization: `Bearer ${OWNER_TOKEN}` },
  })
  const snapshot = (await snapshotRes.json()) as {
    runtime?: {
      userAgentThreadsSupported?: boolean
      agentSubthreadHierarchySupported?: boolean
      agentSubthreadRoutingEnabled?: boolean
      mainThreadIntentSupported?: boolean
    }
  }
  expect(snapshot.runtime?.userAgentThreadsSupported).toBeUndefined()
  expect(snapshot.runtime?.agentSubthreadHierarchySupported).toBeUndefined()
  expect(snapshot.runtime?.agentSubthreadRoutingEnabled).toBeUndefined()
  expect(snapshot.runtime?.mainThreadIntentSupported).toBeUndefined()

  const main = s.tasks.create({
    title: 'Single thread queue test',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })

  try {
    const startRes = await post('/api/tasks/message', {
      id: main.id,
      messageId: 'm-intent-start',
      text: 'Start building',
      attachmentIds: [],
    })
    expect(startRes.status).toBe(200)
    await agentStarted.promise
    expect(s.store.taskSummary(main.id).agentThreadId).toBeUndefined()

    const followUpRes = await post('/api/tasks/message', {
      id: main.id,
      messageId: 'm-intent-queue',
      text: 'Run tests after this finishes',
      attachmentIds: [],
      preserveQueuePause: true,
      intent: 'coordinate',
    })
    expect(followUpRes.status).toBe(200)
    expect(coordinatorRuns).toBe(0)
    expect(s.store.taskSummary(main.id).queue?.some((q) => q.id === 'm-intent-queue')).toBe(true)
    expect(s.store.taskSummary(main.id).agentThreadId).toBeUndefined()
  } finally {
    releaseAgent.resolve()
  }
})
