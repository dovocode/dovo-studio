import type { CuaComputerUseStatus, RuntimeSnapshot } from '@dovo/protocol'

export type LockedUseSession = { kind: 'locked' | 'private'; taskId?: string }

/** Only a computer with a computer-use turn can hold a grant, so only that one needs polling. */
export function mayHoldLockedUse(
  snapshot:
    | Pick<
        RuntimeSnapshot,
        'lockedUseSelfTestSupported' | 'cuaLockAwarenessSupported' | 'computerUseTasks'
      >
    | null
    | undefined,
  taskId?: string,
) {
  return !!(
    snapshot?.lockedUseSelfTestSupported &&
    snapshot.cuaLockAwarenessSupported &&
    snapshot.computerUseTasks?.some((task) => !taskId || task.taskId === taskId)
  )
}

/** The session that an agent holds now: a signed grant on a locked Mac, or a private Linux
 * desktop. A pending signature is a request, not a session. */
export function lockedUseSession({
  lockedUse,
  privateDesktop,
}: Pick<CuaComputerUseStatus, 'lockedUse' | 'privateDesktop'>): LockedUseSession | undefined {
  const { grant } = lockedUse
  if (grant.state === 'active' || grant.state === 'preparing')
    return { kind: 'locked', taskId: grant.taskId }
  if (grant.state === 'relocking') return { kind: 'locked' }
  return privateDesktop.running ? { kind: 'private' } : undefined
}

const auditLabels: Record<string, string> = {
  unlock: 'Unlocked for an agent',
  relock: 'Relocked',
  'relock-failed': 'Relock failed',
  'panic-relock': 'Emergency relock',
  'private-desktop-start': 'Private desktop started',
  'private-desktop-stop': 'Private desktop stopped',
}

export const lockedUseAuditLabel = (action: string) => auditLabels[action] ?? action
