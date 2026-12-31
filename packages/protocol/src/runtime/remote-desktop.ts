import { Schema } from 'effect'
import { mutableArray, mutableStruct, minValue, maxValue } from '../shared/schema.js'
import { uuidSchema } from '../shared/schema.js'

const coordinate = Schema.Number.pipe(
  Schema.check(Schema.isFinite()),
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
)
const positiveInt = Schema.Number.pipe(
  Schema.check(Schema.isInt()),
  Schema.check(Schema.isBetween({ minimum: 0, maximum: 2_147_483_647 })),
)
const modifierKey = Schema.Literals(['cmd', 'ctrl', 'alt', 'shift'])

export const remoteDesktopQualitySchema = Schema.Literals(['auto', 'sharp', 'balanced', 'low'])
export type RemoteDesktopQuality = typeof remoteDesktopQualitySchema.Type

export const remoteDesktopCapabilitiesSchema = mutableStruct({
  clipboard: Schema.Boolean,
  windows: Schema.Boolean,
  apps: Schema.Boolean,
  hotkey: Schema.Boolean,
  platform: Schema.String,
})
export type RemoteDesktopCapabilities = typeof remoteDesktopCapabilitiesSchema.Type

export const remoteDesktopWindowSchema = mutableStruct({
  pid: positiveInt,
  windowId: Schema.optional(positiveInt),
  title: Schema.String,
  app: Schema.String,
  zIndex: Schema.optional(Schema.NullOr(Schema.Number)),
  bounds: Schema.optional(
    mutableStruct({
      x: Schema.Number,
      y: Schema.Number,
      width: Schema.Number,
      height: Schema.Number,
    }),
  ),
})
export type RemoteDesktopWindow = typeof remoteDesktopWindowSchema.Type

export const remoteDesktopDisplaySchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 120),
  name: maxValue(Schema.String, 200),
  width: positiveInt,
  height: positiveInt,
  primary: Schema.Boolean,
})
export type RemoteDesktopDisplay = typeof remoteDesktopDisplaySchema.Type

export const remoteDesktopAppSchema = mutableStruct({
  name: Schema.String,
  running: Schema.Boolean,
  pid: Schema.optional(positiveInt),
  bundleId: Schema.optional(Schema.String),
  launchPath: Schema.optional(Schema.String),
})
export type RemoteDesktopApp = typeof remoteDesktopAppSchema.Type

