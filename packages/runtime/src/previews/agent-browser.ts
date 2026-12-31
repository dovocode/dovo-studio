import { Schema } from 'effect'
import {
  mutableStruct,
  minValue,
  maxValue,
  BROWSER_UPLOAD_MAX_FILES,
  attachmentSchema,
  remoteBrowserDownloadSchema,
  uuidSchema,
} from '@dovo/protocol/agent-tools'
import { browserObservationSchema } from './browser-observation.js'

const text = maxValue(minValue(Schema.String, 1), 16000)
const frame = Schema.optional(text)
const viewportWidth = maxValue(minValue(Schema.Int, 240), 3840)
const viewportHeight = maxValue(minValue(Schema.Int, 240), 2160)
export const browserWaitCondition = Schema.Union([
  mutableStruct({
    kind: Schema.Literal('selector'),
    selector: text,
    visible: Schema.optional(Schema.Boolean),
  }),
  mutableStruct({ kind: Schema.Literal('url'), url: maxValue(text, 4096) }),
  mutableStruct({
    kind: Schema.Literals(['popup', 'dialog', 'file_chooser', 'download']),
    after: Schema.optional(minValue(Schema.Int, 0)),
  }),
])
export const browserWaitTimeout = maxValue(minValue(Schema.Int, 0), 60000)
export const browserAgentEventSchema = mutableStruct({
  sequence: Schema.Int,
  kind: Schema.Literals(['popup', 'dialog', 'file_chooser', 'download']),
  id: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
})
const networkEntry = mutableStruct({
  url: Schema.String,
  method: Schema.String,
  status: Schema.optional(Schema.Int),
  elapsedMs: Schema.optional(Schema.Number),
  error: Schema.optional(Schema.String),
  responseKeys: Schema.optional(Schema.Array(Schema.String)),
})
const logEntry = mutableStruct({
  time: Schema.String,
  kind: Schema.String,
  message: Schema.String,
})
export const agentBrowserCommandSchema = Schema.Union([
  mutableStruct({ action: Schema.Literal('evaluate'), script: text }),
  mutableStruct({ action: Schema.Literal('navigate'), url: maxValue(text, 4096) }),
  mutableStruct({
    action: Schema.Literals(['elements', 'logs', 'network', 'back', 'forward', 'reload', 'close']),
  }),
  mutableStruct({
    action: Schema.Literal('screenshot'),
    selector: Schema.optional(text),
    frame,
    fullPage: Schema.optional(Schema.Boolean),
  }),
  mutableStruct({ action: Schema.Literal('snapshot'), selector: Schema.optional(text), frame }),
  mutableStruct({
    action: Schema.Literal('wait'),
    condition: browserWaitCondition,
    frame,
    timeoutMs: Schema.optional(browserWaitTimeout),
  }),
  mutableStruct({ action: Schema.Literal('click'), selector: text, frame }),
  mutableStruct({ action: Schema.Literal('hover'), selector: text, frame }),
  mutableStruct({ action: Schema.Literal('scroll_into_view'), selector: text, frame }),
  mutableStruct({
    action: Schema.Literal('select'),
    selector: text,
    option: maxValue(Schema.String, 16000),
    frame,
  }),
  mutableStruct({ action: Schema.Literal('drag'), selector: text, target: text, frame }),
  mutableStruct({
    action: Schema.Literal('fill'),
    selector: text,
    text: maxValue(Schema.String, 16000),
    frame,
  }),
  mutableStruct({
    action: Schema.Literal('type'),
    selector: Schema.optional(text),
    text: maxValue(minValue(Schema.String, 1), 16000),
    frame,
  }),
  mutableStruct({
    action: Schema.Literal('dialog'),
    accept: Schema.Boolean,
    text: Schema.optional(maxValue(Schema.String, 4000)),
  }),
  mutableStruct({
    action: Schema.Literal('viewport'),
    width: viewportWidth,
    height: viewportHeight,
  }),
  mutableStruct({
    action: Schema.Literal('key'),
    key: maxValue(text, 40),
    selector: Schema.optional(text),
  }),
  mutableStruct({
    action: Schema.Literal('scroll'),
    selector: Schema.optional(text),
    deltaY: Schema.Number.pipe(
      Schema.check(Schema.isFinite()),
      Schema.check(Schema.isBetween({ minimum: -4000, maximum: 4000 })),
    ),
  }),
])
export const agentBrowserUploadSchema = mutableStruct({
  action: Schema.Literal('upload'),
  selector: Schema.optional(text),
  frame,
  chooserId: Schema.optional(uuidSchema),
  drop: Schema.optional(Schema.Boolean),
  paths: Schema.optional(
    maxValue(Schema.Array(maxValue(minValue(Schema.String, 1), 4000)), BROWSER_UPLOAD_MAX_FILES),
  ),
  attachmentIds: Schema.optional(maxValue(Schema.Array(uuidSchema), BROWSER_UPLOAD_MAX_FILES)),
  checkoutId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
})

