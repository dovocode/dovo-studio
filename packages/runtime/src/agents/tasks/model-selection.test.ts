import { Effect } from 'effect'
import { expect, it, vi } from 'vite-plus/test'
import { defaultTaskHarness, decode, taskSchema, type Agent, type Task } from '@dovo/protocol'
import { runClientEffect } from '@dovo/client-runtime'
import { openDatabase } from '../../storage/database'
import { WorkspaceStore } from '../../storage/workspace'
import { RuntimeDefaults } from '../../storage/runtime-defaults'
import { RuntimePreferences } from '../../storage/runtime-preferences'
import { AgentRegistry } from '../configuration/registry'
import { TitleGeneration } from './title-generation'
import { ModelSelection } from './model-selection'
import type { AgentAdapter, AgentRun } from '../execution/types'

function setup(mode: Task['modelSelection'] = 'smart') {
  const db = openDatabase(':memory:')
  const store = new WorkspaceStore(db)
  const defaults = new RuntimeDefaults(db)
  defaults.save({
    ...defaults.get(),
    configured: true,
    harness: { ...defaultTaskHarness('codex'), model: 'system-model' },
  })
  const preferences = new RuntimePreferences(db)
  preferences.save({ ...preferences.get(), enableSmartModelSelection: true })
  store.update((w) => ({
    ...w,
    repositories: [
      {
        id: 'project',
        name: 'Project',
        path: '/project',
        branch: 'main',
        taskDefaults: { harness: { ...defaultTaskHarness('codex'), model: 'project-model' } },
      },
    ],
    tasks: [
      decode(taskSchema, {
        id: 'task',
        title: 'Draft',
        repositoryId: 'project',
        agentId: '',
        status: 'draft',
        createdAt: '',
        messages: [],
        files: [],
        draft: 'Implement a feature',
        example: false,
        modelSelection: mode,
      }),
    ],
  }))
  const registry = new AgentRegistry()
  const titles = new TitleGeneration(db, store, registry)
  titles.save({ harness: { provider: 'codex', endpoint: '' }, model: 'title-model' })
  const runs: AgentRun[] = []
  let output: string | undefined
  let selectedProvider: Agent['provider'] = 'claude'
  let reasoning: { id: string; name: string }[] = []
  const get = vi.spyOn(registry, 'get').mockImplementation(async (provider) => ({
    probe: vi.fn<AgentAdapter['probe']>().mockResolvedValue({
      available: provider === 'codex' || provider === 'claude',
      provider,
      detail: '',
    }),
    models: async () => ({
      models: [
        { id: `${provider}-small`, name: 'Small', description: 'Fast, simple tasks' },
        { id: `${provider}-large`, name: 'Large', description: 'Complex reasoning' },
      ],
      reasoning,
    }),
    run: async (run) => {
      runs.push(run)
      const input = JSON.parse(run.prompt)
      const candidate = input.candidates.find(
        (c: { provider: string; model: string }) =>
          c.provider === selectedProvider && c.model.endsWith('-large'),
      )
      run.onText(
        output ??
          JSON.stringify({
            id: candidate?.id,
            reasoning: reasoning[0]?.id ?? '',
            reason: 'Complex task',
          }),
      )
    },
  }))
  const selection = new ModelSelection(db, store, registry, titles)
  return {
    db,
    store,
    preferences,
    titles,
    registry,
    selection,
    runs,
    get,
    setReasoning: (value: { id: string; name: string }[]) => {
      reasoning = value
    },
    setOutput: (value: string) => {
      output = value
    },
    setProvider: (value: Agent['provider']) => {
      selectedProvider = value
    },
    close: async () => {
      await titles.dispose()
      await registry.dispose()
      db.close()
    },
  }
}

