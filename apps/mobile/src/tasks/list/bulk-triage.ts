export type BulkTriageAction = 'settle' | 'snooze' | 'archive'

export interface BulkTriageState {
  active: boolean
  selectedIds: readonly string[]
}

export const EMPTY_BULK_TRIAGE: BulkTriageState = {
  active: false,
  selectedIds: [],
}

/** Pure multi-select state reducer for mobile bulk thread triage (settle / snooze / archive). */
export function toggleBulkSelection(state: BulkTriageState, taskId: string): BulkTriageState {
  const exists = state.selectedIds.includes(taskId)
  const next = exists
    ? state.selectedIds.filter((id) => id !== taskId)
    : [...state.selectedIds, taskId]
  return {
    active: next.length > 0,
    selectedIds: next,
  }
}

export function selectAllForBulkTriage(taskIds: readonly string[]): BulkTriageState {
  const unique = [...new Set(taskIds)]
  return {
    active: unique.length > 0,
    selectedIds: unique,
  }
}

export function clearBulkTriage(): BulkTriageState {
  return EMPTY_BULK_TRIAGE
}

export function pruneBulkTriage(
  state: BulkTriageState,
  availableTaskIds: ReadonlySet<string>,
): BulkTriageState {
  const remaining = state.selectedIds.filter((id) => availableTaskIds.has(id))
  return {
    active: state.active && remaining.length > 0,
    selectedIds: remaining,
  }
}
