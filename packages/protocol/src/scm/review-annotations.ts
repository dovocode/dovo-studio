import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableStruct } from '../shared/schema.js'

const positiveInt = Schema.Int.check(Schema.isGreaterThan(0))

export const lineAttributionAuthorSchema = Schema.Literals(['ai', 'human'])
export type LineAttributionAuthor = Schema.Schema.Type<typeof lineAttributionAuthorSchema>

export const lineAttributionSpanSchema = mutableStruct({
  startLine: positiveInt,
  endLine: positiveInt,
  author: lineAttributionAuthorSchema,
  taskId: Schema.optional(maxValue(Schema.String, 200)),
  turnId: Schema.optional(maxValue(Schema.String, 200)),
  model: Schema.optional(maxValue(Schema.String, 200)),
  updatedAt: isoDateTime(Schema.String),
})
export type LineAttributionSpan = Schema.Schema.Type<typeof lineAttributionSpanSchema>

export const reviewAnnotationSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 120),
  targetKind: Schema.Literals(['diff', 'markdown', 'artifact']),
  path: maxValue(minValue(Schema.String, 1), 1000),
  baseRevision: maxValue(minValue(Schema.String, 1), 200),
  startLine: positiveInt,
  endLine: positiveInt,
  anchorText: maxValue(Schema.String, 4000),
  note: maxValue(minValue(Schema.String, 1), 4000),
  status: Schema.Literals(['draft', 'sent', 'stale']),
  createdAt: isoDateTime(Schema.String),
})
export type ReviewAnnotation = Schema.Schema.Type<typeof reviewAnnotationSchema>

/** Compute line-level mapping from oldLines -> newLines via bounded LCS. */
function alignLines(oldLines: readonly string[], newLines: readonly string[]): Map<number, number> {
  // Maps 1-based newLine -> 1-based oldLine for unchanged lines.
  const map = new Map<number, number>()
  const n = oldLines.length
  const m = newLines.length
  if (n === 0 || m === 0) return map

  // Trim matching prefix and suffix for O(diff) fast path.
  let prefix = 0
  while (prefix < n && prefix < m && oldLines[prefix] === newLines[prefix]) {
    map.set(prefix + 1, prefix + 1)
    prefix++
  }
  let suffix = 0
  while (
    suffix < n - prefix &&
    suffix < m - prefix &&
    oldLines[n - 1 - suffix] === newLines[m - 1 - suffix]
  ) {
    map.set(m - suffix, n - suffix)
    suffix++
  }

  const midOld = oldLines.slice(prefix, n - suffix)
  const midNew = newLines.slice(prefix, m - suffix)
  if (!midOld.length || !midNew.length) return map

  // Fallback for very large files: exact-line unique anchor matching
  if (midOld.length * midNew.length > 250_000) {
    const oldCounts = new Map<string, number>()
    const oldIdx = new Map<string, number>()
    midOld.forEach((line, idx) => {
      oldCounts.set(line, (oldCounts.get(line) ?? 0) + 1)
      oldIdx.set(line, idx)
    })
    let lastOld = -1
    midNew.forEach((line, j) => {
      if (oldCounts.get(line) === 1) {
        const i = oldIdx.get(line)!
        if (i > lastOld) {
          map.set(prefix + j + 1, prefix + i + 1)
          lastOld = i
        }
      }
    })
    return map
  }

  const cols = midNew.length + 1
  const dp = new Int32Array((midOld.length + 1) * cols)
  for (let i = midOld.length - 1; i >= 0; i--) {
    for (let j = midNew.length - 1; j >= 0; j--) {
      dp[i * cols + j] =
        midOld[i] === midNew[j]
          ? dp[(i + 1) * cols + (j + 1)]! + 1
          : Math.max(dp[(i + 1) * cols + j]!, dp[i * cols + (j + 1)]!)
    }
  }
  let i = 0
  let j = 0
  while (i < midOld.length && j < midNew.length) {
    if (midOld[i] === midNew[j]) {
      map.set(prefix + j + 1, prefix + i + 1)
      i++
      j++
    } else if (dp[(i + 1) * cols + j]! >= dp[i * cols + (j + 1)]!) {
      i++
    } else {
      j++
    }
  }
  return map
}

function expandLineAuthors(
  spans: readonly LineAttributionSpan[],
  lineCount: number,
): Map<number, LineAttributionSpan> {
  const byLine = new Map<number, LineAttributionSpan>()
  for (const span of spans) {
    const start = Math.max(1, span.startLine)
    const end = Math.min(lineCount, span.endLine)
    for (let line = start; line <= end; line++) byLine.set(line, span)
  }
  return byLine
}

