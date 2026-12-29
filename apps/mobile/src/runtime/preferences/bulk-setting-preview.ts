export type BulkSettingEligibility =
  | 'eligible'
  | 'managed'
  | 'offline'
  | 'unsupported'
  | 'unchanged'

export type BulkSettingTargetInput<V = unknown> = {
  readonly computerId: string
  readonly computerName: string
  readonly connected: boolean
  readonly managedByPolicy?: boolean
  readonly managedReason?: string
  readonly supported?: boolean
  readonly currentEffectiveValue: V
  readonly currentEffectiveLabel: string
  readonly proposedValue: V
  readonly proposedLabel: string
  readonly hasOverride?: boolean
}

export type BulkSettingTargetPreview<V = unknown> = {
  readonly computerId: string
  readonly computerName: string
  readonly eligibility: BulkSettingEligibility
  readonly selectable: boolean
  readonly selectedByDefault: boolean
  readonly currentEffectiveValue: V
  readonly currentEffectiveLabel: string
  readonly proposedValue: V
  readonly proposedLabel: string
  readonly reason: string
}

export type AppliedHostChange<V = unknown> = {
  readonly computerId: string
  readonly computerName: string
  readonly previousValue: V
  readonly previousLabel: string
  readonly appliedValue: V
  readonly appliedLabel: string
  readonly undone: boolean
}

export type SkippedHostChange = {
  readonly computerId: string
  readonly computerName: string
  readonly reason: string
  readonly eligibility: BulkSettingEligibility | 'unselected'
  /** Skipped targets must NEVER be queued for silent application upon reconnect (#97). */
  readonly queuedForReconnect: false
}

export type BulkSettingReceipt<V = unknown> = {
  readonly applied: readonly AppliedHostChange<V>[]
  readonly skipped: readonly SkippedHostChange[]
  readonly failed: readonly {
    readonly computerId: string
    readonly computerName: string
    readonly error: string
  }[]
}

/**
 * Evaluates every target computer BEFORE executing a bulk setting change (#97).
 * Shows current effective value and eligibility (eligible, managed, offline, or unchanged).
 */
export function evaluateBulkSettingTargets<V>(
  targets: readonly BulkSettingTargetInput<V>[],
): readonly BulkSettingTargetPreview<V>[] {
  return targets.map((target) => {
    if (target.connected && target.supported === false) {
      return {
        ...target,
        eligibility: 'unsupported',
        selectable: false,
        selectedByDefault: false,
        reason: 'Update this computer to edit scoped settings.',
      }
    }
    if (target.managedByPolicy) {
      return {
        computerId: target.computerId,
        computerName: target.computerName,
        eligibility: 'managed',
        selectable: false,
        selectedByDefault: false,
        currentEffectiveValue: target.currentEffectiveValue,
        currentEffectiveLabel: target.currentEffectiveLabel,
        proposedValue: target.proposedValue,
        proposedLabel: target.proposedLabel,
        reason: target.managedReason?.trim() || 'Managed by policy (cannot modify)',
      }
    }
    if (!target.connected) {
      return {
        computerId: target.computerId,
        computerName: target.computerName,
        eligibility: 'offline',
        selectable: false,
        selectedByDefault: false,
        currentEffectiveValue: target.currentEffectiveValue,
        currentEffectiveLabel: target.currentEffectiveLabel,
        proposedValue: target.proposedValue,
        proposedLabel: target.proposedLabel,
        reason: 'Offline (will be skipped, not queued)',
      }
    }
    if (
      Object.is(target.currentEffectiveValue, target.proposedValue) &&
      target.hasOverride !== true
    ) {
      return {
        computerId: target.computerId,
        computerName: target.computerName,
        eligibility: 'unchanged',
        selectable: false,
        selectedByDefault: false,
        currentEffectiveValue: target.currentEffectiveValue,
        currentEffectiveLabel: target.currentEffectiveLabel,
        proposedValue: target.proposedValue,
        proposedLabel: target.proposedLabel,
        reason: 'Already uses this effective value',
      }
    }
    return {
      computerId: target.computerId,
      computerName: target.computerName,
      eligibility: 'eligible',
      selectable: true,
      selectedByDefault: true,
      currentEffectiveValue: target.currentEffectiveValue,
      currentEffectiveLabel: target.currentEffectiveLabel,
      proposedValue: target.proposedValue,
      proposedLabel: target.proposedLabel,
      reason: 'Eligible to update',
    }
  })
}

/**
 * Applies a bulk setting change ONLY to eligible, explicitly selected computers (#97).
 * Reports skipped targets explicitly and records previous values for per-host undo.
 */
export async function executeBulkSettingChange<V>(
  preview: readonly BulkSettingTargetPreview<V>[],
  selectedComputerIds: ReadonlySet<string>,
  applyToHost: (target: BulkSettingTargetPreview<V>) => Promise<void>,
): Promise<BulkSettingReceipt<V>> {
  const applied: AppliedHostChange<V>[] = []
  const skipped: SkippedHostChange[] = []
  const failed: { computerId: string; computerName: string; error: string }[] = []

  for (const target of preview) {
    if (target.eligibility !== 'eligible') {
      skipped.push({
        computerId: target.computerId,
        computerName: target.computerName,
        reason: target.reason,
        eligibility: target.eligibility,
        queuedForReconnect: false,
      })
      continue
    }
    if (!selectedComputerIds.has(target.computerId)) {
      skipped.push({
        computerId: target.computerId,
        computerName: target.computerName,
        reason: 'Deselected before applying',
        eligibility: 'unselected',
        queuedForReconnect: false,
      })
      continue
    }
    try {
      await applyToHost(target)
      applied.push({
        computerId: target.computerId,
        computerName: target.computerName,
        previousValue: target.currentEffectiveValue,
        previousLabel: target.currentEffectiveLabel,
        appliedValue: target.proposedValue,
        appliedLabel: target.proposedLabel,
        undone: false,
      })
    } catch (error) {
      failed.push({
        computerId: target.computerId,
        computerName: target.computerName,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  return { applied, skipped, failed }
}

/**
 * Reverts a single computer from a bulk setting change receipt without affecting other hosts (#97).
 */
export async function undoBulkSettingForHost<V>(
  receipt: BulkSettingReceipt<V>,
  computerId: string,
  restoreHostValue: (change: AppliedHostChange<V>) => Promise<void>,
): Promise<BulkSettingReceipt<V>> {
  const target = receipt.applied.find((item) => item.computerId === computerId && !item.undone)
  if (!target) return receipt
  await restoreHostValue(target)
  return {
    ...receipt,
    applied: receipt.applied.map((item) =>
      item.computerId === computerId ? { ...item, undone: true } : item,
    ),
  }
}

/**
 * Explicitly confirms that reconnecting a previously skipped offline computer NEVER
 * silently applies the skipped bulk setting edit (#97).
 */
export function handleSkippedHostReconnect(
  receipt: BulkSettingReceipt<unknown>,
  computerId: string,
): { readonly wasSkipped: boolean; readonly shouldApplySkippedEdit: false } {
  const wasSkipped = receipt.skipped.some((item) => item.computerId === computerId)
  return {
    wasSkipped,
    shouldApplySkippedEdit: false,
  }
}
