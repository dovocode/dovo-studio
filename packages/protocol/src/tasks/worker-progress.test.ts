import { expect, it } from 'vite-plus/test'
import { workerNeedsFollowUp, type WorkerProgress } from './worker-progress.js'

it('offers a follow-up only for a reachable worker that stays quiet', () => {
  const now = Date.parse('2026-12-28T12:00:00Z')
  const worker = (lastActivityAt: string, change: Partial<WorkerProgress> = {}) =>
    workerNeedsFollowUp(
      { status: 'running', running: true, offline: false, lastActivityAt, ...change },
      now,
    )
  expect(worker('2026-12-28T11:54:59Z')).toBe(true)
  expect(worker('2026-12-28T11:58:00Z')).toBe(false)
  expect(worker('2026-12-28T11:00:00Z', { offline: true })).toBe(false)
  expect(worker('2026-12-28T11:00:00Z', { running: false })).toBe(false)
})
