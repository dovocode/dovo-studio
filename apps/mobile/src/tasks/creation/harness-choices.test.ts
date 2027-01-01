import { decode } from '@dovo/protocol'
import { expect, it } from 'vite-plus/test'
import { defaultTaskHarness, resolveTaskAgent, taskSchema, type Agent } from '@dovo/protocol'
import {
  harnessHandoffSelectionTask,
  selectedTaskHarness,
  taskHarnessChanges,
  taskHarnessChoices,
  taskHarnessLabel,
  taskHarnessSelection,
} from './harness-choices'
const agents: Agent[] = [
  {
    ...defaultTaskHarness('codex'),
    id: 'builder',
    name: 'Builder',
  },
  {
    ...defaultTaskHarness('claude'),
    id: 'reviewer',
    name: 'Reviewer',
  },
]
const draft = decode(taskSchema, {
  id: 'task',
  repositoryId: 'repo',
  agentId: '',
  title: 'Task',
  status: 'draft',
  createdAt: '2026-09-23T10:00:00Z',
  messages: [],
  files: [],
  draft: '',
  example: false,
  harness: defaultTaskHarness('codex'),
})
const sent = {
  ...draft,
  messages: [
    {
      id: 'first',
      role: 'user' as const,
      text: 'Build a screen',
    },
  ],
}
it('only offers confirmed available providers and configurations, preserving provider locks', () => {
  const available = new Set(['harness:claude', 'agent:builder', 'agent:reviewer'])
  expect(taskHarnessChoices(draft, agents, [], {}, available).map((choice) => choice.id)).toEqual([
    'harness:claude',
    'agent:builder',
    'agent:reviewer',
  ])
  expect(taskHarnessChoices(sent, agents, [], {}, available).map((choice) => choice.id)).toEqual([
    'agent:builder',
  ])
  expect(taskHarnessChoices(draft, agents, [], {}, new Set())).toEqual([])
  expect(taskHarnessSelection(sent)).toBe('harness:codex')
})
it('offers all providers and custom agents before the first input', () => {
  expect(taskHarnessChoices(draft, agents).map((choice) => choice.id)).toEqual([
    'harness:codex',
    'harness:opencode',
    'harness:claude',
    'harness:vibe',
    'harness:hermes',
    'harness:copilot',
    'harness:grok',
    'harness:muse',
    'harness:cursor',
    'harness:pi',
    'harness:acp',
    'agent:builder',
    'agent:reviewer',
  ])
})
it('allows editing the current task configuration when availability discovery fails', () => {
  const choices = taskHarnessChoices(sent, agents, [], {}, new Set(), true)
  expect(choices.map((choice) => choice.id)).toEqual(['harness:codex'])
  const agent = resolveTaskAgent(sent, agents)!
  const changes = taskHarnessChanges(sent, 'harness:codex', {
    ...agent,
    model: 'replacement-model',
    reasoning: 'high',
  })
  expect(changes.harness.after).toMatchObject({ model: 'replacement-model', reasoning: 'high' })
  expect(taskHarnessChoices(draft, agents, [], {}, new Set())).toEqual([])
})
it('retains a custom task agent without offering unavailable alternatives', () => {
  const task = { ...sent, agentId: 'builder' }
  expect(
    taskHarnessChoices(task, agents, [], {}, new Set(), true).map((choice) => choice.id),
  ).toEqual(['agent:builder'])
  const changed = agents.map((agent) =>
    agent.id === 'builder' ? { ...agent, provider: 'claude' as const } : agent,
  )
  expect(
    taskHarnessChoices({ ...task, providerLock: 'codex' }, changed, [], {}, new Set(), true),
  ).toEqual([])
})
it('keeps the saved agent selected while a handoff picker waits for provider availability', () => {
  const thread = { ...sent, agentId: 'builder' }
  const selection = taskHarnessSelection(thread)
  const picker = harnessHandoffSelectionTask(thread, resolveTaskAgent(thread, agents)!)
  const retained = (available: ReadonlySet<string>) =>
    taskHarnessChoices(picker, agents, [], {}, available, true, selection).map(({ id }) => id)
  expect(retained(new Set())).toEqual(['agent:builder'])
  expect(retained(new Set(['harness:claude']))).toEqual(['harness:claude', 'agent:builder'])
})
it('offers installed ACP agents directly and saves the selected installation in the task harness', () => {
  const installations = [
    {
      id: 'gemini',
      registryId: 'gemini',
      name: 'Gemini CLI',
      version: '1.0.0',
      distribution: 'npx' as const,
      installedAt: '2026-09-29T10:00:00Z',
    },
  ]
  expect(taskHarnessChoices(draft, agents, installations).map((choice) => choice.id)).toContain(
    'acp:gemini',
  )
  const selected = selectedTaskHarness(draft, agents, 'acp:gemini', installations)!
  const changes = taskHarnessChanges(draft, 'acp:gemini', selected)
  expect(changes.harness.after).toMatchObject({ provider: 'acp', acpInstallationId: 'gemini' })
  expect(changes.harnessCustomized.after).toBe(true)
  const task = { ...draft, harness: changes.harness.after }
  expect(taskHarnessSelection(task)).toBe('acp:gemini')
  expect(taskHarnessLabel(task, selected, installations)).toBe('Gemini CLI')
  const sentTask = { ...task, messages: sent.messages }
  expect(
    taskHarnessChoices(sentTask, agents, [
      ...installations,
      { ...installations[0], id: 'other', registryId: 'other', name: 'Other ACP' },
    ]).map((choice) => choice.id),
  ).toContain('acp:gemini')
  expect(
    taskHarnessChoices(sentTask, agents, [
      ...installations,
      { ...installations[0], id: 'other', registryId: 'other', name: 'Other ACP' },
    ]).map((choice) => choice.id),
  ).not.toContain('acp:other')
})
it('keeps same-provider custom agents available after the first message', () => {
  expect(taskHarnessChoices(sent, agents).map((choice) => choice.id)).toEqual([
    'harness:codex',
    'agent:builder',
  ])
})
it('uses the provider that ran the first turn for historical threads', () => {
  const task = {
    ...sent,
    turns: [
      {
        id: 'turn',
        assistantId: 'response',
        status: 'completed' as const,
        startedAt: draft.createdAt,
        provider: 'claude' as const,
        agentId: 'reviewer',
        model: 'model',
      },
    ],
  }
  expect(taskHarnessChoices(task, agents).map((choice) => choice.id)).toEqual([
    'harness:claude',
    'agent:reviewer',
  ])
})
it('locks a queued first input and preserves the lock after it is removed', () => {
  const queued = {
    ...draft,
    queue: [
      {
        id: 'queue',
        role: 'user' as const,
        text: 'Build',
        createdAt: draft.createdAt,
      },
    ],
  }
  expect(taskHarnessChoices(queued, agents).every((choice) => choice.provider === 'codex')).toBe(
    true,
  )
  expect(
    taskHarnessChoices(
      {
        ...draft,
        providerLock: 'codex',
      },
      agents,
    ).every((choice) => choice.provider === 'codex'),
  ).toBe(true)
})
it('removes a custom agent if its provider changes while a task editor is open', () => {
  const updated = agents.map((agent) =>
    agent.id === 'builder'
      ? {
          ...agent,
          provider: 'claude' as const,
        }
      : agent,
  )
  expect(
    taskHarnessChoices(
      {
        ...sent,
        providerLock: 'codex',
      },
      updated,
    ).map((choice) => choice.id),
  ).toEqual(['harness:codex'])
})
it('does not restrict same-provider model, speed, reasoning or access changes', () => {
  const configured = {
    ...sent,
    harness: {
      ...defaultTaskHarness('codex'),
      model: 'updated-model',
      reasoning: 'high',
      serviceTier: 'fast',
      permission: 'full-access' as const,
    },
  }
  expect(taskHarnessChoices(configured, agents)).toEqual(taskHarnessChoices(sent, agents))
})
it('shows the custom name alongside its provider and model', () => {
  expect(
    taskHarnessChoices(draft, agents).find((choice) => choice.id === 'agent:builder')?.name,
  ).toBe('Builder · Codex')
  const custom = {
    ...draft,
    harness: null,
    agentId: 'builder',
  }
  expect(
    taskHarnessLabel(custom, {
      ...agents[0],
      model: 'gpt-test',
    }),
  ).toBe('Builder · gpt-test')
  expect(
    taskHarnessLabel(draft, {
      ...agents[0],
      model: 'gpt-test',
    }),
  ).toBe('gpt-test')
  expect(taskHarnessLabel(draft, agents[0])).toBe('Codex')
})
it('re-selects the active custom agent without losing task model and access overrides', () => {
  const custom = decode(taskSchema, {
    ...draft,
    harness: null,
    agentId: 'builder',
    agentOverrides: {
      model: 'task-model',
      permission: 'full-access',
      serviceTier: 'fast',
      cyberAccessProgram: null,
    },
  })
  expect(taskHarnessSelection(custom)).toBe('agent:builder')
  expect(selectedTaskHarness(custom, agents, 'agent:builder')).toMatchObject({
    id: 'builder',
    model: 'task-model',
    permission: 'full-access',
    serviceTier: 'fast',
  })
})
it('keeps custom instructions and resources when applying task-specific model settings', () => {
  const builder: Agent = {
    ...agents[0],
    instructions: 'Use the project conventions.',
    model: 'saved-model',
    permission: 'ask',
    resources: {
      mcpServers: [],
      skills: [
        {
          name: 'review',
          description: 'Review work',
          content: 'Review the diff.',
          enabled: true,
        },
      ],
    },
  }
  const chosen = selectedTaskHarness(draft, [builder], 'agent:builder')!
  const changes = taskHarnessChanges(draft, 'agent:builder', {
    ...chosen,
    model: 'task-model',
    reasoning: 'high',
    permission: 'workspace-write',
  })
  const updated = decode(taskSchema, {
    ...draft,
    agentId: changes.agentId.after,
    harness: changes.harness.after,
    agentOverrides: changes.agentOverrides.after,
  })
  expect(updated.harness).toMatchObject({
    instructions: builder.instructions,
    resources: builder.resources,
  })
  expect(updated.agentId).toBe(builder.id)
  expect(resolveTaskAgent(updated, [builder])).toMatchObject({
    model: 'task-model',
    reasoning: 'high',
    permission: 'workspace-write',
    instructions: builder.instructions,
    resources: builder.resources,
  })
  expect(builder.model).toBe('saved-model')
  expect(builder.permission).toBe('ask')
})
it('persists ACP installation, mode and config overrides for a saved agent', () => {
  const acp: Agent = {
    ...defaultTaskHarness('acp'),
    id: 'registered-agent',
    name: 'Registered agent',
    acpInstallationId: 'registered-agent',
    acpMode: 'plan',
    acpConfig: { search: 'enabled' },
  }
  const selected = selectedTaskHarness(draft, [acp], 'agent:registered-agent')!
  const changes = taskHarnessChanges(draft, 'agent:registered-agent', {
    ...selected,
    acpInstallationId: undefined,
    acpMode: undefined,
    acpConfig: undefined,
  })
  expect(changes.agentOverrides.after).toMatchObject({
    acpInstallationId: null,
    acpMode: '',
    acpConfig: {},
  })
  const updated = decode(taskSchema, {
    ...draft,
    agentId: changes.agentId.after,
    harness: changes.harness.after,
    agentOverrides: changes.agentOverrides.after,
  })
  expect(resolveTaskAgent(updated, [acp])).toMatchObject({
    acpInstallationId: undefined,
    acpMode: '',
    acpConfig: {},
  })
})
it('clears the custom binding and overrides when selecting a built-in agent', () => {
  const custom = decode(taskSchema, {
    ...draft,
    harness: null,
    agentId: 'builder',
    agentOverrides: {
      model: 'task-model',
      serviceTier: null,
      cyberAccessProgram: null,
    },
  })
  const claude = selectedTaskHarness(custom, agents, 'harness:claude')!
  const changes = taskHarnessChanges(custom, 'harness:claude', claude)
  expect(changes.agentId.after).toBe('')
  expect(changes.agentOverrides.after).toEqual({})
  expect(changes.harness.after).toEqual(defaultTaskHarness('claude'))
  expect(
    selectedTaskHarness(
      {
        ...custom,
        messages: sent.messages,
      },
      agents,
      'harness:claude',
    ),
  ).toBeUndefined()
})

