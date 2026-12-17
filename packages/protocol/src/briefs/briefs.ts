import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'

const idSchema = maxValue(minValue(Schema.String, 1), 200)
const shortTextSchema = maxValue(minValue(Schema.String, 1), 300)
const optionalShortTextSchema = Schema.optional(maxValue(Schema.String, 300))
const mediumTextSchema = maxValue(Schema.String, 4000)
const bodyTextSchema = maxValue(Schema.String, 256 * 1024)
const revisionSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const countSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

export const BRIEF_DEFAULT_DECISIONS_PATH = 'docs/decisions'
export const BRIEF_DEFAULT_PAGES_PATH = 'docs/briefs'
export const BRIEF_CONTEXT_MAX_BYTES = 4096
export const BRIEF_UPDATE_MAX_BYTES = 2048
export const BRIEF_PROTOTYPE_MAX_BYTES = 8 * 1024 * 1024

export const briefDecisionStatusSchema = Schema.Literals([
  'draft',
  'local-accepted',
  'git-accepted',
  'superseded',
])
export type BriefDecisionStatus = Schema.Schema.Type<typeof briefDecisionStatusSchema>

export const briefWorkStatusSchema = Schema.Literals([
  'ready',
  'claimed',
  'in_progress',
  'in_review',
  'done',
  'blocked',
])
export type BriefWorkStatus = Schema.Schema.Type<typeof briefWorkStatusSchema>

export const BRIEF_WORK_TRANSITIONS: Readonly<Record<BriefWorkStatus, readonly BriefWorkStatus[]>> =
  {
    ready: ['claimed', 'in_progress', 'blocked'],
    claimed: ['ready', 'in_progress', 'blocked'],
    in_progress: ['ready', 'in_review', 'blocked'],
    in_review: ['ready', 'in_progress', 'done', 'blocked'],
    blocked: ['ready', 'claimed', 'in_progress'],
    done: ['ready'],
  }

export function canTransitionBriefWorkStatus(from: BriefWorkStatus, to: BriefWorkStatus): boolean {
  if (from === to) return true
  return BRIEF_WORK_TRANSITIONS[from].includes(to)
}

export const briefPrototypeStatusSchema = Schema.Literals(['draft', 'approved', 'superseded'])
export type BriefPrototypeStatus = Schema.Schema.Type<typeof briefPrototypeStatusSchema>

export const briefDeliveryKindSchema = Schema.Literals(['context', 'update', 'queue'])
export type BriefDeliveryKind = Schema.Schema.Type<typeof briefDeliveryKindSchema>

export const briefDiagnosticSchema = mutableStruct({
  code: Schema.Literals([
    'invalid-frontmatter',
    'duplicate-id',
    'missing-supersedes',
    'supersedes-cycle',
    'read-error',
  ]),
  message: maxValue(Schema.String, 1000),
  filePath: Schema.optional(maxValue(Schema.String, 1000)),
  decisionKey: Schema.optional(maxValue(Schema.String, 100)),
})
export type BriefDiagnostic = Schema.Schema.Type<typeof briefDiagnosticSchema>

