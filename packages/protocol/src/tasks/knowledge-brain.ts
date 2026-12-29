import { Schema } from 'effect'
import {
  isoDateTime,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  strictStruct,
} from '../shared/schema.js'

const id = maxValue(minValue(Schema.String, 1), 200)
const shortText = maxValue(minValue(Schema.String, 1), 400)
const longText = maxValue(Schema.String, 32000)

export const knowledgeDocumentKindSchema = Schema.Literals([
  'memory',
  'code_chunk',
  'thread_summary',
  'pr_review',
  'terminal_fix',
  'episodic_lesson',
  'email',
  'slack',
  'linear',
  'document',
])
export type KnowledgeDocumentKind = Schema.Schema.Type<typeof knowledgeDocumentKindSchema>

export const knowledgeDocumentSchema = mutableStruct({
  id,
  kind: knowledgeDocumentKindSchema,
  title: shortText,
  content: longText,
  repositoryId: Schema.optional(id),
  vaultId: Schema.optional(id),
  sourcePath: Schema.optional(maxValue(Schema.String, 1000)),
  sourceRef: Schema.optional(shortText),
  contentHash: maxValue(minValue(Schema.String, 1), 128),
  tags: mutableArray(maxValue(Schema.String, 80)),
  updatedAt: isoDateTime(Schema.String),
})
export type KnowledgeDocument = Schema.Schema.Type<typeof knowledgeDocumentSchema>

export const episodicLessonStatusSchema = Schema.Literals([
  'proposed',
  'accepted',
  'dismissed',
  'stale',
])
export type EpisodicLessonStatus = Schema.Schema.Type<typeof episodicLessonStatusSchema>

export const episodicLessonSchema = mutableStruct({
  id,
  repositoryId: Schema.optional(id),
  vaultId: Schema.optional(id),
  title: shortText,
  errorSignature: maxValue(minValue(Schema.String, 1), 1000),
  resolution: longText,
  citedFileHashes: Schema.Record(Schema.String, maxValue(Schema.String, 128)),
  status: episodicLessonStatusSchema,
  sourceTaskId: Schema.optional(id),
  hitCount: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type EpisodicLesson = Schema.Schema.Type<typeof episodicLessonSchema>

export const knowledgeSearchHitSchema = mutableStruct({
  documentId: id,
  kind: knowledgeDocumentKindSchema,
  title: shortText,
  snippet: maxValue(Schema.String, 2000),
  score: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  ftsScore: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  vectorScore: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  sourcePath: Schema.optional(maxValue(Schema.String, 1000)),
  sourceRef: Schema.optional(shortText),
  stale: Schema.optional(Schema.Boolean),
})
export type KnowledgeSearchHit = Schema.Schema.Type<typeof knowledgeSearchHitSchema>

export const federatedMemorySyncPolicySchema = mutableStruct({
  enabled: Schema.Boolean,
  canonicalRemoteUrl: Schema.optional(maxValue(Schema.String, 500)),
  includeProjectMemories: Schema.Boolean,
  includeBotPlaybooks: Schema.Boolean,
  includeEpisodicLessons: Schema.Boolean,
  lastSyncedAt: Schema.optional(isoDateTime(Schema.String)),
})
export type FederatedMemorySyncPolicy = Schema.Schema.Type<typeof federatedMemorySyncPolicySchema>

/** Returns true when any cited file hash on a distilled lesson no longer matches disk state. */
export function isEpisodicLessonStale(
  lesson: Pick<EpisodicLesson, 'citedFileHashes'>,
  currentFileHashes: Readonly<Record<string, string | undefined>>,
): boolean {
  const entries = Object.entries(lesson.citedFileHashes)
  if (entries.length === 0) return false
  for (const [filePath, expectedHash] of entries) {
    const actual = currentFileHashes[filePath]
    if (actual !== undefined && actual !== expectedHash) {
      return true
    }
  }
  return false
}

/** Combine lexical FTS5 score, cosine vector similarity, and recency into one bounded rank. */
export function rankHybridKnowledgeScore(
  ftsScore: number,
  vectorScore: number,
  recencyBoost = 0,
): number {
  const safeFts = Number.isFinite(ftsScore) ? Math.max(0, Math.min(1, ftsScore)) : 0
  const safeVec = Number.isFinite(vectorScore) ? Math.max(0, Math.min(1, vectorScore)) : 0
  const safeRecency = Number.isFinite(recencyBoost) ? Math.max(0, Math.min(0.15, recencyBoost)) : 0
  return Number((safeFts * 0.45 + safeVec * 0.45 + safeRecency).toFixed(4))
}

const toolShortText = maxValue(minValue(Schema.String, 1), 400)
const toolLongText = maxValue(minValue(Schema.String, 1), 16000)

export const knowledgeBrainToolInputSchema = strictStruct({
  action: Schema.Literals([
    'search',
    'index',
    'distill_lesson',
    'recall_fix',
    'list_lessons',
    'set_lesson_status',
    'sync_status',
  ]),
  query: Schema.optional(toolShortText),
  repositoryId: Schema.optional(id),
  vaultId: Schema.optional(id),
  lessonId: Schema.optional(id),
  title: Schema.optional(toolShortText),
  errorSignature: Schema.optional(toolShortText),
  resolution: Schema.optional(toolLongText),
  status: Schema.optional(Schema.Literals(['proposed', 'accepted', 'dismissed', 'stale'])),
  limit: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 50 })),
    ),
  ),
})
export type KnowledgeBrainToolInput = Schema.Schema.Type<typeof knowledgeBrainToolInputSchema>
