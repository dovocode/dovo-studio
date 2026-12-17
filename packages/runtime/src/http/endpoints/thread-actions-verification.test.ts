import { randomBytes } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  encodeThreadActionRequest,
  resolveComposerSendRaceFallback,
  resolveThreadComposerActions,
  type ThreadActionCapabilities,
} from '@dovo/protocol'
import { startRuntime } from '../../index'
import { fixture } from '../../testing/fixture'
import { deferred, runtimeIntegration, waitForRuntime } from '../../testing/integration'
import type { AgentAdapter, AgentSteer } from '../../agents/execution/types'

vi.setConfig(runtimeIntegration)

const FULL_CAPS: ThreadActionCapabilities = {
  directMessageSupported: true,
  promptQueueStagingSupported: true,
  queuePausePreservationSupported: true,
}

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function setup(options?: { botState?: 'active' | 'paused' }) {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const token = randomBytes(32).toString('base64url')
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  cleanups.push(() => runtime.close())
  runtime.services.store.update(() => f.workspace)
  const task = runtime.services.tasks.create({
    title: options?.botState ? 'Bot thread' : 'Normal thread',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: 'Initial prompt',
  })
  if (options?.botState) {
    runtime.services.store.updateTask(task.id, (current) => ({
      ...current,
      bot: {
        role: 'Reviewer',
        responsibilities: 'Review changes',
        state: options.botState!,
        revision: '11111111-1111-4111-8111-111111111111',
        createdAt: '2026-12-17T00:00:00Z',
        updatedAt: '2026-12-17T00:00:00Z',
      },
    }))
  }
  const postJson = async (
    endpoint: '/api/tasks/message' | '/api/tasks/steer',
    body: Record<string, unknown>,
  ) => {
    const res = await fetch(`http://127.0.0.1:${runtime.port}${endpoint}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const payload = (await res.json().catch(() => ({}))) as { error?: string; ok?: boolean }
    return { status: res.status, payload }
  }
  return { ...runtime.services, task, postJson }
}

function toHttpError(status: number, payload: { error?: string }) {
  return Object.assign(new Error(payload.error ?? `HTTP ${status}`), { status })
}

describe('ThreadActions runtime HTTP conformance and automatic 409 race recovery', () => {
  it.each(['normal', 'bot'] as const)(
    'enforces paused-empty queue stage and sendNow parity for %s threads',
    async (kind) => {
      const s = await setup(kind === 'bot' ? { botState: 'active' } : undefined)
      const run = vi.fn<AgentAdapter['run']>(async (input) => {
        input.onText('Done')
      })
      vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })

      s.store.updateTask(s.task.id, (task) => ({
        ...task,
        status: 'review',
        queue: [],
        queuePaused: true,
      }))

      const policy = resolveThreadComposerActions({
        threadKind: kind,
        botPaused: false,
        running: false,
        queueCount: 0,
        queuePaused: true,
        headPaused: false,
        hasMessages: true,
        capabilities: FULL_CAPS,
      })
      expect(policy.bucket).toBe('idle_paused_queue')
      expect(policy.allowedActions).toEqual(['sendNow', 'queue'])
      expect(policy.defaultAction).toBe('sendNow')

      // Action 1: Queue on paused-empty stages without starting and preserves queuePaused=true.
      const stageReq = encodeThreadActionRequest('queue', policy.bucket, FULL_CAPS)
      expect(stageReq).toEqual({ endpoint: '/api/tasks/message', queueOnly: true })
      const staged = await s.postJson('/api/tasks/message', {
        id: s.task.id,
        messageId: 'staged-on-paused-empty',
        text: 'Hold this prompt',
        queueOnly: true,
      })
      expect(staged.status).toBe(200)
      expect(run).not.toHaveBeenCalled()
      expect(s.store.task(s.task.id).queuePaused).toBe(true)
      expect(s.store.task(s.task.id).queue?.map((m) => m.id)).toEqual(['staged-on-paused-empty'])

      // Action 2: Send now runs ONLY the new message while keeping the held prompt paused.
      const directReq = encodeThreadActionRequest('sendNow', policy.bucket, FULL_CAPS)
      expect(directReq).toEqual({ endpoint: '/api/tasks/message', sendNow: true })
      const direct = await s.postJson('/api/tasks/message', {
        id: s.task.id,
        messageId: 'direct-now',
        text: 'Run just this message',
        sendNow: true,
      })
      expect(direct.status).toBe(200)
      await waitForRuntime(() => {
        expect(run).toHaveBeenCalledTimes(1)
        expect(s.store.task(s.task.id).activeRunId).toBeUndefined()
      })
      expect(run.mock.calls[0]?.[0].prompt).toContain('Run just this message')
      expect(run.mock.calls[0]?.[0].prompt).not.toContain('Hold this prompt')
      expect(s.store.task(s.task.id).queuePaused).toBe(true)
      expect(s.store.task(s.task.id).queue?.map((m) => m.id)).toEqual(['staged-on-paused-empty'])
    },
  )

  it('keeps a paused Bot from starting when queuing input', async () => {
    const s = await setup({ botState: 'paused' })
    const run = vi.fn<AgentAdapter['run']>(async (input) => input.onText('Done'))
    vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })

    const policy = resolveThreadComposerActions({
      threadKind: 'bot',
      botPaused: true,
      running: false,
      queueCount: 0,
      queuePaused: false,
      headPaused: false,
      capabilities: FULL_CAPS,
    })
    expect(policy.bucket).toBe('bot_paused')
    expect(policy.allowedActions).toEqual(['queue'])

    const req = encodeThreadActionRequest('queue', policy.bucket, FULL_CAPS)
    expect(req).toEqual({ endpoint: '/api/tasks/message', queueOnly: true })
    const res = await s.postJson('/api/tasks/message', {
      id: s.task.id,
      messageId: 'paused-bot-msg',
      text: 'Wait until bot resumes',
      queueOnly: true,
    })
    expect(res.status).toBe(200)
    expect(run).not.toHaveBeenCalled()
    expect(s.store.task(s.task.id).queuePaused).toBe(true)
    expect(s.store.task(s.task.id).queue?.map((m) => m.id)).toEqual(['paused-bot-msg'])
  })

  it('recovers stale steer after turn finished into a paused queue without waking held items', async () => {
    const s = await setup()
    const run = vi.fn<AgentAdapter['run']>(async (input) => input.onText('Done'))
    vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })

    s.tasks.queue.add(s.task.id, 'held-1', 'Held earlier item')
    s.store.updateTask(s.task.id, (task) => ({
      ...task,
      status: 'review',
      queuePaused: true,
    }))

    // Client had stale running snapshot and posted /api/tasks/steer.
    const steerRes = await s.postJson('/api/tasks/steer', {
      id: s.task.id,
      messageId: 'late-steer-msg',
      text: 'Course correction',
      runId: 'ended-run-id',
    })
    expect(steerRes.status).toBe(409)

    const fallback = resolveComposerSendRaceFallback(
      'steer',
      toHttpError(steerRes.status, steerRes.payload),
      FULL_CAPS,
    )
    expect(fallback).toEqual({ endpoint: '/api/tasks/message', preserveQueuePause: true })

    // Re-submit SAME messageId with preserveQueuePause=true -> zero user error, pause preserved!
    const recovered = await s.postJson('/api/tasks/message', {
      id: s.task.id,
      messageId: 'late-steer-msg',
      text: 'Course correction',
      preserveQueuePause: true,
    })
    expect(recovered.status).toBe(200)
    expect(run).not.toHaveBeenCalled()
    expect(s.store.task(s.task.id).queuePaused).toBe(true)
    expect(s.store.task(s.task.id).queue?.map((m) => m.id)).toEqual(['held-1', 'late-steer-msg'])
  })

  it('recovers stale steer while stopping or busy, and recovers sendNow when a turn started concurrently', async () => {
    const s = await setup()
    const gate = deferred<void>()
    const steerGate = deferred<void>()
    const steer = vi.fn<AgentSteer>(async () => {
      await steerGate.promise
    })
    const run = vi.fn<AgentAdapter['run']>(async (input) => {
      input.onSession('race-session')
      input.onSteer?.(steer)
      await gate.promise
      input.onText('Done')
    })
    vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })

    const active = await s.tasks.start(s.task.id)
    try {
      await waitForRuntime(() => expect(run).toHaveBeenCalledTimes(1))
      const runId = s.store.task(s.task.id).activeRunId!

      // Race A: SendNow arrives while agent is already running -> 409 -> automatic stage fallback with same messageId!
      const directRes = await s.postJson('/api/tasks/message', {
        id: s.task.id,
        messageId: 'raced-send-now',
        text: 'Thought thread was idle',
        sendNow: true,
      })
      expect(directRes.status).toBe(409)
      const directFallback = resolveComposerSendRaceFallback(
        'sendNow',
        toHttpError(directRes.status, directRes.payload),
        FULL_CAPS,
      )
      expect(directFallback).toEqual({ endpoint: '/api/tasks/message', queueOnly: true })
      const stagedFallback = await s.postJson('/api/tasks/message', {
        id: s.task.id,
        messageId: 'raced-send-now',
        text: 'Thought thread was idle',
        queueOnly: true,
      })
      expect(stagedFallback.status).toBe(200)
      expect(s.store.task(s.task.id).queuePaused).toBe(true)
      expect(s.store.task(s.task.id).queue?.map((m) => m.id)).toEqual(['raced-send-now'])

      // Race B: Second steer arrives while first steer is in flight -> 409 -> automatic preserveQueuePause fallback!
      const firstSteer = s.postJson('/api/tasks/steer', {
        id: s.task.id,
        messageId: 'steer-1',
        text: 'First steer',
        runId,
      })
      await waitForRuntime(() => expect(steer).toHaveBeenCalledTimes(1))
      const busySteer = await s.postJson('/api/tasks/steer', {
        id: s.task.id,
        messageId: 'steer-2',
        text: 'Second steer while first applies',
        runId,
      })
      expect(busySteer.status).toBe(409)
      const steerFallback = resolveComposerSendRaceFallback(
        'steer',
        toHttpError(busySteer.status, busySteer.payload),
        FULL_CAPS,
      )
      expect(steerFallback).toEqual({ endpoint: '/api/tasks/message', preserveQueuePause: true })
      const queuedSteer = await s.postJson('/api/tasks/message', {
        id: s.task.id,
        messageId: 'steer-2',
        text: 'Second steer while first applies',
        preserveQueuePause: true,
      })
      expect(queuedSteer.status).toBe(200)
      expect(s.store.task(s.task.id).queuePaused).toBe(true)
      // While steer-1 is still being delivered to the provider, it remains marked steering at the front.
      expect(s.store.task(s.task.id).queue?.map((m) => m.id)).toEqual([
        'steer-1',
        'raced-send-now',
        'steer-2',
      ])

      steerGate.resolve()
      expect((await firstSteer).status).toBe(200)
      gate.resolve()
      await active.done
      // Neither fallback woke the paused queue after the active run completed.
      expect(run).toHaveBeenCalledTimes(1)
      expect(s.store.task(s.task.id).queuePaused).toBe(true)
      expect(s.store.task(s.task.id).queue?.map((m) => m.id)).toEqual(['raced-send-now', 'steer-2'])
    } finally {
      steerGate.resolve()
      gate.resolve()
    }
  })
})
