import { expect, it, vi } from 'vite-plus/test'
import { deferred } from '../../testing/integration'
import { startRuntime } from '../../index'
import { randomBytes } from 'node:crypto'
import {
  decode,
  taskSchema,
  modelMentionsSchema,
  defaultTaskHarness,
  type ModelCatalog,
} from '@dovo/protocol'

it('deduplicates built-in model aliases while keeping configured identities and cached discovery', async () => {
  const token = randomBytes(32).toString('base64url')
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  const models = vi.fn<() => Promise<ModelCatalog>>(async () => ({
    models: [
      { id: 'default', name: 'Default' },
      { id: 'gpt-hidden', name: 'GPT hidden', hidden: true },
      { id: 'gpt/exact', name: 'GPT Exact' },
      { id: 'gpt/exact', name: 'GPT Exact' },
    ],
    reasoning: [],
  }))
  const available = new Set(['codex'])
  const get = vi.spyOn(runtime.services.agents, 'get').mockImplementation(async (provider) => ({
    probe: async () => ({ provider, available: available.has(provider), detail: '' }),
    models,
    run: async () => {
      throw new Error('Model lookup must not run an agent')
    },
  }))
  const task = decode(taskSchema, {
    id: 'task',
    title: 'Task',
    repositoryId: '',
    agentId: '',
    status: 'draft',
    createdAt: '',
    messages: [],
    files: [],
    draft: 'Keep @gpt',
    example: false,
  })
  runtime.services.store.update((workspace) => ({ ...workspace, tasks: [task] }))
  const call = (query: string, credential = token) =>
    fetch(`http://127.0.0.1:${runtime.port}/api/agents/model-mentions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: 'task', query }),
    })
  try {
    expect((await call('gpt', 'invalid')).status).toBe(401)
    expect(await (await call('g')).json()).toEqual({ models: [], unavailable: [] })
    const result = decode(modelMentionsSchema, await (await call('gpt')).json())
    expect(result.models).toEqual([
      {
        reference: 'model:harness%3Acodex/gpt%2Fexact',
        name: 'GPT Exact',
        provider: 'codex',
        model: 'gpt/exact',
      },
    ])
    const calls = models.mock.calls.length
    await call('exact')
    expect(models).toHaveBeenCalledTimes(calls)
    expect(runtime.services.store.task('task').draft).toBe('Keep @gpt')
    expect(runtime.services.store.task('task').agentId).toBe(task.agentId)

    // Saved profiles retain their exact identities, even when they share a catalog.
    runtime.services.store.update((workspace) => ({
      ...workspace,
      agents: [
        { ...defaultTaskHarness('codex'), id: 'work', name: 'Work Codex' },
        {
          ...defaultTaskHarness('codex'),
          id: 'other-account',
          name: 'Other account',
          env: { CODEX_HOME: '/tmp/dovo-model-mentions-other' },
        },
      ],
    }))
    const configured = decode(modelMentionsSchema, await (await call('gpt')).json())
    expect(configured.models.map((model) => model.reference)).toEqual([
      'model:agent%3Aother-account/gpt%2Fexact',
      'model:agent%3Awork/gpt%2Fexact',
      'model:harness%3Acodex/gpt%2Fexact',
    ])

    // A scoped override of a built-in agent is distinct when its launch/account differs.
    runtime.services.store.update((workspace) => ({
      ...workspace,
      repositories: [
        {
          id: 'project',
          name: 'Project',
          path: '/tmp/dovo-model-mentions-project',
          branch: 'main',
          agents: [
            {
              ...defaultTaskHarness('codex'),
              id: 'dovo:codex',
              name: 'Project Codex',
              env: { CODEX_HOME: '/tmp/dovo-model-mentions-project-account' },
            },
          ],
        },
      ],
      tasks: workspace.tasks.map((entry) => ({ ...entry, repositoryId: 'project' })),
    }))
    available.add('claude')
    // Unavailable probes stay cached briefly (15s) to avoid repeated CLI spawns per keystroke.
    const cachedScoped = decode(modelMentionsSchema, await (await call('gpt')).json())
    expect(cachedScoped.models.map((model) => model.reference)).not.toContain(
      'model:harness%3Aclaude/gpt%2Fexact',
    )
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 16_000)
    try {
      const scoped = decode(modelMentionsSchema, await (await call('gpt')).json())
      expect(scoped.models.map((model) => model.reference)).toEqual([
        'model:agent%3Adovo%3Acodex/gpt%2Fexact',
        'model:agent%3Aother-account/gpt%2Fexact',
        'model:agent%3Awork/gpt%2Fexact',
        'model:harness%3Aclaude/gpt%2Fexact',
        'model:harness%3Acodex/gpt%2Fexact',
      ])
    } finally {
      nowSpy.mockRestore()
    }
  } finally {
    get.mockRestore()
    await runtime.close()
  }
})

it('returns ready models while another harness is still loading and joins its catalog on completion', async () => {
  const token = randomBytes(32).toString('base64url')
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  const slow = deferred<ModelCatalog>()
  const loadSlow = vi.fn<() => Promise<ModelCatalog>>(() => slow.promise)
  const get = vi.spyOn(runtime.services.agents, 'get').mockImplementation(async (provider) => ({
    probe: async () => ({
      provider,
      available: provider === 'codex' || provider === 'claude',
      detail: '',
    }),
    models:
      provider === 'claude'
        ? loadSlow
        : async () => ({
            models: [{ id: 'fast', name: 'Test fast' }],
            reasoning: [],
          }),
    run: async () => {
      throw new Error('Unexpected agent run')
    },
  }))
  const task = decode(taskSchema, {
    id: 'task',
    title: 'Task',
    repositoryId: '',
    agentId: '',
    status: 'draft',
    createdAt: '',
    messages: [],
    files: [],
    draft: '',
    example: false,
  })
  runtime.services.store.update((workspace) => ({ ...workspace, tasks: [task] }))
  const query = async (progressive?: boolean) => {
    const response = await fetch(`http://127.0.0.1:${runtime.port}/api/agents/model-mentions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: task.id, query: 'test', progressive }),
      signal: AbortSignal.timeout(3000),
    })
    expect(response.ok).toBe(true)
    return decode(modelMentionsSchema, await response.json())
  }
  try {
    const early = await query(true)
    expect(early.pending).toBe(true)
    expect(early.models.map((model) => model.model)).toEqual(['fast'])
    expect(loadSlow).toHaveBeenCalledOnce()
    slow.resolve({ models: [{ id: 'slow', name: 'Test slow' }], reasoning: [] })
    const full = await query()
    expect(full.pending).toBeUndefined()
    expect(full.models.map((model) => model.model)).toEqual(['fast', 'slow'])
    expect(await query(true)).toEqual(full)
    expect(loadSlow).toHaveBeenCalledOnce()
  } finally {
    slow.resolve({ models: [], reasoning: [] })
    get.mockRestore()
    await runtime.close()
  }
})