it('shows favorite configurations before built-in providers without changing thread locks', () => {
  const preferences = { 'agent:builder': { favorite: true, disabled: false } }
  expect(taskHarnessChoices(draft, agents, [], preferences)[0]?.id).toBe('agent:builder')
  expect(
    taskHarnessChoices(sent, agents, [], preferences).every(
      (choice) => choice.provider === 'codex',
    ),
  ).toBe(true)
})

it('keeps host model labels compact and distinguishes the detected OpenCode generation', () => {
  const agent = { ...agents[0], provider: 'opencode' as const, model: 'openai/gpt-5.1-sol' }
  expect(
    taskHarnessLabel({ ...draft, harness: agent }, agent, [], 'GPT-5.1 Sol', 'OpenCode v1'),
  ).toBe('OpenCode v1 · 5.1 Sol')
  expect(
    taskHarnessLabel({ ...draft, harness: agent }, agent, [], 'GPT-5.1 Sol', 'OpenCode v2'),
  ).toBe('OpenCode v2 · 5.1 Sol')
})

it('preserves ask access when switching to Cursor after SDK tool approvals', () => {
  const current = {
    ...draft,
    harness: { ...defaultTaskHarness('codex'), permission: 'ask' as const },
  }
  expect(selectedTaskHarness(current, agents, 'harness:cursor')).toMatchObject({
    provider: 'cursor',
    permission: 'ask',
  })
})

