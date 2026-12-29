import {
  canonicalModelMentionKey,
  modelMentionSuggestion,
  modelMentionSuggestions,
  resolvePreferredModelReasoning,
} from '@dovo/studio-core/model-mentions'
import {
  modelMentionReasoningHint,
  modelMentionWithReasoning,
  type Agent,
  type HarnessBrandTarget,
  type HarnessIconProvider,
  type ModelMention,
  type ModelMentionReasoningLevel,
} from '@dovo/protocol'

type StickyReasoning = Readonly<Record<string, string>>

/** One model in the @ list, with the effort that a tap on it inserts. */
export type ModelChoice = {
  reference: string
  name: string
  detail: string
  iconProvider?: HarnessIconProvider
  levels: readonly ModelMentionReasoningLevel[]
  /** The typed or remembered level. Undefined leaves the choice to the provider. */
  reasoning?: string
  defaultReasoning?: string
}

/** Models that match the query. Each model appears once, also when the query names a level. */
export function modelChoices(
  models: readonly ModelMention[],
  agents: readonly (Pick<Agent, 'id'> & HarnessBrandTarget)[],
  options: { query?: string; reasoningSupported: boolean; sticky: StickyReasoning },
): ModelChoice[] {
  const typedLevels = new Map<string, string[]>()
  for (const { value, reasoning } of modelMentionSuggestions(models, agents, options)) {
    const reference = canonicalModelMentionKey(value)
    const levels = typedLevels.get(reference) ?? []
    typedLevels.set(reference, reasoning ? [...levels, reasoning] : levels)
  }
  return [...typedLevels].flatMap(([reference, typed]): ModelChoice[] => {
    const model = models.find((entry) => canonicalModelMentionKey(entry.reference) === reference)
    if (!model) return []
    const { name, detail, iconProvider } = modelMentionSuggestion(model, agents)
    const base = { reference, name, detail, iconProvider }
    if (!options.reasoningSupported || !model.reasoningLevels?.length)
      return [{ ...base, levels: [] }]
    const preferred = resolvePreferredModelReasoning(model, options.sticky)
    return [
      {
        ...base,
        levels: model.reasoningLevels,
        defaultReasoning: model.defaultReasoning,
        reasoning:
          typed.length === 1
            ? typed[0]
            : preferred.source === 'sticky'
              ? preferred.reasoning
              : undefined,
      },
    ]
  })
}

const tierLabels = {
  off: 'Off',
  fast: 'Fast',
  balanced: 'Balanced',
  deep: 'Deep',
  max: 'Max',
} as const

/** Short words for a level: its name, its speed, and the provider's own description. */
export function effortWords(level: ModelMentionReasoningLevel) {
  const { label, subtitle, tier } = modelMentionReasoningHint(
    level.id,
    level.name,
    level.description,
  )
  return { label, speed: tierLabels[tier], description: subtitle }
}

export const choiceReference = (choice: ModelChoice, reasoning = choice.reasoning) =>
  modelMentionWithReasoning(choice.reference, reasoning)

const rememberedModels = 100

/** Remember the level for this model, or forget it when the provider should decide again. */
export function withStickyReasoning(
  sticky: StickyReasoning,
  reference: string,
  reasoning: string | undefined,
): Record<string, string> {
  const key = canonicalModelMentionKey(reference)
  const others = Object.entries(sticky).filter(([entry]) => entry !== key)
  return Object.fromEntries(
    reasoning ? [...others, [key, reasoning]].slice(-rememberedModels) : others,
  )
}