it('returns per-model reasoning levels, matches reasoning queries, and advertises capability', async () => {
  const token = randomBytes(32).toString('base64url')
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  const get = vi.spyOn(runtime.services.agents, 'get').mockImplementation(async (provider) => ({
    probe: async () => ({ provider, available: provider === 'codex', detail: '' }),
    models: async () => ({
      models: [
        {
          id: 'gpt-5.4',
          name: 'GPT-5.4',
          isDefault: true,
          defaultReasoning: 'medium',
          reasoning: [
            { id: 'low', name: 'Low' },
            { id: 'medium', name: 'Medium' },
            { id: 'high', name: 'High' },
            { id: 'xhigh', name: 'xhigh' },
            { id: 'high', name: 'Duplicate High' },
          ],
        },
        {
          id: 'gpt-plain',
          name: 'GPT Plain',
          reasoning: [],
        },
      ],
      reasoning: [],
    }),
    run: async () => {
      throw new Error('Unexpected agent run')
    },
  }))
  const task = decode(taskSchema, {
    id: 'task',
    title: 'Task',
    repositoryId: '',
    agentId: '',
    status: 'draft',
    createdAt: '',
    messages: [],
    files: [],
    draft: '',
    example: false,
  })
  runtime.services.store.update((workspace) => ({ ...workspace, tasks: [task] }))
  const call = async (query: string) => {
    const response = await fetch(`http://127.0.0.1:${runtime.port}/api/agents/model-mentions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: task.id, query }),
    })
    expect(response.ok).toBe(true)
    return decode(modelMentionsSchema, await response.json())
  }
  try {
    const snapshotResponse = await fetch(`http://127.0.0.1:${runtime.port}/api/snapshot`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    expect(snapshotResponse.ok).toBe(true)
    const snapshot = (await snapshotResponse.json()) as {
      modelMentionReasoningSupported?: boolean
    }
    expect(snapshot.modelMentionReasoningSupported).toBe(true)

    const all = await call('gpt')
    expect(all.models).toEqual([
      {
        reference: 'model:harness%3Acodex/gpt-plain',
        name: 'GPT Plain',
        provider: 'codex',
        model: 'gpt-plain',
      },
      {
        reference: 'model:harness%3Acodex/gpt-5.4',
        name: 'GPT-5.4',
        provider: 'codex',
        model: 'gpt-5.4',
        defaultReasoning: 'medium',
        reasoningLevels: [
          { id: 'low', name: 'Low' },
          { id: 'medium', name: 'Medium' },
          { id: 'high', name: 'High' },
          { id: 'xhigh', name: 'xhigh' },
        ],
      },
    ])

    const extra = await call('gpt-extra')
    expect(extra.models.map((model) => model.model)).toEqual(['gpt-5.4'])
    expect(extra.models[0]?.reference).toBe('model:harness%3Acodex/gpt-5.4')
  } finally {
    get.mockRestore()
    await runtime.close()
  }
})
