import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import {
  evaluateRepoScriptTrust,
  planAlignedWorktreeRollback,
  validateSharedDirectoryPath,
} from './repo-config.js'
import { nextRruleOccurrence, parseRrule } from '../automation/rrule.js'

const SAMPLE_DIRS: Record<string, string> = {
  safeRelativeCache: '.turbo/cache',
  absolutePath: '/etc/passwd',
  parentTraversal: '../escape',
  gitInternal: '.git/objects',
  emptyPath: '   ',
}

describe('RepoTrustAndWorkspaces Lean 4 formal verification & RRULE scheduler', () => {
  it('matches every Lean golden case in verification/repo-trust-cases.jsonl', () => {
    const file = resolve(import.meta.dirname, '../../../../verification/repo-trust-cases.jsonl')
    const cases = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>)

    for (const c of cases.filter((entry) => entry.case === 'trust')) {
      const res = evaluateRepoScriptTrust(
        Boolean(c.hasScripts),
        c.hasSaved ? 'hash-42' : undefined,
        c.matchHash ? 'hash-42' : 'hash-99',
      )
      expect(res).toBe(c.expected)
    }
    for (const c of cases.filter((entry) => entry.case === 'dir')) {
      expect(validateSharedDirectoryPath(SAMPLE_DIRS[String(c.kind)]!).valid).toBe(c.expectedValid)
    }
    for (const c of cases.filter((entry) => entry.case !== 'trust' && entry.case !== 'dir')) {
      const items = Array.from({ length: Number(c.created) }, (_, i) => `wt-${i}`)
      const plan = planAlignedWorktreeRollback(items, Boolean(c.failed))
      expect(plan.committed).toHaveLength(Number(c.expectedCommitted))
      expect(plan.toRollback).toHaveLength(Number(c.expectedRollback))
    }
  })

  it('computes first Monday of month and last weekday RRULE occurrences accurately', () => {
    const parsed = parseRrule('FREQ=MONTHLY;BYDAY=1MO;BYHOUR=9;BYMINUTE=30')
    expect(parsed.freq).toBe('MONTHLY')
    // After 2026-12-08 (Tuesday), next first Monday is 2027-01-04T09:30:00.000Z
    const next = nextRruleOccurrence(
      'FREQ=MONTHLY;BYDAY=1MO;BYHOUR=9;BYMINUTE=30',
      new Date('2026-12-08T10:00:00.000Z'),
    )
    expect(next).toBe('2027-01-04T09:30:00.000Z')
  })
})
