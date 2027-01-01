import { modelDisplayName } from './model-display-name.js'
export { modelDisplayName, reasoningShortLabel } from './model-display-name.js'
import { mutableStruct, mutableArray } from '../shared/schema.js'
import { Schema, Struct } from 'effect'
import { agentSchema, type TaskHarness } from '../workspace.js'
export const agentDiscoverySchema = agentSchema.mapFields(
  Struct.pick([
    'provider',
    'endpoint',
    'executablePath',
    'configDirectory',
    'args',
    'env',
    'envSecrets',
    'model',
    'acpInstallationId',
    'acpMode',
    'acpConfig',
  ]),
)
const choiceSchema = mutableStruct({
  id: Schema.String,
  name: Schema.String,
})
export const modelCatalogSchema = mutableStruct({
  supplementalModelsUnavailable: Schema.optional(Schema.Boolean),
  harness: Schema.optional(
    mutableStruct({
      name: Schema.String,
      generation: Schema.Literals(['v1', 'v2']),
    }),
  ),
  models: mutableArray(
    mutableStruct({
      ...choiceSchema.fields,
      ...{
        description: Schema.optional(Schema.String),
        resolvedModel: Schema.optional(Schema.String),
        hidden: Schema.optional(Schema.Boolean),
        specialty: Schema.optional(Schema.String),
        defaultReasoning: Schema.optional(Schema.String),
        defaultServiceTier: Schema.optional(Schema.String),
        isDefault: Schema.optional(Schema.Boolean),
        serviceTiers: Schema.optional(
          mutableArray(
            mutableStruct({
              ...choiceSchema.fields,
              ...{
                description: Schema.optional(Schema.String),
              },
            }),
          ),
        ),
        reasoning: Schema.optional(mutableArray(choiceSchema)),
      },
    }),
  ),
  reasoning: mutableArray(choiceSchema),
  acp: Schema.optional(
    mutableStruct({
      modes: mutableArray(choiceSchema),
      configOptions: mutableArray(
        mutableStruct({
          ...choiceSchema.fields,
          category: Schema.optional(Schema.String),
          currentValue: Schema.String,
          options: mutableArray(choiceSchema),
        }),
      ),
      commands: mutableArray(
        mutableStruct({
          name: Schema.String,
          description: Schema.String,
          inputHint: Schema.optional(Schema.String),
        }),
      ),
    }),
  ),
  codex: Schema.optional(
    mutableStruct({
      daybreakPrograms: mutableArray(Schema.Literals(['daybreakBlue', 'daybreakRed'])),
      fastModeBlocked: Schema.Boolean,
    }),
  ),
})
export type AgentDiscovery = Schema.Schema.Type<typeof agentDiscoverySchema>
export type ModelCatalog = Schema.Schema.Type<typeof modelCatalogSchema>

/** ACP advertises these settings in the same controls as built-in providers. */
export function acpModelSetting(option: { id: string; category?: string | null }) {
  if (option.category === 'model' || (!option.category && option.id === 'model')) return 'model'
  if (option.category === 'thought_level' || option.category === 'thinking') return 'reasoning'
  return undefined
}

/** Older clients stored an ACP mode in the generic session options. */
export function acpModeControl<T extends TaskHarness>(
  harness: T,
  catalog: ModelCatalog | null | undefined,
) {
  const acp = catalog?.acp
  const configId = acp?.modes.length
    ? acp.configOptions.find(
        (option) =>
          option.category === 'mode' &&
          option.options.length === acp.modes.length &&
          acp.modes.every(({ id }) => option.options.some((choice) => choice.id === id)),
      )?.id
    : undefined
  const settings = harness.acpConfig ?? {}
  return {
    configId,
    value: harness.acpMode ?? (configId ? settings[configId] : undefined) ?? '',
    change: (mode: string): T => ({
      ...harness,
      acpMode: mode || undefined,
      ...(configId && configId in settings
        ? {
            acpConfig: Object.fromEntries(
              Object.entries(settings).filter(([id]) => id !== configId),
            ),
          }
        : {}),
    }),
  }
}

