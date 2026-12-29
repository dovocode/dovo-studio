import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'
import { messageMatch, taskSearchNeedle } from '../tasks/task-search.js'

/** Strict request schema for applying selective thread compaction (#81, #92). */
export const selectiveCompactApplyRequestSchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  direction: Schema.Literals(['up_to_here', 'from_here']),
  anchorMessageId: maxValue(minValue(Schema.String, 1), 200),
  instructions: Schema.optional(maxValue(Schema.String, 4000)),
  stopRunningProcesses: Schema.optional(Schema.Boolean),
})

/** Strict request schema for restoring a selective compaction snapshot (#81, #92). */
export const selectiveCompactRestoreRequestSchema = mutableStruct({
  compactionId: maxValue(minValue(Schema.String, 1), 200),
})

/** Strict request schema for HTML artifact annotations (#91, #92). */
export const artifactAnnotationsRequestSchema = mutableStruct({
  action: Schema.optional(Schema.Literals(['list', 'add'])),
  artifactId: maxValue(minValue(Schema.String, 1), 200),
  selectedText: Schema.optional(maxValue(Schema.String, 4000)),
  selectorHint: Schema.optional(maxValue(Schema.String, 500)),
  comment: Schema.optional(maxValue(Schema.String, 8000)),
})

export const artifactAnnotationSchema = mutableStruct({
  id: Schema.String,
  artifactId: Schema.String,
  selectedText: Schema.String,
  selectorHint: Schema.optional(Schema.String),
  comment: Schema.String,
  createdAt: Schema.String,
})

export const artifactAnnotationsListResponseSchema = mutableStruct({
  annotations: mutableArray(artifactAnnotationSchema),
})

export const artifactAnnotationAddResponseSchema = mutableStruct({
  annotation: artifactAnnotationSchema,
})

/** Response schema for `/api/tasks/context-breakdown` (#82). */
export const contextBreakdownCategorySchema = mutableStruct({
  id: Schema.String,
  label: Schema.String,
  tokens: Schema.Number,
  percent: Schema.Number,
})

export const contextBreakdownResponseSchema = mutableStruct({
  totalTokens: Schema.Number,
  contextLimit: Schema.optional(Schema.Number),
  utilizationPercent: Schema.optional(Schema.Number),
  categories: mutableArray(contextBreakdownCategorySchema),
})

/** Response schema for `/api/tasks/check-model-fit` (#83). */
export const modelFitCheckResponseSchema = mutableStruct({
  fits: Schema.Boolean,
  usedTokens: Schema.Number,
  modelContextLimit: Schema.Number,
  overflowTokens: Schema.Number,
  recommendation: Schema.optional(Schema.String),
})

/** Document symbol returned by `/api/tasks/document-symbols` (#86). */
export const documentSymbolEntrySchema = mutableStruct({
  name: Schema.String,
  kind: Schema.String,
  path: Schema.String,
  line: Schema.Number,
})
export type DocumentSymbolEntry = Schema.Schema.Type<typeof documentSymbolEntrySchema>

export const documentSymbolsResponseSchema = mutableStruct({
  symbols: mutableArray(documentSymbolEntrySchema),
})

/** Extract `@symbol:Name` or `@symbol:path#Name` mentions from a composer draft (#86). */
export function extractSymbolMentions(text: string): string[] {
  const seen = new Set<string>()
  const regex = /@symbol:([A-Za-z0-9_./#$:-]{1,160})/g
  let match: RegExpExecArray | null
  while ((match = regex.exec(text)) !== null) {
    if (match[1]) seen.add(match[1])
  }
  return [...seen]
}

/** Detect files containing unresolved Git merge conflict markers (#89). */
export function detectMergeConflictFiles(
  files: ReadonlyArray<{ path: string; after?: string }>,
): string[] {
  const conflicted: string[] = []
  for (const file of files) {
    const content = file.after ?? ''
    if (content.includes('<<<<<<<') && content.includes('=======') && content.includes('>>>>>>>')) {
      conflicted.push(file.path)
    }
  }
  return conflicted
}

export { diffArtifactRevisions, type ArtifactDiffLine } from './artifact-diff.js'

export interface ThreadSearchHit {
  messageId: string
  role: string
  snippet: string
  matchIndex: number
}

/** Pure diacritic-insensitive, multi-word message search for mobile & desktop Find-in-Thread (#84). */
export function searchThreadMessages(
  messages: ReadonlyArray<{ id: string; role: string; text?: string }>,
  query: string,
): ThreadSearchHit[] {
  const needle = taskSearchNeedle(query)
  if (!needle) return []
  const hits: ThreadSearchHit[] = []
  for (const message of messages) {
    const result = messageMatch(message.text ?? '', needle)
    if (!result) continue
    const { text, visible: match } = result
    let start = Math.max(0, match.start - 32)
    let end = Math.min(text.length, match.end + 48)
    if (start > 0 && /[\udc00-\udfff]/.test(text[start]!)) start--
    if (end < text.length && /[\udc00-\udfff]/.test(text[end]!)) end++
    const snippet = `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ')}${end < text.length ? '…' : ''}`
    hits.push({
      messageId: message.id,
      role: message.role,
      snippet,
      matchIndex: result.range.start,
    })
  }
  return hits
}
