import { withdrawWorkflowQuestion, moveAutomationTarget } from './workflow-question-ops.js'
import { canResumeSetup, storedRunSchema } from './run-state.js'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { GithubTriggers } from './github-triggers.js'
import { GithubEvents } from './github-events.js'
import type { GitService } from '../scm/git/git.js'
import { TitleGeneration } from '../agents/tasks/title-generation'
import { deferred, runtimeIntegration, waitForRuntime as waitForJob } from '../testing/integration'
import { defaultGithubTrigger, defaultTaskHarness } from '@dovo/protocol'
import { decode, questionPromptSchema, taskFamilyRunToken } from '@dovo/protocol'
import { HttpError } from '../errors.js'
import type { AgentRun, AgentAdapter } from '../agents/execution/types'
import { beforeEach, afterEach, expect, it, vi } from 'vite-plus/test'
import { join } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { startRuntime } from '../index'
import { fixture } from '../testing/fixture'
import { responses, runAuditSchema, type Automation, type AutomationData } from '@dovo/protocol'
import { Jobs } from './jobs.js'
import { ManagedPolicy } from '../policy/managed-policy.js'
// These integration tests run real Git checkout/checkpoint subprocesses.
vi.setConfig(runtimeIntegration)
const cleanups: Array<() => Promise<void>> = []
async function databaseFile(name: string) {
  // Checkpoints must never stage the runtime's live SQLite/WAL files as project changes.
  const directory = await mkdtemp(join(tmpdir(), 'dovo-jobs-data-'))
  cleanups.push(() =>
    rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
  )
  return join(directory, name)
}
beforeEach(() => {
  vi.spyOn(TitleGeneration.prototype, 'generate').mockResolvedValue({
    title: 'Generated automation title',
  })
})
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})
it('deletes idle automations through the API, retaining history and rejecting active runs', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const token = 'automation-delete-owner-token-at-least-32-characters'
  const runtime = await startRuntime({
    databasePath: await databaseFile('delete.sqlite'),
    ownerToken: token,
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => ({ ...f.workspace, automations: [createFlow()] }))
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => run.onText('Done'),
  })
  const post = (path: string, input: unknown, credential = token) =>
    fetch(`http://127.0.0.1:${runtime.port}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
  expect((await post('/api/jobs/delete', { id: 'flow' }, 'invalid')).status).toBe(401)
  expect((await post('/api/jobs/delete', { id: '' })).status).toBe(400)
  const hook = decode(
    responses.webhook,
    await (await post('/api/jobs/webhook-secret', { id: 'flow' })).json(),
  )
  const id = s.jobs.start('flow')
  await waitForJob(() => expect(s.jobs.detail(id).status).toBe('waiting'))
  expect((await post('/api/jobs/delete', { id: 'flow' })).status).toBe(409)
  expect(s.store.get().automations).toHaveLength(1)
  s.jobs.approve(id, true)
  await waitForJob(() => expect(s.jobs.detail(id).status).toBe('completed'))
  const threads = s.store.get().tasks.map((task) => task.id)
  expect((await post('/api/jobs/delete', { id: 'flow' })).status).toBe(200)
  expect(s.store.get().automations).toEqual([])
  expect(s.jobs.detail(id).status).toBe('completed')
  expect(s.store.get().tasks.map((task) => task.id)).toEqual(threads)
  expect(s.db.prepare('SELECT value FROM documents WHERE id=?').get('webhook:flow')).toBeUndefined()
  expect((await post('/api/jobs/delete', { id: 'flow' })).status).toBe(200)
  expect((await post('/api/jobs/run', { id: 'flow' })).status).toBe(404)
  expect((await post(hook.path, {}, hook.secret)).status).not.toBe(200)
})
it('keeps a saved webhook review paused while policy blocks its resumption', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: await databaseFile('policy-webhook.sqlite'),
    ownerToken: 'test-owner-token-with-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  runtime.services.store.update(() => ({ ...f.workspace, automations: [createFlow()] }))
  vi.spyOn(runtime.services.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => run.onText('Done'),
  })
  const id = runtime.services.jobs.start('flow', 'webhook:delivery')
  await waitForJob(() => expect(runtime.services.jobs.detail(id).status).toBe('waiting'))
  const blocked = new Jobs(
    runtime.services.db,
    runtime.services.store,
    runtime.services.tasks,
    undefined,
    undefined,
    undefined,
    new ManagedPolicy({ schemaVersion: 1, organization: 'Test', limits: { webhookTasks: false } }),
  )
  try {
    expect(() => blocked.approve(id, true)).toThrow(/policy/)
    expect(blocked.detail(id).status).toBe('waiting')
  } finally {
    await blocked.shutdown()
  }
  runtime.services.jobs.approve(id, true)
  await waitForJob(() => expect(runtime.services.jobs.detail(id).status).toBe('completed'))
})
it('keeps automation names well-formed in the worker message source', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'test-owner-token-with-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  const prefix = 'a'.repeat(399)
  const flow = { ...createFlow(), name: `${prefix}🚀` }
  s.store.update(() => ({ ...f.workspace, automations: [flow] }))
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => run.onText('Done'),
  })
  const id = s.jobs.start(flow.id)
  await waitForJob(() => expect(s.jobs.detail(id).status).toBe('waiting'))
  const [worker] = s.jobs.detail(id).taskIds
  expect(s.store.task(worker).messages[0].source).toEqual({
    kind: 'automation',
    automationId: flow.id,
    runId: id,
    title: prefix,
  })
  expect(s.jobs.detail(id).flow.name).toBe(flow.name)
})
it(
  'persists review gates across restart and deduplicates external deliveries',
  {
    timeout: 15000,
  },
  async () => {
    const f = await fixture()
    cleanups.push(f.cleanup)
    const options = {
      databasePath: await databaseFile('runtime.sqlite'),
      ownerToken: 'test-owner-token-with-at-least-32-characters',
      port: 0,
    }
    let runtime = await startRuntime(options)
    cleanups.push(() => runtime.close())
    const flow = createFlow()
    runtime.services.store.update(() => ({
      ...f.workspace,
      automations: [flow],
    }))
    vi.spyOn(runtime.services.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => run.onText('Done'),
    })
    const id = runtime.services.jobs.start('flow', 'delivery-1')
    await waitForJob(() => {
      const job = runtime.services.jobs.list()[0]
      expect({ status: job.status, error: job.error }).toEqual({
        status: 'waiting',
        error: undefined,
      })
    })
    expect(runtime.services.jobs.list()[0].taskIds).toHaveLength(1)
    const automationTask = runtime.services.store.task(runtime.services.jobs.list()[0].taskIds[0])
    expect(automationTask.messages[0].source).toEqual({
      kind: 'automation',
      automationId: flow.id,
      runId: id,
      title: flow.name,
    })
    expect(
      runtime.services.activity
        .list('', 'job', 0)
        .events.some((e) => e.summary.endsWith('waiting')),
    ).toBe(true)
    expect(
      runtime.services.activity
        .list('', 'agent', 0)
        .events.some((e) => e.summary.endsWith('turn started')),
    ).toBe(true)
    await runtime.services.jobs.shutdown()
    expect(() => runtime.services.jobs.approve(id, true)).toThrow('Runtime is shutting down')
    expect(() => runtime.services.jobs.approve(id, false)).toThrow('Runtime is shutting down')
    expect(runtime.services.jobs.list()[0].status).toBe('waiting')
    await runtime.close()
    runtime = await startRuntime(options)
    expect(runtime.services.jobs.list()[0].status).toBe('waiting')
    runtime.services.jobs.approve(id, true)
    await waitForJob(() => expect(runtime.services.jobs.list()[0].status).toBe('completed'))
    expect(() => runtime.services.jobs.start('flow', 'delivery-1')).toThrow('already delivered')
  },
)
function createFlow(): Automation {
  const base: AutomationData = {
    kind: 'trigger',
    label: 'Trigger',
    trigger: 'manual',
    schedule: '',
    timezone: 'UTC',
    objective: 'Do work',
    agentId: 'agent',
    repositoryId: 'repo',
  }
  const flow: Automation = {
    id: 'flow',
    name: 'Test',
    nodes: ['trigger', 'task', 'review'].map((id, index) => ({
      id,
      type: 'automation',
      position: {
        x: index * 100,
        y: 0,
      },
      data: {
        ...base,
        kind: index === 0 ? 'trigger' : index === 1 ? 'task' : 'review',
      },
    })),
    edges: [
      {
        id: 'one',
        source: 'trigger',
        target: 'task',
      },
      {
        id: 'two',
        source: 'task',
        target: 'review',
      },
    ],
  }
  return flow
}

async function pricingRun(mode: 'missing' | 'free' | 'time' | 'tokens' | 'rerouted' | 'repriced') {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'pricing-test-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  const flow = createFlow()
  flow.policy = {
    costUsd: 1,
    ...(mode === 'time' ? { minutes: 5 } : mode === 'tokens' ? { tokens: 1000 } : {}),
  }
  s.store.update(() => ({
    ...f.workspace,
    agents: f.workspace.agents.map((agent) => ({ ...agent, model: 'unknown-private-model' })),
    automations: [flow],
  }))
  if (mode === 'free' || mode === 'rerouted' || mode === 'repriced')
    s.store.usagePricing.setOverride('unknown-private-model', {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    })
  const run = vi.fn<AgentAdapter['run']>().mockImplementation(async (input) => {
    input.onSession('provider-session')
    if (mode === 'rerouted') input.onEvent?.('model/rerouted', { toModel: 'unpriced-reroute' })
    input.onEvent?.('thread/tokenUsage/updated', {
      threadId: 'provider-session',
      tokenUsage: {
        total: { inputTokens: 10, outputTokens: 2, cachedInputTokens: 0, totalTokens: 12 },
        last: { inputTokens: 10, outputTokens: 2, cachedInputTokens: 0, totalTokens: 12 },
      },
    })
    input.onText('Done')
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const id = s.jobs.start('flow')
  await waitForJob(() =>
    expect(s.jobs.detail(id).status).toBe(
      mode === 'missing' || mode === 'rerouted' ? 'failed' : 'waiting',
    ),
  )
  return { s, id, run }
}

it('refuses an unpriced model before launching a cost-only worker', async () => {
  const { s, id, run } = await pricingRun('missing')
  expect(run).not.toHaveBeenCalled()
  expect(s.jobs.detail(id).error).toContain('no usable price')
})
it.each(['time', 'tokens'] as const)(
  'allows unpriced usage with a separate %s limit',
  async (mode) => {
    const { s, id, run } = await pricingRun(mode)
    expect(run).toHaveBeenCalledTimes(1)
    s.jobs.approve(id, true)
    await waitForJob(() => expect(s.jobs.detail(id).status).toBe('completed'))
    const audit = decode(runAuditSchema, s.jobs.audit(id))
    expect(audit.tokens).toBe(12)
    expect(audit.usageIncomplete).toBe(true)
  },
)
it('accepts explicit free pricing and reprices the saved audit after a price change', async () => {
  const { s, id, run } = await pricingRun('free')
  expect(run).toHaveBeenCalledTimes(1)
  s.jobs.approve(id, true)
  await waitForJob(() => expect(s.jobs.detail(id).status).toBe('completed'))
  const audit = decode(runAuditSchema, s.jobs.audit(id))
  expect(audit.tokens).toBe(12)
  expect(audit.usageIncomplete).toBe(false)
  expect(audit.estimatedCostUsd).toBe(0)
  s.store.usagePricing.setOverride('unknown-private-model', {
    input: 100,
    output: 100,
    cacheRead: 0,
    cacheWrite: 0,
  })
  expect(s.jobs.audit(id).estimatedCostUsd).toBeCloseTo(0.0012)
})
it('stops cost-only work after the provider reroutes to an unpriced model', async () => {
  const { s, id, run } = await pricingRun('rerouted')
  expect(run).toHaveBeenCalledTimes(1)
  expect(s.jobs.detail(id).error).toContain('usage has no usable price')
})
it('enforces a cost budget with current prices', async () => {
  const { s, id } = await pricingRun('repriced')
  s.store.usagePricing.setOverride('unknown-private-model', {
    input: 1000000,
    output: 1000000,
    cacheRead: 0,
    cacheWrite: 0,
  })
  s.jobs.enforceBudgets()
  expect(s.jobs.detail(id).status).toBe('failed')
  expect(s.jobs.detail(id).error).toContain('estimated cost budget reached')
})
it('fires due schedules and authenticates webhook payload delivery', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const token = 'test-owner-token-with-at-least-32-characters'
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: token,
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.jobs.dispose()
  const flow = createFlow()
  flow.enabled = true
  flow.nodes[0].data.trigger = 'schedule'
  flow.nodes[0].data.schedule = '* * * * *'
  s.store.update(() => ({
    ...f.workspace,
    automations: [flow],
  }))
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => run.onText('Done'),
  })
  const now = Date.parse('2026-09-07T12:00:00Z')
  s.jobs.tick(now)
  expect(s.jobs.list()).toHaveLength(0)
  s.store.update((workspace) => ({
    ...workspace,
    automations: workspace.automations.map((automation) => ({
      ...automation,
      nodes: automation.nodes.map((node) =>
        node.data.kind === 'trigger'
          ? { ...node, data: { ...node.data, schedule: '0 * * * * *' } }
          : node,
      ),
    })),
  }))
  s.jobs.tick(now + 60000)
  await waitForJob(() => expect(s.jobs.list()[0].status).toBe('waiting'))
  s.jobs.approve(s.jobs.list()[0].id, true)
  await waitForJob(() => expect(s.jobs.list()[0].status).toBe('completed'))
  s.jobs.tick(now + 60000)
  expect(s.jobs.list()).toHaveLength(1)
  s.store.update((w) => ({
    ...w,
    automations: w.automations.map((a) => ({
      ...a,
      nodes: a.nodes.map((n) =>
        n.data.kind === 'trigger'
          ? {
              ...n,
              data: {
                ...n.data,
                trigger: 'webhook',
              },
            }
          : n,
      ),
    })),
  }))
  const post = (path: string, credential: string, payload: unknown) =>
    fetch(`http://127.0.0.1:${runtime.port}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${credential}`,
        'Content-Type': 'application/json',
        'X-Idempotency-Key': 'delivery-test',
      },
      body: JSON.stringify(payload),
    })
  const hook = decode(
    responses.webhook,
    await (
      await post('/api/jobs/webhook-secret', token, {
        id: flow.id,
      })
    ).json(),
  )
  expect((await post(hook.path, 'wrong', {})).status).toBe(401)
  expect(
    (
      await post(hook.path, hook.secret, {
        issue: 42,
      })
    ).status,
  ).toBe(200)
  expect(s.activity.list('Webhook received', 'integration', 0).events[0].payload).toContain('42')
  await waitForJob(() => expect(s.jobs.list()[0].status).toBe('waiting'))
  expect(s.store.task(s.jobs.list()[0].taskIds[0]).messages[0].text).toContain('"issue": 42')
  s.jobs.approve(s.jobs.list()[0].id, true)
  await waitForJob(() => expect(s.jobs.list()[0].status).toBe('completed'))
  expect(
    (
      await post(hook.path, hook.secret, {
        issue: 42,
      })
    ).status,
  ).toBe(409)
  const runId = s.jobs.list()[0].id
  s.store.update((w) => ({
    ...w,
    automations: w.automations.map((item) => ({ ...item, enabled: false })),
  }))
  expect((await post(hook.path, hook.secret, {})).status).toBe(409)
  const history = decode(
    responses.webhookHistory,
    await (await post('/api/jobs/webhook-history', token, { id: flow.id })).json(),
  )
  expect(history.map(({ disposition, runId }) => [disposition, runId])).toEqual([
    ['paused', null],
    ['duplicate', runId],
    ['accepted', runId],
  ])
  expect(JSON.stringify(history)).not.toMatch(/issue|delivery-test/)
})
it('isolates broken schedules and resets due times when trigger modes change', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'test-owner-token-with-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.jobs.dispose()
  const valid = createFlow()
  valid.enabled = true
  valid.nodes[0].data.trigger = 'schedule'
  valid.nodes[0].data.schedule = '* * * * *'
  const broken = structuredClone(valid)
  broken.id = 'broken'
  broken.nodes[0].data.schedule = 'invalid'
  s.store.update(() => ({
    ...f.workspace,
    automations: [broken, valid],
  }))
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => run.onText('Done'),
  })
  const now = Date.parse('2026-09-07T12:00:00Z')
  s.jobs.tick(now)
  s.jobs.tick(now + 60000)
  await waitForJob(() => expect(s.jobs.list()[0]?.status).toBe('waiting'))
  expect(s.jobs.list()[0].automationId).toBe(valid.id)
  expect(errors).toHaveBeenCalledTimes(1)
  const id = s.jobs.list()[0].id
  await s.jobs.cancel(id)
  expect(s.jobs.list()[0].waitingNodeId).toBeUndefined()
  expect(() => s.jobs.cancel(id)).toThrow('already finished')
  const changeTrigger = (trigger: 'manual' | 'schedule') =>
    s.store.update((w) => ({
      ...w,
      automations: w.automations.map((flow) =>
        flow.id === valid.id
          ? {
              ...flow,
              nodes: flow.nodes.map((node) =>
                node.data.kind === 'trigger'
                  ? {
                      ...node,
                      data: {
                        ...node.data,
                        trigger,
                      },
                    }
                  : node,
              ),
            }
          : flow,
      ),
    }))
  changeTrigger('manual')
  s.jobs.tick(now + 90000)
  changeTrigger('schedule')
  s.jobs.tick(now + 180000)
  expect(s.jobs.list()).toHaveLength(1)
  s.jobs.tick(now + 240000)
  await waitForJob(() => expect(s.jobs.list()[0]?.status).toBe('waiting'))
  expect(s.jobs.list()).toHaveLength(2)
})
it('does not advance a cancelled task into a review gate', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'test-owner-token-with-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => ({
    ...f.workspace,
    automations: [createFlow()],
  }))
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) =>
      new Promise<void>((_resolve, reject) =>
        run.signal.addEventListener('abort', () => reject(run.signal.reason), {
          once: true,
        }),
      ),
  })
  const id = s.jobs.start('flow')
  await waitForJob(() =>
    expect(s.store.get().tasks.some((task) => task.status === 'running')).toBe(true),
  )
  await s.jobs.cancel(id)
  await waitForJob(() =>
    expect(s.store.get().tasks.find((task) => task.origin === 'flow')?.status).toBe('cancelled'),
  )
  expect(s.jobs.list()[0].status).toBe('cancelled')
  expect(s.jobs.list()[0].completedNodes).not.toContain('task')
})
it('retries only the failed task and confirms the earlier review without advancing the next', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'test-owner-token-with-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  const flow = createFlow()
  flow.nodes[1].data.objective = 'First step'
  flow.nodes.splice(
    2,
    0,
    {
      ...structuredClone(flow.nodes[2]),
      id: 'middle-review',
      data: {
        ...flow.nodes[2].data,
        label: 'Approve first step',
      },
    },
    {
      ...structuredClone(flow.nodes[1]),
      id: 'second-task',
      data: {
        ...flow.nodes[1].data,
        label: 'Second step',
        objective: 'Second step',
      },
    },
  )
  flow.edges = [
    {
      id: 'one',
      source: 'trigger',
      target: 'task',
    },
    {
      id: 'two',
      source: 'task',
      target: 'middle-review',
    },
    {
      id: 'three',
      source: 'middle-review',
      target: 'second-task',
    },
    {
      id: 'four',
      source: 'second-task',
      target: 'review',
    },
  ]
  s.store.update(() => ({
    ...f.workspace,
    automations: [flow],
  }))
  let fail = true
  const execute = vi.fn<AgentAdapter['run']>(async (run) => {
    if (run.prompt.includes('Second step') && fail) {
      run.onSession('second-step-session')
      run.onText('Partial work')
      throw new Error('Provider disconnected')
    }
    run.onText('Done')
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: execute,
  })
  const id = s.jobs.startManual(flow.id, 'request-one')
  await waitForJob(() => expect(s.jobs.list()[0].waitingNodeId).toBe('middle-review'))
  const review = (nodeId: string, allow = true) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/jobs/review`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-owner-token-with-at-least-32-characters',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ id, nodeId, attempt: 1, allow }),
    })
  expect((await review('middle-review')).status).toBe(200)
  await waitForJob(() => expect(s.jobs.list()[0].status).toBe('failed'))
  const failed = s.jobs.list()[0]
  expect(failed.failedNodeId).toBe('second-task')
  expect(failed.currentNodeId).toBeUndefined()
  expect(failed.finishedAt).toBeTypeOf('string')
  expect(failed.steps?.find((step) => step.nodeId === 'second-task')).toMatchObject({
    status: 'failed',
    attempt: 1,
    error: 'Provider disconnected',
    taskId: failed.taskIds[1],
    startedAt: expect.any(String),
    finishedAt: expect.any(String),
  })
  expect(failed.completedNodes).toEqual(['trigger', 'task', 'middle-review'])
  s.store.update((workspace) => ({
    ...workspace,
    automations: workspace.automations.map((automation) => ({
      ...automation,
      nodes: automation.nodes.map((node) =>
        node.id === 'second-task'
          ? { ...node, data: { ...node.data, objective: 'Instructions edited after the failure' } }
          : node,
      ),
    })),
  }))
  fail = false
  expect(s.jobs.retry(id)).toBe(id)
  await waitForJob(() => expect(s.jobs.list()[0].waitingNodeId).toBe('review'))
  const retried = s.jobs.list()[0]
  expect(retried.taskIds).toEqual(failed.taskIds)
  expect(s.store.get().tasks).toHaveLength(2)
  expect(execute).toHaveBeenCalledTimes(3)
  expect(execute.mock.calls[2][0].sessionId).toBe('second-step-session')
  expect(execute.mock.calls[2][0].cwd).toBe(execute.mock.calls[1][0].cwd)
  // Dovo's tool connection is rebound to each attempt without changing the provider session.
  const stableAgent = (agent: AgentRun['agent']) => ({
    ...agent,
    resources: agent.resources && {
      ...agent.resources,
      mcpServers: agent.resources.mcpServers.map((server) =>
        server.name === 'dovo_task'
          ? {
              ...server,
              envValues: Object.fromEntries(
                Object.entries(server.envValues ?? {}).filter(
                  ([key]) => key !== 'DOVO_TASK_RUN_ID',
                ),
              ),
            }
          : server,
      ),
    },
  })
  expect(stableAgent(execute.mock.calls[2][0].agent)).toEqual(
    stableAgent(execute.mock.calls[1][0].agent),
  )
  // Output proves this request was accepted; resume its saved session without resending it.
  expect(execute.mock.calls[2][0].prompt).toContain('Continue the task')
  expect(execute.mock.calls[2][0].prompt).not.toContain('Second step')
  expect(retried.attempt).toBe(2)
  expect(retried.steps?.find((step) => step.nodeId === 'task')).toEqual(
    failed.steps?.find((step) => step.nodeId === 'task'),
  )
  expect(retried.steps?.find((step) => step.nodeId === 'middle-review')).toEqual(
    failed.steps?.find((step) => step.nodeId === 'middle-review'),
  )
  expect(retried.steps?.find((step) => step.nodeId === 'second-task')).toMatchObject({
    status: 'completed',
    attempt: 2,
    taskId: failed.taskIds[1],
  })
  expect((await review('middle-review')).status).toBe(200)
  expect((await review('middle-review', false)).status).toBe(409)
  expect(s.jobs.detail(id).waitingNodeId).toBe('review')
  expect((await review('review')).status).toBe(200)
  await waitForJob(() => expect(s.jobs.list()[0].status).toBe('completed'))
  const taskId = randomUUID()
  const explain = (attempt: number) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/jobs/explain`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-owner-token-with-at-least-32-characters',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ id, attempt, taskId }),
    })
  const draft = await explain(1)
  expect(draft.status).toBe(200)
  expect(await draft.json()).toEqual({ taskId })
  expect((await explain(1)).status).toBe(200)
  expect((await explain(2)).status).toBe(409)
  const explanation = s.store.task(taskId)
  expect(explanation).toMatchObject({
    status: 'draft',
    messages: [],
    harness: { permission: 'read-only' },
  })
  expect(explanation.draft).toContain('Provider disconnected')
  expect(explanation.draft).toContain('Second step')
  expect(explanation.draft).not.toContain('Instructions edited after the failure')
  expect(execute).toHaveBeenCalledTimes(3)
})
it('keeps a later manual answer out of an automation retry and its downstream input', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const token = 'automation-test-owner-token-at-least-32-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  cleanups.push(runtime.close)
  const s = runtime.services
  const flow = createFlow()
  flow.nodes.push({
    ...flow.nodes[1],
    id: 'downstream',
    data: { ...flow.nodes[1].data, objective: 'Process result', inputFrom: ['task'] },
  })
  flow.edges.push({ id: 'downstream-edge', source: 'review', target: 'downstream' })
  s.store.update(() => ({ ...f.workspace, automations: [flow] }))
  const prompts: string[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      prompts.push(run.prompt)
      if (prompts.length === 1) throw new Error('Original step failed')
      run.onText(prompts.length === 2 ? 'Manual answer' : 'Automation answer')
    },
  })
  const id = s.jobs.start(flow.id)
  await waitForJob(() => expect(s.jobs.detail(id).status).toBe('failed'))
  const original = s.jobs.detail(id).taskIds[0]
  const manual = await fetch(`http://127.0.0.1:${runtime.port}/api/tasks/message`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: original, messageId: 'manual-turn', text: 'Manual question' }),
  })
  expect(manual.status).toBe(200)
  await waitForJob(() => {
    expect(s.store.taskSummary(original).status).toBe('review')
    expect(s.tasks.hasWorkingFamily(original)).toBe(false)
  })
  s.jobs.retry(id)
  await waitForJob(() => expect(s.jobs.detail(id).waitingNodeId).toBe('review'))
  expect(s.jobs.detail(id).steps?.find(({ nodeId }) => nodeId === 'task')?.taskId).not.toBe(
    original,
  )
  s.jobs.approve(id, true)
  await waitForJob(() => expect(s.jobs.detail(id).status).toBe('completed'))
  expect(prompts).toHaveLength(4)
  expect(prompts[3]).toContain('Automation answer')
  expect(prompts[3]).not.toContain('Manual answer')
})

