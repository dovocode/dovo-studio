export type BulkTriageAction =
  | 'settle'
  | 'snooze'
  | 'archive'
  | 'unpin'
  | 'wake-now'
  | 'move-to-director'

export interface BulkTriageExecutionResult {
  action: BulkTriageAction
  succeededIds: string[]
  failed: Array<{ taskId: string; error: string }>
  summary: string
}

/** Execute a bulk triage action across selected task IDs, isolating partial failures into a clear summary (#95). */
export async function executeBulkTriage(
  action: BulkTriageAction,
  taskIds: readonly string[],
  runner: (taskId: string) => Promise<void>,
): Promise<BulkTriageExecutionResult> {
  const succeededIds: string[] = []
  const failed: Array<{ taskId: string; error: string }> = []
  await Promise.all(
    taskIds.map(async (taskId) => {
      try {
        await runner(taskId)
        succeededIds.push(taskId)
      } catch (cause) {
        failed.push({
          taskId,
          error: cause instanceof Error ? cause.message : String(cause),
        })
      }
    }),
  )
  const summary =
    failed.length === 0
      ? `Updated ${succeededIds.length} ${succeededIds.length === 1 ? 'thread' : 'threads'}.`
      : `${succeededIds.length} succeeded, ${failed.length} failed (${failed[0]?.error ?? 'unknown error'}).`
  return { action, succeededIds, failed, summary }
}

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
