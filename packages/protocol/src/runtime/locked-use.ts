import { Schema } from 'effect'
import { maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'

export const desktopReadinessStateSchema = Schema.Literals([
  'ready',
  'locked',
  'no_graphical_session',
  'unknown',
])
export type DesktopReadinessState = typeof desktopReadinessStateSchema.Type

export const desktopReadinessTargetSchema = Schema.Literals(['physical', 'private-desktop'])
export type DesktopReadinessTarget = typeof desktopReadinessTargetSchema.Type

export const desktopReadinessSchema = mutableStruct({
  platform: Schema.String,
  state: desktopReadinessStateSchema,
  target: Schema.optional(desktopReadinessTargetSchema),
})
export type DesktopReadiness = typeof desktopReadinessSchema.Type

export const cuaUnlockRecoverySchema = Schema.Literals([
  'remote-desktop',
  'device-signed',
  'local-unlock',
])
export type CuaUnlockRecovery = typeof cuaUnlockRecoverySchema.Type

export const lockedUseEnrolledDeviceSchema = mutableStruct({
  deviceId: maxValue(minValue(Schema.String, 1), 120),
  deviceName: maxValue(Schema.String, 160),
  algorithm: Schema.Literal('ed25519'),
  publicKey: maxValue(minValue(Schema.String, 32), 2048),
  keyFingerprint: maxValue(minValue(Schema.String, 8), 128),
  enrolledAt: Schema.String,
})
export type LockedUseEnrolledDevice = typeof lockedUseEnrolledDeviceSchema.Type

export const lockedUseChallengeSchema = mutableStruct({
  challengeId: maxValue(minValue(Schema.String, 1), 120),
  nonce: maxValue(minValue(Schema.String, 16), 256),
  runtimeId: maxValue(minValue(Schema.String, 1), 120),
  taskId: maxValue(minValue(Schema.String, 1), 120),
  turnId: maxValue(minValue(Schema.String, 1), 120),
  purpose: maxValue(Schema.String, 300),
  scope: Schema.Literals(['observe', 'input']),
  createdAt: Schema.String,
  expiresAt: Schema.String,
})
export type LockedUseChallenge = typeof lockedUseChallengeSchema.Type

/**
 * Canonical signing payload shared between paired signing clients (Desktop, Web, Mobile)
 * and the macOS locked-use broker / runtime verifier.
 */
export function lockedUseCanonicalPayload(
  challenge: Pick<
    LockedUseChallenge,
    'runtimeId' | 'challengeId' | 'nonce' | 'taskId' | 'turnId' | 'scope' | 'expiresAt'
  >,
): string {
  return [
    'dovo-locked-use-v1',
    challenge.runtimeId,
    challenge.challengeId,
    challenge.nonce,
    challenge.taskId,
    challenge.turnId,
    challenge.scope,
    challenge.expiresAt,
  ].join('\n')
}

export const lockedUseGrantStatusSchema = Schema.Union([
  mutableStruct({ state: Schema.Literal('none') }),
  mutableStruct({
    state: Schema.Literal('pending_signature'),
    challenge: lockedUseChallengeSchema,
  }),
  mutableStruct({
    state: Schema.Literal('preparing'),
    grantId: Schema.String,
    taskId: Schema.String,
    expiresAt: Schema.String,
  }),
  mutableStruct({
    state: Schema.Literal('active'),
    grantId: Schema.String,
    taskId: Schema.String,
    deviceId: Schema.String,
    expiresAt: Schema.String,
  }),
  mutableStruct({
    state: Schema.Literal('relocking'),
    grantId: Schema.String,
  }),
  mutableStruct({
    state: Schema.Literal('failed'),
    message: Schema.String,
  }),
])
export type LockedUseGrantStatus = typeof lockedUseGrantStatusSchema.Type

export const cuaDisplaySleepStatusSchema = mutableStruct({
  supported: Schema.Boolean,
  enabled: Schema.Boolean,
  active: Schema.Boolean,
  holders: Schema.optional(Schema.Number),
  degraded: Schema.optional(Schema.Boolean),
  error: Schema.optional(Schema.NullOr(Schema.String)),
})
export type CuaDisplaySleepStatus = typeof cuaDisplaySleepStatusSchema.Type

export const cuaPrivateDesktopStatusSchema = mutableStruct({
  supported: Schema.Boolean,
  available: Schema.Boolean,
  enabled: Schema.Boolean,
  running: Schema.Boolean,
  display: Schema.optional(Schema.NullOr(Schema.String)),
  windowManager: Schema.optional(Schema.NullOr(Schema.String)),
  detail: Schema.optional(Schema.NullOr(Schema.String)),
})
export type CuaPrivateDesktopStatus = typeof cuaPrivateDesktopStatusSchema.Type

export const cuaLockedUseStatusSchema = mutableStruct({
  provider: Schema.Literals(['none', 'macos']),
  authModel: Schema.Literal('device-signed'),
  state: Schema.Literals([
    'unsupported',
    'not_installed',
    'approval_required',
    'not_enrolled',
    'ready',
    'error',
  ]),
  enabled: Schema.Boolean,
  pluginInstalled: Schema.Boolean,
  brokerRunning: Schema.Boolean,
  inputMonitoringGranted: Schema.optional(Schema.Boolean),
  screenLockImmediate: Schema.optional(Schema.Boolean),
  enrolledDevices: mutableArray(lockedUseEnrolledDeviceSchema),
  version: Schema.optional(Schema.NullOr(Schema.String)),
  error: Schema.optional(Schema.NullOr(Schema.String)),
  grant: lockedUseGrantStatusSchema,
})
export type CuaLockedUseStatus = typeof cuaLockedUseStatusSchema.Type

export const cuaComputerUseStatusSchema = mutableStruct({
  readiness: desktopReadinessSchema,
  displaySleep: cuaDisplaySleepStatusSchema,
  privateDesktop: cuaPrivateDesktopStatusSchema,
  recovery: mutableStruct({
    remoteUnlockSupported: Schema.Boolean,
    remoteDesktopEnabled: Schema.Boolean,
  }),
  lockedUse: cuaLockedUseStatusSchema,
})
export type CuaComputerUseStatus = typeof cuaComputerUseStatusSchema.Type

export const computerUseTaskStatusSchema = mutableStruct({
  taskId: maxValue(minValue(Schema.String, 1), 120),
  state: Schema.Literals([
    'active',
    'waiting_for_unlock',
    'waiting_for_approval',
    'waiting_for_control',
    'revoked',
    'unavailable',
  ]),
  recovery: Schema.optional(cuaUnlockRecoverySchema),
  pendingChallenge: Schema.optional(lockedUseChallengeSchema),
  detail: Schema.optional(maxValue(Schema.String, 400)),
  updatedAt: Schema.Number,
})
export type ComputerUseTaskStatus = typeof computerUseTaskStatusSchema.Type

export const lockedUseEnrollRequestSchema = mutableStruct({
  publicKey: maxValue(minValue(Schema.String, 32), 2048),
  algorithm: Schema.Literal('ed25519'),
  deviceName: Schema.optional(maxValue(Schema.String, 160)),
})
export type LockedUseEnrollRequest = typeof lockedUseEnrollRequestSchema.Type

export const lockedUseUnenrollRequestSchema = mutableStruct({
  deviceId: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
})
export type LockedUseUnenrollRequest = typeof lockedUseUnenrollRequestSchema.Type

export const lockedUseApproveRequestSchema = mutableStruct({
  challengeId: maxValue(minValue(Schema.String, 1), 120),
  signature: maxValue(minValue(Schema.String, 32), 512),
})
export type LockedUseApproveRequest = typeof lockedUseApproveRequestSchema.Type

export const lockedUseDenyRequestSchema = mutableStruct({
  challengeId: maxValue(minValue(Schema.String, 1), 120),
  reason: Schema.optional(maxValue(Schema.String, 200)),
})
export type LockedUseDenyRequest = typeof lockedUseDenyRequestSchema.Type

export const lockedUseRevokeRequestSchema = mutableStruct({
  grantId: Schema.optional(maxValue(minValue(Schema.String, 1), 120)),
  reason: Schema.optional(maxValue(Schema.String, 200)),
})
export type LockedUseRevokeRequest = typeof lockedUseRevokeRequestSchema.Type
