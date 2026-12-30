import { describe, expect, it } from 'vite-plus/test'
import type { TacticCapsule, TaskReviewReport } from '@dovo/protocol'
import {
  extractFailedCheckQuery,
  formatPastFixPrompt,
  matchPastFixTactics,
  summarizeReviewReadiness,
} from './review-readiness'

type ReviewItem = TaskReviewReport['reviews'][number]

const baseReport = (overrides: Partial<TaskReviewReport> = {}): TaskReviewReport => ({
  reviews: [],
  commands: [],
  current: true,
  evidenceLimited: false,
  approved: false,
  ...overrides,
})

const baseReview = (overrides: Partial<ReviewItem> = {}): ReviewItem => ({
  id: 'rev-1',
  taskId: 'task-1',
  reviewer: 'Claude',
  model: 'opus',
  createdAt: '2026-12-29T10:00:00Z',
  status: 'completed',
  scope: 'working',
  baseline: 'abc',
  head: 'head-1',
  directory: '/repo',
  files: [],
  findings: [],
  summary: 'Reviewed changes.',
  notVerified: [],
  ...overrides,
})

describe('summarizeReviewReadiness', () => {
  it('prioritizes failing checks over open findings and proof status', () => {
    const result = summarizeReviewReadiness({
      report: baseReport({
        commands: [
          {
            id: 'cmd-1',
            command: 'pnpm test',
            status: 'failed',
            source: 'author',
            time: '2026-12-29T10:00:00Z',
            output: 'TypeError: Cannot read properties of undefined',
          },
          {
            id: 'cmd-2',
            command: 'pnpm typecheck',
            status: 'passed',
            source: 'author',
            time: '2026-12-29T10:01:00Z',
            output: '',
          },
        ],
        summary: {
          recordedFailuresCount: 1,
          activeRulesCount: 0,
          proofStatus: 'verified',
        },
      }),
      fileCount: 3,
      reviewsSupported: true,
      proofSupported: true,
    })
    expect(result.tone).toBe('danger')
    expect(result.headline).toBe('1 check failed')
    expect(result.nextAction).toBe('inspect-failed-checks')
    expect(result.failedCommands).toHaveLength(1)
    expect(result.passedCount).toBe(1)
  })

  it('ignores an earlier failed run once the same command later passed', () => {
    const result = summarizeReviewReadiness({
      report: baseReport({
        commands: [
          {
            id: 'cmd-1',
            command: 'pnpm test',
            status: 'failed',
            source: 'author',
            time: '2026-12-29T10:00:00Z',
            output: 'boom',
          },
          {
            id: 'cmd-2',
            command: 'pnpm test',
            status: 'passed',
            source: 'author',
            time: '2026-12-29T10:05:00Z',
            output: 'ok',
          },
        ],
      }),
      fileCount: 2,
      reviewsSupported: true,
      proofSupported: true,
    })
    expect(result.failedCommands).toHaveLength(0)
    expect(result.passedCount).toBe(1)
    expect(result.tone).toBe('neutral')
    expect(result.nextAction).toBe('run-review')
  })

  it('flags stale review when files moved after completion', () => {
    const result = summarizeReviewReadiness({
      report: baseReport({
        current: false,
        reviews: [baseReview()],
      }),
      fileCount: 2,
      reviewsSupported: true,
      proofSupported: true,
    })
    expect(result.tone).toBe('warning')
    expect(result.headline).toBe('Changes moved since last review')
    expect(result.nextAction).toBe('run-review')
  })

  it('suggests signing proof when approved with no signed proof yet', () => {
    const result = summarizeReviewReadiness({
      report: baseReport({
        current: true,
        approved: true,
        summary: {
          recordedFailuresCount: 0,
          activeRulesCount: 0,
          proofStatus: 'not_run',
        },
        reviews: [
          baseReview({
            approval: {
              approvedAt: '2026-12-29T10:05:00Z',
              baseline: 'abc',
              head: 'head-1',
            },
          }),
        ],
      }),
      fileCount: 2,
      reviewsSupported: true,
      proofSupported: true,
    })
    expect(result.tone).toBe('ready')
    expect(result.headline).toBe('Approved for current changes')
    expect(result.nextAction).toBe('sign-proof')
  })

  it('asks for re-review on addressed findings unless already approved', () => {
    const addressedFinding = {
      id: 'f-1',
      path: 'src/save.ts',
      line: 12,
      severity: 'high' as const,
      title: 'Missing await',
      trigger: 'Close before save',
      impact: 'Data loss',
      suggestion: 'Await persistence',
      status: 'addressed' as const,
    }
    const unapproved = summarizeReviewReadiness({
      report: baseReport({
        current: true,
        approved: false,
        reviews: [baseReview({ findings: [addressedFinding] })],
      }),
      fileCount: 1,
      reviewsSupported: true,
      proofSupported: false,
    })
    expect(unapproved.tone).toBe('warning')
    expect(unapproved.headline).toBe('1 fix needs re-review')
    expect(unapproved.nextAction).toBe('run-review')

    const approved = summarizeReviewReadiness({
      report: baseReport({
        current: true,
        approved: true,
        reviews: [
          baseReview({
            findings: [addressedFinding],
            approval: {
              approvedAt: '2026-12-29T10:05:00Z',
              baseline: 'abc',
              head: 'head-1',
            },
          }),
        ],
      }),
      fileCount: 1,
      reviewsSupported: true,
      proofSupported: false,
    })
    expect(approved.tone).toBe('ready')
    expect(approved.headline).toBe('Approved for current changes')
    expect(approved.nextAction).toBe('none')
  })
})