export const remoteDesktopInputSchema = Schema.Union([
  mutableStruct({
    type: Schema.Literal('click'),
    x: coordinate,
    y: coordinate,
    button: Schema.Literals(['left', 'right', 'middle']),
    count: Schema.Literals([1, 2, 3]),
    modifiers: Schema.optional(Schema.Array(modifierKey)),
  }),
  mutableStruct({ type: Schema.Literal('move'), x: coordinate, y: coordinate }),
  mutableStruct({
    type: Schema.Literal('drag'),
    x: coordinate,
    y: coordinate,
    toX: coordinate,
    toY: coordinate,
    button: Schema.optional(Schema.Literals(['left', 'right', 'middle'])),
    durationMs: Schema.optional(
      Schema.Number.pipe(
        Schema.check(Schema.isInt()),
        Schema.check(Schema.isBetween({ minimum: 0, maximum: 2000 })),
      ),
    ),
  }),
  mutableStruct({
    type: Schema.Literal('key'),
    key: minValue(maxValue(Schema.String, 80), 1),
    modifiers: Schema.optional(Schema.Array(modifierKey)),
  }),
  mutableStruct({
    type: Schema.Literal('hotkey'),
    keys: minValue(maxValue(Schema.Array(minValue(maxValue(Schema.String, 40), 1)), 6), 2),
  }),
  mutableStruct({ type: Schema.Literal('text'), text: minValue(maxValue(Schema.String, 4000), 1) }),
  mutableStruct({
    type: Schema.Literal('scroll'),
    direction: Schema.Literals(['up', 'down', 'left', 'right']),
    x: Schema.optional(coordinate),
    y: Schema.optional(coordinate),
    deltaX: Schema.optional(
      Schema.Number.pipe(
        Schema.check(Schema.isFinite()),
        Schema.check(Schema.isBetween({ minimum: -4000, maximum: 4000 })),
      ),
    ),
    deltaY: Schema.optional(
      Schema.Number.pipe(
        Schema.check(Schema.isFinite()),
        Schema.check(Schema.isBetween({ minimum: -4000, maximum: 4000 })),
      ),
    ),
    amount: Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 20 })),
    ),
  }),
])
const desktopStart = {
  id: uuidSchema,
  quality: Schema.optional(remoteDesktopQualitySchema),
  format: Schema.optional(Schema.Literals(['webp', 'jpeg'])),
  displayId: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
}
const botId = maxValue(minValue(Schema.String, 1), 200)
const taskId = maxValue(minValue(Schema.String, 1), 200)
export const remoteDesktopRequestSchema = Schema.Union([
  mutableStruct({ action: Schema.Literal('start'), ...desktopStart }),
  // An older runtime must reject this request instead of opening the physical display.
  mutableStruct({ action: Schema.Literal('start-bot'), botId, ...desktopStart }),
  // An older runtime must reject this request instead of opening the physical display.
  mutableStruct({ action: Schema.Literal('start-session'), taskId, ...desktopStart }),
  mutableStruct({
    action: Schema.Literal('frame'),
    id: uuidSchema,
    knownFrameId: Schema.optional(uuidSchema),
    quality: Schema.optional(remoteDesktopQualitySchema),
    format: Schema.optional(Schema.Literals(['webp', 'jpeg'])),
    displayId: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
  }),
  mutableStruct({ action: Schema.Literal('stop'), id: uuidSchema }),
  mutableStruct({ action: Schema.Literal('control'), id: uuidSchema, enabled: Schema.Boolean }),
  mutableStruct({
    action: Schema.Literal('input'),
    id: uuidSchema,
    requestId: uuidSchema,
    frameId: uuidSchema,
    input: remoteDesktopInputSchema,
    quality: Schema.optional(remoteDesktopQualitySchema),
    format: Schema.optional(Schema.Literals(['webp', 'jpeg'])),
  }),
  mutableStruct({ action: Schema.Literal('clipboard-read'), id: uuidSchema }),
  mutableStruct({
    action: Schema.Literal('clipboard-write'),
    id: uuidSchema,
    text: maxValue(Schema.String, 100_000),
  }),
  mutableStruct({ action: Schema.Literal('windows'), id: uuidSchema }),
  mutableStruct({
    action: Schema.Literal('focus-window'),
    id: uuidSchema,
    pid: positiveInt,
    windowId: Schema.optional(positiveInt),
  }),
  mutableStruct({ action: Schema.Literal('apps'), id: uuidSchema }),
  mutableStruct({
    action: Schema.Literal('launch-app'),
    id: uuidSchema,
    name: Schema.optional(minValue(maxValue(Schema.String, 300), 1)),
    bundleId: Schema.optional(minValue(maxValue(Schema.String, 300), 1)),
    launchPath: Schema.optional(minValue(maxValue(Schema.String, 1000), 1)),
  }),
])
export const remoteDesktopSessionSchema = mutableStruct({
  id: uuidSchema,
  botId: Schema.optional(botId),
  taskId: Schema.optional(taskId),
  isolation: Schema.optional(Schema.Literals(['isolated', 'shared', 'unavailable'])),
  viewer: Schema.String,
  control: Schema.Boolean,
  controlOwner: Schema.optional(Schema.Literals(['human', 'agent'])),
  agentWaitingForUnlock: Schema.optional(Schema.Boolean),
  lockedUseActive: Schema.optional(Schema.Boolean),
  locked: Schema.optional(Schema.Boolean),
  unlocking: Schema.optional(Schema.Boolean),
  unlockUsername: Schema.optional(Schema.String),
  unlockSupported: Schema.optional(Schema.Boolean),
  capabilities: Schema.optional(remoteDesktopCapabilitiesSchema),
  quality: Schema.optional(remoteDesktopQualitySchema),
  displayId: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
  displays: Schema.optional(mutableArray(remoteDesktopDisplaySchema)),
})
export const remoteDesktopUnlockSchema = mutableStruct({ id: uuidSchema })
export const remoteDesktopStreamTicketSchema = mutableStruct({ id: uuidSchema })
export const remoteDesktopFrameSchema = mutableStruct({
  id: uuidSchema,
  image: Schema.String,
  width: Schema.Number,
  height: Schema.Number,
})
export const remoteDesktopResponseSchema = mutableStruct({
  session: Schema.NullOr(remoteDesktopSessionSchema),
  frame: Schema.optional(remoteDesktopFrameSchema),
  unchanged: Schema.optional(Schema.Boolean),
  clipboardText: Schema.optional(Schema.NullOr(Schema.String)),
  clipboardTypes: Schema.optional(mutableArray(Schema.String)),
  windows: Schema.optional(mutableArray(remoteDesktopWindowSchema)),
  apps: Schema.optional(mutableArray(remoteDesktopAppSchema)),
})
export type RemoteDesktopRequest = typeof remoteDesktopRequestSchema.Type
export type RemoteDesktopInput = typeof remoteDesktopInputSchema.Type
export type RemoteDesktopFrame = typeof remoteDesktopFrameSchema.Type
export type RemoteDesktopSession = typeof remoteDesktopSessionSchema.Type

