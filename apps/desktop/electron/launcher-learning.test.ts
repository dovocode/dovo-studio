import { expect, it } from 'vite-plus/test'
import { decode, paletteRequestSchema } from '@dovo/protocol'
import { choicesSchema, normalizedQuery, predictions } from './launcher-learning.js'

const now = new Date(2026, 0, 20, 12).getTime()
const choice = { id: 'editor', source: 'terminal', at: now }

it('accepts legacy choices and bounds queries at both boundaries', () => {
  const long = 'a'.repeat(65)
  expect(normalizedQuery('  ')).toBeUndefined()
  expect(normalizedQuery(long)).toHaveLength(64)
  expect(() => decode(choicesSchema, [{ ...choice, query: long }])).toThrow(/query/i)
  expect(() =>
    decode(paletteRequestSchema, { action: 'choose', id: 'editor', query: long }),
  ).toThrow(/query/i)
  const history = decode(choicesSchema, [choice, choice])
  expect(predictions(history, 'terminal', now)[0]).toMatchObject({ score: 12, queries: {} })
})

it('decays affinity independently of app context and ignores future choices', () => {
  const history = [
    { ...choice, query: 'chr', at: now - 7 * 86400000 },
    { ...choice, query: 'ch' },
    { ...choice, at: now + 1, query: 'bad' },
  ]
  expect(predictions(history, 'terminal', now)[0]).toMatchObject({
    score: 9,
    queries: { c: 1.5, ch: 1.5, chr: 0.5 },
  })
  expect(predictions(history, 'other', now)[0]?.score).toBe(3)
})

it('keeps the top 24 repeated items', () => {
  const items = Array.from({ length: 25 }, (_, i) => ({
    ...choice,
    id: String(i),
    at: now - i * 1000,
  }))
  expect(predictions([...items, ...items], '', now).map((p) => p.id)).toEqual(
    items.slice(0, 24).map((c) => c.id),
  )
})
