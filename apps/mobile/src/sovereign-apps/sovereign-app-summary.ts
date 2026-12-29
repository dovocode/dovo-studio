import { planSovereignAppRollback, type SovereignApp } from '@dovo/protocol'

export type SovereignAppSummary = {
  canRollback: boolean
  rollbackTargetVersion?: number
  downMigrationCount: number
  rollbackReason?: string
  grantedPermissionCount: number
}

export function summarizeSovereignAppState(app: SovereignApp): SovereignAppSummary {
  const plan = planSovereignAppRollback(app)
  const grantedPermissionCount = app.permissions.filter((perm) => perm.granted).length
  if (plan.ok) {
    return {
      canRollback: true,
      rollbackTargetVersion: plan.targetVersion,
      downMigrationCount: plan.downMigrations.length,
      grantedPermissionCount,
    }
  }
  return {
    canRollback: false,
    downMigrationCount: 0,
    rollbackReason: plan.reason,
    grantedPermissionCount,
  }
}