export const remoteDesktopStreamClientMessageSchema = Schema.Union([
  mutableStruct({
    type: Schema.Literal('ack'),
    sequence: Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 2_147_483_647 })),
    ),
    decodeMs: Schema.optional(
      Schema.Number.pipe(
        Schema.check(Schema.isFinite()),
        Schema.check(Schema.isBetween({ minimum: 0, maximum: 60_000 })),
      ),
    ),
  }),
  mutableStruct({
    type: Schema.Literal('input'),
    requestId: uuidSchema,
    frameId: uuidSchema,
    input: remoteDesktopInputSchema,
  }),
  mutableStruct({ type: Schema.Literal('control'), enabled: Schema.Boolean }),
  mutableStruct({ type: Schema.Literal('quality'), quality: remoteDesktopQualitySchema }),
  mutableStruct({ type: Schema.Literal('visibility'), visible: Schema.Boolean }),
  mutableStruct({ type: Schema.Literal('refresh') }),
  mutableStruct({ type: Schema.Literal('clipboard-read'), requestId: uuidSchema }),
  mutableStruct({
    type: Schema.Literal('clipboard-write'),
    requestId: uuidSchema,
    text: maxValue(Schema.String, 100_000),
  }),
  mutableStruct({ type: Schema.Literal('windows'), requestId: uuidSchema }),
  mutableStruct({
    type: Schema.Literal('focus-window'),
    requestId: uuidSchema,
    pid: positiveInt,
    windowId: Schema.optional(positiveInt),
  }),
  mutableStruct({ type: Schema.Literal('apps'), requestId: uuidSchema }),
  mutableStruct({
    type: Schema.Literal('launch-app'),
    requestId: uuidSchema,
    name: Schema.optional(minValue(maxValue(Schema.String, 300), 1)),
    bundleId: Schema.optional(minValue(maxValue(Schema.String, 300), 1)),
    launchPath: Schema.optional(minValue(maxValue(Schema.String, 1000), 1)),
  }),
])
export type RemoteDesktopStreamClientMessage = typeof remoteDesktopStreamClientMessageSchema.Type

