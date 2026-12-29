export type PreferenceRecord = Record<string, unknown>

export type PreferencePatch<T extends PreferenceRecord> = {
  readonly expectedVersion: number
  readonly changes: Partial<T>
  readonly changedKeys: readonly (keyof T)[]
}

export type PreferenceCollision<T extends PreferenceRecord> = {
  readonly key: keyof T
  readonly baseValue: unknown
  readonly localValue: unknown
  readonly serverValue: unknown
}

export type PreferenceConflictState<T extends PreferenceRecord> = {
  readonly serverVersion: number
  readonly serverValue: T
  readonly localPatch: Partial<T>
  readonly collisions: readonly PreferenceCollision<T>[]
}

export type PreferenceSaveOutcome<T extends PreferenceRecord> =
  | {
      readonly status: 'saved'
      readonly version: number
      readonly committed: T
      readonly pendingUnsaved: Partial<T>
      readonly conflict: null
    }
  | {
      readonly status: 'auto-merged'
      readonly nextPatch: PreferencePatch<T>
      readonly mergedPreview: T
      readonly serverVersion: number
      readonly serverCommitted: T
    }
  | {
      readonly status: 'conflict'
      readonly conflict: PreferenceConflictState<T>
      readonly pendingUnsaved: Partial<T>
    }
  | {
      readonly status: 'failed'
      readonly error: string
      readonly pendingUnsaved: Partial<T>
    }

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    return a.every((item, index) => deepEqual(item, b[index]))
  }
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  return keysA.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(b, key) &&
      deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  )
}

/**
 * Extracts ONLY fields that actually differ from the last committed preferences snapshot
 * alongside the expected version so one settings page never overwrites untouched fields (#96).
 */
export function buildPreferencePatch<T extends PreferenceRecord>(
  committed: T,
  proposedChanges: Partial<T>,
  expectedVersion: number,
): PreferencePatch<T> {
  const changes: Partial<T> = {}
  const changedKeys: (keyof T)[] = []

  for (const key of Object.keys(proposedChanges) as (keyof T)[]) {
    const nextValue = proposedChanges[key]
    if (!deepEqual(committed[key], nextValue)) {
      changes[key] = nextValue
      changedKeys.push(key)
    }
  }

  return {
    expectedVersion,
    changes,
    changedKeys,
  }
}

/**
 * Reconciles a versioned preference save against the authoritative server version (#96).
 * - If server matches expectedVersion: commits cleanly.
 * - If another device changed DIFFERENT fields: merges both independent changes cleanly.
 * - If another device changed the SAME field: surfaces a conflict before overwriting.
 */
export function reconcilePreferenceConflict<T extends PreferenceRecord>(options: {
  readonly baseCommitted: T
  readonly patch: PreferencePatch<T>
  readonly serverVersion: number
  readonly serverValue: T
  readonly existingPending?: Partial<T>
}): PreferenceSaveOutcome<T> {
  const { baseCommitted, patch, serverVersion, serverValue } = options
  const retainedPending: Partial<T> = { ...(options.existingPending ?? {}), ...patch.changes }

  const collisions: PreferenceCollision<T>[] = []
  for (const key of patch.changedKeys) {
    const baseVal = baseCommitted[key]
    const serverVal = serverValue[key]
    const localVal = patch.changes[key]
    const serverChangedThisKey = !deepEqual(baseVal, serverVal)
    if (serverChangedThisKey && !deepEqual(serverVal, localVal)) {
      collisions.push({
        key,
        baseValue: baseVal,
        localValue: localVal,
        serverValue: serverVal,
      })
    }
  }

  if (collisions.length > 0) {
    return {
      status: 'conflict',
      conflict: {
        serverVersion,
        serverValue,
        localPatch: patch.changes,
        collisions,
      },
      pendingUnsaved: retainedPending,
    }
  }

  // Independent changes on different settings: merge automatically onto latest server snapshot.
  const mergedPreview: T = { ...serverValue, ...patch.changes }
  const nextPatch = buildPreferencePatch(serverValue, patch.changes, serverVersion)
  return {
    status: 'auto-merged',
    nextPatch,
    mergedPreview,
    serverVersion,
    serverCommitted: serverValue,
  }
}

/** Retains unsaved pending preference edits on save failure so the user can retry without data loss (#96). */
export function retainUnsavedOnFailure<T extends PreferenceRecord>(
  existingPending: Partial<T>,
  failedPatch: Partial<T>,
  error: string,
): PreferenceSaveOutcome<T> {
  return {
    status: 'failed',
    error,
    pendingUnsaved: { ...existingPending, ...failedPatch },
  }
}

/** Applies user resolution for a preference collision: either keep local edits or accept server values (#96). */
export function resolvePreferenceConflict<T extends PreferenceRecord>(
  conflict: PreferenceConflictState<T>,
  choice: 'keep-local' | 'use-server',
): {
  readonly nextCommitted: T
  readonly nextVersion: number
  readonly retryPatch: PreferencePatch<T> | null
} {
  if (choice === 'use-server') {
    return {
      nextCommitted: conflict.serverValue,
      nextVersion: conflict.serverVersion,
      retryPatch: null,
    }
  }
  return {
    nextCommitted: conflict.serverValue,
    nextVersion: conflict.serverVersion,
    retryPatch: buildPreferencePatch(
      conflict.serverValue,
      conflict.localPatch,
      conflict.serverVersion,
    ),
  }
}
