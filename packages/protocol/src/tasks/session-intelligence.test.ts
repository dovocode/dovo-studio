import { describe, expect, it } from 'vite-plus/test'
import { analyzeBlastRadius, detectFileCollisions } from '../scm/collision-and-blast-radius.js'
import {
  analyzeThreadContext,
  buildDailyDigest,
  buildLinkedPrPlan,
  buildSessionBriefMarkdown,
  countRunningSubagents,
  extractPullRequestUrls,
  formatTerminalErrorForAgent,
  normalizeRelativeFileLink,
  trimComposerMessage,
} from './session-intelligence.js'

describe('collision radar, blast radius, digest, session brief, linked PR plan, context & terminal fix', () => {
  it('detects active file collisions across parallel threads on the same repo', () => {
    const collisions = detectFileCollisions('t1', [
      {
        id: 't1',
        repositoryId: 'r1',
        title: 'Refactor routes',
        status: 'running',
        files: [{ path: 'src/routes.ts', before: '', after: 'a', viewed: false }],
      },
      {
        id: 't2',
        repositoryId: 'r1',
        title: 'Fix auth redirect',
        status: 'review',
        files: [{ path: 'src/routes.ts', before: '', after: 'b', viewed: false }],
      },
      {
        id: 't3',
        repositoryId: 'r2',
        title: 'Other repo',
        status: 'running',
        files: [{ path: 'src/routes.ts', before: '', after: 'c', viewed: false }],
      },
    ])
    expect(collisions).toEqual([
      {
        path: 'src/routes.ts',
        otherTaskId: 't2',
        otherTitle: 'Fix auth redirect',
        otherStatus: 'review',
      },
    ])
  })

  it('classifies sensitive paths and broad diffs in blast radius analysis', () => {
    expect(analyzeBlastRadius(['src/ui/button.tsx']).risk).toBe('low')
    const high = analyzeBlastRadius(['src/auth/jwt.ts', '.github/workflows/ci.yml'])
    expect(high.risk).toBe('high')
    expect(high.findings.map((f) => f.category)).toEqual(['auth', 'ci_cd'])
  })

  it('aggregates 24h daily digest and builds redacted session brief & linked PR plan', () => {
    const now = Date.parse('2026-12-06T10:00:00Z')
    const digest = buildDailyDigest(
      [
        {
          id: 't1',
          title: 'Ops Bot',
          status: 'review',
          createdAt: '2026-12-06T08:00:00Z',
          updatedAt: '2026-12-06T09:00:00Z',
          files: [{ path: 'a.ts', before: '', after: 'x', viewed: false }],
          turns: [
            {
              id: 'u1',
              assistantId: 'm1',
              agentId: 'codex',
              provider: 'codex',
              model: 'gpt-5',
              status: 'completed',
              startedAt: '2026-12-06T08:59:00Z',
              estimatedCostUsd: 0.42,
              finishedAt: '2026-12-06T09:00:00Z',
            },
          ],
          bot: {
            role: 'Ops',
            responsibilities: '',
            state: 'active',
            revision: 'rev',
            createdAt: '2026-12-05T00:00:00Z',
            updatedAt: '2026-12-06T09:00:00Z',
            wakeups: [
              {
                id: '00000000-0000-4000-8000-000000000001',
                label: 'Morning check',
                prompt: 'Check CI',
                kind: 'recurring',
                wakeAt: '2026-12-06T09:00:00Z',
                enabled: true,
                source: 'human',
                lastError: 'timeout',
                createdAt: '2026-12-05T00:00:00Z',
                updatedAt: '2026-12-06T09:00:00Z',
              },
            ],
          },
        },
      ],
      now,
      24,
    )
    expect(digest.activeThreads).toBe(1)
    expect(digest.completedTurns).toBe(1)
    expect(digest.estimatedCostUsd).toBe(0.42)
    expect(digest.failingWakeups).toHaveLength(1)

    const brief = buildSessionBriefMarkdown({
      title: 'Fix auth',
      status: 'review',
      files: [{ path: 'src/auth.ts', before: '', after: 'x', viewed: false }],
      turns: [
        {
          id: 'u1',
          assistantId: 'm1',
          agentId: 'codex',
          provider: 'codex',
          model: 'gpt-5',
          status: 'completed',
          startedAt: '2026-12-06T09:00:00Z',
        },
      ],
      messages: [
        { id: 'm1', role: 'user', text: 'Fix login bug', createdAt: '2026-12-06T09:00:00Z' },
        {
          id: 'm2',
          role: 'assistant',
          text: 'Keep HTTP LAN support',
          bookmarked: true,
          createdAt: '2026-12-06T09:01:00Z',
        },
      ],
    })
    expect(brief).toContain('## Fix auth')
    expect(brief).toContain('### Key decisions (pinned)')

    const plan = buildLinkedPrPlan({ repositoryId: 'api', name: 'backend-api', branch: 'feat/x' }, [
      { repositoryId: 'app', name: 'mobile-app', branch: 'feat/x' },
    ])
    expect(plan.entries).toHaveLength(2)
    expect(plan.markdown).toContain('1. [ ] Merge **backend-api**')

    const ctx = analyzeThreadContext([
      { role: 'user', text: 'Decision: use WAL mode', bookmarked: true },
      { role: 'assistant', text: 'Acknowledged' },
    ])
    expect(ctx.bookmarkedCount).toBe(1)
    expect(ctx.pinnedSummary).toContain('Decision: use WAL mode')

    const formatted = formatTerminalErrorForAgent('\u001b[31mError: failed\u001b[0m', 'pnpm test')
    expect(formatted).toContain('pnpm test')
    expect(formatted).not.toContain('\u001b[31m')

    expect(trimComposerMessage('\n\n  def foo():\n    return 1\n  ')).toBe(
      '  def foo():\n    return 1',
    )
    expect(trimComposerMessage('   \n  ')).toBe('')
    expect(normalizeRelativeFileLink('../shared/utils.ts', 'packages/app/src/index.ts')).toBe(
      'packages/app/shared/utils.ts',
    )
    expect(
      extractPullRequestUrls(
        "gh pr create --body <<'EOF'\nFix\nEOF\nhttps://github.com/dovocode/dovo-studio/pull/42\n",
      ),
    ).toEqual(['https://github.com/dovocode/dovo-studio/pull/42'])
    expect(
      countRunningSubagents('parent-1', [
        {
          status: 'running',
          delegation: { parentTaskId: 'parent-1', parentRunId: 'r1', key: 'k1' },
        },
        {
          status: 'review',
          delegation: { parentTaskId: 'parent-1', parentRunId: 'r2', key: 'k2' },
        },
      ]),
    ).toBe(1)
  })
})
