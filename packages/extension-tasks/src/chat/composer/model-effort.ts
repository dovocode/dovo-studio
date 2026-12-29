import type { ModelMention, ModelMentionReasoningLevel } from '@dovo/protocol'
import {
  canonicalModelMentionKey,
  resolvePreferredModelReasoning,
  type ModelMentionSuggestion,
} from '@dovo/studio-core/model-mentions'

/** What the person picked for the highlighted model. `auto` follows the typed or remembered level. */
export type EffortChoice =
  | { kind: 'auto' }
  | { kind: 'provider-default' }
  | { kind: 'level'; index: number }

export type EffortOrigin = 'typed' | 'sticky' | 'default' | 'first'

export type ModelEffort = {
  /** The model without an effort, so another level can replace a typed one. */
  reference: string
  levels: readonly ModelMentionReasoningLevel[]
  /** The level that arrow keys start on. */
  start: number
  origin: EffortOrigin
}

/** Effort levels and the starting level for one row of the @ list. */
export function modelEffort(
  suggestion: Pick<ModelMentionSuggestion, 'value' | 'reasoning'>,
  models: readonly ModelMention[],
  sticky?: Readonly<Record<string, string>>,
): ModelEffort | undefined {
  const reference = canonicalModelMentionKey(suggestion.value)
  const model = models.find((entry) => canonicalModelMentionKey(entry.reference) === reference)
  const levels = model?.reasoningLevels ?? []
  if (!model || !levels.length) return undefined
  const typed = levels.findIndex((level) => level.id === suggestion.reasoning)
  if (typed !== -1) return { reference, levels, start: typed, origin: 'typed' }
  const preferred = resolvePreferredModelReasoning(model, sticky)
  if (preferred.source === 'none') return undefined
  return {
    reference,
    levels,
    start: Math.max(
      0,
      levels.findIndex((level) => level.id === preferred.reasoning),
    ),
    origin: preferred.source,
  }
}

/** A typed or remembered level is inserted without another key. A provider default is not. */
const preselects = (effort: ModelEffort) => effort.origin === 'typed' || effort.origin === 'sticky'

/** The level index that would be inserted now, or null for the provider's own default. */
export function selectedEffort(effort: ModelEffort, choice: EffortChoice): number | null {
  if (choice.kind === 'provider-default') return null
  if (choice.kind === 'level') return choice.index < effort.levels.length ? choice.index : null
  return preselects(effort) ? effort.start : null
}

export function insertedReasoning(effort: ModelEffort | undefined, choice: EffortChoice) {
  if (!effort) return undefined
  const index = selectedEffort(effort, choice)
  return index === null ? undefined : effort.levels[index]?.id
}

/**
 * Arrow keys in the effort bar. The first ArrowRight lands on the default or remembered level.
 * Returns undefined when the key should move the caret instead.
 */
export function moveEffort(
  effort: ModelEffort,
  choice: EffortChoice,
  key: 'ArrowLeft' | 'ArrowRight',
): EffortChoice | undefined {
  if (key === 'ArrowRight') {
    if (choice.kind === 'auto') return { kind: 'level', index: effort.start }
    if (choice.kind === 'provider-default') return { kind: 'level', index: 0 }
    return { kind: 'level', index: Math.min(choice.index + 1, effort.levels.length - 1) }
  }
  const index = selectedEffort(effort, choice)
  if (index === null) return undefined
  return index > 0 ? { kind: 'level', index: index - 1 } : { kind: 'provider-default' }
}

/** Alt+1 to Alt+5. The physical key is used because Option changes the character on a Mac. */
export function effortShortcut(
  effort: ModelEffort,
  event: { altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; code?: string; key: string },
): EffortChoice | undefined {
  if (!event.altKey || event.ctrlKey || event.metaKey) return undefined
  const digit =
    /^(?:Digit|Numpad)([1-5])$/.exec(event.code ?? '')?.[1] ?? /^[1-5]$/.exec(event.key)?.[0]
  const index = Number(digit) - 1
  return digit && index < effort.levels.length ? { kind: 'level', index } : undefined
}

/** Forgets the remembered level, so choosing the provider default can be undone and stays chosen. */
export function withoutStickyReasoning(
  sticky: Readonly<Record<string, string>>,
  reference: string,
): Record<string, string> {
  const key = canonicalModelMentionKey(reference)
  return Object.fromEntries(Object.entries(sticky).filter(([entry]) => entry !== key))
}