it('removes saved ACP model-specific settings when Tune chooses another model', async () => {
  const s = setup('auto')
  try {
    s.setProvider('acp')
    const original = s.get.getMockImplementation()!
    s.get.mockImplementation(async (provider) =>
      provider === 'acp'
        ? {
            probe: async () => ({ available: true, provider, detail: '' }),
            run: async () => {},
            models: async () => ({
              models: [
                { id: 'acp-small', name: 'Small', isDefault: true },
                { id: 'acp-large', name: 'Large' },
              ],
              reasoning: [{ id: 'high', name: 'High' }],
              acp: {
                modes: [],
                commands: [],
                configOptions: [
                  {
                    id: 'think',
                    name: 'Thought level',
                    category: 'thought_level',
                    currentValue: 'high',
                    options: [{ id: 'high', name: 'High' }],
                  },
                ],
              },
            }),
          }
        : original(provider),
    )
    s.store.update((workspace) => ({
      ...workspace,
      repositories: workspace.repositories.map((repo) => ({
        ...repo,
        taskDefaults: {
          harness: {
            ...defaultTaskHarness('acp'),
            endpoint: 'acp-fixture',
            model: 'acp-small',
            acpConfig: { think: 'high', custom: 'kept' },
          },
        },
      })),
    }))
    await runClientEffect(s.selection.resolveEffect('task'))
    expect(s.store.task('task').harness).toMatchObject({
      model: 'acp-large',
      acpConfig: { custom: 'kept' },
    })
    expect(s.store.task('task').harness?.acpConfig).not.toHaveProperty('think')
  } finally {
    await s.close()
  }
})

it.each(['project', 'missing'])(
  'Inherit uses exact project/system defaults without inference: %s',
  async (repositoryId) => {
    const s = setup('inherit')
    try {
      s.preferences.save({ ...s.preferences.get(), enableSmartModelSelection: false })
      s.store.updateTask('task', (task) => ({ ...task, repositoryId }))
      await runClientEffect(s.selection.resolveEffect('task'))
      expect(s.store.task('task').harness?.model).toBe(
        repositoryId === 'project' ? 'project-model' : 'system-model',
      )
      expect(s.store.task('task').modelSelection).toBeUndefined()
      expect(s.get).not.toHaveBeenCalled()
    } finally {
      await s.close()
    }
  },
)

it.each(['inherit', 'auto', 'smart'] as const)(
  'preserves a thread permission restriction through %s selection',
  async (mode) => {
    const s = setup(mode)
    try {
      s.store.updateTask('task', (task) => ({
        ...task,
        harness: { ...defaultTaskHarness('codex'), permission: 'ask' },
        agentOverrides: { sandboxMode: 'workspace-write', approvalPolicy: 'on-request' },
      }))
      s.setProvider('codex')
      await runClientEffect(s.selection.resolveEffect('task'))
      expect(s.store.task('task').harness).toMatchObject({
        permission: 'ask',
        sandboxMode: 'workspace-write',
        approvalPolicy: 'on-request',
      })
      expect(s.store.task('task').agentOverrides).toBeUndefined()
    } finally {
      await s.close()
    }
  },
)

it('maps read-only permissions when Inherit selects a different provider', async () => {
  const s = setup('inherit')
  try {
    s.store.update((workspace) => ({
      ...workspace,
      repositories: workspace.repositories.map((repository) => ({
        ...repository,
        taskDefaults: { harness: defaultTaskHarness('claude') },
      })),
    }))
    s.store.updateTask('task', (task) => ({
      ...task,
      harness: {
        ...defaultTaskHarness('codex'),
        permission: 'read-only',
        sandboxMode: 'read-only',
        approvalPolicy: 'never',
      },
    }))
    await runClientEffect(s.selection.resolveEffect('task'))
    expect(s.store.task('task').harness).toMatchObject({
      provider: 'claude',
      permission: 'read-only',
    })
    expect(s.store.task('task').harness?.sandboxMode).toBeUndefined()
  } finally {
    await s.close()
  }
})

it.each(['auto', 'smart'] as const)(
  '%s resolves only once and limits candidate harnesses appropriately',
  async (mode) => {
    const s = setup(mode)
    s.setProvider(mode === 'auto' ? 'codex' : 'claude')
    try {
      await runClientEffect(s.selection.resolveEffect('task', 'Solve a difficult concurrency bug'))
      const task = s.store.task('task')
      expect(task.harness).toMatchObject({
        provider: mode === 'auto' ? 'codex' : 'claude',
        model: mode === 'auto' ? 'codex-large' : 'claude-large',
      })
      expect(s.runs[0].agent.model).toBe('title-model')
      expect(s.runs[0].tools).toBe('none')
      expect(s.runs[0].prompt).toContain('Solve a difficult concurrency bug')
      expect(s.runs[0].prompt).not.toContain('env')
      await runClientEffect(s.selection.resolveEffect('task', 'Another message'))
      expect(s.runs).toHaveLength(1)
    } finally {
      await s.close()
    }
  },
)

