import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { RevisionCheckRecord, TaskTurn, recentTools } from '@dovo/protocol'
import { buildProofReceiptCardModel, ProofReceiptCard } from './proof-receipt-card'

vi.mock('@dovo/studio-core/interface-language', () => ({
  useInterfaceText: () => (text: string) => text,
}))

type ToolEntry = ReturnType<typeof recentTools>[number]

const baseTurn: TaskTurn = {
  id: 'turn-1',
  assistantId: 'msg-1',
  agentId: 'codex',
  provider: 'codex',
  model: 'gpt-5',
  status: 'completed',
  startedAt: '2026-12-06T10:00:00.000Z',
  finishedAt: '2026-12-06T10:01:00.000Z',
  checkpoint: {
    before: 'aaa1111',
    after: 'bbb2222',
    files: [{ path: 'src/app.ts', before: '', after: 'ok', viewed: false }],
    omitted: [],
  },
}

const commandTool = (id: string, command: string, status = 'completed'): ToolEntry => ({
  id,
  turnId: 'turn-1',
  kind: 'tool',
  scope: 'task',
  time: '2026-12-06T10:00:30.000Z',
  summary: 'Bash',
  payload: JSON.stringify({ tool: 'Bash', input: { command }, output: 'ok' }),
  status,
})

