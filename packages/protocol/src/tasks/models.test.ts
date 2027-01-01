import { decode } from '../shared/schema.js'
import { expect, it } from 'vite-plus/test'
import {
  daybreakChoices,
  acpModelSetting,
  changeModelSettings,
  isNamedModelId,
  modelDisplayName,
  reasoningShortLabel,
  modelCatalogChoices,
  modelDiscoveryInput,
  modelCatalogSchema,
  modelReasoningLevels,
  reasoningEffortRanks,
  modelServiceTiers,
  selectedCatalogModel,
  serviceTierValue,
} from './models'
import { agentSchema, resolveTaskAgent, taskModelSchema, defaultTaskHarness } from '../workspace'

it('uses primary model and reasoning controls without stale ACP overrides', () => {
  const catalog = decode(modelCatalogSchema, {
    models: [{ id: 'new', name: 'New model' }],
    reasoning: [{ id: 'high', name: 'High' }],
    acp: {
      modes: [],
      commands: [],
      configOptions: [
        { id: 'model', name: 'Model', currentValue: 'old', options: [] },
        {
          id: 'thought',
          name: 'Effort',
          category: 'thought_level',
          currentValue: 'low',
          options: [],
        },
        { id: 'toggle', name: 'Toggle', currentValue: 'true', options: [] },
      ],
    },
  })
  const agent = {
    ...defaultTaskHarness('acp'),
    model: 'old',
    reasoning: 'low',
    acpConfig: { model: 'old', thought: 'low', toggle: 'true' },
  }
  expect(catalog.acp?.configOptions.map(acpModelSetting)).toEqual(['model', 'reasoning', undefined])
  const next = changeModelSettings(agent, { model: 'new' }, catalog)
  expect(next).toMatchObject({ model: 'new', reasoning: '', acpConfig: { toggle: 'true' } })
  expect(changeModelSettings(agent, { reasoning: 'high' }, catalog)).toMatchObject({
    model: 'old',
    reasoning: 'high',
    acpConfig: { model: 'old', toggle: 'true' },
  })
  expect(changeModelSettings(agent, { model: '' }, catalog).acpConfig).toEqual({ toggle: 'true' })
  expect(agent.acpConfig).toEqual({ model: 'old', thought: 'low', toggle: 'true' })
})

it('uses host display names, formats raw versioned GPT IDs and keeps custom identifiers intact', () => {
  expect(modelDisplayName('gpt-5.1-sol')).toBe('5.1 Sol')
  expect(modelDisplayName('gpt-6')).toBe('6')
  expect(modelDisplayName('gemini-4')).toBe('4')
  expect(modelDisplayName('openai/gpt-6.1-sol')).toBe('openai/6.1 Sol')
  expect(modelDisplayName('gpt-6.1-sol', 'GPT-6.1 Sol')).toBe('6.1 Sol')
  expect(modelDisplayName('gemini-4-neon')).toBe('4 Neon')
  expect(modelDisplayName('gemini-4-neon', 'Gemini 4 Neon')).toBe('4 Neon')
  expect(modelDisplayName('google/gemini-3.8-flash')).toBe('google/3.8 Flash')
  expect(modelDisplayName('gemini-test')).toBe('gemini-test')
  expect(modelDisplayName('gpt-test')).toBe('gpt-test')
  expect(modelDisplayName('my-custom-name')).toBe('my-custom-name')
  expect(reasoningShortLabel('xhigh')).toBe('Extra')
  expect(reasoningShortLabel('high')).toBe('High')
  expect(reasoningShortLabel('medium')).toBe('Medium')
  expect(reasoningShortLabel('')).toBe('')
  expect(
    modelCatalogChoices([
      { id: 'openai/gpt-5.1-sol', name: 'GPT-5.1-Sol' },
      { id: 'openai/gpt-5.1-sol', name: 'Reported twice' },
      { id: 'azure/gpt-5.1-sol', name: 'GPT-5.1-Sol' },
    ]).map((model) => model.name),
  ).toEqual(['5.1 Sol · openai', '5.1 Sol · azure'])
})

