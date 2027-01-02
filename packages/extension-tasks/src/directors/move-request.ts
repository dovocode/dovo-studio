type ThreadKey = { readonly runtimeId: string | null; readonly taskId: string }

export type DirectorMoveRequest = {
  readonly director: ThreadKey
  readonly threads: readonly ThreadKey[]
}

export const DIRECTOR_MOVE_EVENT = 'dovo:move-to-director'

export function requestDirectorMove(detail: DirectorMoveRequest) {
  window.dispatchEvent(new CustomEvent(DIRECTOR_MOVE_EVENT, { detail }))
}

/** A dropped row names its thread as JSON. Anything else is not a thread. */
export function droppedThread(text: string, fallbackRuntimeId: string | null): ThreadKey | null {
  try {
    const value: unknown = JSON.parse(text)
    if (!value || typeof value !== 'object' || !('taskId' in value)) return null
    const { taskId } = value
    if (typeof taskId !== 'string' || !taskId) return null
    const runtimeId = 'runtimeId' in value ? value.runtimeId : undefined
    return { taskId, runtimeId: typeof runtimeId === 'string' ? runtimeId : fallbackRuntimeId }
  } catch {
    return null
  }
}