describe('ProofReceiptCard trusted evidence and revision handling', () => {
  it('never fabricates revision-bound verification or backed claims from untrusted tool logs', () => {
    const tools = [commandTool('t-1', 'pnpm test', 'completed')]
    const model = buildProofReceiptCardModel({
      turn: baseTurn,
      tools,
      assistantText: 'Unit tests pass.',
    })

    expect(model).not.toBeNull()
    expect(model?.effectiveState).toBe('missing')
    expect(model?.checksPassed).toBe(0)
    expect(model?.claimsAudit?.claims[0]?.verdict).toBe('unbacked')

    const html = renderToStaticMarkup(
      createElement(ProofReceiptCard, {
        turn: baseTurn,
        tools,
        assistantText: 'Unit tests pass.',
        defaultExpanded: true,
      }),
    )
    expect(html).toContain('No recorded checks')
    expect(html).not.toContain('Checks passed')
    expect(html).not.toContain('>Verified<')
    expect(html).toContain('unverified')
    expect(html).toContain('?')
  })

  it('backs the claim and renders Checks passed when trusted recorded checks match turn revision', () => {
    const recordedChecks: RevisionCheckRecord[] = [
      {
        id: 'rc-1',
        revision: 'bbb2222',
        command: 'pnpm test',
        status: 'passed',
        exitCode: 0,
        verifiedAt: '2026-12-06T10:00:45.000Z',
      },
    ]

    const model = buildProofReceiptCardModel({
      turn: baseTurn,
      tools: [],
      assistantText: 'Unit tests pass.',
      recordedChecks,
    })
    expect(model?.effectiveState).toBe('passed')
    expect(model?.checksPassed).toBe(1)
    expect(model?.claimsAudit?.claims[0]?.verdict).toBe('backed')

    const html = renderToStaticMarkup(
      createElement(ProofReceiptCard, {
        turn: baseTurn,
        tools: [],
        assistantText: 'Unit tests pass.',
        recordedChecks,
        defaultExpanded: true,
      }),
    )
    expect(html).toContain('Checks passed')
    expect(html).not.toContain('>Verified<')
    expect(html).toContain('bbb2222')
    expect(html).toContain('✓')
  })

  it('renders stale proof and revision mismatch instead of returning null when checks are from an older revision', () => {
    const recordedChecks: RevisionCheckRecord[] = [
      {
        id: 'rc-old',
        revision: 'aaa1111',
        command: 'pnpm test',
        status: 'passed',
        verifiedAt: '2026-12-06T09:55:00.000Z',
      },
    ]

    const model = buildProofReceiptCardModel({
      turn: baseTurn,
      tools: [],
      assistantText: 'Unit tests pass.',
      recordedChecks,
    })
    expect(model?.effectiveState).toBe('stale')
    expect(model?.claimsAudit?.claims[0]?.verdict).toBe('stale')

    const html = renderToStaticMarkup(
      createElement(ProofReceiptCard, {
        turn: baseTurn,
        tools: [],
        assistantText: 'Unit tests pass.',
        recordedChecks,
        defaultExpanded: true,
      }),
    )
    expect(html).toContain('Stale proof')
    expect(html).toContain('Last verified at aaa1111, current revision is bbb2222')
    expect(html).toContain('↻')
  })

  it('renders failed PR status even when there are zero local checks or captures', () => {
    const html = renderToStaticMarkup(
      createElement(ProofReceiptCard, {
        turn: baseTurn,
        tools: [],
        pullStatus: {
          number: 42,
          url: 'https://github.com/dovocode/dovo-studio/pull/42',
          state: 'open',
          checks: 'failed',
          failedChecks: ['ci/typecheck'],
          checkedAt: '2026-12-06T10:01:00.000Z',
        },
        defaultExpanded: true,
      }),
    )
    expect(html).toContain('Checks failed')
    expect(html).toContain('ci/typecheck')
  })

  it('applies task proofSummary only when revision matches and never upgrades from unpinned proofSummaryStatus', () => {
    const matchingSummary = buildProofReceiptCardModel({
      turn: baseTurn,
      tools: [],
      proofSummary: {
        status: 'passed',
        checksPassed: 2,
        checksFailed: 0,
        visualCaptures: 0,
        revision: 'bbb2222',
        label: '✓ 2 checks · bbb2222',
      },
    })
    expect(matchingSummary?.effectiveState).toBe('passed')
    expect(matchingSummary?.checksPassed).toBe(2)

    const mismatchedSummary = buildProofReceiptCardModel({
      turn: baseTurn,
      tools: [commandTool('t-1', 'pnpm test', 'completed')],
      proofSummary: {
        status: 'passed',
        checksPassed: 2,
        checksFailed: 0,
        visualCaptures: 0,
        revision: 'ccc3333',
        label: '✓ 2 checks · ccc3333',
      },
    })
    expect(mismatchedSummary?.effectiveState).toBe('missing')
    expect(mismatchedSummary?.checksPassed).toBe(0)

    const unpinnedPassed = buildProofReceiptCardModel({
      turn: baseTurn,
      tools: [commandTool('t-1', 'pnpm test', 'completed')],
      proofSummaryStatus: 'passed',
    })
    expect(unpinnedPassed?.effectiveState).toBe('missing')

    const unpinnedStale = buildProofReceiptCardModel({
      turn: baseTurn,
      tools: [],
      proofSummaryStatus: 'stale',
    })
    expect(unpinnedStale?.effectiveState).toBe('stale')
  })

  it('forwards explicit rerunPolicy to receipt and claim verification', () => {
    const reruns: RevisionCheckRecord[] = [
      {
        id: 'rc-1',
        revision: 'bbb2222',
        command: 'pnpm test',
        status: 'failed',
        exitCode: 1,
        verifiedAt: '2026-12-06T10:00:10.000Z',
      },
      {
        id: 'rc-2',
        revision: 'bbb2222',
        command: 'pnpm test',
        status: 'passed',
        exitCode: 0,
        verifiedAt: '2026-12-06T10:00:40.000Z',
      },
    ]

    const latest = buildProofReceiptCardModel({
      turn: baseTurn,
      tools: [],
      assistantText: 'Unit tests pass.',
      recordedChecks: reruns,
      rerunPolicy: 'latest',
    })
    expect(latest?.effectiveState).toBe('passed')
    expect(latest?.claimsAudit?.claims[0]?.verdict).toBe('backed')

    const strict = buildProofReceiptCardModel({
      turn: baseTurn,
      tools: [],
      assistantText: 'Unit tests pass.',
      recordedChecks: reruns,
      rerunPolicy: 'strict',
    })
    expect(strict?.effectiveState).toBe('failed')
    expect(strict?.claimsAudit?.claims[0]?.verdict).toBe('contradicted')
  })
})
