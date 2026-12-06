import { describe, expect, it } from 'vite-plus/test'
import { defaultTaskHarness, type Task } from '../workspace.js'
import { summarizeModelRace } from './model-race.js'

function makeTask(overrides: Partial<Task>): Task {
  return {
    id: 't1',
    repositoryId: 'repo',
    title: 'Race · Codex',
    agentId: '',
    harness: defaultTaskHarness('codex'),
    execution: 'worktree',
    status: 'review',
    createdAt: '2026-12-06T09:00:00Z',
    messages: [],
    files: [],
    draft: '',
    example: false,
    ...overrides,
  }
}

describe('summarizeModelRace', () => {
  it('ranks completed competitors ahead of running and failed ones and tallies diff stats', () => {
    const rows = summarizeModelRace([
      makeTask({ id: 'failed', status: 'failed', files: [] }),
      makeTask({
        id: 'winner',
        status: 'review',
        files: [
          {
            path: 'src/a.ts',
            before: 'old\n',
            after: 'x\ny\nz\n',
            viewed: false,
          },
        ],
        turns: [
          {
            id: 'turn-1',
            assistantId: 'm1',
            agentId: 'codex',
            provider: 'codex',
            model: 'gpt-5',
            status: 'completed',
            startedAt: '2026-12-06T09:00:00.000Z',
            finishedAt: '2026-12-06T09:00:15.000Z',
          },
        ],
      }),
      makeTask({ id: 'running', status: 'running', files: [] }),
    ])
    expect(rows.map((row) => row.id)).toEqual(['winner', 'running', 'failed'])
    expect(rows[0]).toMatchObject({
      filesChanged: 1,
      insertions: 2,
      deletions: 0,
      durationMs: 15_000,
    })
  })
})
