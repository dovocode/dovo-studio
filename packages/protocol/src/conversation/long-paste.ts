import { Schema } from 'effect'
import { maxValue, minValue, mutableStruct } from '../shared/schema.js'

/** Threshold above which pasted text is converted into a removable text attachment chip
 * so long stack traces or logs never lock up the composer textarea. */
export const LONG_PASTE_CHAR_THRESHOLD = 4_000
export const LONG_PASTE_LINE_THRESHOLD = 90

export const pastedTextAttachmentMetaSchema = mutableStruct({
  fileName: maxValue(minValue(Schema.String, 1), 160),
  mimeType: Schema.Literal('text/plain'),
  charCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  lineCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  preview: maxValue(Schema.String, 200),
})
export type PastedTextAttachmentMeta = Schema.Schema.Type<typeof pastedTextAttachmentMetaSchema>

export function shouldConvertPasteToAttachment(
  text: string,
  options?: { charThreshold?: number; lineThreshold?: number },
): boolean {
  const charThreshold = options?.charThreshold ?? LONG_PASTE_CHAR_THRESHOLD
  const lineThreshold = options?.lineThreshold ?? LONG_PASTE_LINE_THRESHOLD
  if (text.length >= charThreshold) return true
  let lines = 1
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      lines += 1
      if (lines >= lineThreshold) return true
    }
  }
  return false
}

export function makePastedTextAttachmentMeta(text: string, index = 1): PastedTextAttachmentMeta {
  const lines = text.split(/\r?\n/)
  const firstNonEmpty = lines.find((line) => line.trim().length > 0)?.trim() ?? ''
  const preview =
    firstNonEmpty.length > 180 ? `${firstNonEmpty.slice(0, 179)}…` : firstNonEmpty || '(blank text)'
  return {
    fileName: `pasted-text-${Math.max(1, index)}.txt`,
    mimeType: 'text/plain',
    charCount: text.length,
    lineCount: Math.max(1, lines.length),
    preview,
  }
}