it('cancels during checkout preparation and retries the same unfinished task', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'test-owner-token-with-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => ({
    ...f.workspace,
    automations: [createFlow()],
  }))
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const directory = s.checkouts.directory.bind(s.checkouts)
  vi.spyOn(s.checkouts, 'directory').mockImplementationOnce(async (id) => {
    await gate
    return directory(id)
  })
  const execute = vi.fn<AgentAdapter['run']>(async (run) => run.onText('Done'))
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: execute,
  })
  const id = s.jobs.start('flow')
  await waitForJob(() => expect(s.store.get().tasks[0]?.runPhase).toBe('preparing'))
  const taskId = s.jobs.list()[0].taskIds[0]
  await s.jobs.cancel(id)
  expect(() => s.jobs.retry(id)).toThrow('Wait for the current step to stop')
  release()
  await waitForJob(() => expect(s.store.task(taskId).status).toBe('cancelled'))
  expect(execute).not.toHaveBeenCalled()
  expect(s.jobs.list()[0].steps?.find((step) => step.nodeId === 'task')).toMatchObject({
    status: 'cancelled',
    taskId,
    finishedAt: expect.any(String),
  })
  // Cancellation marks the task before the preparation fiber has finished cleanup.
  await waitForJob(() => expect(() => s.jobs.requireIdle('flow')).not.toThrow())
  s.jobs.retry(id)
  await waitForJob(() => expect(s.jobs.list()[0].status).toBe('waiting'))
  expect(s.jobs.list()[0].taskIds).toEqual([taskId])
  expect(execute).toHaveBeenCalledTimes(1)
})
it('accepts manual requests atomically and returns the same run after response loss or restart', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const token = 'test-owner-token-with-at-least-32-characters'
  const options = {
    databasePath: join(f.directory, 'manual.sqlite'),
    ownerToken: token,
    port: 0,
  }
  let runtime = await startRuntime(options)
  cleanups.push(() => runtime.close())
  const flow = createFlow()
  flow.edges = [
    {
      id: 'one',
      source: 'trigger',
      target: 'review',
    },
    {
      id: 'two',
      source: 'review',
      target: 'task',
    },
  ]
  runtime.services.store.update(() => ({
    ...f.workspace,
    automations: [flow],
  }))
  runtime.services.db.exec(
    "CREATE TRIGGER fail_job_acceptance BEFORE INSERT ON job_runs BEGIN SELECT RAISE(ABORT, 'fixture write failure'); END",
  )
  expect(() => runtime.services.jobs.startManual('flow', 'request')).toThrow(
    'fixture write failure',
  )
  expect(runtime.services.jobs.list()).toHaveLength(0)
  expect(runtime.services.db.prepare('SELECT * FROM deliveries').all()).toHaveLength(0)
  runtime.services.db.exec('DROP TRIGGER fail_job_acceptance')
  const post = () =>
    fetch(`http://127.0.0.1:${runtime.port}/api/jobs/run`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        id: 'flow',
        requestId: 'request',
      }),
    })
  const responses = await Promise.all([post(), post()])
  expect(responses.map((response) => response.status)).toEqual([200, 200])
  const accepted = await Promise.all(responses.map((response) => response.json()))
  expect(accepted[1]).toEqual(accepted[0])
  expect(runtime.services.jobs.list()).toHaveLength(1)
  expect(() => runtime.services.jobs.startManual('flow', 'another-request')).toThrow(
    'already has an active run',
  )
  await runtime.close()
  runtime = await startRuntime(options)
  const replay = await post()
  expect(replay.status).toBe(200)
  expect(await replay.json()).toEqual(accepted[0])
  expect(runtime.services.jobs.list()[0].status).toBe('waiting')
  expect(runtime.services.store.get().tasks).toHaveLength(0)
})
it('admits queued manual runs in order after restart and keeps delivery receipts', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const token = 'automation-queue-owner-token-at-least-32-characters'
  const options = { databasePath: await databaseFile('queue.sqlite'), ownerToken: token, port: 0 }
  let runtime = await startRuntime(options)
  cleanups.push(() => runtime.close())
  const flow = createFlow()
  flow.policy = { concurrencyLimit: 2, concurrencyPool: 'builders' }
  flow.edges = [
    { id: 'one', source: 'trigger', target: 'review' },
    { id: 'two', source: 'review', target: 'task' },
  ]
  const exclusive = {
    ...structuredClone(flow),
    id: 'exclusive',
    policy: { concurrencyLimit: 1, concurrencyPool: 'builders' },
  }
  runtime.services.store.update(() => ({ ...f.workspace, automations: [flow, exclusive] }))
  const post = (action: string, input: object) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/jobs/${action}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
  const start = async (requestId: string, id = flow.id) => {
    const response = await post('run', { id, requestId })
    expect(response.status).toBe(200)
    return decode(responses.job, await response.json()).id
  }
  const first = await start('first')
  const second = await start('second')
  const third = await start('third', exclusive.id)
  const fourth = await start('fourth')
  const detail = (id: string) => runtime.services.jobs.detail(id)
  const assertFirstTwo = () => {
    expect(detail(first).waitingNodeId).toBe('review')
    expect(detail(second).waitingNodeId).toBe('review')
    expect(detail(third).queuedForAdmission).toBe(true)
    expect(detail(fourth).queuedForAdmission).toBe(true)
  }
  runtime.services.jobs.tick()
  await waitForJob(assertFirstTwo)
  expect((await post('review', { id: third, allow: true })).status).toBe(409)
  await runtime.close()
  runtime = await startRuntime(options)
  runtime.services.jobs.tick()
  assertFirstTwo()
  expect(await start('third', exclusive.id)).toBe(third)
  expect((await post('cancel', { id: first })).status).toBe(200)
  runtime.services.jobs.tick()
  expect(detail(third).queuedForAdmission).toBe(true)
  expect(detail(fourth).queuedForAdmission).toBe(true)
  expect((await post('cancel', { id: second })).status).toBe(200)
  runtime.services.jobs.tick()
  await waitForJob(() => expect(detail(third).waitingNodeId).toBe('review'))
  expect(detail(third).queuedForAdmission).toBeUndefined()
  expect(detail(fourth).queuedForAdmission).toBe(true)
  expect((await post('cancel', { id: fourth })).status).toBe(200)
  expect((await post('cancel', { id: third })).status).toBe(200)
  runtime.services.jobs.tick()
  expect(detail(fourth)).toMatchObject({ status: 'cancelled', taskIds: [] })
  expect(runtime.services.jobs.list()).toHaveLength(4)
})
it('holds a cancelled run slot while its worker is still stopping', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'test-owner-token-with-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const { jobs, agents, store } = runtime.services
  const flow = createFlow()
  flow.policy = { concurrencyLimit: 1 }
  store.update(() => ({ ...f.workspace, automations: [flow] }))
  let exit!: () => void
  const stopping = new Promise<void>((resolve) => {
    exit = resolve
  })
  cleanups.push(async () => exit())
  let started = 0
  let aborted = false
  vi.spyOn(agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      if (++started === 1) {
        run.signal.addEventListener(
          'abort',
          () => {
            aborted = true
          },
          { once: true },
        )
        await stopping
      } else run.onText('Next run')
    },
  })
  const first = jobs.startManual(flow.id, 'first')
  const next = jobs.startManual(flow.id, 'next')
  jobs.tick()
  await waitForJob(() => expect(started).toBe(1))
  await jobs.cancel(first)
  await waitForJob(() => expect(aborted).toBe(true))
  jobs.tick()
  expect(jobs.detail(next).queuedForAdmission).toBe(true)
  expect(started).toBe(1)
  exit()
  await waitForJob(() => {
    jobs.tick()
    expect(jobs.detail(next).waitingNodeId).toBe('review')
  })
  expect(started).toBe(2)
})
it.each(['ready', 'paused'])('restores step order with the first request %s', async (state) => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const options = {
    databasePath: await databaseFile('step-pool.sqlite'),
    ownerToken: 'test-owner-token-with-at-least-32-characters',
    port: 0,
  }
  let runtime = await startRuntime(options)
  cleanups.push(() => runtime.close())
  const flow = createFlow()
  flow.policy = { concurrencyLimit: 3, concurrencyPool: 'builders' }
  flow.nodes[1].data.stepPool = { name: 'builders', limit: 1 }
  const gated = {
    ...structuredClone(flow),
    id: 'gated',
    edges: [
      { id: 'one', source: 'trigger', target: 'review' },
      { id: 'two', source: 'review', target: 'task' },
    ],
  }
  const later = { ...structuredClone(flow), id: 'later' }
  runtime.services.store.update(() => ({ ...f.workspace, automations: [flow, gated, later] }))
  let exit!: () => void
  const worker = new Promise<void>((resolve) => {
    exit = resolve
  })
  let started = 0
  let aborted = false
  vi.spyOn(runtime.services.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async ({ signal }) => {
      started++
      signal.addEventListener(
        'abort',
        () => {
          aborted = true
        },
        { once: true },
      )
      await worker
    },
  })
  cleanups.push(async () => exit())
  const jobs = () => runtime.services.jobs
  const tick = () => jobs().tick()
  const detail = (id: string) => jobs().detail(id)
  const control = async (action: 'pause' | 'resume', id: string) => {
    const response = await fetch(`http://127.0.0.1:${runtime.port}/api/jobs/${action}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${options.ownerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ id }),
    })
    expect(response.status).toBe(200)
  }
  const enqueue = (id: string) =>
    waitForJob(() => {
      tick()
      expect(detail(id)).toMatchObject({ status: 'waiting', waitingForStepPool: 'builders' })
      expect(detail(id).waitingNodeId).toBeUndefined()
      expect(detail(id).taskIds).toHaveLength(0)
    })
  const holder = jobs().start(flow.id)
  const olderRun = jobs().start(gated.id)
  await waitForJob(() => {
    tick()
    expect(detail(olderRun).waitingNodeId).toBe('review')
    expect(started).toBe(1)
  })
  const firstStepRequest = jobs().start(later.id)
  await enqueue(firstStepRequest)
  jobs().approve(olderRun, true)
  await enqueue(olderRun)
  if (state === 'paused') await control('pause', firstStepRequest)
  expect(() => jobs().approve(firstStepRequest, true)).toThrow('not waiting for review')
  await jobs().cancel(holder)
  await waitForJob(() => expect(aborted).toBe(true))
  tick()
  expect(started).toBe(1)
  expect(detail(firstStepRequest).waitingForStepPool).toBe('builders')

  const closing = runtime.close()
  exit()
  await closing
  runtime = await startRuntime(options)
  const restoredWorker = vi.fn<AgentAdapter['run']>(async (run) => run.onText('Done'))
  vi.spyOn(runtime.services.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: restoredWorker,
  })
  expect(detail(firstStepRequest).waitingForStepPool).toBe('builders')
  expect(detail(olderRun).waitingForStepPool).toBe('builders')
  const [first, second] =
    state === 'paused' ? [olderRun, firstStepRequest] : [firstStepRequest, olderRun]
  const waitForStep = (id: string) =>
    waitForJob(() =>
      expect(detail(id)).toMatchObject(
        id === firstStepRequest
          ? { status: 'waiting', waitingNodeId: 'review' }
          : { status: 'completed' },
      ),
    )
  tick()
  expect(detail(first).status).toBe('running')
  expect(detail(second)).toMatchObject({
    status: 'waiting',
    waitingForStepPool: 'builders',
    taskIds: [],
  })
  await waitForStep(first)
  expect(detail(firstStepRequest).pause?.phase).toBe(state === 'paused' ? 'paused' : undefined)
  expect(restoredWorker).toHaveBeenCalledOnce()
  if (state === 'paused') await control('resume', firstStepRequest)
  tick()
  await waitForStep(second)
  tick()
  const resumed = detail(firstStepRequest)
  expect(resumed).toMatchObject({ status: 'waiting', waitingNodeId: 'review' })
  expect(resumed.pause).toBeUndefined()
  expect(resumed.taskIds).toHaveLength(1)
  expect(restoredWorker).toHaveBeenCalledTimes(2)
})
it('pauses at a completed step, restores the pause and still requires review after resume', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const options = {
    databasePath: await databaseFile('paused-run.sqlite'),
    ownerToken: 'test-owner-token-with-at-least-32-characters',
    port: 0,
  }
  let runtime = await startRuntime(options)
  cleanups.push(() => runtime.close())
  const flow = createFlow()
  runtime.services.store.update(() => ({ ...f.workspace, automations: [flow] }))
  let completed!: () => void
  const hold = new Promise<void>((resolve) => {
    completed = resolve
  })
  cleanups.push(async () => completed())
  const worker = vi.fn<AgentAdapter['run']>(async (input) => {
    await hold
    expect(input.signal.aborted).toBe(false)
    input.onText('Saved work')
  })
  vi.spyOn(runtime.services.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: worker,
  })
  const post = (action: string, input: object, credential = options.ownerToken) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/jobs/${action}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
  const id = runtime.services.jobs.start(flow.id)
  const detail = () => runtime.services.jobs.detail(id)
  await waitForJob(() => expect(worker).toHaveBeenCalledOnce())
  expect((await post('pause', { id }, 'invalid')).status).toBe(401)
  expect((await post('pause', { id })).status).toBe(200)
  expect(detail()).toMatchObject({ status: 'running', pause: { phase: 'afterStep' } })
  expect((await post('resume', { id })).status).toBe(200)
  expect(detail().pause).toBeUndefined()
  expect((await post('pause', { id })).status).toBe(200)
  completed()
  await waitForJob(() =>
    expect(detail()).toMatchObject({
      status: 'waiting',
      pause: { phase: 'paused' },
      waitingNodeId: undefined,
      completedNodes: ['trigger', 'task'],
    }),
  )
  await runtime.close()
  runtime = await startRuntime(options)
  vi.spyOn(runtime.services.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: worker,
  })
  expect(detail().pause?.phase).toBe('paused')
  expect((await post('review', { id, allow: true })).status).toBe(409)
  expect((await post('resume', { id })).status).toBe(200)
  await waitForJob(() => expect(detail().waitingNodeId).toBe('review'))
  expect((await post('pause', { id })).status).toBe(200)
  expect((await post('review', { id, allow: true, nodeId: 'review', attempt: 1 })).status).toBe(409)
  expect((await post('resume', { id })).status).toBe(200)
  expect((await post('review', { id, allow: true, nodeId: 'review', attempt: 1 })).status).toBe(200)
  await waitForJob(() => expect(detail().status).toBe('completed'))
  expect(worker).toHaveBeenCalledOnce()
})
it('withdraws an automation’s outstanding form when cancelling at a review gate', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const options = {
    databasePath: ':memory:',
    ownerToken: 'test-owner-token-with-at-least-32-characters',
    port: 0,
  }
  const runtime = await startRuntime(options)
  cleanups.push(() => runtime.close())
  const { jobs, agents, store, tasks, questions } = runtime.services
  const flow = createFlow()
  store.update(() => ({ ...f.workspace, automations: [flow] }))
  const prompt = (title: string) =>
    decode(questionPromptSchema, {
      title,
      blocking: false,
      questions: [
        {
          id: 'choice',
          header: 'Choice',
          question: 'Continue?',
          options: [{ value: 'yes', label: 'Yes' }],
        },
      ],
    })
  let started = 0
  vi.spyOn(agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (input) => {
      input.onQuestions?.(prompt(++started === 1 ? 'Automation form' : 'Independent form'))
      input.onText('Done')
    },
  })
  const id = jobs.start(flow.id)
  await waitForJob(() => {
    expect(jobs.detail(id).waitingNodeId).toBe('review')
    expect(questions.list()).toHaveLength(1)
  })
  const form = questions.list()[0]
  await tasks.send(form.taskId, randomUUID(), 'Independent follow-up')
  await waitForJob(() => {
    expect(questions.list()).toHaveLength(2)
    expect(store.taskSummary(form.taskId).status).toBe('review')
  })
  const post = (path: string, input: object) =>
    fetch(`http://127.0.0.1:${runtime.port}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${options.ownerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
    })
  expect((await post('/api/jobs/cancel', { id })).status).toBe(200)
  expect(jobs.detail(id)).toMatchObject({ status: 'cancelled', waitingNodeId: undefined })
  expect(jobs.detail(id).reviewDecisions).toBeUndefined()
  expect(questions.list().map((request) => request.prompt.title)).toEqual(['Independent form'])
  expect(
    (await post('/api/tasks/answer', { id: form.id, answers: { choice: ['yes'] } })).status,
  ).toBe(409)
  expect(
    store.task(form.taskId).messages.some((message) => message.id === `answer:${form.id}`),
  ).toBe(false)
})
it('shuts down running jobs before storage closes and resumes interrupted work explicitly', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const options = {
    databasePath: await databaseFile('shutdown.sqlite'),
    ownerToken: 'test-owner-token-with-at-least-32-characters',
    port: 0,
  }
  let runtime = await startRuntime(options)
  cleanups.push(() => runtime.close())
  runtime.services.store.update(() => ({
    ...f.workspace,
    automations: [createFlow()],
  }))
  const execute = vi.fn<AgentAdapter['run']>(
    async (run) =>
      new Promise<void>((_resolve, reject) => {
        run.signal.addEventListener('abort', () => reject(run.signal.reason), {
          once: true,
        })
      }),
  )
  vi.spyOn(runtime.services.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: execute,
  })
  const id = runtime.services.jobs.start('flow')
  await waitForJob(() => {
    const job = runtime.services.jobs.list()[0]
    expect({ status: job.status, error: job.error }).toEqual({
      status: 'running',
      error: undefined,
    })
    expect(execute).toHaveBeenCalledTimes(1)
  })
  const taskId = runtime.services.jobs.list()[0].taskIds[0]
  await runtime.close()
  runtime = await startRuntime(options)
  const interrupted = runtime.services.jobs.list()[0]
  expect(interrupted).toMatchObject({
    id,
    status: 'failed',
    interrupted: true,
    failedNodeId: 'task',
  })
  expect(interrupted.steps?.find((step) => step.nodeId === 'task')).toMatchObject({
    taskId,
    status: 'failed',
    finishedAt: expect.any(String),
  })
  vi.spyOn(runtime.services.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => run.onText('Done'),
  })
  const response = await fetch(`http://127.0.0.1:${runtime.port}/api/jobs/retry`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${options.ownerToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      id,
    }),
  })
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({
    id,
  })
  await waitForJob(() => expect(runtime.services.jobs.list()[0].status).toBe('waiting'))
  expect(runtime.services.jobs.list()[0].taskIds).toEqual([taskId])
})
it.each([false, true])(
  'recovers completed task results without rerunning them after a crash (legacy metadata: %s)',
  async (legacy) => {
    const f = await fixture()
    cleanups.push(f.cleanup)
    const options = {
      databasePath: await databaseFile('recover.sqlite'),
      ownerToken: 'test-owner-token-with-at-least-32-characters',
      port: 0,
    }
    let runtime = await startRuntime(options)
    cleanups.push(() => runtime.close())
    const flow = createFlow()
    flow.nodes.push({
      ...flow.nodes[1]!,
      id: 'next',
      data: { ...flow.nodes[1]!.data, inputFrom: ['task'], inputFiles: true },
    })
    flow.edges.push({ id: 'next-edge', source: 'review', target: 'next' })
    runtime.services.store.update(() => ({
      ...f.workspace,
      automations: [flow],
    }))
    vi.spyOn(runtime.services.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        run.onText('Saved first result')
        const taskId = run.taskId!
        const { attachment } = await runtime.services.attachments.upload({
          taskId,
          id: randomUUID(),
          name: 'recovered.txt',
          data: Buffer.from('Saved first file').toString('base64'),
        })
        runtime.services.store.updateTaskHistory(taskId, (task) => ({
          ...task,
          messages: task.messages.map((message) =>
            message.role === 'assistant' ? { ...message, attachments: [attachment] } : message,
          ),
        }))
      },
    })
    const id = runtime.services.jobs.start('flow')
    await waitForJob(() => {
      const { status, error } = runtime.services.jobs.list()[0]
      expect({ status, error }).toEqual({ status: 'waiting', error: undefined })
    })
    const original = runtime.services.jobs.list()[0]
    expect(
      runtime.services.store.task(original.taskIds[0]).turns?.at(-1)?.checkpoint?.files,
    ).toEqual([])
    // Simulate a crash after the task persisted success but before Jobs committed the step.
    const stored = {
      ...original,
      flow,
      status: 'running',
      completedNodes: ['trigger'],
      waitingNodeId: undefined,
      currentNodeId: 'task',
      steps: legacy
        ? undefined
        : original.steps?.map((step) => ({
            ...step,
            status:
              step.nodeId === 'trigger'
                ? 'completed'
                : step.nodeId === 'task'
                  ? 'running'
                  : 'pending',
          })),
    }
    runtime.services.db
      .prepare('UPDATE job_runs SET value=? WHERE id=?')
      .run(JSON.stringify(stored), id)
    await runtime.close()
    runtime = await startRuntime(options)
    const execute = vi.fn<AgentAdapter['run']>(async (run) => run.onText('Done'))
    vi.spyOn(runtime.services.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: execute,
    })
    expect(runtime.services.jobs.list()[0]).toMatchObject({
      status: 'failed',
      interrupted: true,
      completedNodes: ['trigger', 'task'],
    })
    runtime.services.jobs.retry(id)
    await waitForJob(() => expect(runtime.services.jobs.list()[0].status).toBe('waiting'))
    expect(runtime.services.jobs.list()[0].taskIds).toEqual(original.taskIds)
    expect(runtime.services.store.get().tasks).toHaveLength(1)
    expect(execute).not.toHaveBeenCalled()
    runtime.services.jobs.approve(id, true)
    await waitForJob(() => expect(runtime.services.jobs.detail(id).status).toBe('completed'))
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute.mock.calls[0]?.[0].prompt).toContain('Saved first result')
    expect(execute.mock.calls[0]?.[0].attachments?.[0]?.name).toBe('recovered.txt')
  },
)
it('rolls back task creation when persisting its step association fails', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'test-owner-token-with-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => ({
    ...f.workspace,
    automations: [createFlow()],
  }))
  s.db.exec(
    "CREATE TRIGGER fail_task_link BEFORE UPDATE OF value ON job_runs WHEN json_array_length(NEW.value, '$.taskIds') > 0 BEGIN SELECT RAISE(ABORT, 'fixture task link failure'); END",
  )
  const execute = vi.fn<AgentAdapter['run']>(async (run) => run.onText('Done'))
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: execute,
  })
  const id = s.jobs.start('flow')
  await waitForJob(() => expect(s.jobs.list()[0].status).toBe('failed'))
  expect(s.jobs.list()[0].error).toContain('fixture task link failure')
  expect(s.jobs.list()[0].taskIds).toEqual([])
  expect(s.store.get().tasks).toEqual([])
  expect(execute).not.toHaveBeenCalled()
  s.db.exec('DROP TRIGGER fail_task_link')
  s.jobs.retry(id)
  await waitForJob(() => expect(s.jobs.list()[0].status).toBe('waiting'))
  expect(s.store.get().tasks).toHaveLength(1)
  expect(execute).toHaveBeenCalledTimes(1)
})
it('prunes finished runs and delivery receipts past the retention window', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: await databaseFile('runtime.sqlite'),
    ownerToken: 'test-owner-token-with-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  runtime.services.store.update(() => ({ ...f.workspace, automations: [createFlow()] }))
  vi.spyOn(runtime.services.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => run.onText('Done'),
  })
  const id = runtime.services.jobs.start('flow', 'delivery-old')
  await waitForJob(() => expect(runtime.services.jobs.list()[0].status).toBe('waiting'))
  await runtime.services.jobs.cancel(id)
  const db = runtime.services.db
  expect(runtime.services.jobs.prune(Date.now(), 30)).toBe(0)
  const later = Date.now() + 31 * 86_400_000
  expect(runtime.services.jobs.prune(later, 30)).toBe(1)
  expect(runtime.services.jobs.list()).toEqual([])
  expect(db.prepare('SELECT COUNT(*) AS count FROM job_runs').get()).toEqual({ count: 0 })
  expect(db.prepare('SELECT COUNT(*) AS count FROM deliveries').get()).toEqual({ count: 0 })
})

