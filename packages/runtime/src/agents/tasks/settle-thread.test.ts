import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { decode, questionPromptSchema, studioReference } from '@dovo/protocol'
import { startRuntime } from '../../index.js'
import { fixture } from '../../testing/fixture.js'
import { runtimeIntegration } from '../../testing/integration.js'
import type { AgentAdapter, AgentRun } from '../execution/types.js'

vi.setConfig(runtimeIntegration)

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
  vi.restoreAllMocks()
})

const owner = 'settle-thread-owner-token-at-least-32-chars'

function barrier() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

async function setup(options?: {
  enableStudioThreads?: boolean
  readOnly?: boolean
  permission?: 'read-only' | 'ask' | 'workspace-write' | 'full-access'
  onTurnRun?: (run: AgentRun, turnNumber: number, markEntered: () => void) => Promise<void>
}) {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: owner, port: 0 })
  const s = runtime.services
  cleanups.push(() => runtime.close())
  s.store.update(() => f.workspace)
  s.preferences.save({ enableStudioThreads: options?.enableStudioThreads ?? false })
  const scratch = await s.scratch.ensure()
  cleanups.push(async () => {
    await rm(s.scratch.root, { recursive: true, force: true })
  })

  const activeTask = s.tasks.create({
    title: 'Active worker thread',
    repositoryId: scratch.id,
    agentId: 'agent',
    objective: 'Finish work and settle when asked',
  })

  const entered = barrier()
  const release = barrier()
  let turnCount = 0
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      if (run.taskId === activeTask.id) {
        turnCount += 1
        if (options?.onTurnRun) {
          await options.onTurnRun(run, turnCount, () => entered.resolve())
          return
        }
        entered.resolve()
        await release.promise
        run.onText('Done with the task.')
        return
      }
      run.onText('Other thread reply')
    },
  })

  const execution = await s.tasks.start(activeTask.id)
  const done = execution.done.catch(() => {})
  cleanups.push(async () => {
    release.resolve()
    await done
  })
  await entered.promise

  const runId = s.store.taskSummary(activeTask.id).activeRunId
  if (!runId) throw new Error('Active task did not start')

  const studioThreads = options?.enableStudioThreads ?? false
  const readOnly = options?.readOnly ?? false
  const permission = options?.permission ?? (readOnly ? 'read-only' : 'ask')
  const token = s.runCredentials.issue(
    {
      taskId: activeTask.id,
      runId,
      permissions: { provider: 'codex', permission },
      readOnly,
      studioTools: {
        threads: studioThreads,
        automations: false,
        browsers: false,
        ui: false,
        diagnostics: false,
      },
      artifacts: false,
      pipelineWatching: false,
      pullRequestWatching: false,
      deviceHub: false,
      memoryScopes: [],
    },
    new AbortController().signal,
  )

  const postAgent = (command: Record<string, unknown>, authToken = token, taskId = activeTask.id) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/agent/settle-thread`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId, parentRunId: runId, command }),
    })

  const postStudio = (command: Record<string, unknown>, authToken = token) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/studio/tools`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        taskId: activeTask.id,
        parentRunId: runId,
        part: 'threads',
        command,
      }),
    })

  return { s, runtime, scratch, activeTask, runId, token, release, done, postAgent, postStudio }
}