it('canonicalizes discovery settings without losing environment or ACP configuration', () => {
  const agent = { ...defaultTaskHarness('codex'), env: { Z: 'last', A: 'first' }, model: 'one' }
  expect(JSON.stringify(modelDiscoveryInput(agent))).toBe(
    JSON.stringify(modelDiscoveryInput({ ...agent, env: { A: 'first', Z: 'last' }, model: 'two' })),
  )
  expect(
    modelDiscoveryInput({
      ...agent,
      provider: 'acp',
      acpInstallationId: 'installed',
      acpMode: 'plan',
      acpConfig: { option: 'value' },
    }),
  ).toMatchObject({
    model: 'one',
    acpInstallationId: 'installed',
    acpMode: 'plan',
    acpConfig: { option: 'value' },
  })
})
it('discovers Fast for the default model without assuming priority and preserves saved tiers', () => {
  const catalog = decode(modelCatalogSchema, {
    models: [
      {
        id: 'model',
        name: 'Model',
        isDefault: true,
        serviceTiers: [
          {
            id: 'advertised-tier',
            name: 'Fast',
          },
        ],
      },
    ],
    reasoning: [],
  })
  expect(selectedCatalogModel(catalog, '')?.id).toBe('model')
  expect(modelServiceTiers(catalog, '').map((tier) => tier.id)).toEqual([
    'default',
    'advertised-tier',
  ])
  expect(modelServiceTiers(catalog, '', 'saved').map((tier) => tier.id)).toEqual([
    'default',
    'advertised-tier',
    'saved',
  ])
  expect(serviceTierValue('')).toBe('default')
  expect(serviceTierValue(undefined)).toBe('default')
})
it('keeps Flex available under a Fast restriction and disables unavailable saved tiers', () => {
  const catalog = decode(modelCatalogSchema, {
    models: [
      {
        id: 'model',
        name: 'Model',
        isDefault: true,
        serviceTiers: [
          { id: 'priority', name: 'Fast' },
          { id: 'flex', name: 'Flex' },
        ],
      },
    ],
    reasoning: [],
    codex: { daybreakPrograms: [], fastModeBlocked: true },
  })
  expect(modelServiceTiers(catalog, '', 'priority')).toMatchObject([
    { id: 'default' },
    { id: 'flex' },
    { id: 'priority', disabled: true },
  ])
  expect(modelServiceTiers(catalog, 'custom', 'flex').at(-1)).toMatchObject({
    id: 'flex',
    disabled: true,
  })
})

it('uses the default model effort only for that model and preserves explicit per-model choices', () => {
  const levels = [{ id: 'high', name: 'High' }]
  const catalog = decode(modelCatalogSchema, {
    models: [
      { id: 'default-model', name: 'Default', isDefault: true },
      { id: 'other', name: 'Other', reasoning: [{ id: 'low', name: 'Low' }] },
      { id: 'unknown', name: 'Unknown' },
    ],
    reasoning: levels,
  })
  expect(modelReasoningLevels(catalog, '')).toEqual(levels)
  expect(modelReasoningLevels(catalog, 'default-model')).toEqual(levels)
  expect(modelReasoningLevels(catalog, 'other')).toEqual([{ id: 'low', name: 'Low' }])
  expect(modelReasoningLevels(catalog, 'unknown')).toEqual([])
  expect(modelReasoningLevels(catalog, 'custom')).toEqual([])
})