it('runs an automation with its own harness, model, thinking and permissions without saved agents', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'test-owner-token-with-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const flow = createFlow()
  const harness = {
    ...defaultTaskHarness('claude'),
    model: 'claude-sonnet-4-5',
    reasoning: 'high',
    permission: 'ask' as const,
  }
  flow.nodes[1].data = { ...flow.nodes[1].data, agentId: '', harness }
  runtime.services.store.update(() => ({ ...f.workspace, agents: [], automations: [flow] }))
  const run = vi.fn<AgentAdapter['run']>(async (input) => input.onText('Done'))
  vi.spyOn(runtime.services.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run,
  })
  runtime.services.jobs.start(flow.id)
  await waitForJob(() => expect(runtime.services.jobs.list()[0].status).toBe('waiting'))
  const taskId = runtime.services.jobs.list()[0].taskIds[0]
  expect(runtime.services.store.task(taskId).harness).toEqual(harness)
  expect(run.mock.calls[0][0].agent).toMatchObject({
    provider: harness.provider,
    model: harness.model,
    reasoning: harness.reasoning,
    permission: harness.permission,
  })
})

it('runs polled GitHub events through task instructions and review gates without losing queued events', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'test-owner-token-with-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.jobs.dispose()
  const flow = createFlow()
  flow.enabled = true
  flow.nodes[0].data.trigger = 'github'
  flow.nodes[0].data.github = { ...defaultGithubTrigger, repository: 'team/project' }
  s.store.update(() => ({ ...f.workspace, automations: [flow] }))
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => run.onText('Done'),
  })
  const now = Date.parse('2026-10-04T09:00:00Z')
  const events = new GithubEvents({
    githubAccount: vi.fn<GitService['githubAccount']>().mockResolvedValue(
      JSON.stringify({
        data: {
          repository: {
            items: {
              nodes: [1, 2].map((number) => ({
                id: `issue-${number}`,
                number,
                title: `Issue ${number}`,
                body: 'Investigate the root cause',
                url: `https://github.com/team/project/issues/${number}`,
                author: { login: 'octocat' },
                createdAt: new Date(now + 30_000).toISOString(),
                updatedAt: new Date(now + 30_000).toISOString(),
              })),
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        },
      }),
    ),
  })
  const report = vi.fn<(id: string, message: string) => void>()
  const poller = new GithubTriggers(
    s.db,
    events,
    () => s.store.get().automations,
    (id, key, payload) => s.jobs.start(id, key, payload),
    report,
  )
  cleanups.push(async () => poller.dispose())
  await poller.tick(now)
  expect(s.jobs.list()).toHaveLength(0)
  await poller.tick(now + 60_000)
  expect(report.mock.calls).toEqual([])
  expect(s.jobs.list()).toHaveLength(1)
  await waitForJob(() => expect(s.jobs.list()[0].status).toBe('waiting'))
  expect(s.store.task(s.jobs.list()[0].taskIds[0]).messages[0].text).toContain(
    'Investigate the root cause',
  )
  expect(s.store.task(s.jobs.list()[0].taskIds[0]).messages[0].text).toContain('issue.created')
  await poller.tick(now + 61_000)
  expect(s.jobs.list()).toHaveLength(1)
  s.jobs.approve(s.jobs.list()[0].id, true)
  await waitForJob(() => expect(s.jobs.list()[0].status).toBe('completed'))
  await poller.tick(now + 62_000)
  await waitForJob(() => expect(s.jobs.list()[0].status).toBe('waiting'))
  expect(s.jobs.list()).toHaveLength(2)
  expect(s.store.task(s.jobs.list()[0].taskIds[0]).messages[0].text).toContain('Issue 2')
  expect(report).not.toHaveBeenCalled()
})