function coalesceSpans(
  perLine: readonly (LineAttributionSpan | undefined)[],
): LineAttributionSpan[] {
  const out: LineAttributionSpan[] = []
  for (let idx = 0; idx < perLine.length; idx++) {
    const entry = perLine[idx]
    if (!entry) continue
    const lineNo = idx + 1
    const prev = out.at(-1)
    if (
      prev &&
      prev.endLine === lineNo - 1 &&
      prev.author === entry.author &&
      prev.taskId === entry.taskId &&
      prev.turnId === entry.turnId &&
      prev.model === entry.model
    ) {
      prev.endLine = lineNo
    } else {
      out.push({ ...entry, startLine: lineNo, endLine: lineNo })
    }
  }
  return out
}

/** Update local-only AI vs. Human line attribution spans across an edit.
 * Untouched lines carry their prior attribution to their shifted line numbers;
 * changed/inserted lines take the new editor (`ai` or `human`). */
export function computeNextLineAttributions(
  previousText: string,
  nextText: string,
  previousSpans: readonly LineAttributionSpan[],
  editor: {
    author: LineAttributionAuthor
    taskId?: string
    turnId?: string
    model?: string
    nowIso?: string
  },
): LineAttributionSpan[] {
  const oldLines = previousText ? previousText.split('\n') : []
  const newLines = nextText ? nextText.split('\n') : []
  if (!newLines.length) return []

  const nowIso = editor.nowIso ?? new Date().toISOString()
  const prevByLine = expandLineAuthors(previousSpans, oldLines.length)
  const newToOld = alignLines(oldLines, newLines)

  const perLine: (LineAttributionSpan | undefined)[] = newLines.map((_, idx) => {
    const newLineNo = idx + 1
    const matchedOld = newToOld.get(newLineNo)
    if (matchedOld !== undefined) {
      return prevByLine.get(matchedOld)
    }
    return {
      startLine: newLineNo,
      endLine: newLineNo,
      author: editor.author,
      ...(editor.taskId ? { taskId: editor.taskId } : {}),
      ...(editor.turnId ? { turnId: editor.turnId } : {}),
      ...(editor.model ? { model: editor.model } : {}),
      updatedAt: nowIso,
    }
  })

  return coalesceSpans(perLine)
}

export function computeAiAttributionSummary(
  spans: readonly LineAttributionSpan[],
  totalLines: number,
): { aiLines: number; humanLines: number; aiRatio: number } {
  let aiLines = 0
  let humanLines = 0
  for (const span of spans) {
    const count = Math.max(0, span.endLine - span.startLine + 1)
    if (span.author === 'ai') aiLines += count
    else humanLines += count
  }
  const denom = Math.max(1, totalLines)
  return {
    aiLines,
    humanLines,
    aiRatio: Math.min(1, aiLines / denom),
  }
}

/** Remap multi-line diff/Markdown annotations across file edits.
 * Annotations follow shifted lines cleanly; if anchored lines were removed/edited, marks `stale`. */
export function remapReviewAnnotations(
  annotations: readonly ReviewAnnotation[],
  oldText: string,
  newText: string,
): ReviewAnnotation[] {
  const oldLines = oldText.split('\n')
  const newLines = newText.split('\n')
  const newToOld = alignLines(oldLines, newLines)
  const oldToNew = new Map<number, number>()
  for (const [newLine, oldLine] of newToOld) oldToNew.set(oldLine, newLine)

  return annotations.map((ann) => {
    const mapped: number[] = []
    for (let l = ann.startLine; l <= ann.endLine; l++) {
      const target = oldToNew.get(l)
      if (target !== undefined) mapped.push(target)
    }
    if (mapped.length === 0) {
      return { ...ann, status: 'stale' as const }
    }
    const nextStart = Math.min(...mapped)
    const nextEnd = Math.max(...mapped)
    const intact = mapped.length === ann.endLine - ann.startLine + 1
    return {
      ...ann,
      startLine: nextStart,
      endLine: nextEnd,
      status: intact ? ann.status : ('stale' as const),
    }
  })
}

/** Format a multi-file, multi-line batch of Diff or Markdown annotations into one agent prompt. */
export function formatBatchedReviewAnnotations(annotations: readonly ReviewAnnotation[]): string {
  const active = annotations.filter((a) => a.status !== 'sent')
  if (!active.length) return ''
  const lines = [`Review annotations (${active.length} item${active.length === 1 ? '' : 's'}):`, '']
  for (const [idx, ann] of active.entries()) {
    const range =
      ann.startLine === ann.endLine ? `L${ann.startLine}` : `L${ann.startLine}-L${ann.endLine}`
    lines.push(
      `${idx + 1}. \`${ann.path}:${range}\` (${ann.targetKind}${ann.status === 'stale' ? ', line shifted/modified' : ''})`,
    )
    if (ann.anchorText.trim()) {
      lines.push('```')
      lines.push(ann.anchorText.trim().slice(0, 600))
      lines.push('```')
    }
    lines.push(`Feedback: ${ann.note.trim()}`)
    lines.push('')
  }
  return lines.join('\n').trim()
}
