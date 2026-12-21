import { afterEach, expect, it, vi } from 'vite-plus/test'
import { projectUserThread } from '@dovo/protocol'
import { startRuntime } from '../../index'
import { fixture } from '../../testing/fixture'
import { runtimeIntegration, waitForRuntime } from '../../testing/integration'
import { SessionForkUnsupportedError, type AgentAdapter, type AgentRun } from '../execution/types'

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

async function setup() {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'a'.repeat(64),
    port: 0,
  })
  cleanups.push(() => runtime.close())
  runtime.services.store.update(() => f.workspace)
  return runtime.services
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
