import type { RuntimeOverview, RuntimeProfile, RuntimeRegistry, Task } from '@dovo/protocol'

export type ForgottenComputerRecord = {
  readonly profileId: string
  readonly runtimeId?: string
  readonly name: string
  readonly address?: string
  readonly forgottenAt: string
}

export type HandoffDestinationState =
  | {
      readonly status: 'paired'
      readonly profileId: string
      readonly name: string
      readonly canOpen: true
      readonly keepLocalHistoryReadable: true
      readonly autoCreateConnection: false
    }
  | {
      readonly status: 'removed'
      readonly name: string
      readonly wasForgotten: boolean
      readonly canOpen: false
      readonly keepLocalHistoryReadable: true
      readonly autoCreateConnection: false
      readonly requiresExplicitPairing: true
      readonly detail: string
    }

/** Records a forgotten computer so old handoff links cannot recreate its connection (#72). */
export function recordForgottenComputer(
  existing: readonly ForgottenComputerRecord[],
  profile: Pick<RuntimeProfile, 'id' | 'name' | 'connection'>,
  snapshotRuntimeId?: string,
  now = new Date().toISOString(),
): ForgottenComputerRecord[] {
  const runtimeId = profile.connection.runtimeId ?? snapshotRuntimeId
  const filtered = existing.filter(
    (entry) => entry.profileId !== profile.id && (!runtimeId || entry.runtimeId !== runtimeId),
  )
  return [
    ...filtered,
    {
      profileId: profile.id,
      ...(runtimeId ? { runtimeId } : {}),
      name: profile.name,
      address: profile.connection.address,
      forgottenAt: now,
    },
  ]
}

/**
 * Clears a forgotten tombstone ONLY after explicit pairing with a valid pairing code
 * and device authorization (#72). Never clears automatically from saved thread metadata.
 */
export function clearForgottenAfterExplicitPairing(
  existing: readonly ForgottenComputerRecord[],
  pairing: {
    readonly profileId: string
    readonly runtimeId?: string
    readonly pairingCodeVerified: boolean
    readonly deviceAuthorized: boolean
  },
): ForgottenComputerRecord[] {
  if (!pairing.pairingCodeVerified || !pairing.deviceAuthorized) {
    return [...existing]
  }
  return existing.filter(
    (entry) =>
      entry.profileId !== pairing.profileId &&
      (!pairing.runtimeId || entry.runtimeId !== pairing.runtimeId),
  )
}

/** Ensures forgotten computers never reappear from saved registry or handoff metadata after restart (#72). */
export function filterForgottenFromRegistry(
  registry: RuntimeRegistry,
  forgotten: readonly ForgottenComputerRecord[],
): RuntimeRegistry {
  if (forgotten.length === 0) return registry
  const forgottenProfileIds = new Set(forgotten.map((item) => item.profileId))
  const forgottenRuntimeIds = new Set(
    forgotten.map((item) => item.runtimeId).filter((id): id is string => Boolean(id)),
  )
  const isForgotten = (profile: RuntimeProfile) =>
    forgottenProfileIds.has(profile.id) ||
    Boolean(profile.connection.runtimeId && forgottenRuntimeIds.has(profile.connection.runtimeId))

  const profiles = registry.profiles.filter((profile) => !isForgotten(profile))
  const pendingPairings = registry.pendingPairings?.filter((entry) => !isForgotten(entry.profile))
  const activeId =
    registry.activeId && profiles.some((profile) => profile.id === registry.activeId)
      ? registry.activeId
      : (profiles[0]?.id ?? null)

  return {
    ...registry,
    activeId,
    profiles,
    ...(pendingPairings ? { pendingPairings } : {}),
  }
}

/**
 * Resolves a machine handoff link target against currently paired computers and forgotten tombstones (#72).
 * Never creates a connection from thread metadata and always keeps local history readable.
 */
export function resolveHandoffDestination(
  handoff: Pick<NonNullable<Task['machineHandoff']>, 'targetRuntimeId'>,
  overviews: readonly Pick<RuntimeOverview, 'profile' | 'snapshot'>[],
  forgotten: readonly ForgottenComputerRecord[],
  fallbackName?: string,
): HandoffDestinationState {
  const forgottenEntry = forgotten.find(
    (item) =>
      (item.runtimeId && item.runtimeId === handoff.targetRuntimeId) ||
      item.profileId === handoff.targetRuntimeId,
  )
  const paired = overviews.find(
    (entry) =>
      (entry.profile.connection.runtimeId ?? entry.snapshot?.runtimeId) === handoff.targetRuntimeId,
  )

  if (paired && !forgottenEntry) {
    return {
      status: 'paired',
      profileId: paired.profile.id,
      name: paired.profile.name,
      canOpen: true,
      keepLocalHistoryReadable: true,
      autoCreateConnection: false,
    }
  }

  const name = forgottenEntry?.name ?? fallbackName ?? 'Removed computer'
  return {
    status: 'removed',
    name,
    wasForgotten: Boolean(forgottenEntry),
    canOpen: false,
    keepLocalHistoryReadable: true,
    autoCreateConnection: false,
    requiresExplicitPairing: true,
    detail: forgottenEntry
      ? `${name} was removed from this phone. Local thread history stays readable. Pair it again with a pairing code and device approval to reopen it.`
      : `${name} is not paired on this phone. Local thread history stays readable. Pair it with a pairing code to open this thread there.`,
  }
}
