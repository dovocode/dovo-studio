import { createHash } from 'node:crypto'
import { mutableStruct } from '@dovo/protocol'
import { Schema } from 'effect'

export type WorkerResultPageRequest = {
  offset?: number
  maxChars?: number
  /** The `resultRevision` of the page before this one. */
  resultRevision?: string
}
export const workerResultPageSchema = mutableStruct({
  result: Schema.optional(Schema.String),
  resultTotalChars: Schema.optional(Schema.Number),
  resultOffset: Schema.optional(Schema.Number),
  resultTruncated: Schema.optional(Schema.Boolean),
  nextOffset: Schema.optional(Schema.Number),
  resultRevision: Schema.optional(Schema.String),
  resultChanged: Schema.optional(Schema.Boolean),
  note: Schema.optional(Schema.String),
})
export type WorkerResultPage = typeof workerResultPageSchema.Type

const revisionOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 24)

/** One page of a worker reply. Pages with the same `resultRevision` come from the same reply. */
export function workerResultPage(
  text: string | undefined,
  { offset = 0, maxChars = 20_000, resultRevision }: WorkerResultPageRequest = {},
): WorkerResultPage {
  if (offset > 0 && resultRevision && (text === undefined || revisionOf(text) !== resultRevision))
    return {
      result: undefined,
      resultChanged: true,
      ...(text === undefined
        ? {
            note: 'This worker has no finished reply now. Discard the earlier pages. Wait for the worker, then read from offset 0.',
          }
        : {
            nextOffset: 0,
            resultTotalChars: text.length,
            resultRevision: revisionOf(text),
            note: 'This worker has a newer reply. Discard the earlier pages and read from offset 0.',
          }),
    }
  if (text === undefined) return { result: undefined }
  if (offset === 0 && text.length <= maxChars) return { result: text }
  const result = text.slice(offset, offset + maxChars)
  const nextOffset = offset + result.length
  const resultTruncated = nextOffset < text.length
  return {
    result,
    resultTotalChars: text.length,
    resultOffset: offset,
    resultTruncated,
    resultRevision: revisionOf(text),
    ...(resultTruncated ? { nextOffset } : {}),
  }
}
