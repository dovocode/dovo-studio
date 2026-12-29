import { expect, it } from 'vite-plus/test'
import type { Task } from '@dovo/studio-core'
import { canOfferProjectMove, projectMoveDescription, projectMoveIssue } from './project-move'

const task = (changes: Partial<Task> = {}) =>
  ({ id: 'fix', status: 'review', messages: [], ...changes }) as Task

it('allows an idle thread and blocks one during a turn', () => {
  expect(projectMoveIssue(task(), true)).toBeNull()
  expect(projectMoveIssue(task({ status: 'running', activeRunId: 'run' }), true)).toContain('Stop')
  expect(projectMoveIssue(task(), false)).toContain('Connect')
})

it('protects queued messages, which were written for the current project', () => {
  const queue = [{ id: 'next', text: 'Then deploy' }] as Task['queue']
  expect(projectMoveIssue(task({ queue }), true)).toContain('queued')
})

it('does not offer a move for a Bot or a subthread', () => {
  expect(canOfferProjectMove(task())).toBe(true)
  expect(canOfferProjectMove(task({ bot: {} as Task['bot'] }))).toBe(false)
  expect(canOfferProjectMove(task({ delegation: {} as Task['delegation'] }))).toBe(false)
})

it('names the worktree and pull request only when the thread leaves them', () => {
  expect(projectMoveDescription(task())).not.toContain('leaves')
  expect(
    projectMoveDescription(
      task({ execution: 'worktree', pullRequest: { number: 1 } as Task['pullRequest'] }),
    ),
  ).toContain('leaves its worktree and linked pull request')
})
