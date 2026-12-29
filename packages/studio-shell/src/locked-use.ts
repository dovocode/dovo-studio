import { Schema } from 'effect'
import type { CuaComputerUseStatus, RuntimeSnapshot } from '@dovo/protocol'

export const panicRelockSchema = Schema.Struct({
  ok: Schema.Boolean,
  relocked: Schema.Boolean,
  cancelledRuns: Schema.Number,
  revokedAt: Schema.String,
})
export type PanicRelock = typeof panicRelockSchema.Type

export type LockedSession = {
  target: 'locked' | 'private'
  state: 'preparing' | 'active' | 'relocking'
}

/** The snapshot shows computer use, not the grant. It tells us when the grant is worth reading. */
export function mayHoldLockedSession(
  snapshot:
    | Pick<
        RuntimeSnapshot,
        'lockedUseSelfTestSupported' | 'computerUseTasks' | 'remoteDesktopSession'
      >
    | null
    | undefined,
) {
  if (!snapshot?.lockedUseSelfTestSupported) return false
  return (
    !!snapshot.remoteDesktopSession?.lockedUseActive ||
    !!snapshot.computerUseTasks?.some((task) => task.state !== 'revoked')
  )
}

export function lockedSession(
  status: Pick<CuaComputerUseStatus, 'lockedUse' | 'privateDesktop'>,
): LockedSession | null {
  const { state } = status.lockedUse.grant
  if (state === 'preparing' || state === 'active' || state === 'relocking')
    return { target: 'locked', state }
  return status.privateDesktop.running ? { target: 'private', state: 'active' } : null
}

export function lockedSessionLabel({ target, state }: LockedSession) {
  if (target === 'private') return 'Private Cua desktop active on {value0}'
  if (state === 'preparing') return 'Unlocking {value0} for locked Cua'
  if (state === 'relocking') return 'Relocking {value0}'
  return 'Locked Cua active on {value0}'
}

export function panicRelockMessage({ relocked, cancelledRuns }: PanicRelock) {
  if (!relocked) return 'Relock is not confirmed on {value0}. Lock that computer by hand now.'
  if (!cancelledRuns) return '{value0} is locked again and the grant is revoked.'
  return cancelledRuns === 1
    ? '{value0} is locked again, the grant is revoked, and 1 run was stopped.'
    : '{value0} is locked again, the grant is revoked, and {value1} runs were stopped.'
}
