import { Schema } from 'effect'
import { maxValue, mutableArray, strictStruct } from '@dovo/protocol'
export const choicesSchema = maxValue(
  mutableArray(
    strictStruct({
      id: maxValue(Schema.String, 2048),
      at: Schema.Int,
      source: Schema.String,
      query: Schema.optional(maxValue(Schema.String, 64)),
    }),
  ),
  128,
)
export type Choices = typeof choicesSchema.Type

export function normalizedQuery(query?: string) {
  return query?.trim().toLowerCase().slice(0, 64).trimEnd() || undefined
}

const day = 86400000
export function recentChoices(history: Choices, now: number) {
  return history.filter((c) => c.at <= now && now - c.at < 30 * day).slice(-128)
}
export function predictions(history: Choices, source: string, now: number) {
  const hour = new Date(now).getHours()
  const scores = new Map<
    string,
    {
      score: number
      repeat: number
      sameApp: number
      nearHour: number
      queries: Map<string, number>
    }
  >()
  for (const { id, at, query, source: previous } of recentChoices(history, now)) {
    const row = scores.get(id) ?? {
      score: 0,
      repeat: 0,
      sameApp: 0,
      nearHour: 0,
      queries: new Map<string, number>(),
    }
    const distance = Math.abs(hour - new Date(at).getHours())
    const nearHour = Number(distance <= 1 || distance >= 23)
    const sameApp = Number(!!source && source === previous)
    const decay = Math.pow(0.5, (now - at) / (7 * day))
    let prefix = ''
    for (const char of normalizedQuery(query) ?? '') {
      prefix += char
      row.queries.set(prefix, (row.queries.get(prefix) ?? 0) + decay)
    }
    scores.set(id, {
      queries: row.queries,
      score: row.score + (1 + nearHour + 4 * sameApp) * decay,
      repeat: row.repeat + 1,
      nearHour: row.nearHour + nearHour,
      sameApp: row.sameApp + sameApp,
    })
  }
  return [...scores]
    .filter(([, row]) => row.repeat >= 2)
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, 24)
    .map(([id, row]) => ({
      id,
      score: row.score,
      queries: Object.fromEntries(row.queries),
      reason:
        row.sameApp >= 2
          ? 'Often used from this app'
          : row.nearHour >= 2
            ? 'Often used at this hour'
            : 'Frequently used',
    }))
}
