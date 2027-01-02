import { expect, it } from 'vite-plus/test'
import type { DirectorClaim } from '@dovo/protocol'
import {
  directorClaimRequests,
  directorMoveBlock,
  planDirectorMove,
  planDirectorMoveUndo,
  planGroupMove,
  recordDirectorMove,
  type MoveCandidate,
} from './move-plan'

const director = { runtimeId: 'mac', taskId: 'd' }
const captain = { enabled: true, revision: 'r', updatedAt: '2026-12-01T10:00:00.000Z' }
const claim = (claimId: string, directorTaskId = 'd'): DirectorClaim => ({
  claimId,
  generation: 1,
  directorRuntimeId: 'mac',
  directorTaskId,
  claimedAt: '2026-12-01T10:00:00.000Z',
})
const thread = (
  id: string,
  task: Partial<MoveCandidate['task']> = {},
  candidate: Partial<Omit<MoveCandidate, 'task'>> = {},
): MoveCandidate => ({
  runtimeId: 'mac',
  computerName: 'Mac',
  online: true,
  takeoverSupported: true,
  ...candidate,
  task: { id, title: id, example: false, latestTurnId: 'turn-1', ...task },
})

it.each([
  ['self', thread('d')],
  ['director', thread('a', { captain })],
  ['bot', thread('a', { bot: {} as never })],
  ['replica', thread('a', { replica: {} as never })],
  ['archived', thread('a', { archivedAt: '2026-12-01T10:00:00.000Z' })],
  ['child', thread('a', { delegation: { parentTaskId: 'p' } as never })],
  ['managed', thread('a', { directorClaim: claim('c') })],
  ['offline', thread('a', {}, { online: false })],
  ['update', thread('a', {}, { takeoverSupported: false })],
] as const)('blocks a %s thread', (block, candidate) => {
  expect(directorMoveBlock(director, candidate)).toBe(block)
})

it('accepts an ordinary thread, a demoted Director, and a paused claim to resume', () => {
  expect(directorMoveBlock(director, thread('a'))).toBeUndefined()
  expect(
    directorMoveBlock(director, thread('a', { captain: { ...captain, enabled: false } })),
  ).toBeUndefined()
  expect(
    directorMoveBlock(
      director,
      thread('a', { directorClaim: { ...claim('c'), pausedByUser: true } }),
    ),
  ).toBeUndefined()
})

it('separates transfers and offers only the rest of the group', () => {
  const other = thread('b', { directorClaim: claim('c', 'other') })
  const plan = planDirectorMove(director, [thread('a'), other, thread('d')])
  expect(plan.targets.map(({ task }) => task.id)).toEqual(['a', 'b'])
  expect(plan.transfers).toEqual([other])
  expect(plan.blocked).toMatchObject([{ block: 'self' }])
  const rest = planGroupMove(director, [thread('a')], [thread('a'), other, thread('c')])
  expect(rest.targets.map(({ task }) => task.id)).toEqual(['b', 'c'])
})

it('forces a transfer only for threads the user agreed to take over', () => {
  const free = thread('a')
  const paused = thread('b', { directorClaim: { ...claim('c'), pausedByUser: true } })
  const other = thread('c', { directorClaim: claim('c', 'other') }, { runtimeId: 'linux' })
  const targets = [free, other, paused]
  const { transfers } = planDirectorMove(director, targets)
  expect(directorClaimRequests('d', targets, transfers)).toEqual([
    {
      taskId: 'd',
      targets: [
        { runtimeId: 'mac', threadId: 'a' },
        { runtimeId: 'mac', threadId: 'b' },
      ],
      forceTransfer: false,
    },
    { taskId: 'd', targets: [{ runtimeId: 'linux', threadId: 'c' }], forceTransfer: true },
  ])
  expect(directorClaimRequests('d', [other], [])).toMatchObject([{ forceTransfer: false }])
})

it('undoes only threads that nobody used or claimed since the move', () => {
  const targets = ['a', 'b', 'c', 'gone'].map((id) => thread(id))
  const records = recordDirectorMove(
    [...targets, thread('refused')],
    [
      ...targets.map(({ task }) => ({
        ok: true as const,
        runtimeId: 'mac',
        threadId: task.id,
        claimId: `claim-${task.id}`,
        generation: 1,
      })),
      { ok: false, runtimeId: 'mac', threadId: 'refused', reason: 'No' },
    ],
    [{ runtimeId: 'mac', threadId: 'a' }],
  )
  const { undo, skipped } = planDirectorMoveUndo(records, [
    thread('a', { directorClaim: claim('claim-a') }),
    thread('b', { directorClaim: claim('claim-b'), latestTurnId: 'turn-2' }),
    thread('c', { directorClaim: claim('newer') }),
  ])
  expect(undo).toMatchObject([{ ref: { threadId: 'a' }, wasWatched: true }])
  expect(skipped).toBe(3)
})
