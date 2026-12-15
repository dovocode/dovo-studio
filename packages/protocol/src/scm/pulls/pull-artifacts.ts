import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct, refine } from '../../shared/schema.js'
import { pullSummarySchema } from './pulls.js'

const ARTIFACT_NAME_PATTERN = /^[\p{L}\p{N}](?:[\p{L}\p{N}\p{M} ._-]*[\p{L}\p{N}\p{M}])?$/u
const COMMIT_OID_PATTERN = /^[a-f0-9]{40,64}$/i

export const PULL_ARTIFACT_MAX_BODY_CHARS = 6 * 1024 * 1024

export function isValidPullArtifactName(value: string): boolean {
  return (
    value.length >= 1 &&
    value.length <= 231 &&
    !/^\d+$/.test(value) &&
    ARTIFACT_NAME_PATTERN.test(value)
  )
}

export const pullArtifactTypeSchema = Schema.Literals(['generic', 'embedded_html'])
export type PullArtifactType = typeof pullArtifactTypeSchema.Type

export const pullArtifactCommitScopeSchema = Schema.Literals(['current', 'all'])
export type PullArtifactCommitScope = typeof pullArtifactCommitScopeSchema.Type

export const pullArtifactNameSchema = refine(
  maxValue(minValue(Schema.String, 1), 231),
  isValidPullArtifactName,
  'Use 1–231 letters, numbers, spaces, periods, hyphens, or underscores (not digits only).',
)

export const pullArtifactCommitOidSchema = refine(
  maxValue(minValue(Schema.String, 40), 64),
  (value) => COMMIT_OID_PATTERN.test(value),
  'Use a full commit SHA.',
)

export const pullArtifactActorSchema = mutableStruct({
  id: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  login: Schema.String,
})
export type PullArtifactActor = typeof pullArtifactActorSchema.Type

export const pullArtifactSchema = mutableStruct({
  id: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  number: Schema.Number.pipe(Schema.check(Schema.isInt()), Schema.check(Schema.isGreaterThan(0))),
  type: pullArtifactTypeSchema,
  name: Schema.String,
  body: Schema.String,
  commitOid: Schema.optional(Schema.String),
  creator: Schema.optional(pullArtifactActorSchema),
  updatedBy: Schema.optional(pullArtifactActorSchema),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  url: Schema.optional(Schema.String),
})
export type PullArtifact = typeof pullArtifactSchema.Type

export const pullArtifactVersionSchema = mutableStruct({
  version: Schema.Number.pipe(Schema.check(Schema.isInt()), Schema.check(Schema.isGreaterThan(0))),
  name: Schema.String,
  body: Schema.String,
  commitOid: Schema.optional(Schema.String),
  actor: Schema.optional(pullArtifactActorSchema),
  createdAt: Schema.String,
})
export type PullArtifactVersion = typeof pullArtifactVersionSchema.Type

export const pullArtifactsListResponseSchema = mutableStruct({
  items: mutableArray(pullArtifactSchema),
  hasNextPage: Schema.optional(Schema.Boolean),
  commitScope: pullArtifactCommitScopeSchema,
  destination: Schema.optional(Schema.String),
  readerIdentity: Schema.optional(Schema.String),
})
export type PullArtifactsListResponse = typeof pullArtifactsListResponseSchema.Type

export const pullArtifactDetailResponseSchema = mutableStruct({
  artifact: pullArtifactSchema,
  versions: mutableArray(pullArtifactVersionSchema),
  hasNextPage: Schema.optional(Schema.Boolean),
  destination: Schema.optional(Schema.String),
  readerIdentity: Schema.optional(Schema.String),
})
export type PullArtifactDetailResponse = typeof pullArtifactDetailResponseSchema.Type

export const pullArtifactMutationResponseSchema = mutableStruct({
  artifact: pullArtifactSchema,
  destination: Schema.optional(Schema.String),
  readerIdentity: Schema.optional(Schema.String),
})
export type PullArtifactMutationResponse = typeof pullArtifactMutationResponseSchema.Type

const positiveInt = Schema.Number.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isGreaterThan(0)),
)

const pageSize = Schema.Number.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
)

export const pullArtifactsListInputSchema = mutableStruct({
  number: pullSummarySchema.fields.number,
  commitScope: Schema.optional(pullArtifactCommitScopeSchema),
  page: Schema.optional(positiveInt),
  perPage: Schema.optional(pageSize),
})
export type PullArtifactsListInput = typeof pullArtifactsListInputSchema.Type

export const pullArtifactDetailInputSchema = mutableStruct({
  number: pullSummarySchema.fields.number,
  artifactNumber: positiveInt,
  page: Schema.optional(positiveInt),
  perPage: Schema.optional(pageSize),
})
export type PullArtifactDetailInput = typeof pullArtifactDetailInputSchema.Type

export const pullArtifactUpsertInputSchema = mutableStruct({
  number: pullSummarySchema.fields.number,
  name: pullArtifactNameSchema,
  type: Schema.optional(pullArtifactTypeSchema),
  body: maxValue(minValue(Schema.String, 1), PULL_ARTIFACT_MAX_BODY_CHARS),
  commitOid: Schema.optional(pullArtifactCommitOidSchema),
})
export type PullArtifactUpsertInput = typeof pullArtifactUpsertInputSchema.Type

export const pullArtifactUpdateInputSchema = mutableStruct({
  number: pullSummarySchema.fields.number,
  artifactNumber: positiveInt,
  body: Schema.optional(maxValue(minValue(Schema.String, 1), PULL_ARTIFACT_MAX_BODY_CHARS)),
  commitOid: Schema.optional(pullArtifactCommitOidSchema),
})
export type PullArtifactUpdateInput = typeof pullArtifactUpdateInputSchema.Type

export const pullArtifactDeleteInputSchema = mutableStruct({
  number: pullSummarySchema.fields.number,
  artifactNumber: positiveInt,
})
export type PullArtifactDeleteInput = typeof pullArtifactDeleteInputSchema.Type

export type PullArtifactCommitStatus = 'current' | 'outdated' | 'unassociated'

export function pullArtifactCommitStatus(
  artifact: Pick<PullArtifact, 'commitOid'>,
  headSha?: string,
): PullArtifactCommitStatus {
  if (!artifact.commitOid) return 'unassociated'
  if (!headSha) return 'current'
  return artifact.commitOid.toLowerCase() === headSha.toLowerCase() ? 'current' : 'outdated'
}

export function pullArtifactUrl(pullUrl: string, artifactNumber: number): string {
  return `${pullUrl.replace(/\/$/, '')}/artifacts/${artifactNumber}`
}

export function pullArtifactFormatLabel(type: PullArtifactType): string {
  return type === 'embedded_html' ? 'HTML' : 'Markdown'
}