it('native provider switching clears advanced overrides with conservative access', () => {
  const restricted = {
    ...draft,
    harness: {
      ...defaultTaskHarness('codex'),
      permission: 'full-access' as const,
      approvalPolicy: 'untrusted' as const,
      sandboxMode: 'workspace-write' as const,
    },
  }
  const selected = selectedTaskHarness(restricted, agents, 'harness:claude')
  expect(selected).toMatchObject({ provider: 'claude', permission: 'read-only' })
  expect(selected?.approvalPolicy).toBeUndefined()
  expect(selected?.sandboxMode).toBeUndefined()
  expect(selectedTaskHarness(restricted, agents, 'harness:codex')?.sandboxMode).toBe(
    'workspace-write',
  )
})

it('native custom task edits carry and clear both advanced permission fields', () => {
  const preset: Agent = {
    ...agents[0]!,
    approvalPolicy: 'on-request',
    sandboxMode: 'read-only',
  }
  const task = { ...draft, agentId: preset.id, harness: preset }
  const edits = taskHarnessChanges(task, `agent:${preset.id}`, { ...preset, model: 'chosen' })
  expect(edits.agentOverrides.after).toMatchObject({
    approvalPolicy: 'on-request',
    sandboxMode: 'read-only',
  })
  const clear = taskHarnessChanges(task, `agent:${preset.id}`, {
    ...preset,
    approvalPolicy: undefined,
    sandboxMode: undefined,
  })
  expect(clear.agentOverrides.after).toMatchObject({ approvalPolicy: null, sandboxMode: null })
  expect(
    resolveTaskAgent({ ...task, agentOverrides: clear.agentOverrides.after }, [preset])
      ?.sandboxMode,
  ).toBeUndefined()
  expect(preset.sandboxMode).toBe('read-only')
})