it('only offers advertised Daybreak programs, retaining unavailable saved selections visibly', () => {
  const catalog = decode(modelCatalogSchema, {
    models: [],
    reasoning: [],
    codex: {
      daybreakPrograms: ['daybreakBlue'],
      fastModeBlocked: false,
    },
  })
  expect(daybreakChoices(catalog).map((choice) => choice.id)).toEqual([
    '',
    'standard',
    'daybreakBlue',
  ])
  expect(daybreakChoices(catalog, 'daybreakRed').at(-1)?.name).toContain('unavailable')
})
it('round trips per-task overrides independently of the custom agent', () => {
  const agent = decode(agentSchema, {
    id: 'agent',
    name: 'Agent',
    provider: 'codex',
    model: 'gpt-6-astra',
    instructions: '',
    permission: 'ask',
    endpoint: '',
    serviceTier: 'priority',
    cyberAccessProgram: 'daybreakBlue',
  })
  const overrides = decode(
    taskModelSchema,
    JSON.parse(
      JSON.stringify({
        serviceTier: 'default',
        cyberAccessProgram: 'standard',
      }),
    ),
  )
  expect(
    resolveTaskAgent(
      {
        id: 'task',
        agentId: agent.id,
        agentOverrides: overrides,
      },
      [agent],
    ),
  ).toMatchObject({
    serviceTier: 'default',
    cyberAccessProgram: 'standard',
    permission: 'ask',
  })
  expect(agent.cyberAccessProgram).toBe('daybreakBlue')
})
it('distinguishes inheriting custom-agent modes from explicitly clearing them over JSON', () => {
  const agent = decode(agentSchema, {
    id: 'agent',
    name: 'Agent',
    provider: 'codex',
    model: 'model',
    instructions: '',
    permission: 'ask',
    endpoint: '',
    serviceTier: 'priority',
    cyberAccessProgram: 'daybreakBlue',
  })
  const task = {
    id: 'task',
    agentId: agent.id,
  }
  expect(
    resolveTaskAgent(
      {
        ...task,
        agentOverrides: decode(taskModelSchema, {}),
      },
      [agent],
    ),
  ).toMatchObject({
    serviceTier: 'priority',
    cyberAccessProgram: 'daybreakBlue',
  })
  const cleared = decode(
    taskModelSchema,
    JSON.parse(
      JSON.stringify({
        serviceTier: null,
        cyberAccessProgram: null,
      }),
    ),
  )
  const resolved = resolveTaskAgent(
    {
      ...task,
      agentOverrides: cleared,
    },
    [agent],
  )
  expect(resolved?.serviceTier).toBeUndefined()
  expect(resolved?.cyberAccessProgram).toBeUndefined()
})

