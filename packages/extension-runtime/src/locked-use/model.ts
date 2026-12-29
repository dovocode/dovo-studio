import { Schema } from 'effect'

export const lockedUseCheckSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  status: Schema.Literals(['pass', 'fail']),
  detail: Schema.String,
})
export const lockedUseSelfTestSchema = Schema.Struct({
  ok: Schema.Boolean,
  checks: Schema.Array(lockedUseCheckSchema),
  testedAt: Schema.String,
})
export type LockedUseSelfTest = typeof lockedUseSelfTestSchema.Type

export const lockedUseEventSchema = Schema.Struct({
  id: Schema.Union([Schema.String, Schema.Number]),
  action: Schema.String,
  actor: Schema.NullOr(Schema.String),
  timestamp: Schema.String,
  detail: Schema.NullOr(Schema.String),
})
export const lockedUseAuditSchema = Schema.Struct({ events: Schema.Array(lockedUseEventSchema) })
export type LockedUseEvent = typeof lockedUseEventSchema.Type

export const panicRelockSchema = Schema.Struct({
  ok: Schema.Boolean,
  relocked: Schema.Boolean,
  cancelledRuns: Schema.Number,
  revokedAt: Schema.String,
})

const actions: Record<string, { label: string; tone: 'normal' | 'success' | 'danger' }> = {
  unlock: { label: 'Unlocked for an agent', tone: 'normal' },
  relock: { label: 'Locked again', tone: 'success' },
  'relock-failed': { label: 'Relock failed', tone: 'danger' },
  'panic-relock': { label: 'Emergency relock', tone: 'success' },
  'private-desktop-start': { label: 'Private desktop started', tone: 'normal' },
  'private-desktop-stop': { label: 'Private desktop stopped', tone: 'normal' },
}

/** One audit line in the words people use, with names for the ids the runtime stores. */
export function describeLockedUseEvent(
  event: LockedUseEvent,
  names: {
    devices: readonly { deviceId: string; deviceName: string }[]
    tasks: readonly { id: string; title: string }[]
  },
) {
  const known = actions[event.action]
  const emergency = event.action === 'panic-relock'
  const unconfirmed = emergency && event.detail === 'Relock unconfirmed'
  return {
    label: unconfirmed ? 'Emergency relock not confirmed' : (known?.label ?? event.action),
    tone: unconfirmed ? ('danger' as const) : (known?.tone ?? ('normal' as const)),
    actor:
      names.devices.find((device) => device.deviceId === event.actor)?.deviceName ||
      event.actor ||
      '',
    subject: emergency
      ? ''
      : (names.tasks.find((task) => task.id === event.detail)?.title ?? event.detail ?? ''),
  }
}

/** A failed first stage explains the later ones, so repair in this order. */
export function firstFailedCheck(test: LockedUseSelfTest) {
  return test.checks.find((check) => check.status === 'fail')
}
