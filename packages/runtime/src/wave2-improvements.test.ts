import { describe, expect, it } from 'vite-plus/test'
import { tmpdir } from 'node:os'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { previewHookMatcher, taskFamilyBudgetUsage, type ManagedSkill } from '@dovo/protocol'
import { runAutomationPrecheck } from './jobs/precheck-runner.js'
import { projectStepResultsForReplay } from './jobs/replay.js'
import { ThreadWaitBarrierStore } from './agents/tasks/thread-barriers.js'
import { SharedSkillBundles } from './agents/configuration/shared-skill-bundles.js'

describe('Wave 2 runtime & protocol improvements (#51-#65)', () => {
  it('#53 distinguishes broken shell prechecks (127/syntax) from clean unchanged exits (1)', async () => {
    const unchanged = await runAutomationPrecheck({
      command: 'exit 1',
      cwd: tmpdir(),
    })
    expect(unchanged.broken).toBe(false)
    expect(unchanged.shouldRunModel).toBe(false)

    const missingBin = await runAutomationPrecheck({
      command: 'nonexistent_dovo_binary_xyz_999',
      cwd: tmpdir(),
      invertExitCode: true,
    })
    expect(missingBin.broken).toBe(true)
    expect(missingBin.shouldRunModel).toBe(false)
    expect(missingBin.errorReason).toContain('127')
  })

  it('#54 projects >16 KB step results cleanly for replay and applies caller overrides', () => {
    const huge = 'x'.repeat(25_000)
    const { stepResults, projected } = projectStepResultsForReplay(
      [['step-1', { runId: 12345, summary: huge }]],
      { 'step-2': { overridden: true } },
    )
    expect(projected).toBe(true)
    expect(stepResults.length).toBeLessThanOrEqual(16_384)
    const parsed = JSON.parse(stepResults) as Record<string, Record<string, unknown>>
    expect(parsed['step-1']?.runId).toBe(12345)
    expect(parsed['step-2']?.overridden).toBe(true)
  })

  it('#56 aggregates parent and delegated subagent token & time usage against shared parent budget', () => {
    const usage = taskFamilyBudgetUsage(
      {
        budget: { tokens: 1000, minutes: 10 },
        turns: [
          {
            id: 't1',
            assistantId: 'a1',
            agentId: 'agent-1',
            provider: 'codex',
            model: 'gpt-5',
            status: 'completed',
            startedAt: '2026-12-20T10:00:00Z',
            finishedAt: '2026-12-20T10:03:00Z',
            tokens: 600,
          },
        ],
      },
      [
        {
          turns: [
            {
              id: 'c1',
              assistantId: 'a2',
              agentId: 'agent-1',
              provider: 'codex',
              model: 'gpt-5',
              status: 'completed',
              startedAt: '2026-12-20T10:03:00Z',
              finishedAt: '2026-12-20T10:07:00Z',
              tokens: 450,
            },
          ],
        },
      ],
    )
    expect(usage.tokens).toBe(1050)
    expect(usage.tokenExceeded).toBe(true)
    expect(usage.minutes).toBe(7)
    expect(usage.timeExceeded).toBe(false)
  })

  it('#58 recovers interrupted wait-barrier dispatches stuck in dispatching state on startup', async () => {
    const db = new Database(':memory:')
    const store = new ThreadWaitBarrierStore(db)
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO thread_wait_barriers
       (id, status, mode, targets_json, action_json, created_at, updated_at)
       VALUES (?, 'dispatching', 'all', ?, ?, ?, ?)`,
    ).run(
      'barrier-crash-1',
      JSON.stringify([{ taskId: 't1', desiredStates: ['done'], satisfied: true }]),
      JSON.stringify({ kind: 'send', taskId: 'dest-1', prompt: 'Resume after crash' }),
      now,
      now,
    )

    const dispatched: Array<{ taskId: string; messageId: string; prompt: string }> = []
    store.attachHooks({
      lookupTask: () => ({ taskId: 't1', status: 'done' }),
      resolveTaskTitle: () => 'T1',
      sendPromptToTask: async (taskId, messageId, prompt) => {
        dispatched.push({ taskId, messageId, prompt })
        return { taskId, messageId }
      },
      createThreadAndSend: async () => ({ taskId: 'x', messageId: 'y' }),
    })

    await new Promise((r) => setTimeout(r, 20))
    expect(dispatched).toEqual([
      { taskId: 'dest-1', messageId: 'barrier:barrier-crash-1', prompt: 'Resume after crash' },
    ])
    expect(store.get('barrier-crash-1')?.status).toBe('triggered')
    store.dispose()
    db.close()
  })

  it('#63 preflights shared skills on execution computer without mutating disk', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dovo-skill-preflight-'))
    try {
      const bundles = new SharedSkillBundles(root)
      const skills: ManagedSkill[] = [
        { name: 'inline', enabled: true, description: 'Inline', content: 'Hello' },
        {
          name: 'remote',
          enabled: true,
          description: 'Remote',
          content: 'Remote',
          sourceUrl: 'https://skills.sh/owner/repo/remote',
          sourceRevision: 'a'.repeat(40),
        },
        {
          name: 'missing',
          enabled: true,
          description: 'Missing',
          content: 'Missing',
          sourcePath: join(root, 'does-not-exist.md'),
        },
      ]
      const result = await bundles.preflight(skills)
      expect(result.ready).toBe(false)
      expect(result.items.map((item) => [item.name, item.status])).toEqual([
        ['inline', 'local'],
        ['remote', 'needs-download'],
        ['missing', 'missing-path'],
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('#64 previews lifecycle hook matchers and flags invalid regexes', () => {
    expect(previewHookMatcher('*').matchesAll).toBe(true)
    expect(previewHookMatcher('^(bash|command)$').matches).toEqual(['command', 'bash'])
    expect(previewHookMatcher('[invalid').valid).toBe(false)
  })
})
