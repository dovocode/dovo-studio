import { expect, it } from 'vite-plus/test'
import {
  mergeWrapped,
  wrappedCsv,
  wrappedMarkdown,
  type WrappedResult,
  type WrappedSource,
} from './usage-wrapped'

const bucket = (id: string, name: string, turns: number, tokens: number, costUsd: number) => ({
  id,
  name,
  turns,
  tokens,
  costUsd,
})
const result = (change: Partial<WrappedResult>): WrappedResult => ({
  periodDays: 30,
  totalTokens: 0,
  totalCostUsd: 0,
  totalTurns: 0,
  topProjects: [],
  topBots: [],
  topModels: [],
  busiestDay: null,
  longestStreakDays: 0,
  ...change,
})
const mac: WrappedSource = {
  id: 'mac',
  computer: 'Mac',
  projectIdentities: new Map([['p1', 'github.com/dovo/studio']]),
  result: result({
    totalTurns: 5,
    totalTokens: 600,
    totalCostUsd: 3,
    topProjects: [
      bucket('p1', 'studio', 3, 500, 2.5),
      bucket('scratch', 'scratch', 1, 50, 0.25),
      bucket('external', 'External', 1, 50, 0.25),
    ],
    topBots: [bucket('bot', 'Scout', 2, 100, 1)],
    topModels: [bucket('gpt-6', 'gpt-6', 5, 600, 3)],
    busiestDay: '2026-12-03',
    longestStreakDays: 2,
  }),
}
const box: WrappedSource = {
  id: 'box',
  computer: 'Box',
  projectIdentities: new Map([['other-id', 'github.com/dovo/studio']]),
  result: result({
    totalTurns: 2,
    totalTokens: 400,
    totalCostUsd: 5,
    topProjects: [bucket('other-id', 'studio', 1, 300, 4), bucket('scratch', 'scratch', 1, 100, 1)],
    topBots: [bucket('bot', 'Scout', 1, 300, 4)],
    topModels: [bucket('gpt-6', 'gpt-6', 1, 300, 4), bucket('opus', 'opus', 1, 100, 1)],
    busiestDay: '2026-12-09',
    longestStreakDays: 4,
  }),
}
const names = (rows: { name: string; turns: number; computers: string[] }[]) =>
  rows.map(({ name, turns, computers }) => [name, turns, computers.join('+')])

it('joins one project on two computers and keeps projects that only share a name apart', () => {
  expect(names(mergeWrapped([mac, box])!.projects)).toEqual([
    ['studio', 4, 'Mac+Box'],
    ['scratch', 1, 'Box'],
    ['scratch', 1, 'Mac'],
    ['External', 1, 'Mac'],
  ])
})

it('joins models by name but never Bots, which belong to one computer', () => {
  const wrapped = mergeWrapped([mac, box])!
  expect(names(wrapped.models)).toEqual([
    ['gpt-6', 6, 'Mac+Box'],
    ['opus', 1, 'Box'],
  ])
  expect(names(wrapped.bots)).toEqual([
    ['Scout', 1, 'Box'],
    ['Scout', 2, 'Mac'],
  ])
})

it('keeps project and model rows equal to the totals', () => {
  const wrapped = mergeWrapped([mac, box])!
  for (const rows of [wrapped.projects, wrapped.models]) {
    const total = (key: 'turns' | 'tokens' | 'costUsd') =>
      rows.reduce((sum, row) => sum + row[key], 0)
    expect([total('turns'), total('tokens'), total('costUsd')]).toEqual([
      wrapped.turns,
      wrapped.tokens,
      wrapped.costUsd,
    ])
  }
})

it('names the computer behind the busiest day and the longest streak', () => {
  expect(mergeWrapped([mac, box])).toMatchObject({
    busiest: { day: '2026-12-03', computer: 'Mac' },
    streak: { days: 4, computer: 'Box' },
  })
  expect(mergeWrapped([{ ...mac, result: result({}) }])).not.toHaveProperty('busiest')
  expect(mergeWrapped([])).toBeUndefined()
})

it('writes a CSV that quotes names and never holds a live formula', () => {
  const lines = wrappedCsv(
    mergeWrapped([
      {
        ...mac,
        result: result({
          totalTurns: 2,
          topProjects: [bucket('a', 'one, "two"', 1, 10, 0.5), bucket('b', '=1+1', 1, 5, 0)],
        }),
      },
    ])!,
  ).split('\r\n')
  expect(lines).toEqual([
    'type,name,computers,turns,tokens,estimated_cost_usd',
    'Total,Last 30 days,Mac,2,0,0.0000',
    'Project,"one, ""two""",Mac,1,10,0.5000',
    "Project,'=1+1,Mac,1,5,0.0000",
    '',
  ])
})

it('writes Markdown tables that names cannot break', () => {
  const markdown = wrappedMarkdown(
    mergeWrapped([
      { ...mac, result: { ...mac.result, topProjects: [bucket('a', 'a|b\nc', 1500, 10, 0.5)] } },
    ])!,
  )
  expect(markdown).toContain('| a\\|b c | 1,500 | 10 | $0.50 |')
  expect(markdown).toContain('- Longest streak: 2 days (Mac)')
  expect(markdown).toContain('## Models')
})
