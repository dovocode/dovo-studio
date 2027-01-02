import { expect, it } from 'vite-plus/test'
import type { DirectorCrewMember } from '@dovo/protocol'
import {
  crewElapsed,
  crewListCounts,
  groupDirectorCrew,
  previewDirectorCrew,
  sharedCrewModel,
  stoppableCrew,
} from './crew-groups'

const member = (title: string, extra: Partial<DirectorCrewMember> = {}): DirectorCrewMember => ({
  key: title,
  tier: 'crew',
  mode: 'crew',
  runtimeId: 'mac',
  computerName: 'Mac',
  threadId: title,
  title,
  phase: 'running',
  needsInputCount: 0,
  offline: false,
  local: true,
  canStop: true,
  canRemoveWatch: false,
  ...extra,
})

it('orders groups by urgency and folds only finished work while something is live', () => {
  const crew = [
    member('done', { phase: 'completed' }),
    member('broken', { phase: 'failed' }),
    member('busy'),
    member('asks', { needsInputCount: 1 }),
    member('away', { phase: 'offline' }),
    member('ended', { phase: 'stopped' }),
  ]
  expect(groupDirectorCrew(crew).map(({ id, folded }) => [id, folded])).toEqual([
    ['needs-you', false],
    ['failed', false],
    ['working', false],
    ['waiting', false],
    ['done', true],
    ['stopped', true],
  ])
  const settled = groupDirectorCrew(crew.filter((item) => item.title === 'done'))
  expect(settled[0]?.folded).toBe(false)
})

it('counts watched threads too, so the header matches the groups', () => {
  const list = [
    member('done', { phase: 'completed' }),
    member('watched', { phase: 'completed', tier: 'watching', mode: 'watch' }),
    member('asks', { needsInputCount: 3 }),
  ]
  expect(crewListCounts(list)).toMatchObject({ totalNeedsInput: 1, crewCompleted: 2 })
})

it('opens a folded group for a search match and remembers a manual toggle', () => {
  const crew = [member('busy'), member('Schema', { phase: 'completed', branch: 'feat/schema' })]
  expect(groupDirectorCrew(crew, { query: 'feat/' })).toMatchObject([{ id: 'done', folded: false }])
  expect(groupDirectorCrew(crew, { toggled: { done: false } })[1]?.folded).toBe(false)
})

it('previews eight rows and reports how many more there are', () => {
  const [group] = groupDirectorCrew(Array.from({ length: 11 }, (_, index) => member(`t${index}`)))
  expect(previewDirectorCrew(group!, false)).toMatchObject({ hidden: 3 })
  expect(previewDirectorCrew(group!, true).visible).toHaveLength(11)
})

it('lifts a model to the header only when every thread uses it', () => {
  const opus = { provider: 'claude', model: 'opus' }
  expect(sharedCrewModel([member('a', opus), member('b', opus)])).toEqual(opus)
  expect(sharedCrewModel([member('a', opus), member('b')])).toBeUndefined()
  expect(sharedCrewModel([member('a', opus)])).toBeUndefined()
})

it('never stops managed or watched threads', () => {
  const crew = [
    member('mine'),
    member('moved', { tier: 'watching', mode: 'managed' }),
    member('seen', { tier: 'watching', mode: 'watch' }),
  ]
  expect(stoppableCrew(crew).map((item) => item.title)).toEqual(['mine'])
})

it('counts live time and keeps the total of finished work', () => {
  const startedAt = '2026-12-01T10:00:00.000Z'
  const now = Date.parse(startedAt) + 125_000
  expect(crewElapsed(member('a', { startedAt }), now)).toBe('2m 5s')
  const done = { startedAt, phase: 'completed' as const }
  expect(crewElapsed(member('a', { ...done, finishedAt: '2026-12-01T10:00:40.000Z' }), now)).toBe(
    '40s',
  )
  expect(crewElapsed(member('a', done), now)).toBeUndefined()
})
