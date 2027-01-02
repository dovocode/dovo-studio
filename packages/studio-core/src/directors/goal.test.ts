import { expect, it } from 'vite-plus/test'
import { goalProgress } from './goal'

const metric = { kind: 'metric' as const }

it('measures progress from the baseline in both directions', () => {
  expect(goalProgress({ ...metric, baseline: 20, current: 50, target: 80 })).toBe(50)
  expect(
    goalProgress({ ...metric, baseline: 400, current: 300, target: 200, targetOperator: 'lte' }),
  ).toBe(50)
})

it('shows 100 only when the target is met', () => {
  expect(goalProgress({ ...metric, current: 999, target: 1000 })).toBe(99)
  expect(goalProgress({ ...metric, current: 1000, target: 1000 })).toBe(100)
  expect(goalProgress({ ...metric, current: 150, target: 200, targetOperator: 'lte' })).toBe(100)
})

it('stays at zero when a number moved the wrong way', () => {
  expect(goalProgress({ ...metric, baseline: 50, current: 40, target: 80 })).toBe(0)
})

it('shows nothing without enough numbers', () => {
  expect(goalProgress({ kind: 'outcome', current: 1, target: 2 })).toBeUndefined()
  expect(goalProgress({ ...metric, target: 2 })).toBeUndefined()
  expect(
    goalProgress({ ...metric, current: 300, target: 200, targetOperator: 'lte' }),
  ).toBeUndefined()
})
