import { useMemo } from 'react'
import {
  randomUUID,
  resolveRuntimeTarget,
  type RuntimeProfile,
  type RuntimeTarget,
} from '@dovo/protocol'

export function matchesPairing(profile: RuntimeProfile | undefined, target: RuntimeTarget) {
  return (
    !!profile &&
    profile.connection.runtimeId === target.connection.runtimeId &&
    !!resolveRuntimeTarget([profile], target)
  )
}

/** Remount pairing-specific controls without putting credentials in React keys. */
export function usePairingKey(target?: RuntimeTarget | null, observedId?: string) {
  const connection = target?.connection
  return useMemo(
    () => randomUUID(),
    [target?.id, connection?.address, connection?.token, connection?.runtimeId, observedId],
  )
}
