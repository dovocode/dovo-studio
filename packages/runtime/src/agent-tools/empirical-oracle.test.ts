import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import {
  createRuntimeClient,
  decode,
  mutableArray,
  mutableStruct,
  taskSchema,
  type Task,
  type TaskTurn,
} from '@dovo/protocol'
import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'
import { startRuntime } from '../index.js'
import {
  buildModelScorecard,
  evaluateModelRoutingRecommendations,
  MODEL_SCORECARD_MIN_VERIFIED_RUNS,
  runEmpiricalExperimentInRepo,
  type ModelScorecardRow,
} from './empirical-oracle'

const runExec = promisify(execFile)

describe('Empirical Codebase Oracle (#13)', () => {
  it('tests a what-if mutation in a disposable worktree and leaves the primary checkout untouched', async () => {
    const repo = await mkdtemp(join(tmpdir(), 'dovo-oracle-test-'))
    try {
      await runExec('git', ['init'], { cwd: repo })
      await runExec('git', ['config', 'user.email', 'test@dovo.local'], { cwd: repo })
      await runExec('git', ['config', 'user.name', 'Dovo Test'], { cwd: repo })
      await writeFile(join(repo, 'config.txt'), 'TIMEOUT=5000\n', 'utf8')
      await runExec('git', ['add', 'config.txt'], { cwd: repo })
      await runExec('git', ['commit', '-m', 'init'], { cwd: repo })

      const passed = await runEmpiricalExperimentInRepo({
        repoCwd: repo,
        hypothesis: 'Changing TIMEOUT to 2500 passes threshold >= 2000',
        edits: [
          { relativePath: 'config.txt', target: 'TIMEOUT=5000', replacement: 'TIMEOUT=2500' },
        ],
        command: 'test "$(cut -d= -f2 config.txt)" -ge 2000',
      })
      expect(passed.passed).toBe(true)
      expect(passed.exitCode).toBe(0)

      const failed = await runEmpiricalExperimentInRepo({
        repoCwd: repo,
        hypothesis: 'Changing TIMEOUT to 500 breaks threshold >= 2000',
        edits: [{ relativePath: 'config.txt', target: 'TIMEOUT=5000', replacement: 'TIMEOUT=500' }],
        command: 'test "$(cut -d= -f2 config.txt)" -ge 2000',
      })
      expect(failed.passed).toBe(false)
      expect(failed.exitCode).toBe(1)

      // Primary checkout MUST remain completely untouched!
      expect(await readFile(join(repo, 'config.txt'), 'utf8')).toBe('TIMEOUT=5000\n')
    } finally {
      await rm(repo, { recursive: true, force: true })
    }
  })
})

function makeTurn(overrides: Partial<TaskTurn> & { id: string }): TaskTurn {
  return {
    assistantId: `msg-${overrides.id}`,
    agentId: 'agent-1',
    provider: 'codex',
    model: 'gpt-6-sol',
    startedAt: '2026-11-01T10:00:00.000Z',
    finishedAt: '2026-11-01T10:01:00.000Z',
    status: 'completed',
    ...overrides,
  }
}

function makeTask(
  overrides: Partial<Task> & { id: string; repositoryId: string; turns: TaskTurn[] },
): Task {
  return decode(taskSchema, {
    title: 'SECRET_PROMPT_TITLE_DO_NOT_LEAK',
    agentId: 'agent-1',
    createdAt: '2026-11-01T09:59:00.000Z',
    status: 'review',
    draft: 'SECRET_DRAFT_TEXT',
    messages: [
      {
        id: `u-${overrides.id}`,
        role: 'user',
        text: 'SECRET_USER_MESSAGE',
        createdAt: '2026-11-01T09:59:30.000Z',
      },
    ],
    files: [],
    example: false,
    ...overrides,
  })
}