it.each(['complete', 'cancel', 'stop-failed'] as const)(
  'keeps an automation step owned while asynchronous children work (%s)',
  async (outcome) => {
    const f = await fixture()
    cleanups.push(f.cleanup)
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken: 'test-owner-token-with-at-least-32-characters',
      port: 0,
    })
    cleanups.push(() => runtime.close())
    runtime.services.store.update(() => ({ ...f.workspace, automations: [createFlow()] }))
    let release = () => {}
    const childRelease = new Promise<void>((resolve) => {
      release = resolve
    })
    let rootId = ''
    let childId = ''
    let rootTurns = 0
    let resultPrompt = ''
    vi.spyOn(runtime.services.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (run) => {
        if (run.agent.provider === 'claude') {
          await Promise.race([
            childRelease,
            new Promise<void>((resolve) =>
              run.signal.addEventListener('abort', () => resolve(), { once: true }),
            ),
          ])
          run.signal.throwIfAborted()
          run.onText('Automation child answer')
        } else if (++rootTurns === 1) {
          if (!run.taskId) throw new Error('Expected a task')
          rootId = run.taskId
          childId = runtime.services.tasks.subagentSpawn({
            taskId: rootId,
            key: 'job-child',
            name: 'Inspect',
            prompt: 'Inspect',
            provider: 'claude',
          }).id
          run.onText('Delegated inspection')
        } else {
          resultPrompt = run.prompt
          run.onText('Inspection incorporated')
        }
      },
    })
    try {
      const jobId = runtime.services.jobs.start('flow')
      await waitForJob(() => {
        expect(runtime.services.store.task(rootId).status).toBe('review')
        expect(runtime.services.store.task(rootId).activeRunId).toBeUndefined()
        expect(runtime.services.store.task(childId).status).toBe('running')
      })
      expect(runtime.services.jobs.list()[0].status).toBe('running')
      let confirmStop = () => {}
      let failStop = (_error: Error) => {}
      const gate = new Promise<void>((resolve, reject) => {
        confirmStop = resolve
        failStop = reject
      })
      const stop = runtime.services.tasks.stopAgents.bind(runtime.services.tasks)
      if (outcome !== 'complete')
        vi.spyOn(runtime.services.tasks, 'stopAgents').mockImplementationOnce((...args) =>
          gate.then(() => stop(...args)),
        )
      const stopping =
        outcome === 'complete' ? Promise.resolve() : runtime.services.jobs.cancel(jobId)
      expect(stopping).toBeInstanceOf(Promise)
      expect(runtime.services.store.task(rootId).status).toBe('review')
      await waitForJob(() =>
        expect(() => runtime.services.jobs.retry(jobId)).toThrow(
          outcome === 'complete'
            ? 'Wait for the current step to stop'
            : 'This step is still running in its task',
        ),
      )
      expect(() => runtime.services.jobs.requireIdle('flow')).toThrow(
        'This automation already has an active run',
      )
      const failure = new HttpError(409, 'Provider did not confirm shutdown')
      if (outcome === 'complete') release()
      else if (outcome === 'stop-failed') failStop(failure)
      else confirmStop()
      expect(
        await stopping.then(
          () => null,
          (error: unknown) => error,
        ),
      ).toBe(outcome === 'stop-failed' ? failure : null)
      expect(runtime.services.store.task(rootId).status).toBe(
        outcome === 'cancel' ? 'cancelled' : 'review',
      )
      if (outcome === 'stop-failed')
        await stop(rootId, taskFamilyRunToken(runtime.services.store.get().tasks, rootId))
      await waitForJob(() =>
        expect(runtime.services.jobs.list()[0].status).toBe(
          outcome === 'complete' ? 'waiting' : 'cancelled',
        ),
      )
      await waitForJob(() =>
        expect(runtime.services.store.task(childId).activeRunId).toBeUndefined(),
      )
      expect(rootTurns).toBe(outcome === 'complete' ? 2 : 1)
      expect(runtime.services.store.task(rootId).status).toBe(
        outcome === 'cancel' ? 'cancelled' : 'review',
      )
      expect(runtime.services.store.task(childId).delegation?.completion).toBe(
        outcome === 'complete' ? 'read' : 'disposed',
      )
      expect(resultPrompt.includes('Automation child answer')).toBe(outcome === 'complete')
    } finally {
      release()
    }
  },
)

