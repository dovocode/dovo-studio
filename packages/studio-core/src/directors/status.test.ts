import { expect, it } from 'vite-plus/test'
import { decode, taskSchema } from '@dovo/protocol'
import { directorRowCounts, directorRowSummary, resolveDirectorStatus } from './status'

const at = '2026-12-01T10:00:00.000Z'
const uiText = (text: string, values?: Readonly<Record<string, unknown>>) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key]))
const director = (extra: object = {}, captain: object = {}) =>
  decode(taskSchema, {
    id: 'd',
    title: 'Release',
    repositoryId: '',
    agentId: '',
    status: 'running',
    createdAt: at,
    messages: [],
    files: [],
    draft: '',
    example: false,
    captain: { enabled: true, revision: 'r', updatedAt: at, ...captain },
    ...extra,
  })
const turn = {
  id: 't',
  assistantId: 'a',
  agentId: '',
  provider: 'claude',
  model: 'opus',
  startedAt: '2026-12-01T10:05:00.000Z',
  status: 'running',
}
const checkpoint = (updatedAt: string) => ({
  statusCheckpoint: {
    status: 'in-progress',
    summary: 'Two checks left',
    updatedAt,
    updatedBy: 'agent',
  },
})
const read = (task: ReturnType<typeof director>) => resolveDirectorStatus(task, undefined, uiText)

it('prefers live status, then a fresh checkpoint, then current activity', () => {
  const live = { status: { text: 'Reviewing the API', updatedAt: at } }
  const fresh = { ...checkpoint('2026-12-01T10:06:00.000Z'), turns: [turn], activity: 'Reading' }
  expect(read(director(fresh, live))).toMatchObject({ source: 'live', text: 'Reviewing the API' })
  expect(read(director(fresh))).toMatchObject({ source: 'checkpoint', text: 'Two checks left' })
  const stale = { ...checkpoint(at), turns: [turn], activity: 'Reading' }
  expect(read(director(stale))).toMatchObject({ source: 'activity', text: 'Reading' })
})

it('says that nobody answered, even while crew counts exist', () => {
  const quiet = director({ status: 'review' }, { attention: { newsSequence: 1, unanswered: true } })
  const counts = directorRowCounts(quiet, [{ phase: 'running' }])
  expect(resolveDirectorStatus(quiet, counts, uiText)).toMatchObject({
    source: 'unanswered',
    text: 'The Director stopped without answering. Show its activity',
  })
  expect(read(director({}, { attention: { newsSequence: 1, unanswered: true } }))?.source).toBe(
    'activity',
  )
})

it('summarizes the crew in the sidebar without repeating the counts', () => {
  const children = [
    { phase: 'running' as const, needsInput: true },
    { phase: 'running' as const },
    { phase: 'completed' as const },
  ]
  expect(directorRowSummary(director({ status: 'review' }), children, uiText)).toEqual({
    line: '1 need you · 1 working · 1 done',
    counts: '',
    tone: 'attention',
  })
  expect(directorRowSummary(director({ status: 'review' }), [], uiText)?.line).toBe(
    'No active crew',
  )
})

it('returns nothing for an ordinary thread', () => {
  expect(read(director({ captain: undefined }))).toBeUndefined()
})