export const remoteDesktopStreamServerMessageSchema = Schema.Union([
  mutableStruct({
    type: Schema.Literal('session'),
    session: Schema.NullOr(remoteDesktopSessionSchema),
  }),
  mutableStruct({
    type: Schema.Literal('stats'),
    fps: Schema.Number,
    transportMs: Schema.Number,
    encodeMs: Schema.Number,
    quality: remoteDesktopQualitySchema,
    codec: Schema.Literals(['webp', 'jpeg']),
    maxDimension: Schema.Number,
    frameBytes: Schema.Number,
  }),
  mutableStruct({
    type: Schema.Literal('clipboard'),
    requestId: uuidSchema,
    text: Schema.NullOr(Schema.String),
    types: mutableArray(Schema.String),
  }),
  mutableStruct({
    type: Schema.Literal('windows'),
    requestId: uuidSchema,
    windows: mutableArray(remoteDesktopWindowSchema),
  }),
  mutableStruct({
    type: Schema.Literal('apps'),
    requestId: uuidSchema,
    apps: mutableArray(remoteDesktopAppSchema),
  }),
  mutableStruct({
    type: Schema.Literal('action-result'),
    requestId: uuidSchema,
    ok: Schema.Boolean,
    error: Schema.optional(Schema.String),
  }),
  mutableStruct({
    type: Schema.Literal('error'),
    message: Schema.String,
    requestId: Schema.optional(uuidSchema),
    fatal: Schema.optional(Schema.Boolean),
  }),
  mutableStruct({ type: Schema.Literal('closed'), reason: Schema.optional(Schema.String) }),
])
export type RemoteDesktopStreamServerMessage = typeof remoteDesktopStreamServerMessageSchema.Type

const FRAME_CODEC_WEBP = 1
const FRAME_CODEC_JPEG = 2
const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

export function encodeRemoteDesktopFrame(frame: {
  sequence: number
  frameId: string
  width: number
  height: number
  mimeType: 'image/webp' | 'image/jpeg'
  detail?: boolean
  data: Uint8Array
}) {
  const idBytes = textEncoder.encode(frame.frameId)
  if (idBytes.byteLength === 0 || idBytes.byteLength > 128)
    throw new Error('Invalid remote desktop frame ID')
  const headerLength = 16 + idBytes.byteLength
  const packet = new Uint8Array(headerLength + frame.data.byteLength)
  const view = new DataView(packet.buffer)
  view.setUint32(0, frame.sequence)
  view.setUint32(4, frame.width)
  view.setUint32(8, frame.height)
  view.setUint8(12, frame.mimeType === 'image/webp' ? FRAME_CODEC_WEBP : FRAME_CODEC_JPEG)
  view.setUint8(13, idBytes.byteLength)
  view.setUint16(14, frame.detail ? 1 : 0)
  packet.set(idBytes, 16)
  packet.set(frame.data, headerLength)
  return packet
}

export function decodeRemoteDesktopFrame(packet: ArrayBuffer | Uint8Array) {
  const bytes = packet instanceof Uint8Array ? packet : new Uint8Array(packet)
  if (bytes.byteLength <= 16 || bytes.byteLength > 24 * 1024 * 1024)
    throw new Error('Invalid remote desktop frame size')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const sequence = view.getUint32(0)
  const width = view.getUint32(4)
  const height = view.getUint32(8)
  const codec = view.getUint8(12)
  const idLength = view.getUint8(13)
  const flags = view.getUint16(14)
  if (
    !sequence ||
    width < 1 ||
    height < 1 ||
    width > 4096 ||
    height > 4096 ||
    (codec !== FRAME_CODEC_WEBP && codec !== FRAME_CODEC_JPEG) ||
    idLength === 0 ||
    idLength > 128 ||
    16 + idLength >= bytes.byteLength
  )
    throw new Error('Invalid remote desktop frame header')
  const frameId = textDecoder.decode(bytes.subarray(16, 16 + idLength))
  return {
    sequence,
    frameId,
    width,
    height,
    mimeType: (codec === FRAME_CODEC_WEBP ? 'image/webp' : 'image/jpeg') as
      | 'image/webp'
      | 'image/jpeg',
    detail: (flags & 1) === 1,
    data: bytes.subarray(16 + idLength),
  }
}