it('supports an independent selection model and title inheritance by default', async () => {
  const s = setup()
  try {
    expect(s.titles.read('auto-selection').inheritTitleModel).toBe(true)
    s.titles.save(
      { harness: { provider: 'codex', endpoint: '' }, model: 'selector-model' },
      'auto-selection',
    )
    await runClientEffect(s.selection.resolveEffect('task'))
    expect(s.runs[0].agent.model).toBe('selector-model')
    expect(s.titles.read().model).toBe('title-model')
  } finally {
    await s.close()
  }
})

it.each(['disabled', 'invalid', 'changed', 'disabled-during-selection'] as const)(
  'rejects %s selection without freezing a model',
  async (reason) => {
    const s = setup()
    try {
      if (reason === 'disabled')
        s.preferences.save({ ...s.preferences.get(), enableSmartModelSelection: false })
      if (reason === 'invalid') s.setOutput('{"id":"invented","reason":"guess"}')
      if (reason === 'changed' || reason === 'disabled-during-selection') {
        const classify = s.titles.selectModelEffect.bind(s.titles)
        vi.spyOn(s.titles, 'selectModelEffect').mockImplementation((text) => {
          if (reason === 'changed')
            s.store.updateTask('task', (task) => ({ ...task, draft: 'Changed' }))
          else s.preferences.save({ ...s.preferences.get(), enableSmartModelSelection: false })
          return classify(text)
        })
      }
      await expect(runClientEffect(s.selection.resolveEffect('task'))).rejects.toThrow(
        reason === 'invalid'
          ? 'unavailable model'
          : reason === 'changed'
            ? 'thread changed'
            : 'disabled',
      )
      expect(s.store.task('task').modelSelection).toBe('smart')
      expect(s.store.task('task').harness).toBeUndefined()
      expect(s.runs).toHaveLength(reason === 'disabled' ? 0 : 1)
    } finally {
      await s.close()
    }
  },
)

it.each(['auto', 'smart'] as const)(
  '%s uses difficulty to choose model and supported reasoning together',
  async (mode) => {
    const s = setup(mode)
    s.setProvider(mode === 'auto' ? 'codex' : 'claude')
    s.setReasoning([
      { id: 'medium', name: 'Medium' },
      { id: 'high', name: 'High' },
    ])
    s.store.updateTask('task', (task) => ({ ...task, modelSelectionDifficulty: 'high' }))
    try {
      await runClientEffect(s.selection.resolveEffect('task'))
      const input = JSON.parse(s.runs[0].prompt)
      expect(input.difficulty).toBe('high')
      expect(input.candidates[0].reasoning).toContainEqual({ id: 'medium', name: 'Medium' })
      // Difficulty is a hint: the selected model can use a different supported reasoning level.
      expect(s.store.task('task').harness?.reasoning).toBe('medium')
      expect(s.store.task('task').modelSelectionDifficulty).toBeUndefined()
      await runClientEffect(s.selection.resolveEffect('task', 'Later message'))
      expect(s.runs).toHaveLength(1)
    } finally {
      await s.close()
    }
  },
)

it('defaults difficulty to auto independently of project reasoning', async () => {
  const s = setup()
  try {
    await runClientEffect(s.selection.resolveEffect('task'))
    expect(JSON.parse(s.runs[0].prompt).difficulty).toBe('auto')
  } finally {
    await s.close()
  }
})

it.each(['missing', 'unsupported'])(
  'rejects %s reasoning before changing the thread',
  async (kind) => {
    const s = setup()
    s.setReasoning([{ id: 'high', name: 'High' }])
    s.setOutput(
      JSON.stringify({
        id: '1',
        reason: 'Complex',
        ...(kind === 'unsupported' ? { reasoning: 'invented' } : {}),
      }),
    )
    const before = s.store.task('task')
    try {
      await expect(runClientEffect(s.selection.resolveEffect('task'))).rejects.toThrow(
        /reasoning level/,
      )
      expect(s.store.task('task')).toEqual(before)
    } finally {
      await s.close()
    }
  },
)