export const agentBrowserSaveSchema = mutableStruct({
  action: Schema.Literal('save_download'),
  downloadId: uuidSchema,
  requestId: Schema.optional(uuidSchema),
})
export const agentBrowserBatchStepSchema = Schema.Union([
  agentBrowserCommandSchema,
  agentBrowserUploadSchema,
])
export const agentBrowserBatchSchema = mutableStruct({
  action: Schema.Literal('batch'),
  steps: Schema.Array(agentBrowserBatchStepSchema).pipe(
    Schema.check(Schema.isMinLength(1)),
    Schema.check(Schema.isMaxLength(15)),
  ),
})

export const agentBrowserRequestSchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  command: Schema.Union([
    agentBrowserCommandSchema,
    agentBrowserBatchSchema,
    agentBrowserUploadSchema,
    agentBrowserSaveSchema,
  ]),
})
export type BrowserAgentEvent = typeof browserAgentEventSchema.Type
export type BrowserNetworkEntry = typeof networkEntry.Type
export type AgentBrowserCommand = Schema.Schema.Type<typeof agentBrowserCommandSchema>
export type AgentBrowserBatchStep = Schema.Schema.Type<typeof agentBrowserBatchStepSchema>
export type AgentBrowserBatch = Schema.Schema.Type<typeof agentBrowserBatchSchema>

export type AgentBrowserUploadFile = { name: string; mimeType: string; buffer: Buffer }

export type AgentBrowserUpload = {
  action: 'upload'
  selector?: string
  frame?: string
  chooserId?: string
  drop?: boolean
  loadFiles: () => Promise<AgentBrowserUploadFile[]>
}

// Keep structured observations intact at the MCP boundary.
export const agentBrowserResultSchema = mutableStruct({
  ok: Schema.Literal(true),
  url: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  timezone: Schema.optional(Schema.String),
  downloadErrors: Schema.optional(
    Schema.Array(mutableStruct({ message: Schema.String, at: Schema.String })),
  ),
  attachment: Schema.optional(attachmentSchema),
  downloads: Schema.optional(Schema.Array(remoteBrowserDownloadSchema)),
  fileChooser: Schema.optional(
    mutableStruct({
      id: Schema.String,
      multiple: Schema.Boolean,
      accept: Schema.String,
    }),
  ),
  dialog: Schema.optional(
    mutableStruct({
      kind: Schema.String,
      message: Schema.String,
      defaultValue: Schema.String,
    }),
  ),
  dialogArmed: Schema.optional(
    mutableStruct({
      accept: Schema.Boolean,
      hasText: Schema.optional(Schema.Boolean),
    }),
  ),
  events: Schema.optional(Schema.Array(browserAgentEventSchema)),
  eventCursor: Schema.optional(Schema.Int),
  matched: Schema.optional(Schema.Boolean),
  event: Schema.optional(browserAgentEventSchema),
  logs: Schema.optional(Schema.Array(logEntry)),
  network: Schema.optional(Schema.Array(networkEntry)),
  snapshot: Schema.optional(Schema.String),
  snapshotTruncated: Schema.optional(Schema.Boolean),
  elements: Schema.optional(browserObservationSchema.fields.elements),
  elementsTruncated: Schema.optional(Schema.Boolean),
  image: Schema.optional(Schema.String),
  result: Schema.optional(Schema.Unknown),
  batch: Schema.optional(
    mutableStruct({
      completed: Schema.Boolean,
      completedSteps: Schema.Int,
      totalSteps: Schema.Int,
      failedStep: Schema.optional(Schema.Int),
      error: Schema.optional(Schema.String),
      results: Schema.Array(
        mutableStruct({
          step: Schema.Int,
          action: Schema.String,
          ok: Schema.Boolean,
          matched: Schema.optional(Schema.Boolean),
          error: Schema.optional(Schema.String),
          result: Schema.optional(Schema.Unknown),
        }),
      ),
    }),
  ),
})

export const readBrowserActions = [
  'snapshot',
  'elements',
  'screenshot',
  'wait',
  'logs',
  'network',
  'close',
] as const
