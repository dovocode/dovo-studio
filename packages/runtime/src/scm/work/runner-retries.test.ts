import { it, expect } from 'vite-plus/test'
import Database from 'better-sqlite3'
import { RunnerRetries, runnerTarget } from './runner-retries'
import type { ForgePipelineDetail } from '@dovo/protocol'
const key = { taskId: 'thread', repositoryId: 'repo', runId: '12' }
const target = (attempt: number) =>
  runnerTarget(
    {
      run: {
        id: '12',
        status: 'failure',
        attempt,
        sha: 'a',
        url: 'https://github.com/app/repo/actions/runs/12',
        createdAt: '',
        updatedAt: '',
        ref: 'main',
        title: 'Release',
        actor: '',
      },
      jobs: [
        {
          id: String(attempt),
          url: 'job',
          status: 'cancelled',
          steps: [],
          name: 'mac',
          unavailableRunner: 'xcode-27',
        },
      ],
      graph: [
        { id: 'package', name: 'Mac', needs: [], jobIds: [String(attempt)] },
        { id: 'release', name: 'Publish', needs: ['package'], jobIds: [] },
      ],
    } satisfies ForgePipelineDetail,
    String(attempt),
  )
it('retains the approved scope across restarts, stops replays and caps replacement jobs', () => {
  const db = new Database(':memory:')
  const first = new RunnerRetries(db)
  const approval = { limit: 3, expires: Date.now() + 60000 }
  expect(target(1).dependencies).toEqual(['Publish'])
  expect(() => first.reserve(key, target(1))).toThrow('approval')
  expect(first.reserve(key, target(1), approval).left).toBe(2)
  const next = new RunnerRetries(db)
  for (const mismatch of [
    target(1),
    target(3),
    { ...target(2), sha: 'b' },
    { ...target(2), jobName: 'windows' },
  ])
    expect(() => next.reserve(key, mismatch)).toThrow('mismatched')
  expect(next.reserve(key, target(2)).left).toBe(1)
  expect(next.reserve(key, target(3)).left).toBe(0)
  expect(() => next.reserve(key, target(4), approval)).toThrow('exhausted')
  const other = { ...key, taskId: 'another' }
  next.reserve(other, target(1), approval)
  next.stop(other)
  expect(() => next.reserve(other, target(2))).toThrow('stopped')
  db.close()
})