it('selects a model using only the chosen queued prompt when sending immediately', async () => {
  const s = setup()
  try {
    s.store.updateTask('task', (task) => ({
      ...task,
      queuePaused: true,
      queue: [
        { id: 'held', role: 'user', text: 'Private later request', createdAt: '' },
        { id: 'chosen', role: 'user', text: 'Select a model for this one', createdAt: '' },
      ],
    }))
    await runClientEffect(s.selection.resolveEffect('task', { id: 'chosen' }))
    expect(s.runs).toHaveLength(1)
    expect(JSON.parse(s.runs[0]!.prompt).request).toBe('Select a model for this one')
    expect(s.runs[0]!.prompt).not.toContain('Private later request')
  } finally {
    await s.close()
  }
})

it.each(['auto', 'smart'] as const)(
  'replaces a provisional ACP lock after the first prompt is accepted in %s mode',
  async (mode) => {
    const s = setup(mode)
    const provider = mode === 'auto' ? 'codex' : 'claude'
    s.setProvider(provider)
    try {
      s.store.updateTask('task', (task) => ({
        ...task,
        status: 'running',
        runPhase: 'preparing',
        harness: defaultTaskHarness('acp'),
        queue: [{ id: 'first', role: 'user', text: 'Implement a feature', createdAt: '' }],
      }))
      expect(s.store.taskSummary('task').providerLock).toBe('acp')
      await runClientEffect(s.selection.resolveEffect('task'))
      expect(s.store.taskSummary('task')).toMatchObject({
        providerLock: provider,
        harness: { provider, model: `${provider}-large` },
        modelSelection: undefined,
      })
    } finally {
      await s.close()
    }
  },
)

it.each(['auto', 'smart'] as const)(
  'publishes discovery and %s selection while the accepted run prepares',
  async (mode) => {
    const s = setup(mode)
    s.setProvider(mode === 'auto' ? 'codex' : 'claude')
    const discovery = testGate()
    const choosing = testGate()
    const originalGet = s.get.getMockImplementation()!
    s.get.mockImplementation(async (...args) => {
      const adapter = await originalGet(...args)
      return {
        ...adapter,
        models: async (...input) => {
          await discovery.promise
          return adapter.models!(...input)
        },
      }
    })
    const originalSelect = s.titles.selectModelEffect.bind(s.titles)
    vi.spyOn(s.titles, 'selectModelEffect').mockImplementation((...args) =>
      Effect.promise(() => choosing.promise).pipe(Effect.andThen(originalSelect(...args))),
    )
    let pending: Promise<unknown> | undefined
    try {
      s.store.updateTask('task', (task) => ({ ...task, status: 'running', runPhase: 'preparing' }))
      pending = runClientEffect(s.selection.resolveEffect('task'))
      await vi.waitFor(() =>
        expect(s.store.taskSummary('task').preparation?.current).toBe('models'),
      )
      discovery.resolve()
      const step = mode === 'auto' ? 'tune' : 'maestro'
      await vi.waitFor(() =>
        expect(s.store.taskSummary('task').preparation).toMatchObject({
          steps: ['models', step, 'agent'],
          current: step,
        }),
      )
      choosing.resolve()
      await pending
      expect(s.store.task('task').harness?.model).toMatch(/-large$/)
    } finally {
      discovery.resolve()
      choosing.resolve()
      await pending?.catch(() => {})
      await s.close()
    }
  },
)

it('allows patching modelSelectionDifficulty on an unsent draft and rejects it once locked or running', async () => {
  const s = setup('auto')
  try {
    s.store.patch({
      collection: 'tasks',
      id: 'task',
      changes: { modelSelectionDifficulty: { before: null, after: 'high' } },
    })
    expect(s.store.task('task').modelSelectionDifficulty).toBe('high')

    s.store.updateTask('task', (task) => ({ ...task, status: 'running' }))
    expect(() =>
      s.store.patch({
        collection: 'tasks',
        id: 'task',
        changes: { modelSelectionDifficulty: { before: 'high', after: null } },
      }),
    ).toThrow(/Stop the active turn/)

    s.store.updateTask('task', (task) => ({ ...task, status: 'review', checkoutLocked: true }))
    expect(() =>
      s.store.patch({
        collection: 'tasks',
        id: 'task',
        changes: { modelSelectionDifficulty: { before: 'high', after: 'low' } },
      }),
    ).toThrow(/before sending the first message/)
  } finally {
    await s.close()
  }
})

function testGate() {
  let complete: () => void
  const promise = new Promise<void>((resolve) => {
    complete = resolve
  })
  return { promise, resolve: () => complete() }
}

