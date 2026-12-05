import { describe, expect, it } from 'vite-plus/test'
import { buildContinuationRecord, formatContinuationPrompt } from './continuation-record.js'

describe('continuation-record', () => {
  it('captures objective, checkout revision, checklist, and PR state for portable handoff', () => {
    const record = buildContinuationRecord({
      id: 'task-1',
      title: 'Fix login timeout',
      checkoutBranch: 'dovo/fix-login',
      messages: [
        { id: 'm-1', role: 'user', text: 'Investigate and fix login timeout on slow 5G.' },
      ],
      turns: [
        {
          id: 'turn-1',
          status: 'failed',
          error: 'Quota exhausted',
          checkpoint: {
            before: '111',
            after: 'abcdef1234567890',
            files: ['src/auth.ts'],
            omitted: [],
          },
        } as never,
      ],
      nativeTodos: [
        { id: '1', text: 'Reproduce timeout', status: 'completed' },
        { id: '2', text: 'Add retry backoff test', status: 'in-progress' },
      ],
      pullStatus: {
        number: 102,
        url: 'https://github.com/dovocode/dovo-studio/pull/102',
        state: 'open',
        checks: 'failed',
        checkedAt: '2026-12-05T19:00:00.000Z',
      },
      files: [{ path: 'src/auth.ts', status: 'modified' } as never],
    })

    expect(record.revision).toBe('abcdef1234567890')
    expect(record.openChecklist).toEqual(['Add retry backoff test'])
    const prompt = formatContinuationPrompt(record)
    expect(prompt).toContain('dovo/fix-login @ abcdef123456')
    expect(prompt).toContain('Pull request: #102 (open, checks: failed)')
    expect(prompt).toContain('Last turn: failed (Quota exhausted)')
    expect(prompt).toContain('- [ ] Add retry backoff test')
  })
})
