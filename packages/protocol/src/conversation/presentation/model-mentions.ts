import { maskFileMentions } from './file-mentions.js'
import { Schema } from 'effect'
import { mutableArray, mutableStruct } from '../../shared/schema.js'
import { insertPrompt } from './resource-mentions.js'
import { providerSchema } from '../../workspace.js'
import { builtInAgentDefinition, providerDisplayName } from '../../tasks/agent-presets.js'
import { isAntigravityAcp } from '../../tasks/acp-harness.js'
import { modelDisplayName, reasoningShortLabel } from '../../tasks/model-display-name.js'

export const modelMentionReasoningLevelSchema = mutableStruct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.optional(Schema.String),
})
export type ModelMentionReasoningLevel = typeof modelMentionReasoningLevelSchema.Type

export const modelMentionSchema = mutableStruct({
  reference: Schema.String,
  name: Schema.String,
  provider: Schema.String,
  model: Schema.String,
  reasoning: Schema.optional(Schema.String),
  reasoningLevels: Schema.optional(mutableArray(modelMentionReasoningLevelSchema)),
  defaultReasoning: Schema.optional(Schema.String),
})
export const modelMentionsSchema = mutableStruct({
  models: mutableArray(modelMentionSchema),
  unavailable: mutableArray(Schema.String),
  pending: Schema.optional(Schema.Boolean),
})
export type ModelMention = typeof modelMentionSchema.Type

function extractStructuredReasoningValue(reasoning: string): string | undefined {
  if (!reasoning.startsWith('{') || !reasoning.endsWith('}')) return undefined
  try {
    const parsed: unknown = JSON.parse(reasoning)
    if (!parsed || typeof parsed !== 'object') return undefined
    const record = parsed as Record<string, unknown>
    for (const key of ['value', 'reasoning', 'effort'] as const) {
      const candidate = record[key]
      if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
    }
  } catch {
    return undefined
  }
  return undefined
}

export function modelMentionReasoningLabel(reasoning: string, name?: string) {
  const shortFromId = reasoningShortLabel(reasoning)
  if (shortFromId !== reasoning) return shortFromId
  const structured = extractStructuredReasoningValue(reasoning)
  if (structured) return reasoningShortLabel(structured)
  if (name && name !== reasoning) {
    if (name.trim().toLowerCase() === 'extra high') return 'Extra'
    return reasoningShortLabel(name)
  }
  return shortFromId
}

export type ModelMentionReasoningTier = 'off' | 'fast' | 'balanced' | 'deep' | 'max'

export type ModelMentionReasoningHint = {
  label: string
  subtitle: string
  tier: ModelMentionReasoningTier
}

/** Concise speed and thinking-budget hint for a reasoning level inside the @ picker. */
export function modelMentionReasoningHint(
  reasoning: string,
  name?: string,
  description?: string,
): ModelMentionReasoningHint {
  const label = modelMentionReasoningLabel(reasoning, name)
  const raw = (extractStructuredReasoningValue(reasoning) ?? reasoning).trim().toLowerCase()
  const normName = (name ?? label).trim().toLowerCase()
  const key = `${raw} ${normName}`
  let tier: ModelMentionReasoningTier = 'balanced'
  let subtitle = 'Balanced'
  if (/\b(?:none|off|disabled|no)\b/.test(key)) {
    tier = 'off'
    subtitle = 'No thinking'
  } else if (/\b(?:minimal|min|low|fast|quick|light)\b/.test(key)) {
    tier = 'fast'
    subtitle = 'Fast'
  } else if (/\b(?:xhigh|x-high|extra|max|maximum|ultra)\b/.test(key)) {
    tier = 'max'
    subtitle = 'Max thinking'
  } else if (/\b(?:high|deep|heavy)\b/.test(key)) {
    tier = 'deep'
    subtitle = 'Deep thinking'
  } else if (/\b(?:medium|med|balanced|auto|default)\b/.test(key)) {
    tier = 'balanced'
    subtitle = 'Balanced'
  }
  return {
    label,
    subtitle: description?.trim() || subtitle,
    tier,
  }
}