describe('failed check recall helpers', () => {
  it('strips ANSI codes and prefers the first real error line', () => {
    const query = extractFailedCheckQuery({
      command: 'pnpm --filter @dovo/runtime exec vp test src/scm/proof-ledger.test.ts',
      output:
        '\u001b[31mFAIL\u001b[0m src/scm/proof-ledger.test.ts\nnpm ERR! code 1\nAssertionError: expected proofStatus to be failed',
    })
    expect(query).toContain('FAIL src/scm/proof-ledger.test.ts')
    expect(query).not.toContain('\u001b')
  })

  it('matches only verified tactic capsules overlapping the error signature', () => {
    const capsules: TacticCapsule[] = [
      {
        id: 'cap-1',
        contentHash: 'sha256-abcdef0123456789',
        language: 'typescript',
        errorClass: 'TS2339',
        preconditionKind: 'type_mismatch',
        astPattern: 'return { valid: true, failed: $FAILED }',
        astRewrite: 'return { valid: true as const, failed: $FAILED }',
        typedHoles: [{ name: '$FAILED', kind: 'expr' }],
        byteSize: 220,
        verifiedRedOnBase: true,
        verifiedGreenCount: 3,
        privateSuitePassed: true,
        createdAt: '2026-12-29T00:00:00Z',
      },
      {
        id: 'cap-2',
        contentHash: 'sha256-fedcba9876543210',
        language: 'typescript',
        errorClass: 'TS2339',
        preconditionKind: 'type_mismatch',
        astPattern: 'return { valid: true }',
        astRewrite: 'return { valid: true as const }',
        typedHoles: [],
        byteSize: 180,
        verifiedRedOnBase: false,
        verifiedGreenCount: 0,
        privateSuitePassed: false,
        createdAt: '2026-12-29T00:00:00Z',
      },
    ]
    const matched = matchPastFixTactics(capsules, 'TS2339 property failed proofStatus')
    expect(matched.map((item) => item.id)).toEqual(['cap-1'])
    const prompt = formatPastFixPrompt(
      { command: 'pnpm typecheck' },
      { kind: 'tactic', capsule: matched[0]! },
    )
    expect(prompt).toContain('pnpm typecheck')
    expect(prompt).toContain('TS2339')
    expect(prompt).toContain('as const')
  })
})
