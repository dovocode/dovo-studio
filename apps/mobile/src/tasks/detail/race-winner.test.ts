import { expect, it, vi } from 'vite-plus/test'
import type { Task } from '@dovo/protocol'
import { createPickedRaces, raceCompetitors, racePick } from './race-winner'

const competitor = (id: string, changes: Partial<Task> = {}): Task => ({
  id,
  title: id,
  repositoryId: 'repo',
  agentId: '',
  status: 'done',
  createdAt: '2026-12-29T10:00:00Z',
  messages: [],
  files: [],
  draft: '',
  example: false,
  raceId: 'race',
  ...changes,
})

it('sends the winner with every other live competitor, as the race pick route expects', () => {
  const competitors = raceCompetitors(
    [
      competitor('opus'),
      competitor('codex', { status: 'running' }),
      competitor('settled', { archived: true }),
      competitor('elsewhere', { raceId: 'other' }),
    ],
    'race',
  )
  expect(racePick(competitors, 'codex', { supported: true, removeWorktrees: true })).toEqual({
    winnerId: 'codex',
    loserIds: ['opus'],
    removeWorktrees: true,
  })
  expect(racePick(competitors, 'codex', { supported: false, removeWorktrees: true })).toEqual({
    winnerId: 'codex',
    loserIds: ['opus'],
  })
})

it('keeps the next steps with the winner until they are dismissed', () => {
  const races = createPickedRaces()
  const changed = vi.fn()
  const stop = races.subscribe(changed)
  races.pick('race', 'opus')
  expect(races.winner('race')).toBe('opus')
  races.dismiss('race')
  expect(races.winner('race')).toBeUndefined()
  expect(changed).toHaveBeenCalledTimes(2)
  stop()
  races.pick('race', 'codex')
  expect(changed).toHaveBeenCalledTimes(2)
})