it('runs one-time reminders after downtime and never repeats accepted deliveries after restart or pruning', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const options = {
    databasePath: await databaseFile('once.sqlite'),
    ownerToken: 'test-owner-token-with-at-least-32-characters',
    port: 0,
  }
  let runtime = await startRuntime(options)
  cleanups.push(() => runtime.close())
  runtime.services.jobs.dispose()
  const flow = createFlow()
  flow.enabled = true
  Object.assign(flow.nodes[0].data, {
    trigger: 'once',
    runAt: '2026-10-28T09:30',
    timezone: 'Europe/Amsterdam',
  })
  // A review gate first avoids starting a subprocess in this scheduling test.
  flow.edges = [
    { id: 'one', source: 'trigger', target: 'review' },
    { id: 'two', source: 'review', target: 'task' },
  ]
  runtime.services.store.update(() => ({ ...f.workspace, automations: [flow] }))
  const due = Date.parse('2026-10-28T08:30:00Z')
  runtime.services.jobs.tick(due - 1)
  expect(runtime.services.jobs.list()).toHaveLength(0)
  // Simulate downtime spanning the deadline.
  await runtime.close()
  runtime = await startRuntime(options)
  runtime.services.jobs.dispose()
  const maintenance = runtime.services.tasks.prepareMaintenance()
  runtime.services.jobs.tick(due + 60_000)
  expect(runtime.services.jobs.list()).toHaveLength(0)
  expect(runtime.services.store.get().automations[0].enabled).toBe(true)
  runtime.services.tasks.cancelRestart(maintenance.id)
  runtime.services.jobs.tick(due + 60_000)
  await waitForJob(() => expect(runtime.services.jobs.list()[0]?.status).toBe('waiting'))
  expect(runtime.services.jobs.list()[0]).toMatchObject({
    scheduledFor: '2026-10-28T08:30:00.000Z',
    scheduleTimezone: 'Europe/Amsterdam',
  })
  expect(runtime.services.store.get().automations[0].enabled).toBe(false)
  const id = runtime.services.jobs.list()[0].id
  await runtime.services.jobs.cancel(id)
  expect(runtime.services.jobs.prune(Date.now() + 100 * 86_400_000)).toBe(1)
  // Simulate a crash before disabling, or manually re-enable the original time.
  runtime.services.store.update((w) => ({ ...w, automations: [{ ...flow, enabled: true }] }))
  await runtime.close()
  runtime = await startRuntime(options)
  runtime.services.jobs.dispose()
  runtime.services.jobs.tick(due + 120_000)
  expect(runtime.services.jobs.list()).toHaveLength(0)
  expect(runtime.services.store.get().automations[0].enabled).toBe(false)
  // Changing the time explicitly creates a new one-time occurrence.
  flow.nodes[0].data.runAt = '2026-10-28T09:31'
  runtime.services.store.update((w) => ({ ...w, automations: [{ ...flow, enabled: true }] }))
  runtime.services.jobs.tick(due + 120_000)
  await waitForJob(() => expect(runtime.services.jobs.list()[0]?.status).toBe('waiting'))
  expect(runtime.services.jobs.list()).toHaveLength(1)
})

