import { describe, expect, it } from 'vite-plus/test'
import type { RuntimeSnapshot, TaskReviewReport } from '@dovo/protocol'
import { checksBadge, findingsCount, reviewFeatures } from './review-tabs-model'

type Command = TaskReviewReport['commands'][number]
const report = (changes: Partial<TaskReviewReport> = {}): TaskReviewReport => ({
  reviews: [],
  commands: [],
  current: true,
  evidenceLimited: false,
  approved: false,
  ...changes,
})
const summary = (changes: Partial<NonNullable<TaskReviewReport['summary']>> = {}) => ({
  recordedFailuresCount: 0,
  activeRulesCount: 0,
  proofStatus: 'not_run' as const,
  ...changes,
})
const run = (command: string, status: Command['status'], minute: number): Command => ({
  id: `${command}-${minute}`,
  command,
  status,
  output: '',
  source: 'author',
  time: `2026-12-29T10:${String(minute).padStart(2, '0')}:00.000Z`,
})

describe('review tabs', () => {
  it('shows only the tabs that this computer can fill', () => {
    const tabs = (flags: object) => reviewFeatures(flags as RuntimeSnapshot).tabs
    expect(tabs({})).toEqual(['diff'])
    expect(tabs({ codeReviewsEnabled: true })).toEqual(['diff', 'findings', 'verification'])
    expect(tabs({ frontierWorkflowsSupported: true })).toEqual(['diff', 'findings'])
    expect(tabs({ signedProofLedgerSupported: true })).toEqual(['diff', 'verification'])
  })

  it('counts open findings and recorded failures, but no closed finding', () => {
    const reviews = [
      { findings: [{ status: 'open' }, { status: 'addressed' }, { status: 'dismissed' }] },
      { findings: [{ status: 'open' }] },
    ] as TaskReviewReport['reviews']
    expect(findingsCount(null)).toBe(0)
    expect(findingsCount(report({ reviews }))).toBe(2)
    expect(findingsCount(report({ reviews, summary: summary({ recordedFailuresCount: 3 }) }))).toBe(
      5,
    )
  })
})

describe('checks badge', () => {
  it('stays away while nothing ran and no rule is active', () => {
    expect(checksBadge(null)).toBeUndefined()
    expect(checksBadge(report({ summary: summary() }))).toBeUndefined()
  })

  it('reports a failure until the same command passes again', () => {
    const failed = [run('pnpm test', 'failed', 1), run('pnpm lint', 'passed', 2)]
    const verified = summary({ proofStatus: 'verified' })
    expect(checksBadge(report({ commands: failed, summary: verified }))).toEqual({
      kind: 'failed',
      count: 1,
    })
    expect(checksBadge(report({ commands: [...failed, run('pnpm test', 'passed', 3)] }))).toEqual({
      kind: 'count',
      count: 2,
    })
  })

  it('shows the proof before the number of commands or rules', () => {
    const commands = [run('pnpm test', 'passed', 1)]
    expect(checksBadge(report({ commands, summary: summary({ proofStatus: 'stale' }) }))).toEqual({
      kind: 'proof',
      status: 'stale',
    })
    expect(checksBadge(report({ summary: summary({ activeRulesCount: 2 }) }))).toEqual({
      kind: 'count',
      count: 2,
    })
  })
})
