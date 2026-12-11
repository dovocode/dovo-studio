import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'

export const dictationVocabularyEntrySchema = mutableStruct({
  spoken: maxValue(minValue(Schema.String, 1), 120),
  written: maxValue(minValue(Schema.String, 1), 120),
  scope: Schema.Literals(['personal', 'repository']),
  repositoryId: Schema.optional(maxValue(Schema.String, 160)),
})
export type DictationVocabularyEntry = Schema.Schema.Type<typeof dictationVocabularyEntrySchema>

export const dictationSettingsSchema = mutableStruct({
  mode: Schema.Literals(['auto', 'push-to-talk', 'toggle']),
  stripFillers: Schema.Boolean,
  holdThresholdMs: Schema.Int.check(Schema.isBetween({ minimum: 120, maximum: 1500 })),
  vocabulary: maxValue(mutableArray(dictationVocabularyEntrySchema), 500),
})
export type DictationSettings = Schema.Schema.Type<typeof dictationSettingsSchema>

export const DEFAULT_DICTATION_HOLD_MS = 350

const FILLER_WORD_RE = /\b(?:um+|uh+|er+|ah+|hmm+|you know|like,\s+)\b[,]?\s*/gi

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Apply personal + repository dictation vocabulary substitutions and optional filler-word cleanup. */
export function applyDictationVocabularyAndCleanup(
  transcript: string,
  options: {
    vocabulary?: readonly Pick<DictationVocabularyEntry, 'spoken' | 'written'>[]
    stripFillers?: boolean
  },
): string {
  let result = transcript
  if (options.stripFillers) {
    result = result.replace(FILLER_WORD_RE, ' ')
  }
  const entries = [...(options.vocabulary ?? [])].sort((a, b) => b.spoken.length - a.spoken.length)
  for (const entry of entries) {
    const spoken = entry.spoken.trim()
    if (!spoken) continue
    const pattern = new RegExp(`\\b${escapeRegExp(spoken)}\\b`, 'gi')
    result = result.replace(pattern, entry.written)
  }
  return result
    .replace(/\s+([,.;!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export type DictationReleaseAction = 'stop-and-transcribe' | 'keep-listening-toggle'

/** Auto dictation mode: holding the hotkey >= threshold acts as push-to-talk (stops on release);
 * tapping < threshold keeps recording in toggle mode until the next tap. */
export function resolveAutoDictationRelease(input: {
  mode: 'auto' | 'push-to-talk' | 'toggle'
  heldDurationMs: number
  holdThresholdMs?: number
}): DictationReleaseAction {
  if (input.mode === 'push-to-talk') return 'stop-and-transcribe'
  if (input.mode === 'toggle') return 'keep-listening-toggle'
  const threshold = input.holdThresholdMs ?? DEFAULT_DICTATION_HOLD_MS
  return input.heldDurationMs >= threshold ? 'stop-and-transcribe' : 'keep-listening-toggle'
}