/** Clear older ACP overrides when the user chooses a model or reasoning level. */
export function changeModelSettings<T extends TaskHarness>(
  harness: T,
  selection: { model: string } | { reasoning: string },
  catalog: ModelCatalog | null | undefined,
): T {
  const model = 'model' in selection ? selection.model : harness.model
  const changedModel = model !== harness.model
  const reasoning =
    'reasoning' in selection ? selection.reasoning : changedModel ? '' : harness.reasoning
  const config = harness.acpConfig
  const primary = catalog?.acp?.configOptions.filter((option) => {
    const setting = acpModelSetting(option)
    return setting === 'reasoning' || (setting === 'model' && 'model' in selection)
  })
  return {
    ...harness,
    model,
    reasoning,
    serviceTier: changedModel ? undefined : harness.serviceTier,
    cyberAccessProgram: changedModel ? undefined : harness.cyberAccessProgram,
    ...(harness.provider === 'acp' && config && primary?.length
      ? {
          acpConfig: Object.fromEntries(
            Object.entries(config).filter(([id]) => !primary.some((option) => option.id === id)),
          ),
        }
      : {}),
  }
}

/** Model pickers show concrete models, while saved provider defaults remain valid. */
export function isNamedModelId(id: string, provider?: TaskHarness['provider']) {
  const value = id.trim().toLowerCase()
  return value !== '' && (provider === 'acp' || value !== 'default')
}

export function modelCatalogChoices(models: ModelCatalog['models']) {
  const byId = new Map<string, ModelCatalog['models'][number]>()
  for (const model of models) if (!byId.has(model.id)) byId.set(model.id, model)
  const choices = [...byId.values()]
  const names = choices.map((model) => modelDisplayName(model.id, model.name))
  const counts = new Map<string, number>()
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1)
  return choices.map((model, index) => ({
    ...model,
    name:
      (counts.get(names[index]) ?? 0) > 1
        ? `${names[index]} · ${model.id.includes('/') ? model.id.slice(0, model.id.indexOf('/')) : model.id}`
        : names[index],
  }))
}

/** Model lists depend on launch settings and account, not the selected non-ACP model. */
export function modelDiscoveryInput(agent: AgentDiscovery): AgentDiscovery {
  const sorted = (values: Record<string, string> | undefined) =>
    Object.fromEntries(Object.entries(values ?? {}).sort(([a], [b]) => a.localeCompare(b)))
  return {
    provider: agent.provider,
    endpoint: agent.endpoint,
    executablePath: agent.executablePath,
    configDirectory: agent.configDirectory,
    args: agent.args ?? [],
    env: sorted(agent.env),
    ...(agent.envSecrets
      ? {
          envSecrets: Object.fromEntries(
            Object.entries(agent.envSecrets).sort(([a], [b]) => a.localeCompare(b)),
          ),
        }
      : {}),
    model: ['acp', 'grok'].includes(agent.provider) ? agent.model : '',
    ...(agent.provider === 'acp'
      ? {
          acpInstallationId: agent.acpInstallationId,
          acpMode: agent.acpMode,
          acpConfig: sorted(agent.acpConfig),
        }
      : {}),
  }
}