export const briefSchema = mutableStruct({
  id: idSchema,
  repositoryId: Schema.optional(idSchema),
  slug: maxValue(minValue(Schema.String, 1), 120),
  title: shortTextSchema,
  summary: mediumTextSchema,
  designatedRef: Schema.optional(maxValue(minValue(Schema.String, 1), 300)),
  decisionsPath: maxValue(minValue(Schema.String, 1), 300),
  pagesPath: maxValue(minValue(Schema.String, 1), 300),
  revision: revisionSchema,
  archivedAt: Schema.optional(isoDateTime(Schema.String)),
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type Brief = Schema.Schema.Type<typeof briefSchema>

export const briefDecisionSchema = mutableStruct({
  id: idSchema,
  briefId: idSchema,
  decisionKey: maxValue(minValue(Schema.String, 1), 64),
  title: shortTextSchema,
  ruling: mediumTextSchema,
  body: bodyTextSchema,
  status: briefDecisionStatusSchema,
  owner: optionalShortTextSchema,
  supersedes: maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 64)), 64),
  supersededBy: Schema.optional(maxValue(minValue(Schema.String, 1), 64)),
  sourceTaskId: Schema.optional(idSchema),
  sourceMessageId: Schema.optional(idSchema),
  sourceQuestionId: Schema.optional(idSchema),
  promotedCommitSha: Schema.optional(maxValue(minValue(Schema.String, 1), 80)),
  promotedPath: Schema.optional(maxValue(minValue(Schema.String, 1), 500)),
  contentHash: Schema.optional(maxValue(minValue(Schema.String, 1), 128)),
  source: Schema.optional(Schema.Literals(['local', 'git'])),
  revision: revisionSchema,
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type BriefDecision = Schema.Schema.Type<typeof briefDecisionSchema>

export const briefGitSyncStateSchema = mutableStruct({
  repositoryId: idSchema,
  ref: maxValue(minValue(Schema.String, 1), 300),
  lastSha: Schema.optional(maxValue(minValue(Schema.String, 1), 80)),
  lastSyncedAt: Schema.optional(isoDateTime(Schema.String)),
  lastError: Schema.optional(maxValue(Schema.String, 1000)),
  diagnostics: maxValue(mutableArray(briefDiagnosticSchema), 200),
})
export type BriefGitSyncState = Schema.Schema.Type<typeof briefGitSyncStateSchema>

export const briefDeliveryReceiptSchema = mutableStruct({
  taskId: idSchema,
  briefId: idSchema,
  decisionKey: maxValue(minValue(Schema.String, 1), 64),
  revisionKey: maxValue(minValue(Schema.String, 1), 128),
  deliveredAt: isoDateTime(Schema.String),
  deliveryKind: briefDeliveryKindSchema,
})
export type BriefDeliveryReceipt = Schema.Schema.Type<typeof briefDeliveryReceiptSchema>

export const briefStaleThreadSchema = mutableStruct({
  taskId: idSchema,
  taskTitle: maxValue(Schema.String, 400),
  taskStatus: maxValue(Schema.String, 64),
  isRunning: Schema.Boolean,
  queuePaused: Schema.Boolean,
  decisionKeys: maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 64)), 100),
  supersededByKeys: maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 64)), 100),
})
export type BriefStaleThread = Schema.Schema.Type<typeof briefStaleThreadSchema>

export const briefPageSchema = mutableStruct({
  id: idSchema,
  briefId: idSchema,
  slug: maxValue(minValue(Schema.String, 1), 120),
  title: shortTextSchema,
  body: bodyTextSchema,
  promotedCommitSha: Schema.optional(maxValue(minValue(Schema.String, 1), 80)),
  promotedPath: Schema.optional(maxValue(minValue(Schema.String, 1), 500)),
  source: Schema.optional(Schema.Literals(['local', 'git'])),
  revision: revisionSchema,
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type BriefPage = Schema.Schema.Type<typeof briefPageSchema>

export const briefCommentTargetKindSchema = Schema.Literals(['decision', 'page', 'prototype'])
export type BriefCommentTargetKind = Schema.Schema.Type<typeof briefCommentTargetKindSchema>

export const briefCommentSchema = mutableStruct({
  id: idSchema,
  briefId: idSchema,
  targetKind: briefCommentTargetKindSchema,
  targetId: idSchema,
  anchorKey: Schema.optional(maxValue(Schema.String, 200)),
  author: maxValue(minValue(Schema.String, 1), 200),
  body: maxValue(minValue(Schema.String, 1), 16000),
  resolvedAt: Schema.optional(isoDateTime(Schema.String)),
  createdAt: isoDateTime(Schema.String),
})
export type BriefComment = Schema.Schema.Type<typeof briefCommentSchema>

export const briefForgeLinkSchema = mutableStruct({
  id: idSchema,
  briefId: idSchema,
  workItemId: Schema.optional(idSchema),
  provider: maxValue(minValue(Schema.String, 1), 64),
  issueId: maxValue(minValue(Schema.String, 1), 200),
  issueKey: Schema.optional(maxValue(Schema.String, 120)),
  title: Schema.optional(maxValue(Schema.String, 400)),
  url: maxValue(minValue(Schema.String, 1), 2000),
  state: Schema.optional(maxValue(Schema.String, 80)),
  createdAt: isoDateTime(Schema.String),
})
export type BriefForgeLink = Schema.Schema.Type<typeof briefForgeLinkSchema>

export const briefWorkAttemptSchema = mutableStruct({
  id: idSchema,
  workItemId: idSchema,
  taskId: idSchema,
  status: maxValue(minValue(Schema.String, 1), 64),
  summary: Schema.optional(mediumTextSchema),
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type BriefWorkAttempt = Schema.Schema.Type<typeof briefWorkAttemptSchema>

export const briefWorkItemSchema = mutableStruct({
  id: idSchema,
  briefId: idSchema,
  title: shortTextSchema,
  description: maxValue(Schema.String, 32000),
  status: briefWorkStatusSchema,
  decisionKeys: maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 64)), 64),
  staleDecisionKeys: maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 64)), 64),
  assignee: optionalShortTextSchema,
  activeTaskId: Schema.optional(idSchema),
  attempts: maxValue(mutableArray(briefWorkAttemptSchema), 100),
  forgeLinks: maxValue(mutableArray(briefForgeLinkSchema), 50),
  revision: revisionSchema,
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type BriefWorkItem = Schema.Schema.Type<typeof briefWorkItemSchema>

