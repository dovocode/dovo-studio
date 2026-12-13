import { describe, expect, it } from 'vite-plus/test'
import { defaultTaskHarness, type ChangedFile, type Task } from '../workspace.js'
import { scopedTaskSummary, summarizeTask } from './task-summary.js'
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

function file(before: string, after: string): ChangedFile {
  return { path: 'src/value.ts', before, after, viewed: false }
}
function counts(...files: ChangedFile[]) {
  return summarizeModelRace([makeTask({ files })])[0]!
}
const unknown = { lineCountsKnown: false, insertions: undefined, deletions: undefined }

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
      lineCountsKnown: true,
      insertions: 3,
      deletions: 1,
      durationMs: 15_000,
      verification: 'missing',
    })
    expect(rows[1]).toMatchObject({
      filesChanged: 0,
      lineCountsKnown: true,
      insertions: 0,
      deletions: 0,
    })
  })

  it.each([
    ['same\n', 'same\n', 0, 0],
    ['old\n', 'new\n', 1, 1],
    ['alpha', 'beta', 1, 1],
    ['a\nb\n', 'b\na\n', 1, 1],
    ['1\n2\n3\n4\n', '1\n1.5\n2\n3\n', 1, 1],
    ['a\nb', 'a\nb\n', 1, 1],
    ['a\r\nb\r\n', 'a\nb\n', 2, 2],
    ['x\ny\nz\n', 'x\ny\nw\nz\nq\n', 2, 0],
    ['\n', '\n\n', 1, 0],
    ['', 'solo', 1, 0],
    ['solo', '', 0, 1],
  ] as const)('counts edits from %j to %j', (before, after, insertions, deletions) => {
    expect(counts(file(before, after))).toMatchObject({
      lineCountsKnown: true,
      insertions,
      deletions,
    })
  })

  it('combines multiple hunks, whole files and deferred checkpoint counts', () => {
    const deferred: ChangedFile = {
      ...file('', ''),
      preview: {
        kind: 'deferred',
        savedCheckpoint: {
          fingerprint: 'a'.repeat(64),
          additions: 42,
          deletions: 17,
          whitespaceOnly: false,
        },
      },
    }
    expect(
      counts(
        deferred,
        file('a\nb\nc\nd\ne\n', 'A\nb\nc\nd\nE\n'),
        file('', 'one\ntwo\n'),
        file('a\nb\nc\n', ''),
      ),
    ).toMatchObject({ filesChanged: 4, lineCountsKnown: true, insertions: 46, deletions: 22 })
  })

  it('distinguishes stripped snapshot bodies from a known empty file', () => {
    const full = makeTask({
      files: [{ ...file('a', 'b'), diskContents: 'b', workingRevision: 'rev' }],
    })
    const reduced = scopedTaskSummary(full)
    for (const task of [reduced, { ...summarizeTask(full), files: reduced.files }]) {
      expect(summarizeModelRace([task])[0]).toMatchObject({ ...unknown, filesChanged: 1 })
    }
    expect(counts({ ...file('', ''), diskContents: '', workingRevision: 'rev' })).toMatchObject({
      lineCountsKnown: true,
      insertions: 0,
      deletions: 0,
    })
  })

  it('withholds partial totals when any file has no line counts', () => {
    for (const kind of ['deferred', 'large', 'binary', 'image', 'symlink', 'submodule'] as const) {
      expect(counts(file('a', 'b'), { ...file('', ''), preview: { kind } })).toMatchObject({
        ...unknown,
        filesChanged: 2,
      })
    }
  })

  it('bounds diff work per edit, file and task', () => {
    const insert = (n: number) => file('head\ntail\n', 'head\n' + 'line\n'.repeat(n) + 'tail\n')
    expect(counts(insert(400))).toMatchObject({
      lineCountsKnown: true,
      insertions: 400,
      deletions: 0,
    })
    expect(counts(insert(700))).toMatchObject(unknown)
    const replacement = file('old\n'.repeat(300), 'new\n'.repeat(300))
    expect(counts(replacement)).toMatchObject(unknown)
    expect(counts(replacement)).toMatchObject(unknown)
    const large = 'x'.repeat(150 * 1024) + '\n'
    expect(counts(file(large, large + 'extra\n'))).toMatchObject(unknown)
    const medium = 'a\n'.repeat(30000)
    expect(counts(...Array.from({ length: 20 }, () => file(medium, medium + 'b\n')))).toMatchObject(
      unknown,
    )
  })

  it('invalidates cached counts when file text changes', () => {
    const changed = file('one\n', 'two\n')
    expect(counts(changed)).toMatchObject({ insertions: 1, deletions: 1 })
    changed.after = 'two\nthree\n'
    expect(counts(changed)).toMatchObject({ insertions: 2, deletions: 1 })
  })
})

it('keeps task completion separate from passing checks and reports last turn cost', () => {
  const proofSummary = {
    status: 'passed' as const,
    checksPassed: 3,
    checksFailed: 0,
    visualCaptures: 0,
    label: 'passed',
    revision: 'abc1234',
  }
  const turn = {
    id: 'one',
    agentId: 'a',
    assistantId: 'm',
    provider: 'codex' as const,
    model: 'c',
    status: 'completed' as const,
    startedAt: '2026-01-01T10:00:00Z',
    finishedAt: '2026-01-01T10:00:05Z',
    estimatedCostUsd: 0.23,
  }
  const rows = summarizeModelRace([
    makeTask({
      proofSummary,
      turns: [{ ...turn, checkpoint: { before: 'base', after: 'later', files: [], omitted: [] } }],
    }),
    makeTask({ proofSummary }),
    makeTask({ proofSummary: { ...proofSummary, revision: undefined } }),
  ])
  expect(rows.map((r) => r.verification)).toEqual(['stale', 'passed', 'missing'])
  expect(rows[0]).toMatchObject({ durationMs: 5000, estimatedCostUsd: 0.23 })
})
