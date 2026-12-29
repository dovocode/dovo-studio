import { createUsageSummary } from '@dovo/studio-core'
import { acpHarnessChoiceId } from '@dovo/protocol'
import { expect, it } from 'vite-plus/test'
import { providerDisabled, startableProviders, usageRowProvider } from './usage-providers'

const choice = (id: string, available: boolean) => ({ id, available })

it('counts a provider when its built-in, saved or registry agent can start', () => {
  const startable = startableProviders(
    [
      choice('harness:codex', true),
      choice('harness:claude', false),
      choice('agent:team:reviewer', true),
      choice(acpHarnessChoiceId('gemini'), true),
    ],
    [{ id: 'team:reviewer', provider: 'opencode' }],
  )
  expect([...startable].sort()).toEqual(['acp', 'codex', 'opencode'])
})

it('tags a provider only when no computer can start it', () => {
  const codexOnly = new Set(['codex'])
  const both = new Set(['codex', 'claude'])
  expect(providerDisabled('claude', [codexOnly])).toBe(true)
  expect(providerDisabled('codex', [codexOnly])).toBe(false)
  expect(providerDisabled('claude', [codexOnly, both])).toBe(false)
})

it('leaves the tag off while a computer has not answered', () => {
  expect(providerDisabled('claude', [new Set(['codex']), undefined])).toBe(false)
  expect(providerDisabled('claude', [])).toBe(false)
})

it('finds the provider of real account and model rows, and keeps their history', () => {
  const startedAt = '2026-12-01T10:00:00.000Z'
  const turn = {
    id: 'turn',
    agentId: 'agent',
    provider: 'claude' as const,
    model: 'claude-opus',
    status: 'completed' as const,
    startedAt,
    finishedAt: startedAt,
    tokens: 100,
    estimatedCostUsd: 2,
  }
  const summary = createUsageSummary()(
    [
      {
        id: 'mac',
        computer: 'Mac',
        tasks: [],
        records: [
          { taskId: 'a', title: 'A', turn: { ...turn, usageAccount: { id: 'x', label: 'Me' } } },
          { taskId: 'b', title: 'B', turn: { ...turn, id: 'other' } },
        ] as never,
      },
    ],
    Date.parse(startedAt) - 1,
    Date.parse(startedAt) + 1,
  )
  expect(summary.accounts.map((row) => usageRowProvider('accounts', row.key))).toEqual([
    'claude',
    'claude',
  ])
  expect(summary.models.map((row) => usageRowProvider('models', row.key))).toEqual(['claude'])
  expect(summary.total.estimatedCostUsd).toBe(4)
})
