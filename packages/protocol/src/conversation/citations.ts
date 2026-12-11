import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'

export const messageCitationSourceSchema = Schema.Literals(['reply', 'plan'])
export type MessageCitationSource = Schema.Schema.Type<typeof messageCitationSourceSchema>

export const messageCitationSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 120),
  sourceMessageId: maxValue(minValue(Schema.String, 1), 200),
  sourceKind: messageCitationSourceSchema,
  quote: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 4000),
  label: Schema.optional(maxValue(Schema.String, 160)),
})
export type MessageCitation = Schema.Schema.Type<typeof messageCitationSchema>

export const messageCitationsSchema = maxValue(mutableArray(messageCitationSchema), 12)

export const replyToReferenceSchema = mutableStruct({
  messageId: maxValue(minValue(Schema.String, 1), 200),
  excerpt: maxValue(minValue(Schema.String.pipe(Schema.decodeTo(Schema.Trim)), 1), 400),
})
export type ReplyToReference = Schema.Schema.Type<typeof replyToReferenceSchema>

/** Render structured reply/citations into plain Markdown for model prompts or older runtimes. */
export function formatCitedMessagePrompt(
  text: string,
  citations?: readonly MessageCitation[],
  replyTo?: ReplyToReference,
): string {
  const parts: string[] = []
  if (replyTo) {
    const quoted = replyTo.excerpt
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n')
    parts.push(`[Replying to earlier response ${replyTo.messageId}]\n${quoted}`)
  }
  if (citations?.length) {
    for (const citation of citations) {
      const heading =
        citation.sourceKind === 'plan'
          ? `[Cited from proposed plan${citation.label ? ` — ${citation.label}` : ''}]`
          : `[Cited from response${citation.label ? ` — ${citation.label}` : ''}]`
      const quoted = citation.quote
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')
      parts.push(`${heading}\n${quoted}`)
    }
  }
  const trimmed = text.trim()
  if (trimmed) parts.push(trimmed)
  return parts.join('\n\n')
}
