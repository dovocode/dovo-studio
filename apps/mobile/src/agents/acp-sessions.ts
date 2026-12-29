import type { acpSessionsSchema, Task } from '@dovo/protocol'

export type AcpSession = (typeof acpSessionsSchema.Type)['sessions'][number]

type SessionTask = Pick<Task, 'id' | 'sessionId' | 'replica'>

/** Newest first, each with the thread that already uses it. A stored copy of a thread from another
 * computer does not own the session here. */
export function acpSessionRows<T extends SessionTask>(
  sessions: readonly AcpSession[],
  tasks: readonly T[],
) {
  return [...sessions]
    .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
    .map((session) => ({
      session,
      task: tasks.find((task) => !task.replica && task.sessionId === session.sessionId),
    }))
}
