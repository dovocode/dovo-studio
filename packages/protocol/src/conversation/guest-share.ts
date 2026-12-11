import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'

export const GUEST_SHARE_DEFAULT_TTL_HOURS = 24
export const GUEST_SHARE_MAX_PENDING_MESSAGES = 3

export const guestMessageStatusSchema = Schema.Literals(['pending', 'sent', 'dismissed'])
export type GuestMessageStatus = Schema.Schema.Type<typeof guestMessageStatusSchema>

export const guestMessageSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 160),
  shareId: maxValue(minValue(Schema.String, 1), 160),
  taskId: maxValue(minValue(Schema.String, 1), 160),
  guestName: maxValue(minValue(Schema.String, 1), 100),
  text: maxValue(minValue(Schema.String, 1), 8000),
  attachmentNames: Schema.optional(maxValue(mutableArray(maxValue(Schema.String, 200)), 4)),
  status: guestMessageStatusSchema,
  createdAt: isoDateTime(Schema.String),
  decidedAt: Schema.optional(isoDateTime(Schema.String)),
})
export type GuestMessage = Schema.Schema.Type<typeof guestMessageSchema>

export const threadGuestShareSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 160),
  taskId: maxValue(minValue(Schema.String, 1), 160),
  token: maxValue(minValue(Schema.String, 12), 200),
  label: Schema.optional(maxValue(Schema.String, 160)),
  allowProposals: Schema.Boolean,
  createdAt: isoDateTime(Schema.String),
  expiresAt: isoDateTime(Schema.String),
  revokedAt: Schema.optional(isoDateTime(Schema.String)),
  pendingCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
export type ThreadGuestShare = Schema.Schema.Type<typeof threadGuestShareSchema>

export function isGuestShareActive(
  share: Pick<ThreadGuestShare, 'expiresAt' | 'revokedAt'>,
  nowMs = Date.now(),
): boolean {
  if (share.revokedAt) return false
  const expiresMs = Date.parse(share.expiresAt)
  return Number.isFinite(expiresMs) && expiresMs > nowMs
}

export function canAcceptGuestProposal(input: {
  share: Pick<ThreadGuestShare, 'allowProposals' | 'expiresAt' | 'revokedAt'>
  pendingMessagesCount: number
  nowMs?: number
}): { allowed: true } | { allowed: false; reason: string } {
  if (!isGuestShareActive(input.share, input.nowMs)) {
    return { allowed: false, reason: 'This guest share link has expired or been revoked.' }
  }
  if (!input.share.allowProposals) {
    return { allowed: false, reason: 'This guest share link is read-only.' }
  }
  if (input.pendingMessagesCount >= GUEST_SHARE_MAX_PENDING_MESSAGES) {
    return {
      allowed: false,
      reason: `At most ${GUEST_SHARE_MAX_PENDING_MESSAGES} pending guest messages can wait for owner review at once.`,
    }
  }
  return { allowed: true }
}