it('includes installed ACP catalogs, metadata, modes and commands in Maestro selection and skips installations needing repair', async () => {
  const s = setup('smart')
  try {
    const installations = [
      {
        id: 'goose',
        registryId: 'goose',
        name: 'Goose',
        version: '1.0.0',
        distribution: 'npx' as const,
        installedAt: '2026-12-05T00:00:00Z',
      },
      {
        id: 'broken-acp',
        registryId: 'broken-acp',
        name: 'Broken ACP',
        version: '1.0.0',
        distribution: 'npx' as const,
        installedAt: '2026-12-05T00:00:00Z',
        needsRepair: true,
      },
    ]
    vi.spyOn(s.registry, 'launch').mockImplementation((agent) =>
      agent.provider === 'acp' && agent.acpInstallationId === 'goose'
        ? { command: 'goose', args: ['acp'], env: {} }
        : undefined,
    )
    const original = s.get.getMockImplementation()!
    let selectorInput:
      | {
          candidates: Array<{
            id: string
            provider: string
            acpInstallationId?: string
            acpName?: string
            acpDescription?: string
            acpModes?: Array<{ id: string; name: string }>
            acpCommands?: Array<{ name: string; description: string }>
            model: string
          }>
        }
      | undefined
    s.get.mockImplementation(async (provider) => {
      if (provider === 'acp')
        return {
          probe: async (agent) => ({
            available: agent.acpInstallationId === 'goose',
            provider,
            detail: '',
          }),
          run: async () => {},
          models: async () => ({
            models: [
              { id: 'goose-pro', name: 'Goose Pro', isDefault: true, defaultReasoning: 'high' },
            ],
            reasoning: [
              { id: 'low', name: 'Low' },
              { id: 'high', name: 'High' },
            ],
            acp: {
              modes: [
                { id: 'code', name: 'Code' },
                { id: 'architect', name: 'Architect' },
              ],
              commands: [{ name: 'plan', description: 'Create an execution plan' }],
              configOptions: [
                {
                  id: 'mode',
                  name: 'Mode',
                  category: 'mode',
                  currentValue: 'code',
                  options: [
                    { id: 'code', name: 'Code' },
                    { id: 'architect', name: 'Architect' },
                  ],
                },
                {
                  id: 'think',
                  name: 'Thought level',
                  category: 'thought_level',
                  currentValue: 'high',
                  options: [
                    { id: 'low', name: 'Low' },
                    { id: 'high', name: 'High' },
                  ],
                },
              ],
            },
          }),
        }
      const adapter = await original(provider)
      return {
        ...adapter,
        run: async (run) => {
          selectorInput = JSON.parse(run.prompt)
          const acpCandidate = selectorInput?.candidates.find(
            (candidate) => candidate.acpInstallationId === 'goose',
          )
          run.onText(
            JSON.stringify({
              id: acpCandidate?.id,
              reasoning: 'high',
              acpMode: 'architect',
              reason: 'ACP Goose architect mode fits this design task',
            }),
          )
        },
      }
    })
    const selection = new ModelSelection(s.db, s.store, s.registry, s.titles, () => installations)
    await runClientEffect(selection.resolveEffect('task'))
    const gooseCandidate = selectorInput?.candidates.find(
      (candidate) => candidate.acpInstallationId === 'goose',
    )
    expect(gooseCandidate).toMatchObject({
      provider: 'acp',
      acpInstallationId: 'goose',
      acpName: 'Goose',
      model: 'goose-pro',
      acpModes: [
        { id: 'code', name: 'Code' },
        { id: 'architect', name: 'Architect' },
      ],
      acpCommands: [{ name: 'plan', description: 'Create an execution plan' }],
    })
    expect(
      selectorInput?.candidates.some((candidate) => candidate.acpInstallationId === 'broken-acp'),
    ).toBe(false)
    expect(s.store.task('task').harness).toMatchObject({
      provider: 'acp',
      acpInstallationId: 'goose',
      model: 'goose-pro',
      reasoning: 'high',
      acpMode: 'architect',
    })
  } finally {
    await s.close()
  }
})

