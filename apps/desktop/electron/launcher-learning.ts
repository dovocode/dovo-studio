import { Schema } from 'effect'
import { maxValue, mutableArray, strictStruct } from '@dovo/protocol'
export const choicesSchema = maxValue(
  mutableArray(
    strictStruct({
      id: maxValue(Schema.String, 2048),
      at: Schema.Int,
      source: Schema.String,
    }),
  ),
  128,
)
export type Choices = typeof choicesSchema.Type

const day = 86400000
export function recentChoices(history: Choices, now: number) {
  return history.filter((c) => c.at <= now && now - c.at < 30 * day).slice(-128)
}
export function predictions(history: Choices, source: string, now: number) {
  const hour = new Date(now).getHours()
  const scores = new Map<
    string,
    { score: number; repeat: number; sameApp: number; nearHour: number }
  >()
  for (const { id, at, source: previous } of recentChoices(history, now)) {
    const row = scores.get(id) ?? { score: 0, repeat: 0, sameApp: 0, nearHour: 0 }
    const distance = Math.abs(hour - new Date(at).getHours())
    const nearHour = Number(distance <= 1 || distance >= 23)
    const sameApp = Number(!!source && source === previous)
    scores.set(id, {
      score: row.score + (1 + nearHour + 4 * sameApp) * Math.pow(0.5, (now - at) / (7 * day)),
      repeat: row.repeat + 1,
      nearHour: row.nearHour + nearHour,
      sameApp: row.sameApp + sameApp,
    })
  }
  return [...scores]
    .filter(([, row]) => row.repeat >= 2)
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, 3)
    .map(([id, row]) => ({
      id,
      reason:
        row.sameApp >= 2
          ? 'Often used from this app'
          : row.nearHour >= 2
            ? 'Often used at this hour'
            : 'Frequently used',
    }))
}