/** The empty legacy value represented Standard. Send an explicit tier to clear sticky Fast. */
export function serviceTierValue(value: string | undefined) {
  return value || 'default'
}
function normalizeCatalogModelId(id: string) {
  return id
    .trim()
    .toLowerCase()
    .replace(/^(?:anthropic|google)\//, '')
    .replace(/\[1m\]$/, '')
    .replace(/-\d{8}$/, '')
    .replace(/^(claude-(?:opus|sonnet|haiku|fable)-)(\d+)\.(\d+)$/, '$1$2-$3')
}

function catalogModelAliases(normalized: string): string[] {
  if (normalized === 'gemini-4-helium') return [normalized, 'gemini-helium']
  if (normalized === 'gemini-helium') return [normalized, 'gemini-4-helium']
  return [normalized]
}

export function selectedCatalogModel(catalog: ModelCatalog | null | undefined, model: string) {
  if (!catalog?.models.length) return undefined
  if (!model) return catalog.models.find((entry) => entry.isDefault)
  const exact = catalog.models.find((entry) => entry.id === model)
  if (exact) return exact
  const candidates = new Set(catalogModelAliases(normalizeCatalogModelId(model)))
  const nonDefaultMatch = catalog.models.find(
    (entry) =>
      entry.id !== 'default' &&
      (candidates.has(normalizeCatalogModelId(entry.id)) ||
        (!!entry.resolvedModel && candidates.has(normalizeCatalogModelId(entry.resolvedModel)))),
  )
  if (nonDefaultMatch) return nonDefaultMatch
  const anyMatch = catalog.models.find(
    (entry) =>
      candidates.has(normalizeCatalogModelId(entry.id)) ||
      (!!entry.resolvedModel && candidates.has(normalizeCatalogModelId(entry.resolvedModel))),
  )
  if (anyMatch) return anyMatch
  const claudeFamily = /^claude-(opus|sonnet|haiku|fable)(?:-|$)/.exec(
    normalizeCatalogModelId(model),
  )?.[1]
  if (claudeFamily) {
    return catalog.models.find((entry) => entry.id.toLowerCase() === claudeFamily)
  }
  return undefined
}
export function modelReasoningLevels(catalog: ModelCatalog | null | undefined, model: string) {
  const selected = selectedCatalogModel(catalog, model)
  return (
    selected?.reasoning ?? (!model || selected?.isDefault ? catalog?.reasoning : undefined) ?? []
  )
}

const effortOff = new Set(['off', 'none', 'disabled'])
const unrankedEffort = new Set(['', 'auto', 'adaptive', 'default', 'ultra'])

/** How far along its model's own scale each effort sits, as filled bars out of a total.
 * Efforts outside that scale, and scales too short or long to draw, have no rank. */
export function reasoningEffortRanks(
  efforts: ReadonlyArray<{ id: string }>,
): ReadonlyMap<string, { filled: number; total: number }> {
  const ranked = efforts.filter(({ id }) => !unrankedEffort.has(id))
  const order = effortOff.has(ranked.at(-1)?.id ?? '') ? [...ranked].reverse() : ranked
  const hasOff = effortOff.has(order[0]?.id ?? '')
  const total = order.length - Number(hasOff)
  if (order.length < 2 || total > 7) return new Map()
  return new Map(order.map(({ id }, index) => [id, { filled: index + Number(!hasOff), total }]))
}

export function isFastServiceTier(tier: string | undefined) {
  return tier === 'fast' || tier === 'priority'
}

export function modelServiceTiers(
  catalog: ModelCatalog | null | undefined,
  model: string,
  saved?: string,
): Array<{ id: string; name: string; description?: string; disabled?: boolean }> {
  const tiers = (selectedCatalogModel(catalog, model)?.serviceTiers ?? []).filter(
    (tier) => !catalog?.codex?.fastModeBlocked || !isFastServiceTier(tier.id),
  )
  return [
    {
      id: 'default',
      name: 'Standard',
      description: 'Standard speed and usage',
    },
    ...tiers.filter((tier) => tier.id !== 'default'),
    ...(saved && saved !== 'default' && !tiers.some((tier) => tier.id === saved)
      ? [
          {
            id: saved,
            name: `${saved} (saved)`,
            ...(catalog
              ? { description: 'Not advertised by the current harness', disabled: true }
              : {}),
          },
        ]
      : []),
  ]
}
export const daybreakLabels = {
  standard: 'Off',
  daybreakBlue: 'Daybreak Blue',
  daybreakRed: 'Daybreak Red',
} as const
export function daybreakChoices(
  catalog: ModelCatalog | null | undefined,
  saved?: keyof typeof daybreakLabels,
) {
  return [
    {
      id: '',
      name: 'Automatic',
    },
    {
      id: 'standard',
      name: 'Off',
    },
    ...(catalog?.codex?.daybreakPrograms ?? []).map((id) => ({
      id,
      name: daybreakLabels[id],
    })),
    ...(saved && saved !== 'standard' && !catalog?.codex?.daybreakPrograms.includes(saved)
      ? [
          {
            id: saved,
            name: `${daybreakLabels[saved]} ${catalog?.codex ? '(saved; unavailable)' : '(saved)'}`,
          },
        ]
      : []),
  ]
}

/** Stable identities keep ACP models from different installations separate. */
export function modelPreferenceKey(provider: string, model: string, installationId?: string) {
  return `${provider}:${installationId ? `${installationId}:` : ''}${model}`
}
