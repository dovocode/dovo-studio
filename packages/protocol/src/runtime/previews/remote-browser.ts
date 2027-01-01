import { browserProfileIdSchema } from './browser-profiles.js'
import { mutableArray, mutableStruct, uuidSchema } from '../../shared/schema.js'
import { minValue, maxValue } from '../../shared/schema.js'
import { Schema, Effect } from 'effect'
import {
  browserSafeAreaInsetsSchema,
  previewDeviceSchema,
  browserNavigationHistorySchema,
  browserPageCertificateSchema,
} from './previews.js'
export const remoteBrowserViewportSchema = mutableStruct({
  width: maxValue(
    minValue(
      Schema.Number.pipe(Schema.check(Schema.isFinite())).pipe(
        Schema.check(Schema.isInt()),
        Schema.check(
          Schema.isBetween({ minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }),
        ),
      ),
      240,
    ),
    1920,
  ),
  height: maxValue(
    minValue(
      Schema.Number.pipe(Schema.check(Schema.isFinite())).pipe(
        Schema.check(Schema.isInt()),
        Schema.check(
          Schema.isBetween({ minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }),
        ),
      ),
      240,
    ),
    1920,
  ),
})
export const remoteBrowserOpenSchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  tabId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  targetId: Schema.optional(maxValue(minValue(Schema.String, 1), 200)),
  profileId: Schema.optional(browserProfileIdSchema),
  url: Schema.optional(maxValue(Schema.String, 4096)),
})
export function remoteFindIndex(active: number, direction?: 'next' | 'previous') {
  if (!direction || !active) return 0
  return direction === 'next' ? active : active - 2
}
export const remoteBrowserFindSchema = mutableStruct({
  ...remoteBrowserOpenSchema.fields,
  url: maxValue(minValue(Schema.String, 1), 8192),
  text: maxValue(Schema.String, 1000),
  matchCase: Schema.Boolean,
  regex: Schema.optional(Schema.Boolean),
  index: Schema.Int.check(Schema.isBetween({ minimum: -1, maximum: 500 })),
})
export type RemoteBrowserFind = typeof remoteBrowserFindSchema.Type
const matchCount = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 500 }))
export const remoteBrowserFindResultSchema = mutableStruct({
  active: matchCount,
  total: matchCount,
  limited: Schema.Boolean,
  error: Schema.optional(Schema.String),
})
export const remoteBrowserCloseSchema = mutableStruct({
  ...remoteBrowserOpenSchema.fields,
  whenIdle: Schema.optional(Schema.Literal(true)),
})
export const remoteBrowserCloseResultSchema = Schema.Struct({
  ok: Schema.Literal(true),
  kept: Schema.optional(Schema.Literal(true)),
})
export const browserEndReasonSchema = Schema.Literals([
  'page',
  'requested',
  'expired',
  'context-lost',
  'crashed',
])
export type BrowserEndReason = typeof browserEndReasonSchema.Type
export const browserSessionEndSchema = mutableStruct({
  tabKey: Schema.String,
  at: Schema.Int,
  reason: browserEndReasonSchema,
})
export type BrowserSessionEnd = typeof browserSessionEndSchema.Type
export const liveViewsSchema = mutableStruct({
  computer: Schema.String,
  views: Schema.Array(
    mutableStruct({
      kind: Schema.Literals(['browser', 'devices', 'desktop']),
      controller: Schema.String,
      lastFrame: Schema.optional(Schema.String),
      unavailable: Schema.optional(Schema.String),
    }),
  ),
})
export type LiveViews = typeof liveViewsSchema.Type
export const remoteBrowserTicketSchema = mutableStruct({
  viewerControl: Schema.optional(Schema.Literal(true)),
  ticket: Schema.String,
  host: Schema.String,
  tabId: Schema.optional(Schema.String),
  profileId: Schema.optional(browserProfileIdSchema),
  url: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  device: Schema.optional(previewDeviceSchema),
  previousEndReason: Schema.optional(browserEndReasonSchema),
})
const point = {
  x: maxValue(minValue(Schema.Number.pipe(Schema.check(Schema.isFinite())), 0), 1920),
  y: maxValue(minValue(Schema.Number.pipe(Schema.check(Schema.isFinite())), 0), 1920),
}
export const remoteBrowserInputSchema = Schema.Union([
  mutableStruct({
    type: Schema.Literal('navigate-history'),
    id: Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isGreaterThanOrEqualTo(0)),
    ),
    url: maxValue(minValue(Schema.String, 1), 8192),
  }),
  mutableStruct({
    type: Schema.Literal('navigate'),
    url: maxValue(minValue(Schema.String, 1), 4096),
  }),
  mutableStruct({
    type: Schema.Literals(['back', 'forward', 'reload', 'stop', 'status']),
  }),
  mutableStruct({
    type: Schema.Literal('visibility'),
    visible: Schema.Boolean,
  }),
  mutableStruct({
    type: Schema.Literal('resize'),
    ...remoteBrowserViewportSchema.fields,
    safeAreaInsets: Schema.optional(browserSafeAreaInsetsSchema),
  }),
  mutableStruct({
    type: Schema.Literal('pointer'),
    phase: Schema.Literals(['move', 'down', 'up']),
    pointerType: Schema.optional(Schema.Literals(['mouse', 'touch'])),
    button: Schema.Literals(['left', 'middle', 'right']).pipe(
      Schema.withDecodingDefaultType(Effect.sync(() => 'left')),
    ),
    clickCount: Schema.optional(Schema.Literals([1, 2, 3])),
    modifiers: Schema.optional(
      Schema.Array(Schema.Literals(['Control', 'Meta', 'Alt', 'Shift'])).pipe(
        Schema.check(Schema.isMaxLength(4)),
      ),
    ),
    ...point,
  }),
  mutableStruct({
    type: Schema.Literal('scroll'),
    ...point,
    deltaX: maxValue(minValue(Schema.Number.pipe(Schema.check(Schema.isFinite())), -4000), 4000),
    deltaY: maxValue(minValue(Schema.Number.pipe(Schema.check(Schema.isFinite())), -4000), 4000),
  }),
  mutableStruct({
    type: Schema.Literal('text'),
    text: maxValue(minValue(Schema.String, 1), 16000),
  }),
  mutableStruct({
    type: Schema.Literal('key'),
    key: maxValue(minValue(Schema.String, 1), 40).pipe(
      Schema.check(
        Schema.isPattern(
          /^(?:(?:Control|Meta|Alt|Shift)\+)*(?:\P{C}|Enter|Tab|Escape|Backspace|Delete|ArrowLeft|ArrowRight|ArrowUp|ArrowDown|Home|End|PageUp|PageDown|Space)$/u,
        ),
      ),
    ),
  }),
  mutableStruct({
    type: Schema.Literal('dialog'),
    accept: Schema.Boolean,
    text: Schema.optional(maxValue(Schema.String, 16000)),
  }),
  mutableStruct({
    type: Schema.Literal('auth'),
    id: uuidSchema,
    accept: Schema.Boolean,
    username: Schema.optional(maxValue(Schema.String, 1024)),
    password: Schema.optional(maxValue(Schema.String, 4096)),
  }),
  mutableStruct({
    type: Schema.Literal('zoom'),
    direction: Schema.Literals(['in', 'out', 'reset']),
  }),
  mutableStruct({
    type: Schema.Literal('phoneLayout'),
    enabled: Schema.Boolean,
    width: Schema.optional(
      maxValue(minValue(Schema.Number.pipe(Schema.check(Schema.isInt())), 240), 1200),
    ),
    height: Schema.optional(
      maxValue(minValue(Schema.Number.pipe(Schema.check(Schema.isInt())), 320), 2000),
    ),
  }),
  mutableStruct({
    type: Schema.Literal('printPdf'),
    requestId: uuidSchema,
  }),
  mutableStruct({
    type: Schema.Literal('mute'),
    muted: Schema.Boolean,
  }),
  mutableStruct({
    type: Schema.Literal('contextMenuHitTest'),
    requestId: uuidSchema,
    ...point,
  }),
  mutableStruct({
    type: Schema.Literal('siteSettings'),
    userAgent: Schema.optional(maxValue(Schema.String, 512)),
    colorScheme: Schema.optional(Schema.Literals(['no-preference', 'light', 'dark'])),
    serviceWorkers: Schema.optional(Schema.Literals(['allow', 'block'])),
  }),
  mutableStruct({
    type: Schema.Literal('certBypass'),
    host: maxValue(minValue(Schema.String, 1), 255),
    allow: Schema.Boolean,
  }),
  mutableStruct({
    type: Schema.Literal('openTab'),
    url: maxValue(minValue(Schema.String, 1), 4096),
  }),
  mutableStruct({
    type: Schema.Literal('fileDrop'),
    ...point,
    files: mutableArray(
      mutableStruct({
        name: maxValue(minValue(Schema.String, 1), 255),
        mimeType: maxValue(Schema.String, 255),
        dataBase64: maxValue(Schema.String, 16 * 1024 * 1024),
      }),
    ).pipe(Schema.check(Schema.isMinLength(1)), Schema.check(Schema.isMaxLength(5))),
  }),
])
export type RemoteBrowserInput = Schema.Schema.Type<typeof remoteBrowserInputSchema>
export const remoteBrowserCertificateRequestSchema = mutableStruct({
  type: Schema.Literal('certificateRequest'),
  requestId: uuidSchema,
  documentId: maxValue(minValue(Schema.String, 1), 256),
})
export const BROWSER_UPLOAD_MAX_BYTES = 50 * 1024 * 1024
export const BROWSER_UPLOAD_CHUNK_BYTES = 64 * 1024
export const BROWSER_UPLOAD_MAX_FILES = 5
const uploadIdentity = { requestId: uuidSchema, chooserId: uuidSchema }
const uploadSize = maxValue(
  minValue(Schema.Number.pipe(Schema.check(Schema.isInt())), 0),
  BROWSER_UPLOAD_MAX_BYTES,
)
/** Separate from ordinary page input so file bytes never enter the navigation queue. */
export const remoteBrowserUploadSchema = Schema.Union([
  mutableStruct({
    type: Schema.Literal('fileUploadStart'),
    ...uploadIdentity,
    name: maxValue(minValue(Schema.String, 1), 255),
    mimeType: maxValue(Schema.String, 255),
    size: uploadSize,
  }),
  mutableStruct({
    type: Schema.Literal('fileUploadChunk'),
    ...uploadIdentity,
    fileId: uuidSchema,
    offset: uploadSize,
    data: maxValue(minValue(Schema.String, 4), Math.ceil(BROWSER_UPLOAD_CHUNK_BYTES / 3) * 4),
  }),
  mutableStruct({
    type: Schema.Literals(['fileUploadCommit', 'fileUploadCancel']),
    ...uploadIdentity,
  }),
])
export type RemoteBrowserUpload = typeof remoteBrowserUploadSchema.Type
export const BROWSER_DOWNLOAD_MAX_BYTES = 50 * 1024 * 1024
const downloadSize = maxValue(
  minValue(Schema.Number.pipe(Schema.check(Schema.isInt())), 0),
  BROWSER_DOWNLOAD_MAX_BYTES,
)
export const remoteBrowserDownloadSchema = mutableStruct({
  type: Schema.Literal('download'),
  id: uuidSchema,
  name: maxValue(minValue(Schema.String, 1), 255),
  size: downloadSize,
  status: Schema.Literals(['downloading', 'ready']),
})
export type RemoteBrowserDownload = typeof remoteBrowserDownloadSchema.Type
export const remoteBrowserDownloadCommandSchema = Schema.Union([
  mutableStruct({ type: Schema.Literal('downloadRequest'), id: uuidSchema, requestId: uuidSchema }),
  mutableStruct({ type: Schema.Literal('downloadCancel'), id: uuidSchema }),
])
export const remoteBrowserFileChooserSchema = mutableStruct({
  type: Schema.Literal('fileChooser'),
  id: uuidSchema,
  multiple: Schema.Boolean,
  accept: maxValue(Schema.String, 1024),
})
export type RemoteBrowserFileChooser = typeof remoteBrowserFileChooserSchema.Type
export const remoteBrowserFrameAckSchema = mutableStruct({
  type: Schema.Literal('frameAck'),
  // Time spent waiting for/using the decoder, excluded from the transport RTT.
  // Optional so older binary-v1 viewers retain the conservative two-frame window.
  decodeMs: Schema.optional(
    maxValue(minValue(Schema.Number.pipe(Schema.check(Schema.isFinite())), 0), 10000),
  ),
  dropped: Schema.optional(Schema.Boolean),
  sequence: maxValue(
    minValue(
      Schema.Number.pipe(Schema.check(Schema.isFinite())).pipe(
        Schema.check(Schema.isInt()),
        Schema.check(
          Schema.isBetween({ minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }),
        ),
      ),
      1,
    ),
    0xffffffff,
  ),
})
export const remoteBrowserDialogSchema = mutableStruct({
  type: Schema.Literal('dialog'),
  kind: Schema.Literals(['alert', 'confirm', 'prompt', 'beforeunload']),
  message: Schema.String,
  defaultValue: Schema.String,
})
export const remoteBrowserAuthChallengeSchema = mutableStruct({
  type: Schema.Literal('authChallenge'),
  id: uuidSchema,
  url: maxValue(Schema.String, 4096),
  origin: maxValue(Schema.String, 512),
  host: maxValue(Schema.String, 512),
  port: Schema.optional(Schema.Number.pipe(Schema.check(Schema.isInt()))),
  scheme: maxValue(Schema.String, 64),
  realm: maxValue(Schema.String, 512),
  isProxy: Schema.Boolean,
  attempt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
})
export type RemoteBrowserAuthChallenge = Schema.Schema.Type<typeof remoteBrowserAuthChallengeSchema>
export function formatHttpAuthScheme(scheme: string): string {
  const normalized = scheme.trim().toLowerCase()
  if (normalized === 'basic') return 'Basic'
  if (normalized === 'digest') return 'Digest'
  if (normalized === 'ntlm') return 'NTLM'
  if (normalized === 'negotiate') return 'Negotiate'
  if (normalized === 'bearer') return 'Bearer'
  return scheme.trim() || 'HTTP'
}
export function isPlainHttpNonLoopback(urlOrOrigin: string): boolean {
  try {
    const parsed = new URL(urlOrOrigin)
    if (parsed.protocol !== 'http:') return false
    const host = parsed.hostname.toLowerCase()
    return host !== 'localhost' && host !== '127.0.0.1' && host !== '::1' && host !== '[::1]'
  } catch {
    return false
  }
}
export const remoteBrowserInteractionSchema = mutableStruct({
  type: Schema.Literal('interaction'),
  cursor: Schema.Literals([
    'auto',
    'default',
    'pointer',
    'text',
    'vertical-text',
    'crosshair',
    'move',
    'grab',
    'grabbing',
    'not-allowed',
    'wait',
    'progress',
    'help',
    'cell',
    'copy',
    'alias',
    'no-drop',
    'all-scroll',
    'col-resize',
    'row-resize',
    'n-resize',
    'e-resize',
    's-resize',
    'w-resize',
    'ne-resize',
    'nw-resize',
    'se-resize',
    'sw-resize',
    'ew-resize',
    'ns-resize',
    'nesw-resize',
    'nwse-resize',
    'zoom-in',
    'zoom-out',
    'none',
  ]),
  href: maxValue(Schema.String, 4096),
  editable: Schema.Boolean,
})
export const remoteBrowserAgentPointerSchema = mutableStruct({
  type: Schema.Literal('agentPointer'),
  phase: Schema.Literals(['move', 'click']),
  ...point,
  sequence: Schema.Number.pipe(
    Schema.check(Schema.isInt()),
    Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  action: Schema.optional(maxValue(Schema.String, 64)),
})
export const remoteBrowserMessageSchema = Schema.Union([
  mutableStruct({
    type: Schema.Literal('viewerControl'),
    owned: Schema.Boolean,
    busy: Schema.Boolean,
  }),
  mutableStruct({
    type: Schema.Literal('certificate'),
    requestId: uuidSchema,
    result: Schema.Union([
      browserPageCertificateSchema,
      mutableStruct({ error: maxValue(Schema.String, 2000) }),
    ]),
  }),
  remoteBrowserDownloadSchema,
  mutableStruct({ type: Schema.Literal('downloadRemoved'), id: uuidSchema }),
  mutableStruct({
    type: Schema.Literal('downloadReady'),
    id: uuidSchema,
    requestId: uuidSchema,
    name: maxValue(minValue(Schema.String, 1), 255),
    size: downloadSize,
    url: maxValue(Schema.String, 1024),
  }),
  mutableStruct({
    type: Schema.Literal('downloadError'),
    id: uuidSchema,
    requestId: uuidSchema,
    message: maxValue(Schema.String, 2000),
  }),
  remoteBrowserFileChooserSchema,
  mutableStruct({ type: Schema.Literal('fileChooserClosed'), id: uuidSchema }),
  mutableStruct({
    type: Schema.Literal('fileUploadAck'),
    requestId: uuidSchema,
    error: Schema.optional(maxValue(Schema.String, 2000)),
  }),
  remoteBrowserInteractionSchema,
  remoteBrowserAgentPointerSchema,
  mutableStruct({
    type: Schema.Literal('streamStats'),
    transportMs: maxValue(minValue(Schema.Number.pipe(Schema.check(Schema.isFinite())), 0), 60000),
  }),
  mutableStruct({
    type: Schema.Literal('frame'),
    data: Schema.String,
    width: Schema.Number.pipe(Schema.check(Schema.isFinite())),
    height: Schema.Number.pipe(Schema.check(Schema.isFinite())),
  }),
  mutableStruct({
    type: Schema.Literal('state'),
    sessionId: Schema.optional(uuidSchema),
    /** This host can inspect the currently loaded document's certificate. */
    certificateDocumentId: Schema.optional(maxValue(Schema.String, 256)),
    createdTabs: Schema.optional(
      mutableArray(mutableStruct({ id: Schema.String, url: Schema.String })),
    ),
    url: Schema.String,
    title: Schema.String,
    favicon: Schema.optional(Schema.NullOr(maxValue(Schema.String, 100000))),
    themeColor: Schema.optional(
      Schema.NullOr(Schema.String.pipe(Schema.check(Schema.isPattern(/^#[0-9a-f]{6}$/)))),
    ),
    back: Schema.Boolean,
    navigationHistory: Schema.optional(browserNavigationHistorySchema),
    forward: Schema.Boolean,
    loading: Schema.Boolean,
    loadProgress: Schema.optional(
      maxValue(minValue(Schema.Number.pipe(Schema.check(Schema.isFinite())), 0), 1),
    ),
    editable: Schema.Boolean,
    touch: Schema.optional(Schema.Boolean),
    primaryModifier: Schema.optional(Schema.Literals(['Control', 'Meta'])),
    /** Epoch milliseconds of the last agent command on this tab, when recent. */
    agentActiveAt: Schema.optional(Schema.Number),
    zoomFactor: Schema.optional(
      maxValue(minValue(Schema.Number.pipe(Schema.check(Schema.isFinite())), 0.25), 3),
    ),
    phoneLayout: Schema.optional(Schema.Boolean),
    audible: Schema.optional(Schema.Boolean),
    muted: Schema.optional(Schema.Boolean),
    colorScheme: Schema.optional(Schema.Literals(['no-preference', 'light', 'dark'])),
    userAgent: Schema.optional(maxValue(Schema.String, 512)),
    serviceWorkers: Schema.optional(Schema.Literals(['allow', 'block'])),
    certError: Schema.optional(
      Schema.NullOr(
        mutableStruct({
          url: maxValue(Schema.String, 4096),
          host: maxValue(Schema.String, 255),
          error: maxValue(Schema.String, 512),
        }),
      ),
    ),
    bypassedHosts: Schema.optional(mutableArray(maxValue(Schema.String, 255))),
  }),
  mutableStruct({
    type: Schema.Literal('contextMenu'),
    requestId: uuidSchema,
    ...point,
    pageUrl: maxValue(Schema.String, 4096),
    linkUrl: Schema.optional(maxValue(Schema.String, 4096)),
    imageUrl: Schema.optional(maxValue(Schema.String, 4096)),
    selectionText: Schema.optional(maxValue(Schema.String, 4096)),
    editable: Schema.Boolean,
  }),
  mutableStruct({
    type: Schema.Literal('pdfReady'),
    requestId: uuidSchema,
    name: maxValue(minValue(Schema.String, 1), 255),
    dataBase64: maxValue(minValue(Schema.String, 4), 40 * 1024 * 1024),
  }),
  mutableStruct({
    type: Schema.Literal('pdfError'),
    requestId: uuidSchema,
    message: maxValue(Schema.String, 2000),
  }),
  mutableStruct({
    type: Schema.Literal('error'),
    message: Schema.String,
    /** Older hosts omit this and the viewer shows their error as supplied. */
    operation: Schema.optional(Schema.Literal('navigation')),
  }),
  mutableStruct({
    type: Schema.Literal('notice'),
    message: maxValue(Schema.String, 500),
  }),
  mutableStruct({
    type: Schema.Literal('closed'),
    byPage: Schema.optional(Schema.Boolean),
    sessionId: Schema.optional(uuidSchema),
    reason: Schema.optional(browserEndReasonSchema),
    message: Schema.String,
  }),
  remoteBrowserDialogSchema,
  remoteBrowserAuthChallengeSchema,
  mutableStruct({ type: Schema.Literal('authChallengeClosed'), id: uuidSchema }),
])
export type RemoteBrowserMessage = Schema.Schema.Type<typeof remoteBrowserMessageSchema>
