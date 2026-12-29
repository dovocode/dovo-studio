import { expect, it } from 'vite-plus/test'
import { contextMeter } from './context-meter.js'

it('describes context usage with and without a known window size', () => {
  const at = '2026-09-27T10:00:00.000Z'
  expect(contextMeter({})).toBeUndefined()
  expect(contextMeter({ contextUsage: { used: 41_000, updatedAt: at } })).toMatchObject({
    level: 'ok',
    short: '41k',
  })
  expect(
    contextMeter({ contextUsage: { used: 170_000, limit: 200_000, updatedAt: at } }),
  ).toMatchObject({
    percent: 85,
    level: 'warn',
    short: '85%',
    label: expect.stringContaining('Compact'),
  })
  expect(
    contextMeter({ contextUsage: { used: 250_000, limit: 200_000, updatedAt: at } }),
  ).toMatchObject({ percent: 100, level: 'full' })
})

it('tracks percentage against autoCompactLimit when lower than the raw context window', () => {
  const at = '2026-09-27T10:00:00.000Z'
  const meter = contextMeter({
    contextUsage: { used: 140_000, limit: 200_000, autoCompactLimit: 167_000, updatedAt: at },
  })
  expect(meter).toMatchObject({
    percent: 84,
    rawPercent: 70,
    autoCompactLimit: 167_000,
    rawLimit: 200_000,
    level: 'warn',
    short: '84%',
  })
  expect(meter?.label).toContain('auto-compact')
  expect(meter?.label).toContain('reserve')
})
