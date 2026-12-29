import type { TaskListAction } from './task-list-action'

export type UndoIntentStatus =
  | 'available'
  | 'pending-offline'
  | 'submitting'
  | 'expired'
  | 'superseded'
  | 'failed'

export type UndoIntent = {
  readonly id: string
  readonly token: string
  readonly taskId: string
  readonly title: string
  readonly action: TaskListAction
  readonly ownerRuntimeId: string
  readonly ownerComputerName: string
  readonly status: UndoIntentStatus
  readonly message?: string
  readonly createdAt: number
}

export type UndoErrorKind = 'offline' | 'expired' | 'superseded' | 'failed'

export function classifyUndoFailure(
  error: unknown,
  computerName: string,
): { readonly kind: UndoErrorKind; readonly message: string } {
  const raw = error instanceof Error ? error.message : String(error)
  if (/superseded|conflict|newer|modified|changed|stale|409/i.test(raw)) {
    return {
      kind: 'superseded',
      message:
        'Another edit updated this thread after the action. The newer change has been preserved.',
    }
  }
  if (/expired|invalid undo|unknown undo|not found|gone|410|404/i.test(raw)) {
    return {
      kind: 'expired',
      message: 'This undo token has expired. Update the thread manually if needed.',
    }
  }
  if (/offline|network|fetch|timeout|connect|unreachable|socket|502|503|504/i.test(raw)) {
    return {
      kind: 'offline',
      message: `${computerName} is offline. Undo will stay ready to retry after reconnect.`,
    }
  }
  return {
    kind: 'failed',
    message: raw || 'Could not confirm undo with the computer. Retry when ready.',
  }
}

export function createUndoIntent(input: {
  readonly id: string
  readonly token: string
  readonly taskId: string
  readonly title: string
  readonly action: TaskListAction
  readonly ownerRuntimeId: string
  readonly ownerComputerName: string
  readonly now?: number
}): UndoIntent {
  return {
    id: input.id,
    token: input.token,
    taskId: input.taskId,
    title: input.title,
    action: input.action,
    ownerRuntimeId: input.ownerRuntimeId,
    ownerComputerName: input.ownerComputerName,
    status: 'available',
    createdAt: input.now ?? Date.now(),
  }
}

export type UndoAttemptResult = {
  readonly nextIntent: UndoIntent | null
  readonly restored: boolean
  readonly preservedNewerChange: boolean
  readonly sentCount: number
}

/**
 * Keeps an undo intent attached to its owning computer across offline periods (#47).
 * Prevents duplicate restores and preserves newer edits from other devices on conflict.
 */
export async function executeUndoIntent(
  intent: UndoIntent,
  ports: {
    readonly isOwnerConnected: (runtimeId: string) => boolean
    readonly sendUndo: (
      runtimeId: string,
      token: string,
    ) => Promise<{ readonly ok: boolean; readonly reason?: 'expired' | 'superseded' }>
    readonly confirmedTokens?: Set<string>
  },
): Promise<UndoAttemptResult> {
  if (intent.status === 'submitting') {
    return { nextIntent: intent, restored: false, preservedNewerChange: false, sentCount: 0 }
  }
  if (intent.status === 'expired' || intent.status === 'superseded') {
    return {
      nextIntent: intent,
      restored: false,
      preservedNewerChange: intent.status === 'superseded',
      sentCount: 0,
    }
  }
  if (ports.confirmedTokens?.has(intent.token)) {
    return { nextIntent: null, restored: true, preservedNewerChange: false, sentCount: 0 }
  }
  if (!ports.isOwnerConnected(intent.ownerRuntimeId)) {
    return {
      nextIntent: {
        ...intent,
        status: 'pending-offline',
        message: `${intent.ownerComputerName} is offline. Tap Retry undo after reconnecting.`,
      },
      restored: false,
      preservedNewerChange: false,
      sentCount: 0,
    }
  }

  try {
    const result = await ports.sendUndo(intent.ownerRuntimeId, intent.token)
    if (result.ok) {
      ports.confirmedTokens?.add(intent.token)
      return { nextIntent: null, restored: true, preservedNewerChange: false, sentCount: 1 }
    }
    const reason =
      result.reason === 'superseded'
        ? 'superseded'
        : result.reason === 'expired'
          ? 'expired'
          : 'failed'
    const classified = classifyUndoFailure(
      reason === 'superseded'
        ? 'superseded'
        : reason === 'expired'
          ? 'expired'
          : 'The thread was not restored.',
      intent.ownerComputerName,
    )
    return {
      nextIntent: {
        ...intent,
        status: classified.kind === 'offline' ? 'pending-offline' : classified.kind,
        message: classified.message,
      },
      restored: false,
      preservedNewerChange: classified.kind === 'superseded',
      sentCount: 1,
    }
  } catch (error) {
    const classified = classifyUndoFailure(error, intent.ownerComputerName)
    return {
      nextIntent: {
        ...intent,
        status: classified.kind === 'offline' ? 'pending-offline' : classified.kind,
        message: classified.message,
      },
      restored: false,
      preservedNewerChange: classified.kind === 'superseded',
      sentCount: 1,
    }
  }
}

/** Auto-dismiss applies only to untouched idle undo banners, never offline-queued or conflict notices. */
export function shouldAutoDismissUndoIntent(intent: UndoIntent | null): boolean {
  return intent?.status === 'available'
}
