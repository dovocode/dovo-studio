import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, strictStruct } from '../shared/schema.js'

const id = maxValue(minValue(Schema.String, 1), 200)
const shortText = maxValue(minValue(Schema.String, 1), 500)
const longText = maxValue(minValue(Schema.String, 1), 16000)
const relPath = maxValue(minValue(Schema.String, 1), 2000)
const posInt = Schema.Number.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isGreaterThanOrEqualTo(1)),
)
const nonNegInt = Schema.Number.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
)
const timeoutMs = Schema.Number.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isBetween({ minimum: 0, maximum: 60000 })),
)

export const operationToolInputSchema = strictStruct({
  action: Schema.Literals(['read', 'list', 'wait', 'cancel', 'retry', 'evidence']),
  operationId: Schema.optional(id),
  status: Schema.optional(
    Schema.Literals([
      'pending_approval',
      'queued',
      'running',
      'succeeded',
      'failed',
      'cancelled',
      'unknown',
    ]),
  ),
  timeoutMs: Schema.optional(timeoutMs),
  limit: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 50 })),
    ),
  ),
})
export type OperationToolInput = Schema.Schema.Type<typeof operationToolInputSchema>

export const workspaceBundleToolInputSchema = strictStruct({
  action: Schema.Literals(['create', 'inspect', 'transfer', 'materialize', 'status', 'release']),
  bundleId: Schema.optional(id),
  paths: Schema.optional(mutableArray(relPath).pipe(Schema.check(Schema.isMaxLength(100)))),
  includeUntracked: Schema.optional(Schema.Boolean),
  targetRuntimeId: Schema.optional(id),
  targetRepositoryId: Schema.optional(id),
  checkoutId: Schema.optional(id),
  label: Schema.optional(shortText),
  force: Schema.optional(Schema.Boolean),
})
export type WorkspaceBundleToolInput = Schema.Schema.Type<typeof workspaceBundleToolInputSchema>

export const workspaceBundleFileEntrySchema = strictStruct({
  path: relPath,
  sha256: maxValue(minValue(Schema.String, 1), 128),
  bytes: nonNegInt,
  untracked: Schema.Boolean,
  binary: Schema.optional(Schema.Boolean),
})

export const workspaceBundleSkippedEntrySchema = strictStruct({
  path: relPath,
  reason: shortText,
  bytes: Schema.optional(nonNegInt),
})

export const workspaceBundleReceiveSchema = strictStruct({
  id: id,
  sourceTaskId: id,
  sourceRuntimeId: id,
  repositoryId: id,
  baseCommit: maxValue(Schema.String, 128),
  gitRepo: Schema.optional(Schema.Boolean),
  label: Schema.optional(shortText),
  targetRepositoryId: Schema.optional(id),
  files: mutableArray(workspaceBundleFileEntrySchema).pipe(Schema.check(Schema.isMaxLength(500))),
  patchText: Schema.String,
  untrackedContents: Schema.Record(Schema.String, Schema.String),
  untrackedBinaryContents: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  excludedSensitivePaths: mutableArray(relPath).pipe(Schema.check(Schema.isMaxLength(500))),
  skippedFiles: Schema.optional(
    mutableArray(workspaceBundleSkippedEntrySchema).pipe(Schema.check(Schema.isMaxLength(500))),
  ),
  createdAt: shortText,
})
export type WorkspaceBundleReceiveInput = Schema.Schema.Type<typeof workspaceBundleReceiveSchema>

const watchConditionSchema = strictStruct({
  source: Schema.Literals([
    'pipeline',
    'pull_request',
    'thread',
    'operation',
    'device',
    'mcp_event',
  ]),
  targetId: id,
  state: Schema.optional(shortText),
  runtimeId: Schema.optional(id),
})