export const briefPrototypeFileSchema = mutableStruct({
  path: maxValue(minValue(Schema.String, 1), 500),
  content: Schema.String,
  mediaType: maxValue(minValue(Schema.String, 1), 200),
})
export type BriefPrototypeFile = Schema.Schema.Type<typeof briefPrototypeFileSchema>

export const briefPrototypeSchema = mutableStruct({
  id: idSchema,
  briefId: idSchema,
  title: shortTextSchema,
  version: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  status: briefPrototypeStatusSchema,
  entryPath: maxValue(minValue(Schema.String, 1), 500),
  sourceTaskId: Schema.optional(idSchema),
  sourceArtifactId: Schema.optional(idSchema),
  sourceRevision: Schema.optional(revisionSchema),
  byteSize: countSchema,
  fileCount: countSchema,
  revision: revisionSchema,
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type BriefPrototype = Schema.Schema.Type<typeof briefPrototypeSchema>

export const briefExternalGrantSchema = mutableStruct({
  id: idSchema,
  briefId: idSchema,
  label: shortTextSchema,
  createdAt: isoDateTime(Schema.String),
  revokedAt: Schema.optional(isoDateTime(Schema.String)),
})
export type BriefExternalGrant = Schema.Schema.Type<typeof briefExternalGrantSchema>

export const briefCountsSchema = mutableStruct({
  decisions: countSchema,
  acceptedDecisions: countSchema,
  draftDecisions: countSchema,
  pages: countSchema,
  workItems: countSchema,
  readyWork: countSchema,
  prototypes: countSchema,
  staleThreads: countSchema,
})
export type BriefCounts = Schema.Schema.Type<typeof briefCountsSchema>

export const briefSummarySchema = mutableStruct({
  brief: briefSchema,
  counts: briefCountsSchema,
  syncState: Schema.optional(briefGitSyncStateSchema),
})
export type BriefSummary = Schema.Schema.Type<typeof briefSummarySchema>

export const briefDetailSchema = mutableStruct({
  brief: briefSchema,
  decisions: maxValue(mutableArray(briefDecisionSchema), 500),
  pages: maxValue(mutableArray(briefPageSchema), 200),
  comments: maxValue(mutableArray(briefCommentSchema), 2000),
  workItems: maxValue(mutableArray(briefWorkItemSchema), 500),
  prototypes: maxValue(mutableArray(briefPrototypeSchema), 200),
  staleThreads: maxValue(mutableArray(briefStaleThreadSchema), 200),
  grants: Schema.optional(maxValue(mutableArray(briefExternalGrantSchema), 100)),
  syncState: Schema.optional(briefGitSyncStateSchema),
  diagnostics: maxValue(mutableArray(briefDiagnosticSchema), 200),
})
export type BriefDetail = Schema.Schema.Type<typeof briefDetailSchema>

export const briefPublishedSnapshotSchema = mutableStruct({
  brief: mutableStruct({
    id: idSchema,
    slug: briefSchema.fields.slug,
    title: briefSchema.fields.title,
    summary: briefSchema.fields.summary,
    updatedAt: briefSchema.fields.updatedAt,
  }),
  decisions: maxValue(
    mutableArray(
      mutableStruct({
        decisionKey: briefDecisionSchema.fields.decisionKey,
        title: briefDecisionSchema.fields.title,
        ruling: briefDecisionSchema.fields.ruling,
        body: briefDecisionSchema.fields.body,
        status: briefDecisionStatusSchema,
        owner: optionalShortTextSchema,
        supersedes: briefDecisionSchema.fields.supersedes,
        supersededBy: briefDecisionSchema.fields.supersededBy,
        promotedCommitSha: briefDecisionSchema.fields.promotedCommitSha,
        updatedAt: briefDecisionSchema.fields.updatedAt,
      }),
    ),
    200,
  ),
  pages: maxValue(
    mutableArray(
      mutableStruct({
        slug: briefPageSchema.fields.slug,
        title: briefPageSchema.fields.title,
        body: briefPageSchema.fields.body,
        updatedAt: briefPageSchema.fields.updatedAt,
      }),
    ),
    100,
  ),
  workItems: maxValue(
    mutableArray(
      mutableStruct({
        title: briefWorkItemSchema.fields.title,
        status: briefWorkStatusSchema,
        decisionKeys: briefWorkItemSchema.fields.decisionKeys,
      }),
    ),
    200,
  ),
  prototypes: maxValue(
    mutableArray(
      mutableStruct({
        title: briefPrototypeSchema.fields.title,
        version: briefPrototypeSchema.fields.version,
        status: briefPrototypeStatusSchema,
        entryPath: briefPrototypeSchema.fields.entryPath,
        files: maxValue(mutableArray(briefPrototypeFileSchema), 100),
      }),
    ),
    20,
  ),
})
export type BriefPublishedSnapshot = Schema.Schema.Type<typeof briefPublishedSnapshotSchema>

// ─── Human RPC Request & Response Schemas ────────────────────────────────────

export const briefListRequestSchema = mutableStruct({
  repositoryId: Schema.optional(idSchema),
  includeArchived: Schema.optional(Schema.Boolean),
})
export const briefListResponseSchema = mutableStruct({
  briefs: maxValue(mutableArray(briefSummarySchema), 500),
})

export const briefGetRequestSchema = mutableStruct({
  id: idSchema,
  syncGit: Schema.optional(Schema.Boolean),
})

export const briefSaveRequestSchema = mutableStruct({
  id: Schema.optional(idSchema),
  expectedRevision: Schema.optional(revisionSchema),
  repositoryId: Schema.optional(Schema.NullOr(idSchema)),
  title: shortTextSchema,
  summary: Schema.optional(mediumTextSchema),
  slug: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
  designatedRef: Schema.optional(Schema.NullOr(maxValue(minValue(Schema.String, 1), 300))),
  decisionsPath: Schema.optional(maxValue(minValue(Schema.String, 1), 300)),
  pagesPath: Schema.optional(maxValue(minValue(Schema.String, 1), 300)),
  bindTaskId: Schema.optional(idSchema),
})
export const briefSaveResponseSchema = mutableStruct({
  brief: briefSchema,
})

export const briefArchiveRequestSchema = mutableStruct({
  id: idSchema,
  archived: Schema.Boolean,
  expectedRevision: revisionSchema,
})

export const briefDecisionSaveRequestSchema = mutableStruct({
  briefId: idSchema,
  id: Schema.optional(idSchema),
  expectedRevision: Schema.optional(revisionSchema),
  decisionKey: Schema.optional(maxValue(minValue(Schema.String, 1), 64)),
  title: shortTextSchema,
  ruling: mediumTextSchema,
  body: Schema.optional(bodyTextSchema),
  status: Schema.optional(Schema.Literals(['draft', 'local-accepted'])),
  owner: optionalShortTextSchema,
  supersedes: Schema.optional(maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 64)), 64)),
  sourceTaskId: Schema.optional(idSchema),
  sourceMessageId: Schema.optional(idSchema),
  sourceQuestionId: Schema.optional(idSchema),
})
export const briefDecisionSaveResponseSchema = mutableStruct({
  decision: briefDecisionSchema,
})