const legacyScorecardResponseSchema = mutableStruct({
  scorecard: mutableArray(
    mutableStruct({
      provider: Schema.String,
      model: Schema.String,
      runs: Schema.Number,
      totalCostUsd: Schema.Number,
      avgTokens: Schema.optional(Schema.Number),
    }),
  ),
})

describe('Dynamic Model Routing Scorecard (#11)', () => {
  it('reads real usage_records + exact revision_checks, scopes by repository, and leaks no private text', async () => {
    const token = randomUUID()
    const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
    try {
      const s = runtime.services
      const address = `http://127.0.0.1:${runtime.port}`
      const client = createRuntimeClient({ address, token })

      const repoATasks: Task[] = [
        // Model A (claude / claude-sonnet-4-6): 4 verified passes in repo-a, priced
        makeTask({
          id: 'task-a1',
          repositoryId: 'repo-a',
          turns: [
            makeTurn({
              id: 't-a1-1',
              provider: 'claude',
              model: 'claude-sonnet-4-6',
              executedModel: 'claude-sonnet-4-6',
              tokens: 1200,
              estimatedCostUsd: 0.04,
              checkpoint: { before: 'base-a1', after: 'rev-a1-1', files: [], omitted: [] },
            }),
            // No-op follow-up turn on same revision with another model must NOT steal rev-a1-1 pass.
            makeTurn({
              id: 't-a1-2',
              provider: 'codex',
              model: 'gpt-6-sol',
              startedAt: '2026-11-01T10:02:00.000Z',
              finishedAt: '2026-11-01T10:03:00.000Z',
              tokens: 400,
              estimatedCostUsd: 0.01,
              checkpoint: { before: 'rev-a1-1', after: 'rev-a1-1', files: [], omitted: [] },
            }),
          ],
        }),
        makeTask({
          id: 'task-a2',
          repositoryId: 'repo-a',
          turns: [
            makeTurn({
              id: 't-a2-1',
              provider: 'claude',
              model: 'claude-sonnet-4-6',
              tokens: 1000,
              estimatedCostUsd: 0.03,
              checkpoint: { before: 'base-a2', after: 'rev-a2-1', files: [], omitted: [] },
            }),
            makeTurn({
              id: 't-a2-2',
              provider: 'claude',
              model: 'claude-sonnet-4-6',
              startedAt: '2026-11-01T10:05:00.000Z',
              finishedAt: '2026-11-01T10:06:00.000Z',
              tokens: 1400,
              estimatedCostUsd: 0.05,
              checkpoint: { before: 'rev-a2-1', after: 'rev-a2-2', files: [], omitted: [] },
            }),
          ],
        }),
        // Model B (codex / gpt-6-sol): 3 verified runs (1 passed, 2 failed) + 1 stale check (unverified)
        makeTask({
          id: 'task-a3',
          repositoryId: 'repo-a',
          turns: [
            makeTurn({
              id: 't-a3-1',
              provider: 'codex',
              model: 'gpt-6-sol',
              tokens: 2000,
              estimatedCostUsd: 0.02,
              checkpoint: { before: 'base-a3', after: 'rev-a3-1', files: [], omitted: [] },
            }),
            makeTurn({
              id: 't-a3-2',
              provider: 'codex',
              model: 'gpt-6-sol',
              startedAt: '2026-11-01T10:10:00.000Z',
              finishedAt: '2026-11-01T10:11:00.000Z',
              tokens: 2200,
              estimatedCostUsd: 0.02,
              checkpoint: { before: 'rev-a3-1', after: 'rev-a3-2', files: [], omitted: [] },
            }),
            makeTurn({
              id: 't-a3-3',
              provider: 'codex',
              model: 'gpt-6-sol',
              startedAt: '2026-11-01T10:12:00.000Z',
              finishedAt: '2026-11-01T10:13:00.000Z',
              tokens: 1800,
              estimatedCostUsd: 0.02,
              checkpoint: { before: 'rev-a3-2', after: 'rev-a3-3', files: [], omitted: [] },
            }),
            // Stale check on rev-a3-old does NOT match checkpoint.after = rev-a3-4
            makeTurn({
              id: 't-a3-4',
              provider: 'codex',
              model: 'gpt-6-sol',
              startedAt: '2026-11-01T10:14:00.000Z',
              finishedAt: '2026-11-01T10:15:00.000Z',
              tokens: 1600,
              estimatedCostUsd: 0.02,
              checkpoint: { before: 'rev-a3-3', after: 'rev-a3-4', files: [], omitted: [] },
            }),
          ],
        }),
        // Different repo (repo-b): gpt-6-sol passes 3/3, claude fails 3/3
        makeTask({
          id: 'task-b1',
          repositoryId: 'repo-b',
          turns: [
            makeTurn({
              id: 't-b1-1',
              provider: 'codex',
              model: 'gpt-6-sol',
              tokens: 900,
              estimatedCostUsd: 0.01,
              checkpoint: { before: 'b0', after: 'rev-b1', files: [], omitted: [] },
            }),
            makeTurn({
              id: 't-b1-2',
              provider: 'codex',
              model: 'gpt-6-sol',
              startedAt: '2026-11-01T11:02:00.000Z',
              finishedAt: '2026-11-01T11:03:00.000Z',
              tokens: 900,
              estimatedCostUsd: 0.01,
              checkpoint: { before: 'rev-b1', after: 'rev-b2', files: [], omitted: [] },
            }),
            makeTurn({
              id: 't-b1-3',
              provider: 'codex',
              model: 'gpt-6-sol',
              startedAt: '2026-11-01T11:04:00.000Z',
              finishedAt: '2026-11-01T11:05:00.000Z',
              tokens: 900,
              estimatedCostUsd: 0.01,
              checkpoint: { before: 'rev-b2', after: 'rev-b3', files: [], omitted: [] },
            }),
            makeTurn({
              id: 't-b1-4',
              provider: 'claude',
              model: 'claude-sonnet-4-6',
              startedAt: '2026-11-01T11:06:00.000Z',
              finishedAt: '2026-11-01T11:07:00.000Z',
              tokens: 900,
              estimatedCostUsd: 0.03,
              checkpoint: { before: 'rev-b3', after: 'rev-b4', files: [], omitted: [] },
            }),
            makeTurn({
              id: 't-b1-5',
              provider: 'claude',
              model: 'claude-sonnet-4-6',
              startedAt: '2026-11-01T11:08:00.000Z',
              finishedAt: '2026-11-01T11:09:00.000Z',
              tokens: 900,
              estimatedCostUsd: 0.03,
              checkpoint: { before: 'rev-b4', after: 'rev-b5', files: [], omitted: [] },
            }),
            makeTurn({
              id: 't-b1-6',
              provider: 'claude',
              model: 'claude-sonnet-4-6',
              startedAt: '2026-11-01T11:10:00.000Z',
              finishedAt: '2026-11-01T11:11:00.000Z',
              tokens: 900,
              estimatedCostUsd: 0.03,
              checkpoint: { before: 'rev-b5', after: 'rev-b6', files: [], omitted: [] },
            }),
          ],
        }),
      ]

      s.store.update((w) => ({
        ...w,
        tasks: repoATasks,
      }))

      // External CLI usage record must NOT leak into repo-a scope or match Dovo checks.
      s.store.usage.recordExternal([
        {
          taskId: 'task-a1',
          title: 'SECRET_CLI_TITLE',
          origin: 'cli',
          turn: makeTurn({
            id: 'ext-1',
            provider: 'codex',
            model: 'gpt-6-sol',
            tokens: 5000,
            estimatedCostUsd: 0.5,
          }),
        },
      ])

      // Record verification outcomes for repo-a:
      // rev-a1-1: failed then passed on rerun -> resolves to passed!
      s.revisionChecks.record('task-a1', {
        revision: 'rev-a1-1',
        command: 'SECRET_VERIFY_CMD_TOKEN=xyz pnpm test',
        status: 'failed',
        exitCode: 1,
        verifiedAt: '2026-11-01T10:00:30.000Z',
      })
      s.revisionChecks.record('task-a1', {
        revision: 'rev-a1-1',
        command: 'SECRET_VERIFY_CMD_TOKEN=xyz pnpm test',
        status: 'passed',
        exitCode: 0,
        verifiedAt: '2026-11-01T10:00:50.000Z',
      })
      s.revisionChecks.record('task-a2', {
        revision: 'rev-a2-1',
        command: 'pnpm test',
        status: 'passed',
        exitCode: 0,
        verifiedAt: '2026-11-01T10:00:40.000Z',
      })
      s.revisionChecks.record('task-a2', {
        revision: 'rev-a2-2',
        command: 'pnpm test',
        status: 'passed',
        exitCode: 0,
        verifiedAt: '2026-11-01T10:05:40.000Z',
      })
      // repo-a codex: 1 passed, 2 failed, plus 1 stale check on rev-a3-old (ignored for rev-a3-4)
      s.revisionChecks.record('task-a3', {
        revision: 'rev-a3-1',
        command: 'pnpm test',
        status: 'passed',
        exitCode: 0,
        verifiedAt: '2026-11-01T10:00:45.000Z',
      })
      s.revisionChecks.record('task-a3', {
        revision: 'rev-a3-2',
        command: 'pnpm test',
        status: 'failed',
        exitCode: 1,
        verifiedAt: '2026-11-01T10:10:45.000Z',
      })
      s.revisionChecks.record('task-a3', {
        revision: 'rev-a3-3',
        command: 'pnpm test',
        status: 'failed',
        exitCode: 1,
        verifiedAt: '2026-11-01T10:12:45.000Z',
      })
      s.revisionChecks.record('task-a3', {
        revision: 'rev-a3-old',
        command: 'pnpm test',
        status: 'passed',
        exitCode: 0,
        verifiedAt: '2026-11-01T10:14:30.000Z',
      })

      // Record verification outcomes for repo-b (opposite winner):
      for (const rev of ['rev-b1', 'rev-b2', 'rev-b3']) {
        s.revisionChecks.record('task-b1', {
          revision: rev,
          command: 'pnpm test',
          status: 'passed',
          exitCode: 0,
          verifiedAt: '2026-11-01T11:05:00.000Z',
        })
      }
      for (const rev of ['rev-b4', 'rev-b5', 'rev-b6']) {
        s.revisionChecks.record('task-b1', {
          revision: rev,
          command: 'pnpm test',
          status: 'failed',
          exitCode: 1,
          verifiedAt: '2026-11-01T11:12:00.000Z',
        })
      }

      const workspaceBefore = JSON.stringify(s.store.get())

      // Query repo-a via real HTTP endpoint
      const repoAResponse = await client.request(
        '/api/analytics/model-scorecard?repositoryId=repo-a',
        undefined,
        Schema.Unknown,
        { method: 'GET' },
      )
      // Legacy schema still decodes cleanly
      expect(decode(legacyScorecardResponseSchema, repoAResponse).scorecard).toHaveLength(2)

      // Zero private text in wire payload
      const rawJson = JSON.stringify(repoAResponse)
      expect(rawJson).not.toContain('SECRET_PROMPT_TITLE')
      expect(rawJson).not.toContain('SECRET_DRAFT_TEXT')
      expect(rawJson).not.toContain('SECRET_USER_MESSAGE')
      expect(rawJson).not.toContain('SECRET_CLI_TITLE')
      expect(rawJson).not.toContain('SECRET_VERIFY_CMD_TOKEN')

      const repoARows = (repoAResponse as { scorecard: ModelScorecardRow[] }).scorecard
      expect(repoARows[0]).toMatchObject({
        provider: 'claude',
        model: 'claude-sonnet-4-6',
        scope: 'project',
        runs: 3,
        verifiedRuns: 3,
        verifiedPassedRuns: 3,
        verifiedFailedRuns: 0,
        unverifiedRuns: 0,
        verifiedPassRate: 1,
        pricedRuns: 3,
        unpricedRuns: 0,
        totalCostUsd: 0.12,
        avgCostUsd: 0.04,
        costCoverage: 'complete',
        routing: {
          status: 'recommended',
          reason: 'higher_verified_pass_rate',
          minVerifiedRuns: MODEL_SCORECARD_MIN_VERIFIED_RUNS,
          comparableModels: 2,
          comparedAgainst: {
            provider: 'codex',
            model: 'gpt-6-sol',
            verifiedRuns: 3,
          },
        },
      })
      // Codex in repo-a: 5 runs total (t-a1-2 no-op + t-a3-1..4), only 3 verified (1 pass, 2 fail), 2 unverified (no-op + stale)
      expect(repoARows[1]).toMatchObject({
        provider: 'codex',
        model: 'gpt-6-sol',
        scope: 'project',
        runs: 5,
        verifiedRuns: 3,
        verifiedPassedRuns: 1,
        verifiedFailedRuns: 2,
        unverifiedRuns: 2,
        routing: {
          status: 'runner_up',
          reason: 'higher_verified_pass_rate',
        },
      })

      // Query repo-b: opposite winner!
      const repoBRows = buildModelScorecard(s, 'repo-b')
      expect(repoBRows[0]).toMatchObject({
        provider: 'codex',
        model: 'gpt-6-sol',
        scope: 'project',
        verifiedRuns: 3,
        verifiedPassedRuns: 3,
        routing: {
          status: 'recommended',
          reason: 'higher_verified_pass_rate',
        },
      })

      // Calling scorecard never mutates user workspace or model choices
      expect(JSON.stringify(s.store.get())).toBe(workspaceBefore)
    } finally {
      await runtime.close()
    }
  })

  it('never treats missing cost as zero and never claims unverified completed runs as verified passes', async () => {
    const token = randomUUID()
    const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
    try {
      const s = runtime.services
      // Task 1: Model A has 3 verified passes with MISSING cost; Model B has 3 verified passes with $0.12/run
      s.store.update((w) => ({
        ...w,
        tasks: [
          makeTask({
            id: 'task-cost',
            repositoryId: 'repo-cost',
            turns: [
              // Model A: custom unpriced model (no estimatedCostUsd, no tokenUsage)
              makeTurn({
                id: 'a1',
                provider: 'acp',
                model: 'custom-unpriced',
                tokens: 1000,
                checkpoint: { before: 'c0', after: 'ra1', files: [], omitted: [] },
              }),
              makeTurn({
                id: 'a2',
                provider: 'acp',
                model: 'custom-unpriced',
                startedAt: '2026-11-01T10:02:00.000Z',
                finishedAt: '2026-11-01T10:03:00.000Z',
                tokens: 1000,
                checkpoint: { before: 'ra1', after: 'ra2', files: [], omitted: [] },
              }),
              makeTurn({
                id: 'a3',
                provider: 'acp',
                model: 'custom-unpriced',
                startedAt: '2026-11-01T10:04:00.000Z',
                finishedAt: '2026-11-01T10:05:00.000Z',
                tokens: 1000,
                checkpoint: { before: 'ra2', after: 'ra3', files: [], omitted: [] },
              }),
              // Model B: fully priced model
              makeTurn({
                id: 'b1',
                provider: 'claude',
                model: 'claude-sonnet-4-6',
                startedAt: '2026-11-01T10:06:00.000Z',
                finishedAt: '2026-11-01T10:07:00.000Z',
                tokens: 1000,
                estimatedCostUsd: 0.12,
                checkpoint: { before: 'ra3', after: 'rb1', files: [], omitted: [] },
              }),
              makeTurn({
                id: 'b2',
                provider: 'claude',
                model: 'claude-sonnet-4-6',
                startedAt: '2026-11-01T10:08:00.000Z',
                finishedAt: '2026-11-01T10:09:00.000Z',
                tokens: 1000,
                estimatedCostUsd: 0.12,
                checkpoint: { before: 'rb1', after: 'rb2', files: [], omitted: [] },
              }),
              makeTurn({
                id: 'b3',
                provider: 'claude',
                model: 'claude-sonnet-4-6',
                startedAt: '2026-11-01T10:10:00.000Z',
                finishedAt: '2026-11-01T10:11:00.000Z',
                tokens: 1000,
                estimatedCostUsd: 0.12,
                checkpoint: { before: 'rb2', after: 'rb3', files: [], omitted: [] },
              }),
              // Model C: 5 completed turns, ZERO recorded checks (must stay unverified!)
              ...Array.from({ length: 5 }, (_, idx) =>
                makeTurn({
                  id: `u${idx}`,
                  provider: 'codex',
                  model: 'gpt-6-unverified',
                  startedAt: `2026-11-01T10:2${idx}:00.000Z`,
                  finishedAt: `2026-11-01T10:2${idx}:30.000Z`,
                  tokens: 500,
                  estimatedCostUsd: 0.005,
                }),
              ),
            ],
          }),
        ],
      }))

      for (const rev of ['ra1', 'ra2', 'ra3', 'rb1', 'rb2', 'rb3']) {
        s.revisionChecks.record('task-cost', {
          revision: rev,
          command: 'pnpm test',
          status: 'passed',
          exitCode: 0,
          verifiedAt: '2026-11-01T10:12:00.000Z',
        })
      }

      const rows = buildModelScorecard(s, 'repo-cost')
      const unpriced = rows.find((r) => r.model === 'custom-unpriced')
      const priced = rows.find((r) => r.model === 'claude-sonnet-4-6')
      const unverified = rows.find((r) => r.model === 'gpt-6-unverified')

      // Missing cost is NOT treated as $0 — must tie with similar_pass_rate_cost_incomplete!
      expect(unpriced).toMatchObject({
        verifiedRuns: 3,
        verifiedPassRate: 1,
        pricedRuns: 0,
        unpricedRuns: 3,
        costCoverage: 'missing',
        routing: {
          status: 'tied',
          reason: 'similar_pass_rate_cost_incomplete',
        },
      })
      expect(unpriced?.avgCostUsd).toBeUndefined()

      expect(priced).toMatchObject({
        verifiedRuns: 3,
        verifiedPassRate: 1,
        pricedRuns: 3,
        unpricedRuns: 0,
        avgCostUsd: 0.12,
        costCoverage: 'complete',
        routing: {
          status: 'tied',
          reason: 'similar_pass_rate_cost_incomplete',
        },
      })

      // Completed runs with no recorded checks are NEVER claimed as verified passes!
      expect(unverified).toMatchObject({
        runs: 5,
        completedRuns: 5,
        verifiedRuns: 0,
        unverifiedRuns: 5,
        routing: {
          status: 'insufficient_sample',
          reason: 'below_minimum_sample',
        },
      })
      expect(unverified?.verifiedPassRate).toBeUndefined()
    } finally {
      await runtime.close()
    }
  })

  it('keeps time-only evidence and undone checkpoints out of verified results', async () => {
    const token = randomUUID()
    const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
    try {
      const s = runtime.services
      s.store.update((w) => ({
        ...w,
        tasks: [
          makeTask({
            id: 'task-window',
            repositoryId: 'repo-w',
            turns: [
              // No checkpoint, check recorded strictly inside turn window (mixed ISO precision)
              makeTurn({
                id: 'w1',
                provider: 'codex',
                model: 'gpt-6-sol',
                startedAt: '2026-11-02T10:00:00Z',
                finishedAt: '2026-11-02T10:01:00Z',
              }),
              // Checkpoint undone -> must NOT count as verified pass
              makeTurn({
                id: 'w2',
                provider: 'codex',
                model: 'gpt-6-sol',
                startedAt: '2026-11-02T10:05:00Z',
                finishedAt: '2026-11-02T10:06:00Z',
                checkpoint: {
                  before: 'b1',
                  after: 'rev-undone',
                  files: [],
                  omitted: [],
                  undone: { at: '2026-11-02T10:07:00.000Z', backup: 'backup-tree' },
                },
              }),
            ],
          }),
        ],
      }))

      s.revisionChecks.record('task-window', {
        revision: 'rev-w1',
        command: 'pnpm test',
        status: 'passed',
        exitCode: 0,
        verifiedAt: '2026-11-02T10:00:30.500Z',
      })
      s.revisionChecks.record('task-window', {
        revision: 'rev-undone',
        command: 'pnpm test',
        status: 'passed',
        exitCode: 0,
        verifiedAt: '2026-11-02T10:05:30.000Z',
      })

      const rows = buildModelScorecard(s, 'repo-w')
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        runs: 2,
        verifiedRuns: 0,
        verifiedPassedRuns: 0,
        unverifiedRuns: 2,
        routing: {
          status: 'insufficient_sample',
          reason: 'below_minimum_sample',
        },
      })
    } finally {
      await runtime.close()
    }
  })

  it('enforces minimum sample, single-model guard, explicit $0 cost vs partial cost, reliability floor, and mixed-model exclusion', () => {
    // 1. Explicit $0.00 complete cost beats $0.10 at identical verified pass rate
    const explicitFree = evaluateModelRoutingRecommendations([
      {
        provider: 'local',
        model: 'local-coder',
        runs: 4,
        totalCostUsd: 0,
        avgTokens: 1500,
        verifiedRuns: 4,
        verifiedPassedRuns: 4,
        verifiedFailedRuns: 0,
        unverifiedRuns: 0,
        verifiedPassRate: 1,
        pricedRuns: 4,
        unpricedRuns: 0,
        avgCostUsd: 0,
        costCoverage: 'complete',
      },
      {
        provider: 'claude',
        model: 'claude-opus-4-6',
        runs: 4,
        totalCostUsd: 0.4,
        avgTokens: 1500,
        verifiedRuns: 4,
        verifiedPassedRuns: 4,
        verifiedFailedRuns: 0,
        unverifiedRuns: 0,
        verifiedPassRate: 1,
        pricedRuns: 4,
        unpricedRuns: 0,
        avgCostUsd: 0.1,
        costCoverage: 'complete',
      },
    ])
    expect(explicitFree[0]).toMatchObject({
      provider: 'local',
      model: 'local-coder',
      routing: { status: 'recommended', reason: 'lower_known_cost_at_similar_pass_rate' },
    })

    // 2. Partial cost coverage does NOT claim lower cost
    const partialCost = evaluateModelRoutingRecommendations([
      {
        provider: 'codex',
        model: 'gpt-6-luna',
        runs: 4,
        totalCostUsd: 0.02,
        avgTokens: 1000,
        verifiedRuns: 4,
        verifiedPassedRuns: 4,
        verifiedFailedRuns: 0,
        unverifiedRuns: 0,
        verifiedPassRate: 1,
        pricedRuns: 2,
        unpricedRuns: 2,
        avgCostUsd: 0.01,
        costCoverage: 'partial',
      },
      {
        provider: 'claude',
        model: 'claude-sonnet-4-6',
        runs: 4,
        totalCostUsd: 0.4,
        avgTokens: 1000,
        verifiedRuns: 4,
        verifiedPassedRuns: 4,
        verifiedFailedRuns: 0,
        unverifiedRuns: 0,
        verifiedPassRate: 1,
        pricedRuns: 4,
        unpricedRuns: 0,
        avgCostUsd: 0.1,
        costCoverage: 'complete',
      },
    ])
    expect(partialCost.every((row) => row.routing?.status === 'tied')).toBe(true)
    expect(partialCost[0]?.routing?.reason).toBe('similar_pass_rate_cost_incomplete')

    // 3. Single comparable model never claims a recommendation
    const singleComparable = evaluateModelRoutingRecommendations([
      {
        provider: 'claude',
        model: 'claude-sonnet-4-6',
        runs: 5,
        totalCostUsd: 0.2,
        avgTokens: 1000,
        verifiedRuns: 5,
        verifiedPassedRuns: 5,
        verifiedFailedRuns: 0,
        unverifiedRuns: 0,
        verifiedPassRate: 1,
        pricedRuns: 5,
        unpricedRuns: 0,
        avgCostUsd: 0.04,
        costCoverage: 'complete',
      },
      {
        provider: 'codex',
        model: 'gpt-6-sol',
        runs: 2,
        totalCostUsd: 0.02,
        avgTokens: 1000,
        verifiedRuns: 2,
        verifiedPassedRuns: 2,
        verifiedFailedRuns: 0,
        unverifiedRuns: 0,
        verifiedPassRate: 1,
        pricedRuns: 2,
        unpricedRuns: 0,
        avgCostUsd: 0.01,
        costCoverage: 'complete',
      },
    ])
    expect(singleComparable[0]?.routing).toMatchObject({
      status: 'single_model',
      reason: 'need_two_comparable_models',
      comparableModels: 1,
    })
    expect(singleComparable[1]?.routing).toMatchObject({
      status: 'insufficient_sample',
      reason: 'below_minimum_sample',
    })

    // 4. All comparable models below 50% reliability floor -> no recommendation
    const lowReliability = evaluateModelRoutingRecommendations([
      {
        provider: 'claude',
        model: 'claude-sonnet-4-6',
        runs: 4,
        totalCostUsd: 0.16,
        avgTokens: 1000,
        verifiedRuns: 4,
        verifiedPassedRuns: 1,
        verifiedFailedRuns: 3,
        unverifiedRuns: 0,
        verifiedPassRate: 0.25,
        pricedRuns: 4,
        unpricedRuns: 0,
        avgCostUsd: 0.04,
        costCoverage: 'complete',
      },
      {
        provider: 'codex',
        model: 'gpt-6-sol',
        runs: 4,
        totalCostUsd: 0.08,
        avgTokens: 1000,
        verifiedRuns: 4,
        verifiedPassedRuns: 0,
        verifiedFailedRuns: 4,
        unverifiedRuns: 0,
        verifiedPassRate: 0,
        pricedRuns: 4,
        unpricedRuns: 0,
        avgCostUsd: 0.02,
        costCoverage: 'complete',
      },
    ])
    expect(lowReliability.every((row) => row.routing?.status === 'low_pass_rate')).toBe(true)

    // 5. Mixed-model bucket is excluded from routing recommendations
    const withMixed = evaluateModelRoutingRecommendations([
      {
        provider: 'claude',
        model: 'Multiple models',
        runs: 10,
        totalCostUsd: 0.1,
        avgTokens: 1000,
        verifiedRuns: 10,
        verifiedPassedRuns: 10,
        verifiedFailedRuns: 0,
        unverifiedRuns: 0,
        verifiedPassRate: 1,
        pricedRuns: 10,
        unpricedRuns: 0,
        avgCostUsd: 0.01,
        costCoverage: 'complete',
        mixedModels: true,
      },
    ])
    expect(withMixed[0]?.routing).toMatchObject({
      status: 'excluded_mixed',
      reason: 'mixed_models',
    })
  })
})
