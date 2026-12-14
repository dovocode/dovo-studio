import { expect, it } from 'vite-plus/test'
import { firstRaceCandidateToReview, type RaceComparison } from './race-comparison.js'

it('recommends review only when exactly one verified candidate fixes the original failing suite', () => {
  const a = {
    taskId: 'a',
    turnId: 'one',
    revision: 'a',
    status: 'passed' as const,
    passed: 3,
    failed: 0,
  }
  const b = {
    taskId: 'b',
    turnId: 'two',
    revision: 'b',
    status: 'failed' as const,
    passed: 2,
    failed: 1,
  }
  const race: RaceComparison = {
    checkedAt: 'now',
    baseline: { revision: 'original', passed: 2, failed: 1 },
    candidates: [a, b],
  }
  expect(firstRaceCandidateToReview(race)).toBe('a')
  expect(
    firstRaceCandidateToReview({ ...race, baseline: { ...race.baseline, passed: 3, failed: 0 } }),
  ).toBeUndefined()
  for (const other of [
    { ...a, taskId: 'b' },
    { ...b, passed: 1 },
    { ...b, status: 'passed' as const },
    { ...b, status: 'unavailable' as const },
    { ...b, status: 'different-tests' as const },
    { ...b, status: 'changed-inputs' as const },
  ]) {
    expect(firstRaceCandidateToReview({ ...race, candidates: [a, other] })).toBeUndefined()
  }
})