it('supports Tune on a single-model ACP catalog with empty models list, reasoning and modes', async () => {
  const s = setup('auto')
  try {
    const installations = [
      {
        id: 'antigravity-acp',
        registryId: 'antigravity-acp',
        name: 'Antigravity',
        version: '1.0.0',
        distribution: 'binary' as const,
        installedAt: '2026-12-05T00:00:00Z',
      },
    ]
    vi.spyOn(s.registry, 'launch').mockImplementation((agent) =>
      agent.provider === 'acp' && agent.acpInstallationId === 'antigravity-acp'
        ? { command: 'agy', args: ['acp'], env: {} }
        : undefined,
    )
    const original = s.get.getMockImplementation()!
    s.get.mockImplementation(async (provider) => {
      if (provider === 'acp')
        return {
          probe: async () => ({ available: true, provider, detail: '' }),
          run: async () => {},
          models: async () => ({
            models: [],
            reasoning: [
              { id: 'low', name: 'Low' },
              { id: 'high', name: 'High' },
            ],
            acp: {
              modes: [
                { id: 'code', name: 'Code' },
                { id: 'plan', name: 'Plan' },
              ],
              commands: [],
              configOptions: [],
            },
          }),
        }
      const adapter = await original(provider)
      return {
        ...adapter,
        run: async (run) => {
          const input = JSON.parse(run.prompt)
          expect(input.default).toMatchObject({
            provider: 'acp',
            acpInstallationId: 'antigravity-acp',
            acpName: 'Antigravity',
          })
          run.onText(
            JSON.stringify({
              id: input.candidates[0]?.id,
              reasoning: 'high',
              acpMode: 'plan',
              reason: 'Use high reasoning and plan mode',
            }),
          )
        },
      }
    })
    s.store.update((workspace) => ({
      ...workspace,
      repositories: workspace.repositories.map((repo) => ({
        ...repo,
        taskDefaults: {
          harness: {
            ...defaultTaskHarness('acp'),
            acpInstallationId: 'antigravity-acp',
          },
        },
      })),
    }))
    const selection = new ModelSelection(s.db, s.store, s.registry, s.titles, () => installations)
    await runClientEffect(selection.resolveEffect('task'))
    expect(s.store.task('task').harness).toMatchObject({
      provider: 'acp',
      acpInstallationId: 'antigravity-acp',
      model: '',
      reasoning: 'high',
      acpMode: 'plan',
    })
  } finally {
    await s.close()
  }
})

it('rejects an unsupported ACP mode returned by model selection', async () => {
  const s = setup('auto')
  try {
    const original = s.get.getMockImplementation()!
    s.get.mockImplementation(async (provider) => {
      if (provider === 'acp')
        return {
          probe: async () => ({ available: true, provider, detail: '' }),
          run: async () => {},
          models: async () => ({
            models: [{ id: 'acp-default', name: 'Default', isDefault: true }],
            reasoning: [],
            acp: {
              modes: [{ id: 'code', name: 'Code' }],
              commands: [],
              configOptions: [],
            },
          }),
        }
      const adapter = await original(provider)
      return {
        ...adapter,
        run: async (run) => {
          const input = JSON.parse(run.prompt)
          run.onText(
            JSON.stringify({
              id: input.candidates[0]?.id,
              reasoning: '',
              acpMode: 'invented-mode',
              reason: 'Unsupported mode',
            }),
          )
        },
      }
    })
    s.store.update((workspace) => ({
      ...workspace,
      repositories: workspace.repositories.map((repo) => ({
        ...repo,
        taskDefaults: {
          harness: { ...defaultTaskHarness('acp'), endpoint: 'acp-fixture' },
        },
      })),
    }))
    await expect(runClientEffect(s.selection.resolveEffect('task'))).rejects.toThrow(
      /unsupported ACP mode/,
    )
  } finally {
    await s.close()
  }
})