export const briefDecisionSupersedeRequestSchema = mutableStruct({
  briefId: idSchema,
  supersededDecisionKey: maxValue(minValue(Schema.String, 1), 64),
  title: shortTextSchema,
  ruling: mediumTextSchema,
  body: Schema.optional(bodyTextSchema),
  status: Schema.optional(Schema.Literals(['draft', 'local-accepted'])),
  owner: optionalShortTextSchema,
  notifyRunningThreads: Schema.optional(Schema.Boolean),
})
export const briefDecisionSupersedeResponseSchema = mutableStruct({
  decision: briefDecisionSchema,
  notifiedTaskIds: mutableArray(idSchema),
  staleTaskIds: mutableArray(idSchema),
})

export const briefDecisionCommitRequestSchema = mutableStruct({
  briefId: idSchema,
  decisionId: idSchema,
  mode: Schema.Literals(['branch', 'direct']),
  branchName: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  commitMessage: Schema.optional(maxValue(minValue(Schema.String, 1), 500)),
})
export const briefCommitResponseSchema = mutableStruct({
  commitSha: maxValue(minValue(Schema.String, 1), 80),
  branch: maxValue(minValue(Schema.String, 1), 300),
  filePath: maxValue(minValue(Schema.String, 1), 500),
  mode: Schema.Literals(['branch', 'direct']),
})

