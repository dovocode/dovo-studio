import { expect, it } from 'vite-plus/test'
import { acpSessionRows } from './acp-sessions'

const session = (sessionId: string, updatedAt?: string) => ({ sessionId, cwd: '/work', updatedAt })

it('lists the newest session first and links the thread that uses it', () => {
  const rows = acpSessionRows(
    [
      session('undated'),
      session('old', '2026-12-01T10:00:00Z'),
      session('new', '2026-12-28T10:00:00Z'),
    ],
    [
      { id: 'thread', sessionId: 'old' },
      { id: 'other', sessionId: undefined },
    ],
  )
  expect(rows.map(({ session, task }) => [session.sessionId, task?.id])).toEqual([
    ['new', undefined],
    ['old', 'thread'],
    ['undated', undefined],
  ])
})

it('does not link a stored copy from another computer', () => {
  const copy = {
    id: 'copy',
    sessionId: 'one',
    replica: { runtimeId: 'laptop' } as never,
  }
  expect(acpSessionRows([session('one')], [copy])[0]?.task).toBeUndefined()
})