describe('agent thread settling', () => {
  it('settles the calling thread automatically after the turn completes even when Studio Tools Threads is disabled', async () => {
    const { s, activeTask, release, done, postAgent } = await setup({
      enableStudioThreads: false,
    })

    const res = await postAgent({ action: 'settle' })
    expect(res.status).toBe(200)
    const body = (await res.json()) as Record<string, unknown>
    expect(body).toMatchObject({
      ok: true,
      id: activeTask.id,
      self: true,
      scheduled: true,
      settled: false,
    })
    // Still running; must not settle prematurely mid-turn.
    expect(s.store.taskSummary(activeTask.id).archived).toBeFalsy()

    release.resolve()
    await done

    const after = s.store.taskSummary(activeTask.id)
    expect(after.status).toBe('review')
    expect(after.archived).toBe(true)
    expect(after.settledAt).toBeTruthy()
    expect(after.archivedAt).toBeUndefined()
  })

  it('allows cancelling scheduled self-settle with action="unsettle" during the same turn', async () => {
    const { s, activeTask, release, done, postAgent } = await setup({
      enableStudioThreads: false,
    })

    expect((await postAgent({ action: 'settle' })).status).toBe(200)
    const cancelRes = await postAgent({ action: 'unsettle' })
    expect(cancelRes.status).toBe(200)
    expect(await cancelRes.json()).toMatchObject({
      ok: true,
      id: activeTask.id,
      self: true,
      scheduled: false,
    })

    release.resolve()
    await done

    const after = s.store.taskSummary(activeTask.id)
    expect(after.status).toBe('review')
    expect(after.archived).toBeFalsy()
    expect(after.settledAt).toBeUndefined()
  })

  it('does not settle the calling thread if the turn fails', async () => {
    const release = barrier()
    cleanups.push(async () => release.resolve())
    const { s, activeTask, done, postAgent } = await setup({
      enableStudioThreads: false,
      onTurnRun: async (_run, _turnNumber, markEntered) => {
        markEntered()
        await release.promise
        throw new Error('simulated turn failure')
      },
    })

    expect((await postAgent({ action: 'settle' })).status).toBe(200)
    release.resolve()
    await done

    const after = s.store.taskSummary(activeTask.id)
    expect(after.status).toBe('failed')
    expect(after.archived).toBeFalsy()
  })

  it('clears an earlier turn self-settle when a queued follow-up message runs next', async () => {
    const turn1Release = barrier()
    const turn2Entered = barrier()
    const turn2Release = barrier()
    cleanups.push(async () => {
      turn1Release.resolve()
      turn2Release.resolve()
    })
    const { s, activeTask, done, postAgent } = await setup({
      enableStudioThreads: false,
      onTurnRun: async (run, turnNumber, markEntered) => {
        if (turnNumber === 1) {
          markEntered()
          await turn1Release.promise
          run.onText('First turn complete')
        } else {
          turn2Entered.resolve()
          await turn2Release.promise
          run.onText('Second turn complete')
        }
      },
    })

    expect((await postAgent({ action: 'settle' })).status).toBe(200)
    // User queues a follow-up before turn 1 ends.
    s.store.updateTask(activeTask.id, (task) => ({
      ...task,
      queue: [
        ...(task.queue ?? []),
        {
          id: randomUUID(),
          role: 'user',
          text: 'Actually keep going with one more check',
          createdAt: '2027-01-01T00:05:00.000Z',
        },
      ],
    }))
    turn1Release.resolve()
    await turn2Entered.promise
    turn2Release.resolve()
    await done

    const after = s.store.taskSummary(activeTask.id)
    expect(after.status).toBe('review')
    expect(after.archived).toBeFalsy()
  })

  it('refuses cross-thread settle via settle_thread when Studio Tools Threads is disabled', async () => {
    const { s, scratch, postAgent } = await setup({ enableStudioThreads: false })
    const other = s.tasks.create({
      title: 'Other idle thread',
      repositoryId: scratch.id,
      agentId: 'agent',
      objective: '',
    })

    const res = await postAgent({ action: 'settle', id: other.id })
    expect(res.status).toBe(403)
    expect(s.store.taskSummary(other.id).archived).toBeFalsy()
  })

  it('settles, lists, and reopens another thread via settle_thread and studio_threads when enabled', async () => {
    const { s, scratch, activeTask, release, done, postAgent, postStudio } = await setup({
      enableStudioThreads: true,
    })
    const other = s.tasks.create({
      title: 'Finished feature thread',
      repositoryId: scratch.id,
      agentId: 'agent',
      objective: '',
    })
    s.store.updateTask(other.id, (task) => ({
      ...task,
      status: 'review',
      snoozedUntil: '2099-01-01T00:00:00.000Z',
    }))

    // Settle via settle_thread using unified studio reference
    const ref = studioReference(s.runtimeId, 'thread', other.id)
    const settleRes = await postAgent({ action: 'settle', id: ref })
    expect(settleRes.status).toBe(200)
    expect(await settleRes.json()).toMatchObject({
      ok: true,
      id: other.id,
      settled: true,
    })
    const settledSummary = s.store.taskSummary(other.id)
    expect(settledSummary.archived).toBe(true)
    expect(settledSummary.settledAt).toBeTruthy()
    expect(settledSummary.archivedAt).toBeUndefined()
    expect(settledSummary.snoozedUntil).toBeUndefined()

    // Idempotent repeat settle
    const repeatSettle = await postStudio({ action: 'settle', id: other.id })
    expect(repeatSettle.status).toBe(200)
    expect(await repeatSettle.json()).toMatchObject({
      ok: true,
      id: other.id,
      settled: true,
      alreadySettled: true,
    })

    // List filter settled:true / settled:false + threadBrief settled field
    const listSettled = await postStudio({ action: 'list', settled: true })
    expect(listSettled.status).toBe(200)
    const settledPayload = (await listSettled.json()) as {
      threads: Array<{ id: string; settled?: boolean; settledAt?: string }>
    }
    expect(settledPayload.threads.map((t) => t.id)).toEqual([other.id])
    expect(settledPayload.threads[0]?.settled).toBe(true)
    expect(settledPayload.threads[0]?.settledAt).toBeTruthy()

    const listOpen = await postStudio({ action: 'list', settled: false })
    expect(listOpen.status).toBe(200)
    const openPayload = (await listOpen.json()) as { threads: Array<{ id: string }> }
    expect(openPayload.threads.map((t) => t.id)).not.toContain(other.id)

    const readRes = await postStudio({ action: 'read', id: other.id })
    expect(readRes.status).toBe(200)
    expect((await readRes.json()) as { thread: { settled?: boolean } }).toMatchObject({
      thread: { settled: true },
    })

    // Reopen alias suggestion on studio_threads
    const badAlias = await postStudio({ action: 'reopen', id: other.id })
    expect(badAlias.status).toBe(400)
    expect(((await badAlias.json()) as { error?: string }).error).toContain(
      'did you mean "unsettle"?',
    )

    // Reversible unsettle
    const unsettleRes = await postStudio({ action: 'unsettle', id: other.id })
    expect(unsettleRes.status).toBe(200)
    expect(await unsettleRes.json()).toMatchObject({
      ok: true,
      id: other.id,
      settled: false,
      reopened: true,
    })
    expect(s.store.taskSummary(other.id).archived).toBe(false)
    expect(s.store.taskSummary(other.id).settledAt).toBeUndefined()

    // Idempotent repeat unsettle
    const repeatUnsettle = await postAgent({ action: 'unsettle', id: other.id })
    expect(repeatUnsettle.status).toBe(200)
    expect(await repeatUnsettle.json()).toMatchObject({
      ok: true,
      id: other.id,
      settled: false,
      alreadyUnsettled: true,
    })

    // studio_threads can also schedule self-settle for the active thread
    const selfViaStudio = await postStudio({ action: 'settle', id: activeTask.id })
    expect(selfViaStudio.status).toBe(200)
    expect(await selfViaStudio.json()).toMatchObject({
      ok: true,
      id: activeTask.id,
      self: true,
      scheduled: true,
    })

    release.resolve()
    await done
    expect(s.store.taskSummary(activeTask.id).archived).toBe(true)
  })

  it('enforces read-only, Bot, archived, running, pending input, and permission ceiling guards', async () => {
    // Read-only run is rejected
    const ro = await setup({ enableStudioThreads: true, readOnly: true })
    expect((await ro.postAgent({ action: 'settle' })).status).toBe(403)
    expect((await ro.postStudio({ action: 'settle', id: ro.activeTask.id })).status).toBe(403)

    const { s, scratch, postStudio } = await setup({
      enableStudioThreads: true,
      permission: 'ask',
    })

    // Bot thread cannot be settled
    const bot = s.tasks.create({
      title: 'Release Bot',
      repositoryId: scratch.id,
      agentId: 'agent',
      objective: '',
    })
    s.store.updateTask(bot.id, (task) => ({
      ...task,
      bot: {
        role: 'Release watcher',
        responsibilities: 'Watch releases',
        state: 'active',
        revision: randomUUID(),
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    }))
    expect((await postStudio({ action: 'settle', id: bot.id })).status).toBe(403)

    // Archived thread cannot be settled before restoring
    const archived = s.tasks.create({
      title: 'Archived thread',
      repositoryId: scratch.id,
      agentId: 'agent',
      objective: '',
    })
    s.store.updateTask(archived.id, (task) => ({
      ...task,
      archived: true,
      archivedAt: '2026-01-01T00:00:00.000Z',
    }))
    expect((await postStudio({ action: 'settle', id: archived.id })).status).toBe(409)

    // Running thread cannot be settled
    const busy = s.tasks.create({
      title: 'Busy thread',
      repositoryId: scratch.id,
      agentId: 'agent',
      objective: '',
    })
    s.store.updateTask(busy.id, (task) => ({
      ...task,
      status: 'running',
      activeRunId: randomUUID(),
    }))
    expect((await postStudio({ action: 'settle', id: busy.id })).status).toBe(409)

    // Pending approval blocks settling
    const waitingApproval = s.tasks.create({
      title: 'Approval waiting thread',
      repositoryId: scratch.id,
      agentId: 'agent',
      objective: '',
    })
    const approvalController = new AbortController()
    const pendingApproval = s.approvals.request(
      waitingApproval.id,
      'Approve deploy',
      'Deploy to prod',
      approvalController.signal,
    )
    const approvalRes = await postStudio({ action: 'settle', id: waitingApproval.id })
    expect(approvalRes.status).toBe(409)
    expect(await approvalRes.text()).toContain('Approve deploy')
    approvalController.abort()
    await pendingApproval.catch(() => {})

    // Pending question blocks settling
    const waitingQuestion = s.tasks.create({
      title: 'Question waiting thread',
      repositoryId: scratch.id,
      agentId: 'agent',
      objective: '',
    })
    const questionController = new AbortController()
    const pendingQuestion = s.questions.request(
      waitingQuestion.id,
      decode(questionPromptSchema, {
        title: 'Choose target',
        questions: [{ id: 'target', header: 'Target', question: 'Which target?', custom: true }],
      }),
      questionController.signal,
    )
    const questionRes = await postStudio({ action: 'settle', id: waitingQuestion.id })
    expect(questionRes.status).toBe(409)
    expect(await questionRes.text()).toContain('Choose target')
    questionController.abort()
    await pendingQuestion.catch(() => {})

    // Higher-permission thread exceeds caller ceiling
    const privileged = s.tasks.create({
      title: 'Privileged thread',
      repositoryId: scratch.id,
      agentId: 'agent',
      objective: '',
      agentOverrides: { permission: 'full-access' },
    })
    expect((await postStudio({ action: 'settle', id: privileged.id })).status).toBe(403)
  })
})