export const briefDecisionNotifyRequestSchema = mutableStruct({
  briefId: idSchema,
  decisionKey: maxValue(minValue(Schema.String, 1), 64),
  taskIds: maxValue(mutableArray(idSchema), 100),
  wakeIdle: Schema.optional(Schema.Boolean),
})
export const briefDecisionNotifyResponseSchema = mutableStruct({
  notifiedTaskIds: mutableArray(idSchema),
  skippedTaskIds: mutableArray(idSchema),
})

export const briefSyncRequestSchema = mutableStruct({
  id: idSchema,
  fetchRemote: Schema.optional(Schema.Boolean),
})

export const briefPageSaveRequestSchema = mutableStruct({
  briefId: idSchema,
  id: Schema.optional(idSchema),
  expectedRevision: Schema.optional(revisionSchema),
  slug: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
  title: shortTextSchema,
  body: bodyTextSchema,
})
export const briefPageSaveResponseSchema = mutableStruct({
  page: briefPageSchema,
})

export const briefPageCommitRequestSchema = mutableStruct({
  briefId: idSchema,
  pageId: idSchema,
  mode: Schema.Literals(['branch', 'direct']),
  branchName: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  commitMessage: Schema.optional(maxValue(minValue(Schema.String, 1), 500)),
})

export const briefCommentSaveRequestSchema = mutableStruct({
  briefId: idSchema,
  targetKind: briefCommentTargetKindSchema,
  targetId: idSchema,
  anchorKey: Schema.optional(maxValue(Schema.String, 200)),
  author: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  body: maxValue(minValue(Schema.String, 1), 16000),
})
export const briefCommentResolveRequestSchema = mutableStruct({
  briefId: idSchema,
  commentId: idSchema,
  resolved: Schema.Boolean,
})
export const briefCommentResponseSchema = mutableStruct({
  comment: briefCommentSchema,
})

export const briefWorkSaveRequestSchema = mutableStruct({
  briefId: idSchema,
  id: Schema.optional(idSchema),
  expectedRevision: Schema.optional(revisionSchema),
  title: shortTextSchema,
  description: Schema.optional(maxValue(Schema.String, 32000)),
  decisionKeys: Schema.optional(
    maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 64)), 64),
  ),
  assignee: optionalShortTextSchema,
})
export const briefWorkTransitionRequestSchema = mutableStruct({
  briefId: idSchema,
  workItemId: idSchema,
  status: briefWorkStatusSchema,
  expectedRevision: revisionSchema,
  assignee: optionalShortTextSchema,
  note: Schema.optional(mediumTextSchema),
})
export const briefWorkRunAgentRequestSchema = mutableStruct({
  briefId: idSchema,
  workItemId: idSchema,
  requestId: idSchema,
  prompt: Schema.optional(maxValue(Schema.String, 20000)),
  execution: Schema.optional(Schema.Literals(['main', 'worktree'])),
})
export const briefWorkLinkForgeRequestSchema = mutableStruct({
  briefId: idSchema,
  workItemId: idSchema,
  mode: Schema.Literals(['create', 'link']),
  provider: Schema.optional(Schema.Literals(['github', 'gitlab', 'azure', 'jira', 'linear'])),
  requestId: Schema.optional(idSchema),
  title: Schema.optional(shortTextSchema),
  body: Schema.optional(maxValue(Schema.String, 32000)),
  issueType: Schema.optional(maxValue(Schema.String, 120)),
  linearTeamId: Schema.optional(idSchema),
  issueId: Schema.optional(idSchema),
  issueKey: Schema.optional(maxValue(Schema.String, 120)),
  url: Schema.optional(maxValue(minValue(Schema.String, 1), 2000)),
  state: Schema.optional(maxValue(Schema.String, 80)),
})
export const briefWorkItemResponseSchema = mutableStruct({
  workItem: briefWorkItemSchema,
  taskId: Schema.optional(idSchema),
})