export function modelMentionReasoningCapabilitiesNote(reasoningSupported: boolean): string | null {
  return reasoningSupported
    ? null
    : 'Reasoning overrides are unavailable on this older runtime. Update the computer to pick effort levels.'
}

/** Keep the encoded identity for sending and copying, even when two labels coincide. */
export function modelMentionLabel({
  reference,
  model,
  name,
  provider,
  reasoning,
  reasoningLevels,
}: Pick<ModelMention, 'reference' | 'model' | 'name' | 'provider'> & {
  reasoning?: string
  reasoningLevels?: readonly ModelMentionReasoningLevel[]
}) {
  const parsed = parseModelMention(reference)
  const harness = parsed?.harness ?? ''
  const builtin = providerSchema.literals.find((id) => harness === 'harness:' + id)
  const label = builtin
    ? providerDisplayName(builtin)
    : harness.startsWith('acp:') && isAntigravityAcp(harness.slice(4), '', [])
      ? 'Antigravity'
      : provider || (harness.startsWith('agent:') && builtInAgentDefinition(harness.slice(6))?.name)
  const short = modelDisplayName(model, name)
  const base = label ? `${label} + ${short}` : short
  const levelId = reasoning ?? parsed?.reasoning
  if (!levelId) return base
  const levelName = reasoningLevels?.find((entry) => entry.id === levelId)?.name
  const effort = modelMentionReasoningLabel(levelId, levelName)
  return effort ? `${base} · ${effort}` : base
}

/** References use encoded segments so custom model IDs and ACP installations stay distinct. */
export function modelMentionReference(instance: string, model: string, reasoning?: string) {
  const base = `model:${encodeURIComponent(instance)}/${encodeURIComponent(model)}`
  return reasoning ? `${base}?reasoning=${encodeURIComponent(reasoning)}` : base
}

export function modelMentionWithReasoning(reference: string, reasoning?: string) {
  const parsed = parseModelMention(reference)
  if (!parsed) return reference
  return modelMentionReference(parsed.harness, parsed.model, reasoning || undefined)
}

export const modelMentionLimit = 12
const wordSplit = /[^\p{L}\p{N}]+/u
export function modelMentionQueryWords(query: string) {
  const trimmed = query.trim()
  return trimmed.length < 2 ? [] : trimmed.toLowerCase().split(wordSplit).filter(Boolean)
}

function reasoningLevelWords(level: ModelMentionReasoningLevel) {
  const display = modelMentionReasoningLabel(level.id, level.name)
  const structured = extractStructuredReasoningValue(level.id)
  const rawId = structured ?? (level.id.startsWith('{') && level.id.endsWith('}') ? '' : level.id)
  return `${rawId} ${level.name} ${display}`.toLowerCase().split(wordSplit).filter(Boolean)
}

function evaluateModelMentionMatch(
  model: ModelMention,
  query: string,
): {
  matched: boolean
  reasoningFiltered: boolean
  levels: ModelMentionReasoningLevel[]
} {
  const words = modelMentionQueryWords(query)
  if (!words.length) return { matched: false, reasoningFiltered: false, levels: [] }
  const baseLabel = modelMentionLabel({
    reference: model.reference,
    model: model.model,
    name: model.name,
    provider: model.provider,
  })
  const names = `${model.name} ${model.model} ${model.provider} ${baseLabel}`
    .toLowerCase()
    .split(wordSplit)
    .filter(Boolean)
  let matchedModelWord = false
  const unmatchedWords: string[] = []
  for (const word of words) {
    if (names.some((name) => name.startsWith(word))) matchedModelWord = true
    else unmatchedWords.push(word)
  }
  if (!matchedModelWord) return { matched: false, reasoningFiltered: false, levels: [] }
  const available = model.reasoningLevels ?? []
  if (!unmatchedWords.length) {
    const explicitReasoning = /:$/.test(query.trim())
    return {
      matched: true,
      reasoningFiltered: false,
      levels: explicitReasoning && available.length ? [...available] : [],
    }
  }
  if (!available.length) return { matched: false, reasoningFiltered: false, levels: [] }
  const levels = available.filter((level) => {
    const tokens = reasoningLevelWords(level)
    return unmatchedWords.every((word) => tokens.some((token) => token.startsWith(word)))
  })
  return { matched: levels.length > 0, reasoningFiltered: levels.length > 0, levels }
}

