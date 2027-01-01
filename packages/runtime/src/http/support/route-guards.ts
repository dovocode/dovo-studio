import type { CommandSettings } from '@dovo/protocol'
import { isRunToken } from '../../auth/run-credentials.js'
import { HttpError } from '../../errors.js'
import type { Services } from '../../services.js'
import type { PeerOrigin } from '../peer-connections.js'

const LOCKED_USE_COMMAND_KEYS = [
  'cuaPreventDisplaySleep',
  'cuaPrivateDesktop',
  'cuaLockedUseEnabled',
] as const

export const PAIRING_PATHS = [
  '/api/pair/request',
  '/api/pair/claim',
  '/api/pair/cancel',
  '/api/pair/confirm',
]

export function preserveOmittedCommandFields(raw: unknown, current: CommandSettings): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
  const record = raw as Record<string, unknown>
  let merged: Record<string, unknown> | undefined
  for (const key of LOCKED_USE_COMMAND_KEYS) {
    if (!(key in record)) {
      merged ??= { ...record }
      merged[key] = current[key]
    }
  }
  return merged ?? raw
}

export function parseSignedWebhookField(
  primary: unknown,
  fallback: unknown,
  defaultValue: string,
  field: 'senderId' | 'senderName',
): string {
  const value = primary ?? fallback
  if (value === undefined || value === null) return defaultValue
  if (field === 'senderId' && typeof value === 'number' && Number.isSafeInteger(value))
    return String(value)
  if (typeof value !== 'string')
    throw new HttpError(400, `Signed webhook ${field} must be a string.`)
  return value
}

/** Internet tunnels reach the runtime over loopback, so they are authorized by their own
 * provenance: one paired device per room, and pairing alone over a bootstrap invitation. */
export function authorizePeer(
  s: Services,
  peer: PeerOrigin,
  method?: string,
  path?: string,
  token = '',
): void {
  if (method === 'GET' && path === '/health') return
  if (method === 'POST' && path && PAIRING_PATHS.includes(path)) return
  if (isRunToken(token))
    throw new HttpError(403, 'Agent credentials are not accepted over internet connections')
  if (!peer.deviceId) {
    // A bootstrap tunnel may only exchange the device it claimed for that device's own room.
    if (
      method === 'POST' &&
      path === '/api/runtime/peer/enable' &&
      peer.claimed(s.devices.authenticate(token).id)
    )
      return
    throw new HttpError(403, 'This pairing connection can only complete pairing')
  }
  if (s.devices.authenticate(token).id !== peer.deviceId)
    throw new HttpError(403, 'This internet connection belongs to another device')
}