it('keeps a due one-time trigger pending while another run is active', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'test-owner-token-with-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  runtime.services.jobs.dispose()
  const flow = createFlow()
  flow.enabled = true
  Object.assign(flow.nodes[0].data, { trigger: 'once', runAt: '2026-10-28T09:30', timezone: 'UTC' })
  flow.edges = [
    { id: 'one', source: 'trigger', target: 'review' },
    { id: 'two', source: 'review', target: 'task' },
  ]
  runtime.services.store.update(() => ({ ...f.workspace, automations: [flow] }))
  const id = runtime.services.jobs.startManual(flow.id)
  await waitForJob(() => expect(runtime.services.jobs.list()[0].status).toBe('waiting'))
  runtime.services.jobs.tick(Date.parse('2026-10-29T00:00:00Z'))
  expect(runtime.services.store.get().automations[0].enabled).toBe(true)
  expect(runtime.services.jobs.list()).toHaveLength(1)
  await runtime.services.jobs.cancel(id)
  runtime.services.jobs.tick(Date.parse('2026-10-29T00:00:00Z'))
  expect(runtime.services.jobs.list()).toHaveLength(2)
  expect(runtime.services.store.get().automations[0].enabled).toBe(false)
})

it('records skipped recurring occurrences with due time, without creating a run or retry queue', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'skipped-schedule-test-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.jobs.dispose()
  const flow = createFlow()
  flow.enabled = true
  flow.nodes[0]!.data.trigger = 'schedule'
  flow.nodes[0]!.data.schedule = '* * * * *'
  s.store.update(() => ({ ...f.workspace, automations: [flow] }))
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => run.onText('Done'),
  })
  const now = Date.parse('2026-09-07T12:00:00Z')
  s.jobs.tick(now)
  s.jobs.tick(now + 60_000)
  await waitForJob(() => expect(s.jobs.list()[0]?.status).toBe('waiting'))
  s.jobs.tick(now + 120_000)
  s.jobs.tick(now + 120_000)
  const skipped = s.activity.list('', 'job-skipped', 0).events
  expect(skipped).toHaveLength(1)
  expect(skipped[0]?.summary).toContain('Skipped: previous run still active')
  expect(JSON.parse(skipped[0]!.payload)).toMatchObject({
    automationId: flow.id,
    dueAt: '2026-09-07T12:02:00.000Z',
    deliveryKey: `schedule:${now + 120_000}`,
    previousRunId: s.jobs.list()[0]!.id,
  })
  expect(s.jobs.list()).toHaveLength(1)
  s.jobs.approve(s.jobs.list()[0]!.id, true)
  await waitForJob(() => expect(s.jobs.list()[0]?.status).toBe('completed'))
  s.jobs.tick(now + 120_000)
  expect(s.jobs.list()).toHaveLength(1)
  s.jobs.tick(now + 180_000)
  expect(s.jobs.list()).toHaveLength(2)
  await waitForJob(() => expect(s.jobs.list().some((run) => run.status === 'waiting')).toBe(true))
  expect(s.activity.pruneDiagnosticsBefore(new Date(Date.now() + 1).toISOString())).toBeGreaterThan(
    0,
  )
  expect(s.activity.list('', 'job-skipped', 0).events).toEqual([])
})

it('watches selected JSON values through the real scheduler and keeps the successful baseline on errors', async () => {
  let content = '{"release":{"version":1},"clock":1}'
  const source = createServer((_req, res) => res.end(content))
  await new Promise<void>((resolve) => source.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => new Promise<void>((resolve) => source.close(() => resolve())))
  const address = source.address()
  if (!address || typeof address === 'string') throw Error('Missing source address')
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'monitor-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  const flow = {
    ...createFlow(),
    monitor: { url: `http://127.0.0.1:${address.port}`, jsonPointer: '/release' },
  }
  flow.nodes = flow.nodes.filter((n) => n.id !== 'review')
  flow.edges = flow.edges.filter((e) => e.target !== 'review')
  s.store.update(() => ({ ...f.workspace, automations: [flow] }))
  const prompts: string[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (input) => {
      prompts.push(input.prompt)
      input.onText('Done')
    },
  })
  const first = s.jobs.start('flow', 'schedule:first')
  await waitForJob(() => expect(s.jobs.detail(first).status).toBe('completed'))
  content = '{"clock":2,"release":{"version":1}}'
  const unchanged = s.jobs.start('flow', 'schedule:second')
  await waitForJob(() =>
    expect(s.jobs.detail(unchanged)).toMatchObject({ status: 'completed', outcome: 'unchanged' }),
  )
  expect(prompts).toHaveLength(1)
  content = '{"clock":3}'
  const missing = s.jobs.start('flow', 'schedule:missing')
  await waitForJob(() => expect(s.jobs.detail(missing).status).toBe('failed'))
  content = '{"release":{"version":2}}'
  const changed = s.jobs.start('flow', 'schedule:changed')
  await waitForJob(() => expect(s.jobs.detail(changed).status).toBe('completed'))
  expect(prompts).toHaveLength(2)
  expect(prompts[1]).toContain('"version":2')
  expect(prompts[1]).toContain('Previous successful source')
  expect(prompts[1]).toContain('"version":1')
  const readBaseline = () =>
    s.db.prepare('SELECT value FROM documents WHERE id=?').pluck().get('automation-source:flow')
  const baseline = readBaseline()
  s.db.exec(`CREATE TRIGGER fail_baseline BEFORE INSERT ON documents
    WHEN NEW.id = 'automation-source:flow'
    BEGIN SELECT RAISE(ABORT, 'Monitor baseline storage unavailable'); END`)
  content = '{"release":{"version":3}}'
  const interrupted = s.jobs.start('flow', 'schedule:baseline-write-failed')
  await waitForJob(() =>
    expect(s.jobs.detail(interrupted).completedNodes).toHaveLength(flow.nodes.length),
  )
  expect(s.jobs.detail(interrupted).status).toBe('running')
  expect(readBaseline()).toBe(baseline)
  expect(prompts).toHaveLength(3)
  s.db.exec('DROP TRIGGER fail_baseline')
  await waitForJob(() => {
    s.jobs.tick()
    expect(s.jobs.detail(interrupted).status).toBe('completed')
  })
  const recoveredBaseline = readBaseline()
  if (typeof recoveredBaseline !== 'string') throw new Error('Missing monitor baseline')
  expect(JSON.parse(recoveredBaseline)).toMatchObject({ text: '{"version":3}' })
  expect(prompts).toHaveLength(3)
  content = '{"release":{"version":2},"alias":{"version":2}}'
  s.store.update((w) => ({
    ...w,
    automations: [{ ...flow, monitor: { ...flow.monitor, jsonPointer: '/alias' } }],
  }))
  const newPointer = s.jobs.start('flow', 'schedule:new-pointer')
  await waitForJob(() => expect(s.jobs.detail(newPointer).status).toBe('completed'))
  expect(prompts).toHaveLength(4)
  expect(prompts[3]).not.toContain('Previous successful source')
})

it('keeps the last monitor outcome with its source after run history expires', async () => {
  let content = '{"release":{"version":1}}'
  const source = createServer((_req, res) => res.end(content))
  await new Promise<void>((resolve) => source.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => new Promise<void>((resolve) => source.close(() => resolve())))
  const address = source.address()
  if (!address || typeof address === 'string') throw Error('Missing source address')
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'monitor-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  const flow = {
    ...createFlow(),
    monitor: { url: `http://127.0.0.1:${address.port}`, jsonPointer: '/release' },
  }
  flow.nodes = flow.nodes.filter((n) => n.id !== 'review')
  flow.edges = flow.edges.filter((e) => e.target !== 'review')
  s.store.update(() => ({ ...f.workspace, automations: [flow] }))
  const prompts: string[] = []
  let failAgent = false
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (input) => {
      prompts.push(input.prompt)
      if (failAgent) throw new Error('Provider disconnected')
      input.onText('Done')
    },
  })
  // Each later run starts after every earlier run has passed the 30-day retention window.
  let day = 0
  const expire = () => {
    day += 31
    s.jobs.prune(Date.now() + day * 86_400_000)
    expect(s.jobs.list()).toEqual([])
  }
  const run = async (key: string, status: 'completed' | 'failed') => {
    const id = s.jobs.start('flow', `schedule:${key}`)
    await waitForJob(() => expect(s.jobs.detail(id).status).toBe(status))
    return s.jobs.detail(id)
  }

  await run('first', 'completed')
  expect(prompts).toHaveLength(1)
  expire()
  expect(await run('unchanged-after-retention', 'completed')).toMatchObject({
    outcome: 'unchanged',
  })
  expect(prompts).toHaveLength(1)

  // A failed run of a changed source does not replace the successful baseline.
  content = '{"release":{"version":2}}'
  failAgent = true
  await run('changed-failed', 'failed')
  expect(prompts).toHaveLength(2)
  expire()
  failAgent = false
  const retried = await run('changed-after-failure', 'completed')
  expect(retried.outcome).toBeUndefined()
  expect(prompts).toHaveLength(3)
  expect(prompts[2]).toContain('"version":2')
  expect(prompts[2]).toContain('Previous successful source')
  expire()
  expect(await run('changed-unchanged', 'completed')).toMatchObject({ outcome: 'unchanged' })
  expect(prompts).toHaveLength(3)

  // A failed run makes the next run process the source again, even when it matches the baseline.
  content = '{"clock":1}'
  await run('source-missing', 'failed')
  expire()
  content = '{"release":{"version":2}}'
  const reprocessed = await run('baseline-after-failure', 'completed')
  expect(reprocessed.outcome).toBeUndefined()
  expect(prompts).toHaveLength(4)
})

