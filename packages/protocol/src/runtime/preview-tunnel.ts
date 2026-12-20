import { Schema } from 'effect'
import { maxValue, minValue, mutableStruct } from '../shared/schema.js'

export const previewTunnelHostSchema = Schema.Literals(['127.0.0.1', '::1', 'localhost'])
export type PreviewTunnelHost = Schema.Schema.Type<typeof previewTunnelHostSchema>

export const previewTunnelPortSchema = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: 65535 }),
)

export const previewTunnelTicketRequestSchema = mutableStruct({
  port: previewTunnelPortSchema,
  host: Schema.optional(previewTunnelHostSchema),
  label: Schema.optional(maxValue(Schema.String, 160)),
})
export type PreviewTunnelTicketRequest = Schema.Schema.Type<typeof previewTunnelTicketRequestSchema>

export const previewTunnelTicketResponseSchema = mutableStruct({
  ticket: Schema.String,
  port: previewTunnelPortSchema,
  host: previewTunnelHostSchema,
})
export type PreviewTunnelTicketResponse = Schema.Schema.Type<
  typeof previewTunnelTicketResponseSchema
>

export const portForwardStatusSchema = Schema.Literals([
  'starting',
  'listening',
  'error',
  'stopped',
])
export type PortForwardStatus = Schema.Schema.Type<typeof portForwardStatusSchema>

export const portForwardEntrySchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 200),
  runtimeId: maxValue(minValue(Schema.String, 1), 200),
  remotePort: previewTunnelPortSchema,
  remoteHost: previewTunnelHostSchema,
  localPort: previewTunnelPortSchema,
  preferredLocalPort: Schema.optional(previewTunnelPortSchema),
  fallbackReason: Schema.optional(maxValue(Schema.String, 240)),
  label: Schema.optional(maxValue(Schema.String, 160)),
  status: portForwardStatusSchema,
  error: Schema.optional(maxValue(Schema.String, 400)),
  lastAttempt: Schema.optional(
    mutableStruct({
      at: Schema.String,
      outcome: Schema.Literals([
        'connecting',
        'responded',
        'ticket-failed',
        'no-response',
        'interrupted',
      ]),
    }),
  ),
  activeConnections: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
export type PortForwardEntry = Schema.Schema.Type<typeof portForwardEntrySchema>

/** Validate and parse a loopback port number from user or URL input. */
export function parsePreviewTunnelPort(value: unknown): number | undefined {
  const port = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return undefined
  return port
}
