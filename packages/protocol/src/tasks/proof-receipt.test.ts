import { describe, expect, it } from 'vite-plus/test'
import { buildProofOfDoneReceipt } from './proof-receipt.js'

describe('buildProofOfDoneReceipt', () => {
  it('marks a turn verified when checks pass and captures visual/PR evidence', () => {
    const receipt = buildProofOfDoneReceipt(
      {
        pullStatus: {
          number: 88,
          url: 'https://github.com/dovocode/dovo-studio/pull/88',
          state: 'open',
          checks: 'passed',
          checkedAt: '2026-12-05T19:00:00.000Z',
        },
      },
      {
        id: 'turn-1',
        status: 'completed',
        checkpoint: {
          before: 'aaa',
          after: 'bbb1234567890',
          files: [
            { path: 'src/app.ts', before: '', after: 'ok', viewed: false },
            { path: 'src/app.test.ts', before: '', after: 'ok', viewed: false },
          ],
          omitted: [],
        },
      },
      [
        {
          id: 't-1',
          turnId: 'turn-1',
          kind: 'tool',
          scope: 'task',
          time: '2026-12-05T19:00:01.000Z',
          summary: 'Bash',
          payload: JSON.stringify({ tool: 'Bash', input: { command: 'pnpm test' }, output: 'ok' }),
          status: 'completed',
        },
      ],
    )
    expect(receipt.status).toBe('verified')
    expect(receipt.revision).toBe('bbb1234567890')
    expect(receipt.filesChanged).toBe(2)
    expect(receipt.checksPassed).toBe(1)
    expect(receipt.checksFailed).toBe(0)
    expect(receipt.pullNumber).toBe(88)
  })

  it('marks a turn failed when a command or PR check failed', () => {
    const receipt = buildProofOfDoneReceipt(
      {
        pullStatus: {
          number: 89,
          url: 'https://github.com/dovocode/dovo-studio/pull/89',
          state: 'open',
          checks: 'failed',
          failedChecks: ['check'],
          checkedAt: '2026-12-05T19:00:00.000Z',
        },
      },
      { id: 'turn-2', status: 'completed' },
      [],
    )
    expect(receipt.status).toBe('failed')
    expect(receipt.failedChecks).toEqual(['check'])
  })
})