it('passes only selected preceding results and destination-owned files through a review gate', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'handoff-test-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  const flow = createFlow()
  flow.nodes.push({
    ...flow.nodes[1]!,
    id: 'next',
    data: {
      ...flow.nodes[1]!.data,
      inputFrom: ['task'],
      inputFiles: true,
      objective: 'Use selected input',
    },
  })
  flow.edges.push({ id: 'next-edge', source: 'review', target: 'next' })
  s.store.update(() => ({ ...f.workspace, automations: [flow] }))
  const received: AgentRun[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      received.push(run)
      run.onText(received.length === 1 ? 'Saved step result' : 'Input processed')
      if (received.length === 1 && run.taskId) {
        const file = await s.attachments.upload({
          taskId: run.taskId,
          id: randomUUID(),
          name: 'result.txt',
          data: Buffer.from('file from preceding step').toString('base64'),
        })
        s.store.updateTaskHistory(run.taskId, (task) => ({
          ...task,
          messages: task.messages.map((message) =>
            message.role === 'assistant' ? { ...message, attachments: [file.attachment] } : message,
          ),
        }))
      }
    },
  })
  const id = s.jobs.start('flow')
  await waitForJob(() =>
    expect({ status: s.jobs.detail(id).status, error: s.jobs.detail(id).error }).toEqual({
      status: 'waiting',
      error: undefined,
    }),
  )
  const firstTask = s.jobs.detail(id).taskIds[0]!
  // The immutable completed result must win over later edits in the source thread.
  s.store.updateTaskHistory(firstTask, (task) => ({
    ...task,
    messages: task.messages.map((message) =>
      message.role === 'assistant' ? { ...message, text: 'Later user edit' } : message,
    ),
  }))
  s.jobs.approve(id, true)
  await waitForJob(() => expect(s.jobs.detail(id).status).toBe('completed'))
  expect(received).toHaveLength(2)
  expect(received[1]?.prompt).toContain('Saved step result')
  expect(received[1]?.prompt).not.toContain('Later user edit')
  const destination = s.store.task(s.jobs.detail(id).taskIds[1]!)
  const copied = destination.messages[0]?.attachments?.[0]
  expect(copied?.name).toBe('result.txt')
  expect(
    Buffer.from(s.attachments.read(destination.id, copied!.id).data, 'base64').toString(),
  ).toBe('file from preceding step')
  expect(received[1]?.attachments?.[0]?.name).toBe('result.txt')
  expect(s.jobs.detail(id).steps?.find((step) => step.nodeId === 'next')).toMatchObject({
    status: 'completed',
    queuedAt: expect.any(String),
    workStartedAt: expect.any(String),
  })
})

it('validates a typed result from the exact worker attempt before passing it downstream', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const token = 'typed-result-test-token-at-least-32-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  cleanups.push(runtime.close)
  const s = runtime.services
  const flow = createFlow()
  const taskNode = flow.nodes[1]!
  taskNode.data.resultSchema = JSON.stringify({
    type: 'object',
    properties: { findingCount: { type: 'integer' } },
    required: ['findingCount'],
    additionalProperties: false,
  })
  flow.nodes.push({
    ...taskNode,
    id: 'read-result',
    data: {
      ...taskNode.data,
      label: 'Use validated result',
      inputFrom: ['task'],
      resultSchema: undefined,
    },
  })
  flow.edges.push({ id: 'consume-result', source: 'review', target: 'read-result' })
  s.store.update(() => ({ ...f.workspace, automations: [] }))
  const save = (draft: Automation) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/workspace`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ collection: 'automations', id: draft.id, create: draft, changes: {} }),
    })
  const invalid = structuredClone(flow)
  invalid.nodes[1]!.data.resultSchema = '{"$async":true,"type":"object"}'
  expect((await save(invalid)).status).toBe(400)
  expect((await save(flow)).status).toBe(200)
  const prompts: string[] = []
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      const attempt = prompts.length
      prompts.push(run.prompt)
      if (attempt === 2) throw new Error('Provider stopped during the worker turn')
      const outputs = [
        '{"findingCount":"wrong type"}',
        '{"findingCount":99}',
        '',
        '{ "findingCount": 2 }',
        'Processed',
      ]
      run.onText(outputs[attempt] ?? '')
    },
  })
  const id = s.jobs.start(flow.id)
  await waitForJob(() => expect(s.jobs.detail(id).status).toBe('failed'))
  const failed = s.jobs.detail(id)
  expect(failed.error).toContain('does not match its schema')
  expect(failed.completedNodes).not.toContain('task')
  const original = failed.taskIds[0]!
  const manual = await fetch(`http://127.0.0.1:${runtime.port}/api/tasks/message`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: original, messageId: 'unrelated', text: 'Manual question' }),
  })
  expect(manual.status).toBe(200)
  await waitForJob(() => expect(prompts).toHaveLength(2))
  await waitForJob(() => {
    expect(s.store.taskSummary(original).status).toBe('review')
    expect(s.tasks.hasWorkingFamily(original)).toBe(false)
  })
  s.jobs.retry(id)
  await waitForJob(() => expect(s.jobs.detail(id).error).toContain('Provider stopped'))
  const failedWorker = s.jobs.detail(id).steps?.find(({ nodeId }) => nodeId === 'task')?.taskId
  expect(failedWorker).not.toBe(original)
  s.jobs.retry(id)
  await waitForJob(() => expect(s.jobs.detail(id).waitingNodeId).toBe('review'))
  const step = s.jobs.detail(id).steps?.find(({ nodeId }) => nodeId === 'task')
  expect(step).toMatchObject({ status: 'completed', attempt: 3, turnId: expect.any(String) })
  expect(step?.taskId).not.toBe(failedWorker)
  expect(s.jobs.audit(id).results).toBeUndefined()
  expect(s.jobs.audit(id, 0, true)).toMatchObject({
    results: [
      {
        nodeId: 'task',
        taskId: step?.taskId,
        turnId: step?.turnId,
        attempt: 3,
        value: { findingCount: 2 },
      },
    ],
  })
  s.jobs.approve(id, true)
  await waitForJob(() => expect(s.jobs.detail(id).status).toBe('completed'))
  expect(prompts[0]).toContain('single JSON value matching this JSON Schema')
  expect(prompts[4]).toContain('{"findingCount":2}')
  expect(prompts[4]).not.toContain('99')
})

it('fails an empty automation answer and keeps an intentional no-update reply valid', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'empty-test-owner-token-at-least-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => ({ ...f.workspace, automations: [createFlow()] }))
  const run = vi.fn<AgentAdapter['run']>().mockResolvedValue(undefined)
  vi.spyOn(s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  const id = s.jobs.start('flow')
  await waitForJob(() => expect(s.jobs.detail(id).status).toBe('failed'))
  expect(s.jobs.detail(id).error).toContain('without an answer or a work step')
  run.mockImplementation(async (input) => input.onText('No update. The source is unchanged.'))
  s.jobs.retry(id)
  await waitForJob(() => expect(s.jobs.detail(id).status).toBe('waiting'))
  s.jobs.approve(id, true)
  await waitForJob(() => expect(s.jobs.detail(id).status).toBe('completed'))
})

it.each([
  { accepted: false, once: false },
  { accepted: false, once: true },
  { accepted: true, once: false },
])(
  'retries scheduled startup failures only before prompt acceptance, accepted=$accepted, once=$once',
  async ({ accepted, once }) => {
    const f = await fixture()
    cleanups.push(f.cleanup)
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken: 'startup-test-owner-token-at-least-32-characters',
      port: 0,
    })
    cleanups.push(() => runtime.close())
    const s = runtime.services
    const flow = createFlow()
    flow.enabled = true
    flow.policy = { startupRetry: true }
    if (once)
      Object.assign(flow.nodes[0].data, {
        trigger: 'once',
        runAt: '2026-10-28T09:30',
        timezone: 'UTC',
      })
    s.store.update(() => ({ ...f.workspace, automations: [flow] }))
    let calls = 0
    vi.spyOn(s.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run: async (input) => {
        calls++
        if (calls === 1) {
          if (accepted) input.onPromptAccepted?.()
          throw new Error('API Error: 529 overloaded')
        }
        input.onText('Recovered')
      },
    })
    if (once) s.jobs.tick(Date.parse('2026-10-28T09:30:00Z'))
    const id = once ? s.jobs.list()[0].id : s.jobs.start('flow', `schedule:${Date.now()}`)
    expect(s.store.get().automations[0].enabled).toBe(!once)
    await waitForJob(() => expect(s.jobs.detail(id).status).toBe(accepted ? 'failed' : 'waiting'))
    expect(!!s.jobs.detail(id).retryAt).toBe(!accepted)
    expect(calls).toBe(1)
    if (accepted) return
    const waiting = s.jobs.detail(id)
    expect(waiting.startupRetryCount).toBe(1)
    expect(waiting.retryAt).toBeDefined()
    s.jobs.tick(Date.parse(waiting.retryAt!))
    await waitForJob(() => expect(s.jobs.detail(id).waitingNodeId).toBe('review'))
    expect(s.jobs.detail(id).taskIds).toEqual(waiting.taskIds)
    expect(calls).toBe(2)
    s.jobs.approve(id, true)
    await waitForJob(() => expect(s.jobs.detail(id).status).toBe('completed'))
    expect(s.jobs.detail(id).retryAt).toBeUndefined()
  },
)

it.each([true, false])(
  'confirms the exact saved review choice after runtime restart (allow: %s)',
  async (allow) => {
    const f = await fixture()
    cleanups.push(f.cleanup)
    const token = 'automation-review-owner-token-at-least-32-characters'
    const databasePath = await databaseFile('review-receipt.sqlite')
    let runtime = await startRuntime({ databasePath, ownerToken: token, port: 0 })
    cleanups.push(() => runtime.close())
    const flow = createFlow()
    const reviewNode = flow.nodes.find(({ id }) => id === 'review')!
    reviewNode.data.reviewPrompt = {
      instructions: 'Check the deployment plan',
      link: 'http://review.lan/plan#diff',
      requireReason: true,
    }
    runtime.services.store.update(() => ({ ...f.workspace, automations: [flow] }))
    const run = vi.fn<AgentAdapter['run']>(async (input) => input.onText('Fixture done'))
    vi.spyOn(runtime.services.agents, 'get').mockResolvedValue({
      probe: vi.fn<AgentAdapter['probe']>(),
      run,
    })
    const id = runtime.services.jobs.startManual('flow', 'start-review')
    await waitForJob(() => expect(runtime.services.jobs.detail(id).waitingNodeId).toBe('review'))
    const review = (choice: boolean, reason?: string, attempt = 1) =>
      fetch(`http://127.0.0.1:${runtime.port}/api/jobs/review`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, nodeId: 'review', attempt, allow: choice, reason }),
      })
    const status = allow ? 'completed' : 'cancelled'
    expect(
      runtime.services.jobs.detail(id).steps?.find(({ nodeId }) => nodeId === 'review')
        ?.reviewPrompt,
    ).toEqual(reviewNode.data.reviewPrompt)
    expect((await review(allow, '  ')).status).toBe(400)
    expect((await review(allow, 'Reviewed the plan', 0)).status).toBe(409)
    expect(runtime.services.jobs.detail(id).status).toBe('waiting')
    expect((await review(allow, 'Reviewed the plan')).status).toBe(200)
    await waitForJob(() => expect(runtime.services.jobs.detail(id).status).toBe(status))
    await runtime.close()
    runtime = await startRuntime({ databasePath, ownerToken: token, port: 0 })
    expect((await review(allow, ' Reviewed the plan ')).status).toBe(200)
    expect((await review(allow, 'Different reason')).status).toBe(409)
    expect((await review(!allow, 'Reviewed the plan')).status).toBe(409)
    expect(runtime.services.jobs.detail(id).reviewDecisions).toEqual([
      {
        nodeId: 'review',
        attempt: 1,
        allow,
        reason: 'Reviewed the plan',
        answeredAt: expect.any(String),
        answeredBy: expect.any(String),
      },
    ])
    expect(runtime.services.jobs.detail(id).status).toBe(status)
    expect(run).toHaveBeenCalledOnce()
  },
)