export const watchToolInputSchema = strictStruct({
  action: Schema.Literals([
    'subscribe',
    'list',
    'read',
    'wait',
    'ack',
    'pause',
    'resume',
    'unsubscribe',
  ]),
  watchId: Schema.optional(id),
  mode: Schema.optional(Schema.Literals(['all', 'any'])),
  conditions: Schema.optional(
    mutableArray(watchConditionSchema).pipe(Schema.check(Schema.isMaxLength(16))),
  ),
  timeoutMs: Schema.optional(timeoutMs),
  cursor: Schema.optional(nonNegInt),
})
export type WatchToolInput = Schema.Schema.Type<typeof watchToolInputSchema>

const uiFlowAssertionSchema = strictStruct({
  kind: Schema.Literals([
    'element_visible',
    'element_absent',
    'text_equals',
    'value_equals',
    'url_matches',
    'screenshot_matches',
    'no_console_errors',
  ]),
  selector: Schema.optional(shortText),
  expected: Schema.optional(shortText),
})

export const uiFlowToolInputSchema = strictStruct({
  action: Schema.Literals([
    'record',
    'run',
    'assert',
    'capture',
    'compare',
    'replay',
    'export',
    'list',
    'read',
  ]),
  flowId: Schema.optional(id),
  name: Schema.optional(shortText),
  target: Schema.optional(Schema.Literals(['browser', 'studio_browser', 'studio_ui', 'device'])),
  targetId: Schema.optional(id),
  steps: Schema.optional(
    mutableArray(Schema.Record(Schema.String, Schema.Unknown)).pipe(
      Schema.check(Schema.isMaxLength(30)),
    ),
  ),
  assertions: Schema.optional(
    mutableArray(uiFlowAssertionSchema).pipe(Schema.check(Schema.isMaxLength(30))),
  ),
  beforePath: Schema.optional(relPath),
  afterPath: Schema.optional(relPath),
  pullNumber: Schema.optional(posInt),
})
export type UiFlowToolInput = Schema.Schema.Type<typeof uiFlowToolInputSchema>

export const roomToolInputSchema = strictStruct({
  action: Schema.Literals([
    'list',
    'read',
    'post',
    'claim',
    'release',
    'read_state',
    'compare_and_set',
    'wait',
  ]),
  roomId: Schema.optional(id),
  text: Schema.optional(longText),
  key: Schema.optional(shortText),
  value: Schema.optional(Schema.Unknown),
  expectedVersion: Schema.optional(nonNegInt),
  claimKey: Schema.optional(shortText),
  leaseSeconds: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 10, maximum: 3600 })),
    ),
  ),
  timeoutMs: Schema.optional(timeoutMs),
  limit: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 50 })),
    ),
  ),
})
export type RoomToolInput = Schema.Schema.Type<typeof roomToolInputSchema>

export const botAskToolInputSchema = strictStruct({
  action: Schema.Literals(['create', 'list', 'read', 'respond', 'cancel']),
  askId: Schema.optional(id),
  targetBotId: Schema.optional(id),
  question: Schema.optional(longText),
  response: Schema.optional(longText),
  status: Schema.optional(Schema.Literals(['open', 'answered', 'cancelled'])),
  limit: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 50 })),
    ),
  ),
})
export type BotAskToolInput = Schema.Schema.Type<typeof botAskToolInputSchema>

export const desktopCuaToolInputSchema = strictStruct({
  action: Schema.Literals([
    'status',
    'screenshot',
    'click',
    'double_click',
    'type',
    'key',
    'scroll',
    'drag',
  ]),
  x: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
  y: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
  endX: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
  endY: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
  text: Schema.optional(shortText),
  key: Schema.optional(maxValue(minValue(Schema.String, 1), 64)),
  deltaY: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isFinite()))),
  grantId: Schema.optional(id),
})
export type DesktopCuaToolInput = Schema.Schema.Type<typeof desktopCuaToolInputSchema>

export const prepareProposalToolInputSchema = strictStruct({
  action: Schema.Literals(['mcp_server', 'bot', 'problem_report', 'guest_share']),
  key: Schema.optional(id),
  title: shortText,
  description: Schema.optional(longText),
  config: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  taskId: Schema.optional(id),
  expiresHours: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 168 })),
    ),
  ),
})
export type PrepareProposalToolInput = Schema.Schema.Type<typeof prepareProposalToolInputSchema>