it('isolates Tune settings, constrains outputSchema, and ignores non-tool status activity', async () => {
  const s = setup('auto')
  try {
    const original = s.get.getMockImplementation()!
    let observedRun: AgentRun | undefined
    s.get.mockImplementation(async (provider) => {
      const adapter = await original(provider)
      return {
        ...adapter,
        run: async (run) => {
          observedRun = run
          run.onActivity('Retrying API request (1/3)', 'status')
          run.onActivity('Model rerouted: a → b', 'status')
          run.onActivity('StructuredOutput', 'status')
          run.onActivity('ACP session cleanup failed: unsupported', 'status')
          expect(run.signal.aborted).toBe(false)
          const input = JSON.parse(run.prompt)
          run.onText('thinking...')
          run.onTextBoundary?.()
          run.onText(
            JSON.stringify({
              id: input.candidates[0]?.id,
              reasoning: input.candidates[0]?.reasoning[0]?.id ?? '',
              acpMode: null,
              reason: 'Selected cleanly after status updates',
            }),
          )
        },
      }
    })
    await runClientEffect(s.selection.resolveEffect('task'))
    expect(observedRun?.isolateSettings).toBe(true)
    expect(observedRun?.tools).toBe('none')
    expect(observedRun?.outputSchema).toMatchObject({
      type: 'object',
      required: ['id', 'reasoning', 'acpMode', 'reason'],
      additionalProperties: false,
    })
    expect(s.store.task('task').modelSelection).toBeUndefined()
  } finally {
    await s.close()
  }
})

it('aborts real tool attempts during Tune and falls back to the default harness instead of blocking startup', async () => {
  const s = setup('auto')
  try {
    const defaults = s.store.taskDefaults(s.store.task('task').repositoryId).harness
    const original = s.get.getMockImplementation()!
    let abortedOnTool = false
    s.get.mockImplementation(async (provider) => {
      const adapter = await original(provider)
      return {
        ...adapter,
        run: async (run) => {
          run.onActivity('Read', 'tool')
          abortedOnTool = run.signal.aborted
        },
      }
    })
    await runClientEffect(s.selection.resolveEffect('task'))
    expect(abortedOnTool).toBe(true)
    expect(s.store.task('task').modelSelection).toBeUndefined()
    expect(s.store.task('task').harness).toMatchObject({
      provider: defaults.provider,
      model: defaults.model,
    })
  } finally {
    await s.close()
  }
})

it('does not fall back when the user cancels Tune during model selection', async () => {
  const s = setup('auto')
  try {
    const controller = new AbortController()
    const original = s.get.getMockImplementation()!
    s.get.mockImplementation(async (provider) => {
      const adapter = await original(provider)
      return {
        ...adapter,
        run: async (run) => {
          controller.abort(new Error('Stopped by user'))
          run.onActivity('Read', 'tool')
          run.signal.throwIfAborted()
        },
      }
    })
    await expect(
      runClientEffect(s.selection.resolveEffect('task', undefined, controller.signal)),
    ).rejects.toThrow(/Stopped by user/)
    expect(s.store.task('task').modelSelection).toBe('auto')
  } finally {
    await s.close()
  }
})

it('accepts <think> blocks, prose-wrapped JSON, numeric candidate IDs, and case-insensitive reasoning names', async () => {
  const s = setup('smart')
  s.setReasoning([
    { id: 'low', name: 'Low' },
    { id: 'high', name: 'High' },
  ])
  s.setOutput(
    `<think>Pick the large Claude model with high reasoning.</think>\nSelection:\n${JSON.stringify({
      id: 3,
      reasoning: 'High',
      acpMode: 'null',
      reason: 'Complex refactor',
    })}\nDone.`,
  )
  try {
    await runClientEffect(s.selection.resolveEffect('task'))
    expect(s.store.task('task').harness).toMatchObject({
      provider: 'claude',
      model: 'claude-large',
      reasoning: 'high',
    })
  } finally {
    await s.close()
  }
})

it('normalizes "none" reasoning to empty when the chosen candidate exposes no reasoning levels', async () => {
  const s = setup('auto')
  s.setReasoning([])
  s.setOutput(
    JSON.stringify({
      id: '0',
      reasoning: 'none',
      acpMode: null,
      reason: 'Fast typo fix',
    }),
  )
  try {
    await runClientEffect(s.selection.resolveEffect('task'))
    expect(s.store.task('task').harness).toMatchObject({
      provider: 'codex',
      model: 'codex-small',
      reasoning: undefined,
    })
  } finally {
    await s.close()
  }
})

it('lets Tune discover a live catalog when the availability probe times out', async () => {
  const s = setup('auto')
  try {
    s.setProvider('codex')
    const get = s.get.getMockImplementation()!
    s.get.mockImplementation(async (provider) => ({
      ...(await get(provider)),
      probe: async () => ({ provider, available: false, transient: true, detail: 'Timeout' }),
    }))
    await runClientEffect(s.selection.resolveEffect('task'))
    expect(s.store.task('task').harness?.model).toBe('codex-large')
  } finally {
    await s.close()
  }
})
