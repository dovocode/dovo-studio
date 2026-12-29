import { mutableArray, mutableStruct } from '@dovo/protocol'
import { Schema } from 'effect'

const bucketSchema = mutableStruct({
  id: Schema.String,
  name: Schema.String,
  tokens: Schema.Number,
  costUsd: Schema.Number,
  turns: Schema.Number,
})
export const wrappedSchema = mutableStruct({
  periodDays: Schema.Number,
  totalTokens: Schema.Number,
  totalCostUsd: Schema.Number,
  totalTurns: Schema.Number,
  topProjects: mutableArray(bucketSchema),
  topBots: mutableArray(bucketSchema),
  topModels: mutableArray(bucketSchema),
  busiestDay: Schema.NullOr(Schema.String),
  longestStreakDays: Schema.Number,
})
type Bucket = (typeof bucketSchema)['Type']
export type WrappedResult = (typeof wrappedSchema)['Type']

export type WrappedSource = {
  id: string
  computer: string
  /** The Git identity of each project, so one project on two computers is one row. */
  projectIdentities: ReadonlyMap<string, string>
  result: WrappedResult
}
export type WrappedRow = {
  key: string
  name: string
  computers: string[]
  turns: number
  tokens: number
  costUsd: number
}
export type Wrapped = {
  computers: string[]
  periodDays: number
  turns: number
  tokens: number
  costUsd: number
  projects: WrappedRow[]
  bots: WrappedRow[]
  models: WrappedRow[]
  busiest?: { day: string; computer: string }
  streak?: { days: number; computer: string }
}
export type WrappedGroup = 'projects' | 'bots' | 'models'

function mergeRows(
  sources: readonly WrappedSource[],
  buckets: (result: WrappedResult) => readonly Bucket[],
  key: (source: WrappedSource, bucket: Bucket) => string,
): WrappedRow[] {
  const rows = new Map<string, WrappedRow>()
  for (const source of sources)
    for (const bucket of buckets(source.result)) {
      const id = key(source, bucket)
      const row = rows.get(id)
      rows.set(id, {
        key: id,
        name: row?.name ?? bucket.name,
        computers: [...new Set([...(row?.computers ?? []), source.computer])],
        turns: (row?.turns ?? 0) + bucket.turns,
        tokens: (row?.tokens ?? 0) + bucket.tokens,
        costUsd: (row?.costUsd ?? 0) + bucket.costUsd,
      })
    }
  return [...rows.values()].sort(
    (a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens || b.turns - a.turns,
  )
}

/** Adds the recaps of several computers together. A busiest day and a streak come from one
 * computer, because each computer only reports its own. */
export function mergeWrapped(sources: readonly WrappedSource[]): Wrapped | undefined {
  if (!sources.length) return undefined
  const sum = (value: (result: WrappedResult) => number) =>
    sources.reduce((total, { result }) => total + value(result), 0)
  const withDay = sources.filter(({ result }) => result.busiestDay)
  const busiest = [...withDay].sort((a, b) => b.result.totalTurns - a.result.totalTurns)[0]
  const streak = [...sources].sort(
    (a, b) => b.result.longestStreakDays - a.result.longestStreakDays,
  )[0]
  return {
    computers: sources.map(({ computer }) => computer),
    periodDays: Math.max(...sources.map(({ result }) => result.periodDays)),
    turns: sum((result) => result.totalTurns),
    tokens: sum((result) => result.totalTokens),
    costUsd: sum((result) => result.totalCostUsd),
    projects: mergeRows(
      sources,
      (result) => result.topProjects,
      (source, { id, name }) =>
        source.projectIdentities.get(id) ??
        // Turns without a saved project mean the same thing on every computer.
        (id === 'external' ? JSON.stringify([id, name]) : JSON.stringify([source.id, id])),
    ),
    bots: mergeRows(
      sources,
      (result) => result.topBots,
      (source, { id }) => JSON.stringify([source.id, id]),
    ),
    models: mergeRows(
      sources,
      (result) => result.topModels,
      (_, { id }) => id,
    ),
    ...(busiest?.result.busiestDay
      ? { busiest: { day: busiest.result.busiestDay, computer: busiest.computer } }
      : {}),
    ...(streak?.result.longestStreakDays
      ? { streak: { days: streak.result.longestStreakDays, computer: streak.computer } }
      : {}),
  }
}

const groupNames = { projects: 'Project', bots: 'Bot', models: 'Model' } satisfies Record<
  WrappedGroup,
  string
>
const groups = ['projects', 'bots', 'models'] as const
const dollars = (value: number) => value.toFixed(4)

/** Quotes a cell, and keeps spreadsheets from running a name as a formula. */
function csvCell(value: string | number) {
  if (typeof value === 'number') return String(value)
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function wrappedCsv(wrapped: Wrapped) {
  const rows: (string | number)[][] = [
    ['type', 'name', 'computers', 'turns', 'tokens', 'estimated_cost_usd'],
    [
      'Total',
      `Last ${wrapped.periodDays} days`,
      wrapped.computers.join('; '),
      wrapped.turns,
      wrapped.tokens,
      dollars(wrapped.costUsd),
    ],
    ...groups.flatMap((group) =>
      wrapped[group].map((row) => [
        groupNames[group],
        row.name,
        row.computers.join('; '),
        row.turns,
        row.tokens,
        dollars(row.costUsd),
      ]),
    ),
  ]
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

const markdownCell = (value: string) => value.replace(/[\\|]/g, '\\$&').replace(/\s*\n\s*/g, ' ')

export function wrappedMarkdown(wrapped: Wrapped) {
  const number = (value: number) => value.toLocaleString('en-US')
  const table = (group: WrappedGroup) =>
    wrapped[group].length
      ? [
          '',
          `## ${groupNames[group]}s`,
          '',
          `| ${groupNames[group]} | Turns | Tokens | Estimated cost |`,
          '| --- | ---: | ---: | ---: |',
          ...wrapped[group].map(
            (row) =>
              `| ${markdownCell(row.name)} | ${number(row.turns)} | ${number(row.tokens)} | $${row.costUsd.toFixed(2)} |`,
          ),
        ]
      : []
  return (
    [
      '# Dovo Studio usage',
      '',
      `Last ${wrapped.periodDays} days on ${markdownCell(wrapped.computers.join(', '))}.`,
      '',
      `- Turns: ${number(wrapped.turns)}`,
      `- Tokens: ${number(wrapped.tokens)}`,
      `- Estimated API cost: $${wrapped.costUsd.toFixed(2)}`,
      ...(wrapped.busiest
        ? [`- Busiest day: ${wrapped.busiest.day} (${markdownCell(wrapped.busiest.computer)})`]
        : []),
      ...(wrapped.streak
        ? [
            `- Longest streak: ${wrapped.streak.days} ${wrapped.streak.days === 1 ? 'day' : 'days'} (${markdownCell(wrapped.streak.computer)})`,
          ]
        : []),
      ...groups.flatMap(table),
    ].join('\n') + '\n'
  )
}