it('offers available Pi and named ACP configurations without changing their launch settings', () => {
  const antigravity: Agent = {
    ...defaultTaskHarness('acp'),
    id: 'dovo:antigravity',
    name: 'Antigravity',
    endpoint: 'agy',
    args: ['acp'],
  }
  const choices = taskHarnessChoices(
    draft,
    [...agents, antigravity],
    [],
    {},
    new Set(['harness:pi', 'agent:dovo:antigravity']),
  )
  expect(choices.map((choice) => choice.id)).toEqual(['harness:pi', 'agent:dovo:antigravity'])
  expect(choices[1]).toMatchObject({
    id: 'agent:dovo:antigravity',
    name: 'Antigravity',
    provider: 'acp',
    iconProvider: 'antigravity',
  })
  expect(selectedTaskHarness(draft, [antigravity], 'agent:dovo:antigravity')).toMatchObject({
    endpoint: 'agy',
    args: ['acp'],
  })
  expect(
    taskHarnessChoices(sent, [antigravity], [], {}, new Set(['agent:dovo:antigravity'])),
  ).toEqual([])
})

it('brands a direct Antigravity launch in the harness picker and preserves the command on selection', () => {
  const task = {
    ...draft,
    harness: { ...defaultTaskHarness('acp'), endpoint: '/opt/bin/agy', args: ['acp'] },
  }
  const available = new Set<string>()
  const selection = taskHarnessSelection(task)
  expect(taskHarnessChoices(task, agents, [], {}, available, true)).toEqual([
    {
      id: selection,
      name: 'Antigravity',
      provider: 'acp',
      iconProvider: 'antigravity',
    },
  ])
  expect(selectedTaskHarness(task, agents, selection)).toMatchObject({
    endpoint: '/opt/bin/agy',
    args: ['acp'],
  })
  expect(taskHarnessChoices(draft, agents).find((choice) => choice.id === selection)).toMatchObject(
    {
      name: 'ACP',
      iconProvider: 'acp',
    },
  )
})

