export interface RetryCountdownInput {
  nextRetryAtMs: number
  nowMs?: number
  attempt: number
  maxAttempts: number
  reason?: string
}

export interface RetryCountdownView {
  remainingSeconds: number
  label: string
  detail?: string
  ready: boolean
}

/** Format a live retry countdown banner (`Retrying in 8s · attempt 2/10`). */
export function formatRetryCountdown(input: RetryCountdownInput): RetryCountdownView {
  const now = input.nowMs ?? Date.now()
  const remainingMs = Math.max(0, input.nextRetryAtMs - now)
  const remainingSeconds = Math.ceil(remainingMs / 1000)
  const attemptText = `attempt ${Math.max(1, input.attempt)}/${Math.max(1, input.maxAttempts)}`
  const label =
    remainingSeconds > 0
      ? `Retrying in ${remainingSeconds}s · ${attemptText}`
      : `Retrying now · ${attemptText}`
  return {
    remainingSeconds,
    label,
    ...(input.reason?.trim() ? { detail: input.reason.trim() } : {}),
    ready: remainingSeconds === 0,
  }
}

export type SubtaskEndState =
  | 'completed'
  | 'stopped'
  | 'not-started'
  | 'interrupted'
  | 'failed'
  | 'running'

/** Normalize subtask/subagent end states into clear, unambiguous human labels
 * so users immediately distinguish Stopped vs Not started vs Interrupted vs Failed. */
export function normalizeSubtaskEndState(input: {
  status?: string
  startedAt?: string
  finishedAt?: string
  error?: string
  cancelledByUser?: boolean
  interruptedByRestart?: boolean
}): { state: SubtaskEndState; label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' } {
  const raw = (input.status ?? '').toLowerCase()
  if (raw === 'running' || raw === 'in_progress') {
    return { state: 'running', label: 'Running', tone: 'neutral' }
  }
  if (raw === 'completed' || raw === 'done') {
    return { state: 'completed', label: 'Done', tone: 'success' }
  }
  if (input.interruptedByRestart || raw === 'interrupted') {
    return { state: 'interrupted', label: 'Interrupted', tone: 'warning' }
  }
  if (input.cancelledByUser || raw === 'cancelled' || raw === 'stopped') {
    if (!input.startedAt) {
      return { state: 'not-started', label: 'Not started', tone: 'neutral' }
    }
    return { state: 'stopped', label: 'Stopped', tone: 'warning' }
  }
  if (raw === 'pending' || raw === 'queued' || raw === 'draft' || !input.startedAt) {
    return { state: 'not-started', label: 'Not started', tone: 'neutral' }
  }
  if (raw === 'failed' || raw === 'error' || input.error) {
    return { state: 'failed', label: 'Failed', tone: 'danger' }
  }
  return { state: 'completed', label: 'Done', tone: 'success' }
}