export const briefPrototypeSaveFromArtifactRequestSchema = mutableStruct({
  briefId: idSchema,
  taskId: idSchema,
  artifactId: idSchema,
  artifactRevision: Schema.optional(revisionSchema),
  title: Schema.optional(shortTextSchema),
})
export const briefPrototypeSaveRawRequestSchema = mutableStruct({
  briefId: idSchema,
  title: shortTextSchema,
  entryPath: maxValue(minValue(Schema.String, 1), 500),
  files: maxValue(mutableArray(briefPrototypeFileSchema), 100),
  sourceTaskId: Schema.optional(idSchema),
  sourceArtifactId: Schema.optional(idSchema),
  sourceRevision: Schema.optional(revisionSchema),
})
export const briefPrototypeStatusRequestSchema = mutableStruct({
  briefId: idSchema,
  prototypeId: idSchema,
  status: briefPrototypeStatusSchema,
  expectedRevision: revisionSchema,
})
export const briefPrototypeGetFilesRequestSchema = mutableStruct({
  briefId: idSchema,
  prototypeId: idSchema,
})
export const briefPrototypeResponseSchema = mutableStruct({
  prototype: briefPrototypeSchema,
})
export const briefPrototypeFilesResponseSchema = mutableStruct({
  prototype: briefPrototypeSchema,
  files: maxValue(mutableArray(briefPrototypeFileSchema), 100),
})

export const briefGrantCreateRequestSchema = mutableStruct({
  briefId: idSchema,
  label: shortTextSchema,
})
export const briefGrantCreateResponseSchema = mutableStruct({
  grant: briefExternalGrantSchema,
  token: maxValue(minValue(Schema.String, 16), 256),
})
export const briefGrantRevokeRequestSchema = mutableStruct({
  briefId: idSchema,
  grantId: idSchema,
})

// ─── Agent Tool Request Schema (`/api/agent/briefs` & `dovo_task brief`) ─────

export const AGENT_BRIEF_READ_ACTIONS = [
  'get_context',
  'changes_since',
  'list_work',
  'get_decision',
  'get_page',
] as const

export const AGENT_BRIEF_WRITE_ACTIONS = [
  'propose_decision',
  'claim_work',
  'post_progress',
  'submit_result',
] as const

export const agentBriefActionSchema = Schema.Literals([
  ...AGENT_BRIEF_READ_ACTIONS,
  ...AGENT_BRIEF_WRITE_ACTIONS,
])
export type AgentBriefAction = Schema.Schema.Type<typeof agentBriefActionSchema>

export const agentBriefCommandSchema = mutableStruct({
  action: agentBriefActionSchema,
  briefId: Schema.optional(idSchema),
  since: Schema.optional(isoDateTime(Schema.String)),
  decisionKey: Schema.optional(maxValue(minValue(Schema.String, 1), 64)),
  pageSlug: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
  workItemId: Schema.optional(idSchema),
  expectedRevision: Schema.optional(revisionSchema),
  title: Schema.optional(shortTextSchema),
  ruling: Schema.optional(mediumTextSchema),
  body: Schema.optional(bodyTextSchema),
  supersedes: Schema.optional(maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 64)), 64)),
  summary: Schema.optional(mediumTextSchema),
  status: Schema.optional(Schema.Literals(['in_progress', 'in_review', 'blocked'])),
})
export type AgentBriefCommand = Schema.Schema.Type<typeof agentBriefCommandSchema>
