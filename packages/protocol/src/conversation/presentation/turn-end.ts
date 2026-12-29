import type { TaskTurn } from '../../workspace.js'

const causeLabels = {
  user: 'Stopped by you',
  provider: 'Ended by provider',
  connection: 'Connection lost',
} as const satisfies Record<NonNullable<TaskTurn['endCause']>, string>

/** Names who ended an unfinished turn. Older runtimes record no cause, so they get no label. */
export function turnEndLabel(turn: Pick<TaskTurn, 'status' | 'endCause'>) {
  return turn.endCause && (turn.status === 'cancelled' || turn.status === 'failed')
    ? causeLabels[turn.endCause]
    : undefined
}
