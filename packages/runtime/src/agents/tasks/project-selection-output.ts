import { decode, mutableStruct } from '@dovo/protocol'
import { Schema } from 'effect'
import { stripReasoningTags } from './text-generator.js'

export const projectSelectionSchema = mutableStruct({
  status: Schema.Literals(['selected', 'ambiguous']),
  repositoryId: Schema.NullOr(Schema.String),
  links: Schema.Array(
    mutableStruct({
      repositoryId: Schema.String,
      access: Schema.Literals(['read-only', 'edit']),
    }),
  ).pipe(Schema.check(Schema.isMaxLength(12))),
  reason: Schema.String.pipe(Schema.check(Schema.isMaxLength(1000))),
})

/** Accept presentation around one JSON object, never repair JSON or infer project IDs. */
export function parseProjectSelection(output: string) {
  const cleaned = stripReasoningTags(output)
  let value: unknown
  try {
    value = JSON.parse(cleaned)
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start < 0 || end < start) throw new Error('Missing project selection JSON')
    value = JSON.parse(cleaned.slice(start, end + 1))
  }
  if (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'reason' in value &&
    typeof value.reason === 'string' &&
    value.reason.length > 1000
  ) {
    value = { ...value, reason: value.reason.slice(0, 999).trimEnd() + '…' }
  }
  return decode(projectSelectionSchema, value)
}