it('prepares one worktree draft for an opted-in failed worker and keeps the failed files', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const ownerToken = 'test-owner-token-with-at-least-32-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken, port: 0 })
  cleanups.push(runtime.close)
  const s = runtime.services
  const triage = process.env.DOVO_OFFLINE_NODE_TRIAGE === '1' && process.platform === 'linux'
  if (triage) {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(join(f.directory, 'sum.js'), 'module.exports=2')
    await writeFile(
      join(f.directory, 'sum.test.js'),
      "require('node:test')('sum',()=>require('node:assert').equal(require('./sum'),2))",
    )
    await s.git.command(f.directory, ['add', 'sum.js', 'sum.test.js'])
    await s.git.command(f.directory, ['commit', '-m', 'Initial sum'])
  }
  const flow = {
    ...createFlow(),
    policy: { prepareFailureDraft: true, isolateNodeRegression: triage },
  }
  s.store.update(() => ({ ...f.workspace, automations: [flow] }))
  const execute = vi.fn<AgentAdapter['run']>(async (run) => {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(join(run.cwd, 'experiment.txt'), 'saved failure')
    if (triage) await writeFile(join(run.cwd, 'sum.js'), 'module.exports=3')
    const worker = s.store.get().tasks[0]
    s.mcpActionReceipts.recordPending({
      actionId: 'fixture-action',
      taskId: worker.id,
      server: 'tracker',
      tool: 'create',
    })
    s.mcpActionReceipts.markUnknown('fixture-action')
    run.onText('Partial result')
    throw new Error('Failure fixture')
  })
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: execute,
  })
  const id = s.jobs.startManual(flow.id, 'first')
  await waitForJob(() => expect(s.jobs.detail(id).status).toBe('failed'))
  const run = s.jobs.detail(id)
  expect(run.failures?.[0]?.turnId).toBeTruthy()
  const replay = s.jobs.replay(id)
  expect(replay.evidence).toMatchObject([
    {
      turnId: run.failures?.[0]?.turnId,
      revision: expect.any(String),
      actions: [{ tool: 'create', status: 'outcome_unknown' }],
    },
  ])
  expect(s.mcpActionReceipts.listForTask(run.taskIds[0])).toHaveLength(1)
  const base = 'http://127.0.0.1:' + runtime.port
  const headers = { authorization: 'Bearer ' + ownerToken, 'content-type': 'application/json' }
  const cases = () => s.jobs.scenarios({ action: 'list', automationId: flow.id })
  expect(cases()).toHaveLength(0)
  for (let i = 0; i < 2; i++) {
    const saved = await fetch(base + '/api/jobs/replay', {
      method: 'POST',
      headers,
      body: JSON.stringify({ id, saveScenario: true }),
    })
    expect(await saved.json()).toMatchObject({ scenarioSaved: true })
  }
  expect(cases()).toHaveLength(1)
  s.jobs.scenarios({ action: 'delete', automationId: flow.id, expected: cases()[0] })
  expect(cases()).toHaveLength(0)
  const fork = s.store.get().tasks.find((t) => t.forkedFrom?.taskId === run.taskIds[0])
  expect(fork).toMatchObject({
    status: 'draft',
    execution: 'worktree',
    forkedFrom: { turnId: run.failures?.[0].turnId, snapshot: expect.any(String) },
  })
  const response = await fetch('http://127.0.0.1:' + runtime.port + '/api/jobs/failure-draft', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + ownerToken, 'content-type': 'application/json' },
    body: JSON.stringify({ id, attempt: 1 }),
  })
  expect(await response.json()).toEqual({ taskId: fork!.id })
  expect(s.store.get().tasks).toHaveLength(2)
  expect(execute).toHaveBeenCalledOnce()
  const cwd = await s.checkouts.directory(fork!.id)
  expect(cwd).not.toEqual(execute.mock.calls[0][0].cwd)
  const { readFile } = await import('node:fs/promises')
  expect(await readFile(join(cwd, 'experiment.txt'), 'utf8')).toBe('saved failure')
  const checkOfflineResult = async () => {
    await waitForJob(() =>
      expect(s.store.taskSummary(fork!.id).draft).toContain('Restoring "sum.js"'),
    )
    expect(await readFile(join(cwd, 'sum.js'), 'utf8')).toBe('module.exports=3')
  }
  if (triage) await checkOfflineResult()
})

it('withdraws a review through the scheduler and retains restartable step outputs', async () => {
  const { s, id } = await pricingRun('free')
  const read = () => {
    const row = s.db.prepare('SELECT value FROM job_runs WHERE id=?').get(id) as { value: string }
    return decode(storedRunSchema, JSON.parse(row.value))
  }
  const before = read()
  expect(before.outputs?.task).toBeDefined()
  const { withdrawnAt } = withdrawWorkflowQuestion(s, {
    runId: id,
    nodeId: 'review',
    actor: 'owner',
  })
  expect(s.jobs.detail(id).status).not.toBe('waiting')
  await waitForJob(() => expect(s.jobs.detail(id).status).toBe('completed'))
  expect(read()).toMatchObject({
    flow: before.flow,
    outputs: before.outputs,
    questionMeta: { withdrawnAt, withdrawnBy: 'owner' },
    reviewDecisions: [{ withdrawn: true }],
  })
  const recovered = new Jobs(s.db, s.store, s.tasks)
  try {
    expect(recovered.detail(id).status).toBe('completed')
  } finally {
    await recovered.shutdown()
  }
})

it('reuses a renamed worker without charging its previous turns', async () => {
  const { s, id } = await pricingRun('free')
  const [worker] = s.jobs.detail(id).taskIds
  s.jobs.approve(id, true)
  await waitForJob(() => expect(s.jobs.detail(id).status).toBe('completed'))
  s.store.updateTask(worker, (t) => ({ ...t, title: 'Generated automation title' }))
  s.store.update((w) => ({
    ...w,
    automations: w.automations.map((flow) => ({
      ...flow,
      policy: { tokens: 20, sessionReuse: 'reuse-until-compact' as const },
    })),
  }))
  const next = s.jobs.start('flow')
  await waitForJob(() => expect(s.jobs.detail(next).status).toBe('waiting'))
  expect(s.jobs.detail(next).taskIds).toEqual([worker])
  s.jobs.enforceBudgets()
  expect(s.jobs.detail(next).status).toBe('waiting')
  expect(s.jobs.audit(next).tokens).toBe(12)
})

it.each(['links', 'node'] as const)(
  'avoids a same-label worker with different %s',
  async (change) => {
    const { s, id } = await pricingRun('free')
    const [worker] = s.jobs.detail(id).taskIds
    s.jobs.approve(id, true)
    await waitForJob(() => expect(s.jobs.detail(id).status).toBe('completed'))
    const flow = createFlow()
    flow.policy = { sessionReuse: 'reuse-until-compact' }
    if (change === 'node') {
      flow.nodes[1].id = 'other'
      flow.edges[0].target = 'other'
      flow.edges[1].source = 'other'
    }
    s.store.update((w) => ({ ...w, automations: [flow] }))
    s.store.updateTask(worker, (t) => ({
      ...t,
      title: 'Trigger',
      ...(change === 'links'
        ? {
            linkedCheckouts: [
              {
                id: 'extra',
                repositoryId: 'repo',
                execution: 'main' as const,
                access: 'edit' as const,
              },
            ],
          }
        : {}),
    }))
    const next = s.jobs.start('flow')
    await waitForJob(() => expect(s.jobs.detail(next).status).toBe('waiting'))
    expect(s.jobs.detail(next).taskIds).not.toContain(worker)
  },
)

it('removes Bot targeting when moving a routine to a repository', async () => {
  const { s } = await pricingRun('free')
  const flow = createFlow()
  flow.nodes[1].data.botId = 'old-bot'
  s.store.update((w) => ({ ...w, automations: [flow] }))
  moveAutomationTarget(s, { automationId: 'flow', targetRepositoryId: 'repo' })
  const target = s.store.get().automations[0].nodes[1].data
  expect(target.botId).toBeUndefined()
  expect(target.repositoryId).toBe('repo')
})

it('allows exactly one unsent setup recovery and excludes dispatched or acknowledged workers', async () => {
  const { taskSchema } = await import('@dovo/protocol')
  const task = decode(taskSchema, {
    id: 'worker',
    agentId: 'agent',
    title: 'Worker',
    repositoryId: 'repo',
    status: 'failed',
    createdAt: '',
    messages: [
      {
        id: 'm',
        role: 'user',
        text: 'Run',
        source: { kind: 'automation', automationId: 'flow', runId: 'r', title: 'Run' },
      },
    ],
    files: [],
    example: false,
    draft: '',
    restartRecovery: { kind: 'turn', automatic: true, pendingSetupId: 'start' },
  })
  const run = decode(storedRunSchema, {
    id: 'r',
    automationId: 'flow',
    flow: createFlow(),
    status: 'running',
    createdAt: '',
    taskIds: ['worker'],
    currentNodeId: 'task',
    completedNodes: ['trigger'],
    steps: [
      {
        nodeId: 'task',
        taskId: 'worker',
        kind: 'task',
        label: 'Task',
        status: 'running',
        attempt: 1,
      },
    ],
  })
  expect(canResumeSetup(run, task, true)).toBe(true)
  expect(canResumeSetup(run, task, false)).toBe(false)
  expect(canResumeSetup({ ...run, recoveredSetupNode: 'task' }, task, true)).toBe(false)
  expect(
    canResumeSetup(
      run,
      { ...task, runAttempt: { promptAccepted: true, inputMessageIds: ['m'] } },
      true,
    ),
  ).toBe(false)
})

it('recovers a real pre-dispatch SQLite image once with the same worker', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const config = { port: 0, ownerToken: 'test-owner-token-with-at-least-32-characters' }
  const first = await startRuntime({
    ...config,
    databasePath: await databaseFile('original.sqlite'),
  })
  const snapshot = await databaseFile('during-setup.sqlite')
  const release = deferred<void>()
  const preparing = deferred<void>()
  const execute = vi.fn<AgentAdapter['run']>(async (run) => run.onText('Completed'))
  const adapter = { probe: vi.fn<AgentAdapter['probe']>(), run: execute }
  vi.spyOn(first.services.agents, 'get').mockResolvedValue(adapter)
  first.services.store.update(() => ({ ...f.workspace, automations: [createFlow()] }))
  vi.spyOn(first.services.checkouts, 'directory').mockImplementationOnce(async () => {
    preparing.resolve()
    await release.promise
    throw new Error('Simulated checkout interruption')
  })
  const id = first.services.jobs.start('flow')
  let worker: string
  try {
    await preparing.promise
    worker = first.services.jobs.detail(id).taskIds[0]!
    expect(first.services.store.task(worker).runPhase).toBe('preparing')
    await first.services.db.backup(snapshot)
  } finally {
    release.resolve()
    await first.close()
  }
  expect(execute).not.toHaveBeenCalled()
  const next = await startRuntime({ ...config, databasePath: snapshot })
  cleanups.push(() => next.close())
  vi.spyOn(next.services.agents, 'get').mockResolvedValue(adapter)
  next.services.jobs.tick()
  next.services.jobs.tick()
  await waitForJob(() => {
    const job = next.services.jobs.detail(id)
    expect({ status: job.status, error: job.error, worker: job.taskIds }).toEqual({
      status: 'waiting',
      error: undefined,
      worker: [worker],
    })
  })
  expect(execute).toHaveBeenCalledOnce()
})