it('avoids repeating harness labels on built-in and already-qualified agent presets', () => {
  const presets: Agent[] = [
    { ...defaultTaskHarness('claude'), id: 'dovo:claude', name: 'Claude Code' },
    { ...defaultTaskHarness('vibe'), id: 'dovo:vibe', name: 'Mistral Vibe' },
    { ...defaultTaskHarness('copilot'), id: 'dovo:copilot', name: 'GitHub Copilot' },
    { ...defaultTaskHarness('grok'), id: 'dovo:grok', name: 'Grok Build' },
    { ...defaultTaskHarness('claude'), id: 'custom-claude', name: 'Work Claude' },
    { ...defaultTaskHarness('claude'), id: 'custom-reviewer', name: 'Reviewer' },
  ]
  const choices = taskHarnessChoices(draft, presets)
  expect(choices.find((choice) => choice.id === 'agent:dovo:claude')?.name).toBe('Claude Code')
  expect(choices.find((choice) => choice.id === 'agent:dovo:vibe')?.name).toBe('Mistral Vibe')
  expect(choices.find((choice) => choice.id === 'agent:dovo:copilot')?.name).toBe('GitHub Copilot')
  expect(choices.find((choice) => choice.id === 'agent:dovo:grok')?.name).toBe('Grok Build')
  expect(choices.find((choice) => choice.id === 'agent:custom-claude')?.name).toBe('Work Claude')
  expect(choices.find((choice) => choice.id === 'agent:custom-reviewer')?.name).toBe(
    'Reviewer · Claude',
  )
})
