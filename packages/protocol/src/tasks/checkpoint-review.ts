import { Schema } from 'effect'
import {
  maxValue,
  minValue,
  strictStruct,
  mutableStruct,
  mutableArray,
  uuidSchema,
} from '../shared/schema.js'

const id = maxValue(minValue(Schema.String, 1), 200)
const checkpoint = { taskId: id, turnId: id, revision: id }
const note = maxValue(minValue(Schema.String, 1), 4000).check(Schema.isPattern(/\S/))
const purpose = Schema.Literals(['feedback', 'incident', 'dependencies'])
export type ReviewPurpose = typeof purpose.Type
export const checkpointRequestSchema = Schema.Union([
  strictStruct({ action: Schema.Literal('briefing') }),
  strictStruct({ action: Schema.Literal('python'), ...checkpoint }),
  strictStruct({ action: Schema.Literal('list'), taskId: id }),
  strictStruct({ action: Schema.Literals(['inspect', 'preview', 'diagnose']), ...checkpoint }),
  strictStruct({
    action: Schema.Literal('draft'),
    ...checkpoint,
    purpose,
    note: Schema.optional(note),
  }),
  strictStruct({ action: Schema.Literal('remember'), ...checkpoint, note }),
  strictStruct({ action: Schema.Literal('forget'), ...checkpoint, expectedRevision: uuidSchema }),
])
export type CheckpointRequest = typeof checkpointRequestSchema.Type
export const checkpointListSchema = mutableStruct({
  entries: mutableArray(mutableStruct({ ...checkpoint, label: Schema.String, at: Schema.String })),
})
export type ReviewCheckpoint = (typeof checkpointListSchema.Type)['entries'][number]
const strings = mutableArray(Schema.String)
export const checkpointReportSchema = mutableStruct({
  risk: Schema.Literals(['low', 'medium', 'high']),
  fileCount: Schema.Int,
  omitted: Schema.Int,
  findings: strings,
  collisions: strings,
  priorFailures: strings,
  dependencies: strings,
  failed: strings,
  passed: Schema.Int,
  related: mutableArray(mutableStruct({ taskId: id, label: Schema.String })),
  runs: strings,
  unresolved: Schema.Int,
  memoryEnabled: Schema.Boolean,
  appSession: Schema.optional(mutableStruct({ sessionId: uuidSchema, expiresAt: Schema.String })),
  correction: Schema.optional(mutableStruct({ content: Schema.String, revision: uuidSchema })),
})
export type CheckpointReport = typeof checkpointReportSchema.Type
export const checkpointPreviewSchema = mutableStruct({
  file: Schema.String,
  content: Schema.String,
})
export const checkpointDraftSchema = mutableStruct({ taskId: id })

export const pairedCheckRequestSchema = strictStruct({
  repositoryId: id,
  revision: id,
  runtimeId: id,
})
export const pairedCheckResultSchema = mutableStruct({
  revision: id,
  runtimeId: id,
  passed: Schema.Int,
  failed: Schema.Int,
  incomplete: Schema.Boolean,
  suite: Schema.optional(id),
})

export const engineeringBriefingSchema = mutableStruct({
  activeThreads: Schema.Int,
  completedTurns: Schema.Int,
  failedTurns: Schema.Int,
  failedRuns: Schema.Int,
  decisions: Schema.Int,
  teams: Schema.optional(
    mutableArray(mutableStruct({ taskId: id, title: Schema.String, verified: Schema.Boolean })),
  ),
  attention: mutableArray(
    mutableStruct({
      taskId: id,
      title: Schema.String,
      reason: Schema.Literals(['decision', 'failure', 'action']),
    }),
  ),
})

const fraction = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }))
const appInput = Schema.Union([
  strictStruct({ kind: Schema.Literal('audit') }),
  strictStruct({ kind: Schema.Literal('click'), x: fraction, y: fraction }),
  strictStruct({ kind: Schema.Literal('text'), text: maxValue(minValue(Schema.String, 1), 500) }),
  strictStruct({
    kind: Schema.Literal('key'),
    key: Schema.Literals(['Enter', 'Tab', 'Backspace']),
  }),
  strictStruct({ kind: Schema.Literal('scroll'), direction: Schema.Literals(['up', 'down']) }),
])
export type CheckpointAppInput = typeof appInput.Type
const sequence = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
export const checkpointAppRequestSchema = Schema.Union([
  strictStruct({ ...checkpoint, action: Schema.Literal('start') }),
  strictStruct({ ...checkpoint, action: Schema.Literals(['read', 'stop']), sessionId: uuidSchema }),
  strictStruct({
    ...checkpoint,
    action: Schema.Literal('interact'),
    sessionId: uuidSchema,
    sequence,
    input: appInput,
  }),
])
export type CheckpointAppRequest = typeof checkpointAppRequestSchema.Type
export const checkpointAppFrameSchema = mutableStruct({
  sessionId: uuidSchema,
  sequence,
  expiresAt: Schema.String,
  audit: Schema.optional(
    mutableArray(
      mutableStruct({
        width: Schema.Int,
        overflow: Schema.Int,
        unnamedButtons: Schema.Int,
        controls: Schema.Int,
      }),
    ),
  ),
  image: Schema.String,
  title: Schema.String,
  width: Schema.Int,
  height: Schema.Int,
})
export type CheckpointAppFrame = typeof checkpointAppFrameSchema.Type
export const checkpointAppStopSchema = mutableStruct({ stopped: Schema.Literal(true) })

export const teamRequestSchema = Schema.Union([
  strictStruct({ ...checkpoint, action: Schema.Literal('read') }),
  strictStruct({
    ...checkpoint,
    action: Schema.Literal('start'),
    requestId: uuidSchema,
    previous: Schema.optional(uuidSchema),
    objective: note,
    model: Schema.optional(id),
    specialistId: Schema.optional(uuidSchema),
  }),
  strictStruct({
    ...checkpoint,
    action: Schema.Literals(['stop', 'recheck', 'approve', 'remove']),
    requestId: uuidSchema,
  }),
])
export type TeamRequest = typeof teamRequestSchema.Type
const measurement = mutableStruct({ passed: Schema.Int, failed: Schema.Int, revision: id })
export const teamRunSchema = mutableStruct({
  requestId: uuidSchema,
  objective: note,
  builder: id,
  challenger: id,
  routedModel: Schema.optional(id),
  model: Schema.String,
  startedAt: Schema.String,
  stage: Schema.Literals([
    'building',
    'checking',
    'repairing',
    'review',
    'blocked',
    'stopped',
    'interrupted',
  ]),
  detail: Schema.String,
  baseline: Schema.optional(measurement),
  attempts: mutableArray(measurement),
  challengeRevision: Schema.optional(id),
  proposal: Schema.optional(Schema.String),
  specialistId: Schema.optional(uuidSchema),
  builderTurn: Schema.optional(id),
  challengerTurn: Schema.optional(id),
  verified: Schema.optional(Schema.Boolean),
})
export type TeamRun = typeof teamRunSchema.Type
export const teamResponseSchema = mutableStruct({
  run: Schema.optional(teamRunSchema),
  recommendation: Schema.optional(
    mutableStruct({
      model: Schema.String,
      verifiedRuns: Schema.Int,
      passRate: Schema.Number,
      averageCostUsd: Schema.optional(Schema.Number),
    }),
  ),
  specialist: Schema.optional(mutableStruct({ requestId: uuidSchema, instruction: Schema.String })),
})
export type TeamResponse = typeof teamResponseSchema.Type
