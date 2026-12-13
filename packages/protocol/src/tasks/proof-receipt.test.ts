import { describe, expect, it } from 'vite-plus/test'
import {
  buildProofOfDoneReceipt,
  formatProofSummary,
  resolveRevisionChecks,
  type RevisionCheckRecord,
} from './proof-receipt.js'

const bashTool = (id: string, command: string, status = 'completed') => ({
  id,
  turnId: 'turn-1',
  kind: 'tool',
  scope: 'task',
  time: '2026-12-05T19:00:01.000Z',
  summary: 'Bash',
  payload: JSON.stringify({ tool: 'Bash', input: { command }, output: 'ok' }),
  status,
})

describe('buildProofOfDoneReceipt', () => {
  it('marks a turn verified from trusted checks and PR status without counting untrusted tools as trusted', () => {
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
      [bashTool('t-1', 'pnpm test', 'completed')],
      [
        {
          id: 'rc-1',
          revision: 'bbb1234567890',
          command: 'pnpm test',
          status: 'passed',
          exitCode: 0,
          verifiedAt: '2026-12-05T19:00:02.000Z',
        },
      ],
    )
    expect(receipt.status).toBe('verified')
    expect(receipt.verificationState).toBe('passed')
    expect(receipt.revision).toBe('bbb1234567890')
    expect(receipt.verifiedRevision).toBe('bbb1234567890')
    expect(receipt.filesChanged).toBe(2)
    expect(receipt.checksPassed).toBe(1)
    expect(receipt.checksFailed).toBe(0)
    expect(receipt.pullNumber).toBe(88)
    expect(receipt.checks.filter((c) => c.trusted)).toHaveLength(1)
    expect(receipt.checks.find((c) => c.id === 't-1')).toMatchObject({
      source: 'tool',
      trusted: false,
    })
    expect(receipt.checks.find((c) => c.id === 't-1')?.revision).toBeUndefined()
  })

  it('keeps tool-only turns unverified when no trusted revision checks or passing PR checks exist', () => {
    const receipt = buildProofOfDoneReceipt(
      {},
      {
        id: 'turn-1',
        status: 'completed',
        checkpoint: { before: 'aaa', after: 'bbb1234', files: [], omitted: [] },
      },
      [bashTool('t-1', 'pnpm test', 'completed')],
    )
    expect(receipt.verificationState).toBe('missing')
    expect(receipt.status).toBe('unverified')
    expect(receipt.checksPassed).toBe(0)
    expect(receipt.checksFailed).toBe(0)
    expect(receipt.checks).toHaveLength(1)
    expect(receipt.checks[0]).toMatchObject({
      source: 'tool',
      trusted: false,
      status: 'passed',
    })
    expect(receipt.checks[0]?.revision).toBeUndefined()
  })

  it('marks a turn failed when a command or PR check failed, even if older checks are stale', () => {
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
      {
        id: 'turn-2',
        status: 'completed',
        checkpoint: { before: 'aaa', after: 'bbb2222', files: [], omitted: [] },
      },
      [],
      [
        {
          revision: 'aaa1111',
          command: 'pnpm test',
          status: 'passed',
          verifiedAt: '2026-12-05T18:50:00.000Z',
        },
      ],
    )
    expect(receipt.verificationState).toBe('failed')
    expect(receipt.status).toBe('failed')
    expect(receipt.failedChecks).toEqual(['check'])
  })

  it('lets trusted passing checks at checkpoint.after supersede earlier failed turn tools', () => {
    const receipt = buildProofOfDoneReceipt(
      {},
      {
        id: 'turn-1',
        status: 'completed',
        checkpoint: { before: 'aaa', after: 'bbb2222', files: [], omitted: [] },
      },
      [bashTool('t-fail', 'pnpm test', 'failed')],
      [
        {
          revision: 'bbb2222',
          command: 'pnpm test',
          status: 'passed',
          exitCode: 0,
          verifiedAt: '2026-12-05T19:05:00.000Z',
        },
      ],
    )
    expect(receipt.verificationState).toBe('passed')
    expect(receipt.status).toBe('verified')
    expect(receipt.checksPassed).toBe(1)
    expect(receipt.checksFailed).toBe(0)
  })

  it('does not bind recorded checks when the turn has no checkpoint revision', () => {
    const receipt = buildProofOfDoneReceipt(
      {},
      { id: 'turn-1', status: 'completed' },
      [],
      [
        {
          revision: 'bbb2222',
          command: 'pnpm test',
          status: 'passed',
          verifiedAt: '2026-12-05T19:05:00.000Z',
        },
      ],
    )
    expect(receipt.verificationState).toBe('missing')
    expect(receipt.status).toBe('unverified')
    expect(receipt.checksPassed).toBe(0)
    expect(receipt.verifiedRevision).toBeUndefined()
  })

  it('applies explicit rerun policies (latest vs strict) and avoids inflating counts', () => {
    const turn = {
      id: 'turn-1',
      status: 'completed' as const,
      checkpoint: { before: 'aaa', after: 'rev-2', files: [], omitted: [] },
    }
    const reruns: RevisionCheckRecord[] = [
      {
        id: 'c1',
        revision: 'rev-2',
        command: 'pnpm test',
        status: 'failed',
        exitCode: 1,
        verifiedAt: '2026-12-05T19:00:00.000Z',
      },
      {
        id: 'c2',
        revision: 'rev-2',
        command: 'pnpm   test',
        status: 'passed',
        exitCode: 0,
        verifiedAt: '2026-12-05T19:01:00.000Z',
      },
      {
        id: 'c3',
        revision: 'rev-2',
        command: 'pnpm test',
        status: 'passed',
        exitCode: 0,
        verifiedAt: '2026-12-05T19:02:00.000Z',
      },
    ]

    const latest = buildProofOfDoneReceipt({}, turn, [], reruns)
    expect(latest.verificationState).toBe('passed')
    expect(latest.status).toBe('verified')
    expect(latest.checksPassed).toBe(1)
    expect(latest.checksFailed).toBe(0)

    const strict = buildProofOfDoneReceipt({}, turn, [], reruns, { rerunPolicy: 'strict' })
    expect(strict.verificationState).toBe('failed')
    expect(strict.status).toBe('failed')
    expect(strict.checksPassed).toBe(0)
    expect(strict.checksFailed).toBe(1)
  })

  it('picks newest verifiedRevision when stale and keeps all trusted checks past 6', () => {
    const turn = {
      id: 'turn-1',
      status: 'completed' as const,
      checkpoint: { before: 'rev-2', after: 'rev-3', files: [], omitted: [] },
    }
    const stale = buildProofOfDoneReceipt(
      {},
      turn,
      [],
      [
        {
          revision: 'rev-1',
          command: 'pnpm test',
          status: 'passed',
          verifiedAt: '2026-12-05T18:00:00.000Z',
        },
        {
          revision: 'rev-2',
          command: 'pnpm test',
          status: 'passed',
          verifiedAt: '2026-12-05T19:00:00.000Z',
        },
      ],
    )
    expect(stale.verificationState).toBe('stale')
    expect(stale.verifiedRevision).toBe('rev-2')

    const manyChecks: RevisionCheckRecord[] = Array.from({ length: 8 }, (_, idx) => ({
      id: `rc-${idx}`,
      revision: 'rev-3',
      command: `pnpm check-${idx}`,
      status: 'passed',
      verifiedAt: `2026-12-05T19:0${idx}:00.000Z`,
    }))
    const full = buildProofOfDoneReceipt(
      {},
      turn,
      Array.from({ length: 8 }, (_, idx) => bashTool(`t-${idx}`, `ls ${idx}`)),
      manyChecks,
    )
    expect(full.checksPassed).toBe(8)
    expect(full.checks.filter((c) => c.trusted)).toHaveLength(8)
  })

  it('fails safe on equal-timestamp ties in stateless resolveRevisionChecks and formats missing state honestly', () => {
    const tied = resolveRevisionChecks([
      {
        revision: 'rev-1',
        command: 'pnpm test',
        status: 'passed',
        verifiedAt: '2026-12-05T19:00:00.000Z',
      },
      {
        revision: 'rev-1',
        command: 'pnpm test',
        status: 'failed',
        verifiedAt: '2026-12-05T19:00:00.000Z',
      },
    ])
    expect(tied).toHaveLength(1)
    expect(tied[0]?.status).toBe('failed')

    expect(
      formatProofSummary({
        verificationState: 'missing',
        checksPassed: 2,
        checksFailed: 0,
        visualCaptures: 1,
        revision: 'abc1234567',
      }),
    ).toBe('Unverified · 1 capture · abc1234')
  })
})

it('keeps green pull checks separate from the local checkpoint', () => {
  const receipt = buildProofOfDoneReceipt(
    {
      pullStatus: {
        state: 'open',
        url: 'https://example.test/1',
        number: 1,
        checks: 'passed',
        checkedAt: '2026-01-01T00:00:00Z',
      },
    },
    {
      id: 'one',
      status: 'completed',
      checkpoint: { before: 'base', after: 'edited', files: [], omitted: [] },
    },
    [],
  )
  expect(receipt.status).toBe('unverified')
  expect(receipt.pullChecks).toBe('passed')
})
