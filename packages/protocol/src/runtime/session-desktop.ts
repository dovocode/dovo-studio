import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'

export const sessionDesktopIsolationSchema = Schema.Literals(['isolated', 'shared', 'unavailable'])
export type SessionDesktopIsolation = typeof sessionDesktopIsolationSchema.Type

export const sessionDesktopBackendSchema = Schema.Literals([
  'linux-xvfb',
  'macos-spaces',
  'macos-virtual-display',
  'shared-host',
  'none',
])
export type SessionDesktopBackend = typeof sessionDesktopBackendSchema.Type

export const sessionDesktopStateSchema = Schema.Literals([
  'unallocated',
  'starting',
  'running',
  'paused',
  'stopped',
  'error',
  'unavailable',
])
export type SessionDesktopState = typeof sessionDesktopStateSchema.Type

export const sessionDesktopPauseReasonSchema = Schema.Literals([
  'user-activity',
  'focus-loss',
  'space-changed',
  'target-mismatch',
  'human-takeover',
  'manual',
  'permission-missing',
])
export type SessionDesktopPauseReason = typeof sessionDesktopPauseReasonSchema.Type

export const sessionDesktopControlOwnerSchema = Schema.Literals(['idle', 'agent', 'human'])
export type SessionDesktopControlOwner = typeof sessionDesktopControlOwnerSchema.Type

export const sessionDesktopResolutionSchema = Schema.Literals(['1280x800', '1440x900', '1920x1080'])
export type SessionDesktopResolution = typeof sessionDesktopResolutionSchema.Type

export const sessionDesktopMacOsCapabilitiesSchema = mutableStruct({
  spacesSupported: Schema.Boolean,
  virtualDisplaySupported: Schema.Boolean,
  accessibilityGranted: Schema.NullOr(Schema.Boolean),
  screenRecordingGranted: Schema.NullOr(Schema.Boolean),
  spaceMode: Schema.Literals(['dedicated-space', 'window-owned', 'unsupported']),
  osVersion: Schema.optional(Schema.NullOr(Schema.String)),
})
export type SessionDesktopMacOsCapabilities = typeof sessionDesktopMacOsCapabilitiesSchema.Type

export const sessionDesktopLinuxCapabilitiesSchema = mutableStruct({
  missingTools: mutableArray(Schema.String),
  windowManager: Schema.NullOr(Schema.String),
})
export type SessionDesktopLinuxCapabilities = typeof sessionDesktopLinuxCapabilitiesSchema.Type

export const sessionDesktopCapabilitiesSchema = mutableStruct({
  platform: Schema.String,
  isolation: sessionDesktopIsolationSchema,
  backend: sessionDesktopBackendSchema,
  supported: Schema.Boolean,
  available: Schema.Boolean,
  lazyAllocation: Schema.Boolean,
  separateBrowserProfile: Schema.Boolean,
  terminalRouting: Schema.Boolean,
  cuaRouting: Schema.Boolean,
  sharedInput: Schema.Boolean,
  macos: Schema.optional(sessionDesktopMacOsCapabilitiesSchema),
  linux: Schema.optional(sessionDesktopLinuxCapabilitiesSchema),
  fallback: Schema.NullOr(Schema.String),
  detail: Schema.NullOr(Schema.String),
})
export type SessionDesktopCapabilities = typeof sessionDesktopCapabilitiesSchema.Type

const positiveInt = Schema.Number.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isBetween({ minimum: 0, maximum: 2_147_483_647 })),
)

export const sessionDesktopWindowSchema = mutableStruct({
  pid: positiveInt,
  windowId: Schema.optional(positiveInt),
  app: maxValue(Schema.String, 200),
  title: maxValue(Schema.String, 300),
  spaceId: Schema.optional(maxValue(Schema.String, 120)),
  ownedBySession: Schema.Boolean,
})
export type SessionDesktopWindow = typeof sessionDesktopWindowSchema.Type

export const sessionDesktopInfoSchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 200),
  sessionId: maxValue(minValue(Schema.String, 1), 200),
  state: sessionDesktopStateSchema,
  isolation: sessionDesktopIsolationSchema,
  backend: sessionDesktopBackendSchema,
  controlOwner: sessionDesktopControlOwnerSchema,
  viewerConnected: Schema.Boolean,
  humanTakeover: Schema.Boolean,
  needsObservation: Schema.Boolean,
  paused: Schema.Boolean,
  pauseReason: Schema.optional(Schema.NullOr(sessionDesktopPauseReasonSchema)),
  display: Schema.optional(Schema.NullOr(maxValue(Schema.String, 120))),
  resolution: Schema.optional(sessionDesktopResolutionSchema),
  browserProfileId: Schema.optional(Schema.NullOr(maxValue(Schema.String, 120))),
  windowManager: Schema.optional(Schema.NullOr(maxValue(Schema.String, 120))),
  ownedWindows: Schema.optional(mutableArray(sessionDesktopWindowSchema)),
  allocatedAt: Schema.optional(Schema.NullOr(Schema.String)),
  lastActiveAt: Schema.optional(Schema.NullOr(Schema.String)),
  expiresAt: Schema.optional(Schema.NullOr(Schema.String)),
  recoveredFromCrash: Schema.optional(Schema.Boolean),
  sharedInput: Schema.Boolean,
  detail: Schema.optional(Schema.NullOr(maxValue(Schema.String, 600))),
  fallback: Schema.optional(Schema.NullOr(maxValue(Schema.String, 600))),
})
export type SessionDesktopInfo = typeof sessionDesktopInfoSchema.Type

const taskIdField = maxValue(minValue(Schema.String, 1), 200)

export const sessionDesktopStatusRequestSchema = mutableStruct({
  taskId: taskIdField,
})
export type SessionDesktopStatusRequest = typeof sessionDesktopStatusRequestSchema.Type

export const sessionDesktopActionRequestSchema = mutableStruct({
  taskId: taskIdField,
  action: Schema.Literals([
    'status',
    'allocate',
    'release',
    'takeover',
    'handback',
    'pause',
    'resume',
    'extend',
  ]),
  resolution: Schema.optional(sessionDesktopResolutionSchema),
  extraMinutes: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 1440 })),
    ),
  ),
  reason: Schema.optional(maxValue(Schema.String, 300)),
})
export type SessionDesktopActionRequest = typeof sessionDesktopActionRequestSchema.Type

export const sessionDesktopResponseSchema = mutableStruct({
  ok: Schema.Literal(true),
  capabilities: sessionDesktopCapabilitiesSchema,
  desktop: sessionDesktopInfoSchema,
})
export type SessionDesktopResponse = typeof sessionDesktopResponseSchema.Type

export const sessionDesktopListResponseSchema = mutableStruct({
  ok: Schema.Literal(true),
  capabilities: sessionDesktopCapabilitiesSchema,
  desktops: mutableArray(sessionDesktopInfoSchema),
})
export type SessionDesktopListResponse = typeof sessionDesktopListResponseSchema.Type