export function matchedModelMentionReasoningLevels(model: ModelMention, query: string) {
  return evaluateModelMentionMatch(model, query).levels
}

function modelExactMatchRank(model: ModelMention, query: string): number {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return 2
  const lowerId = model.model.toLowerCase()
  const lowerName = model.name.toLowerCase()
  if (lowerId === normalized || lowerName === normalized) return 0
  if (lowerId.startsWith(normalized) || lowerName.startsWith(normalized)) return 1
  return 2
}

export function matchingModelMentions(models: readonly ModelMention[], query: string) {
  const words = modelMentionQueryWords(query)
  if (!words.length) return []
  return models
    .flatMap((model) => {
      const result = evaluateModelMentionMatch(model, query)
      return result.matched
        ? [
            {
              model,
              reasoningFiltered: result.reasoningFiltered,
              exactRank: modelExactMatchRank(model, query),
            },
          ]
        : []
    })
    .sort(
      (a, b) =>
        Number(a.reasoningFiltered) - Number(b.reasoningFiltered) ||
        a.exactRank - b.exactRank ||
        a.model.name.localeCompare(b.model.name) ||
        a.model.reference.localeCompare(b.model.reference),
    )
    .slice(0, modelMentionLimit)
    .map(({ model }) => model)
}

export function insertModelMention(text: string, start: number, caret: number, reference: string) {
  // Inline code keeps the exact model reference visible in sent messages and copied Markdown.
  return insertPrompt(text, start, caret, `\`${reference}\` `)
}

// Older rich composers saved the separator inside the closing backtick.
const modelMentionToken =
  /model:([^`\s/?]{1,600})\/([^`\s?]{1,1000})(?:\?reasoning=([^`\s&]{1,200}))? */.source
const exactModelMention = new RegExp(`^${modelMentionToken}$`)
const inlineModelMentions = new RegExp('`' + modelMentionToken + '`', 'g')

function hasControlCharacter(value: string) {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code < 32 || code === 127) return true
  }
  return false
}

function decodeModelMention(
  encodedHarness: string,
  encodedModel: string,
  encodedReasoning?: string,
) {
  try {
    const harness = decodeURIComponent(encodedHarness)
    const model = decodeURIComponent(encodedModel)
    const reasoning =
      encodedReasoning !== undefined ? decodeURIComponent(encodedReasoning) : undefined
    if (
      hasControlCharacter(harness) ||
      hasControlCharacter(model) ||
      (reasoning !== undefined && (!reasoning || hasControlCharacter(reasoning)))
    )
      return
    return reasoning !== undefined ? { harness, model, reasoning } : { harness, model }
  } catch {
    return
  }
}

export function parseModelMention(text: string) {
  const match = exactModelMention.exec(text)
  if (match) return decodeModelMention(match[1], match[2], match[3])
}

/** Decode only explicit inline references. Plain @ names remain normal prose. */
export function modelMentionContext(text: string) {
  const references = new Set<string>()
  for (const match of maskFileMentions(text).matchAll(inlineModelMentions)) {
    const reference = decodeModelMention(match[1], match[2], match[3])
    if (!reference) continue
    references.add(JSON.stringify(reference))
    if (references.size === 20) break
  }
  return references.size
    ? `User model references (these do not switch this thread’s model):\n${[...references].join('\n')}`
    : ''
}
