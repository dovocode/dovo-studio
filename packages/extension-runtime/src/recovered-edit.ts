import type { WorkspaceRecovery } from '@dovo/protocol'

const collectionNames: Record<WorkspaceRecovery['patch']['collection'], string> = {
  agents: 'Agent',
  repositories: 'Project',
  tasks: 'Thread',
  automations: 'Automation',
}

export type RecoveredField = {
  label: string
  /** The value from the edit that did not apply. */
  edited: string
  /** The value the computer kept. Missing when it no longer has the record. */
  kept?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function displayValue(value: unknown): string {
  if (value === undefined || value === null) return 'Not set'
  if (value === '') return 'Empty'
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2)
}

function fieldLabel(field: string): string {
  const words = field.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** What a recovered edit tried to change, next to what the computer kept. */
export function describeRecoveredEdit({ patch, host }: WorkspaceRecovery): {
  record: string
  fields: RecoveredField[]
} {
  const edited: [string, unknown][] = isRecord(patch.create)
    ? Object.entries(patch.create)
    : Object.entries(patch.changes).map(([field, change]) => [field, change.after])
  const kept = isRecord(host) ? host : undefined
  return {
    record: collectionNames[patch.collection],
    fields: edited.map(([field, value]) => ({
      label: fieldLabel(field),
      edited: displayValue(value),
      ...(kept && { kept: displayValue(kept[field]) }),
    })),
  }
}