it('excludes provider-default aliases from model choices without hiding named defaults', () => {
  expect(['', 'default', ' DEFAULT '].filter((id) => isNamedModelId(id))).toEqual([])
  expect(isNamedModelId('default', 'acp')).toBe(true)
  const models = [
    { id: '', name: 'Provider default' },
    { id: 'default', name: 'Default (recommended)', isDefault: true },
    { id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', isDefault: true },
    { id: 'custom/default', name: 'Custom default' },
  ]
  expect(models.filter((model) => isNamedModelId(model.id)).map((model) => model.id)).toEqual([
    'gpt-6.1-sol',
    'custom/default',
  ])
  expect(selectedCatalogModel({ models, reasoning: [] }, 'default')?.id).toBe('default')
})

it('formats Opus 5.6, Sonnet 5.6, and Gemini Helium IDs and resolves effort levels via resolvedModel or aliases', () => {
  expect(modelDisplayName('claude-opus-5-6')).toBe('Claude Opus 5.6')
  expect(modelDisplayName('claude-opus-5.6')).toBe('Claude Opus 5.6')
  expect(modelDisplayName('claude-opus-5-6[1m]')).toBe('Claude Opus 5.6 (1M)')
  expect(modelDisplayName('claude-sonnet-5-6')).toBe('Claude Sonnet 5.6')
  expect(modelDisplayName('claude-sonnet-5.6')).toBe('Claude Sonnet 5.6')
  expect(modelDisplayName('claude-fable-5-2')).toBe('Claude Fable 5.2')
  expect(modelDisplayName('claude-opus-5')).toBe('Claude Opus 5')
  expect(modelDisplayName('gemini-4-helium')).toBe('4 Helium')
  expect(modelDisplayName('gemini-helium')).toBe('Gemini Helium')
  expect(modelDisplayName('google/gemini-helium')).toBe('google/Gemini Helium')
  expect(modelDisplayName('gemini-helium', 'Gemini Helium')).toBe('Gemini Helium')

  const claudeCatalog = decode(modelCatalogSchema, {
    models: [
      {
        id: 'default',
        name: 'Default',
        resolvedModel: 'claude-opus-5-6',
        reasoning: [{ id: 'low', name: 'low' }],
      },
      {
        id: 'opus',
        name: 'Opus',
        resolvedModel: 'claude-opus-5-6',
        reasoning: [
          { id: 'low', name: 'low' },
          { id: 'medium', name: 'medium' },
          { id: 'high', name: 'high' },
          { id: 'xhigh', name: 'xhigh' },
          { id: 'max', name: 'max' },
        ],
      },
      {
        id: 'sonnet',
        name: 'Sonnet',
        resolvedModel: 'claude-sonnet-5-6',
        reasoning: [
          { id: 'low', name: 'low' },
          { id: 'medium', name: 'medium' },
          { id: 'high', name: 'high' },
          { id: 'xhigh', name: 'xhigh' },
          { id: 'max', name: 'max' },
        ],
      },
    ],
    reasoning: [],
  })
  expect(selectedCatalogModel(claudeCatalog, 'claude-opus-5-6')?.id).toBe('opus')
  expect(selectedCatalogModel(claudeCatalog, 'claude-opus-5-6[1m]')?.id).toBe('opus')
  expect(selectedCatalogModel(claudeCatalog, 'claude-sonnet-5.6')?.id).toBe('sonnet')
  expect(modelReasoningLevels(claudeCatalog, 'claude-opus-5-6').map((r) => r.id)).toEqual([
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
  ])

  const legacyClaudeCatalog = decode(modelCatalogSchema, {
    models: [
      {
        id: 'sonnet',
        name: 'Sonnet',
        reasoning: [
          { id: 'medium', name: 'medium' },
          { id: 'high', name: 'high' },
        ],
      },
    ],
    reasoning: [],
  })
  expect(selectedCatalogModel(legacyClaudeCatalog, 'claude-sonnet-5-6')?.id).toBe('sonnet')

  const heliumCatalog = decode(modelCatalogSchema, {
    models: [
      {
        id: 'gemini-helium',
        name: 'Gemini Helium',
        reasoning: [
          { id: 'low', name: 'Low' },
          { id: 'high', name: 'High' },
          { id: 'xhigh', name: 'Extra' },
        ],
      },
    ],
    reasoning: [],
  })
  expect(selectedCatalogModel(heliumCatalog, 'gemini-4-helium')?.id).toBe('gemini-helium')
  expect(modelReasoningLevels(heliumCatalog, 'gemini-4-helium').map((r) => r.id)).toEqual([
    'low',
    'high',
    'xhigh',
  ])
})

it('ranks reasoning levels on their model own scale', () => {
  const ranks = (...ids: string[]) =>
    Object.fromEntries(
      Array.from(reasoningEffortRanks(ids.map((id) => ({ id }))), ([id, { filled, total }]) => [
        id,
        `${filled}/${total}`,
      ]),
    )
  expect(ranks('low', 'medium', 'high')).toEqual({ low: '1/3', medium: '2/3', high: '3/3' })
  // Off is a real step below the first bar, wherever the provider lists it.
  expect(ranks('none', 'low', 'high')).toEqual({ none: '0/2', low: '1/2', high: '2/2' })
  expect(ranks('high', 'low', 'off')).toEqual({ off: '0/2', low: '1/2', high: '2/2' })
  // Automatic and Ultra sit outside the scale, and one level alone is not a scale.
  expect(ranks('auto', 'low', 'high', 'ultra')).toEqual({ low: '1/2', high: '2/2' })
  expect(ranks('high')).toEqual({})
})

it('keeps saved controls neutral until their capabilities are known', () => {
  for (const catalog of [null, undefined]) {
    expect(modelServiceTiers(catalog, '', 'priority').at(-1)).toEqual({
      id: 'priority',
      name: 'priority (saved)',
    })
    expect(daybreakChoices(catalog, 'daybreakRed').at(-1)?.name).toBe('Daybreak Red (saved)')
  }
  expect(daybreakChoices({ models: [], reasoning: [] }, 'daybreakRed').at(-1)?.name).toBe(
    'Daybreak Red (saved)',
  )
})
