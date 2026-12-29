import { expect, it } from 'vite-plus/test'
import type { Agent, PlanLimit, TaskTurnSummary } from '@dovo/protocol'
import { accountLimitedUntil, type AccountTurn } from './account-limit.js'

const at = (hour: number) => `2026-12-28T${String(hour).padStart(2, '0')}:00:00.000Z`
const reset = at(15)
const agent = (id: string, extra: Partial<Agent> = {}) =>
  ({ id, provider: 'claude', model: 'opus', ...extra }) as Agent
const turn = (hour: number, extra: Partial<TaskTurnSummary> = {}): AccountTurn => ({
  agent: agent('main'),
  turn: {
    id: `turn-${hour}`,
    assistantId: `reply-${hour}`,
    agentId: 'main',
    provider: 'claude',
    model: 'opus',
    startedAt: at(hour),
    finishedAt: at(hour),
    status: 'completed',
    usageAccount: { id: 'work', label: 'Work' },
    ...extra,
  },
})
const refused = (hour: number, extra: Partial<TaskTurnSummary> = {}) =>
  turn(hour, { status: 'failed', quotaRetryAt: reset, ...extra })
const reading = (hour: number, usedPercent: number, window = 'Session'): PlanLimit => ({
  provider: 'claude',
  agentId: 'main',
  account: { id: 'work', label: 'Work' },
  window,
  usedPercent,
  updatedAt: at(hour),
})
const limitedUntil = (
  turns: AccountTurn[],
  extra: Partial<Parameters<typeof accountLimitedUntil>[0]> = {},
) =>
  accountLimitedUntil({
    agent: agent('main'),
    turns,
    limits: [],
    now: Date.parse(at(12)),
    ...extra,
  })

it('holds an account from its refused turn until the reported reset', () => {
  expect(limitedUntil([refused(10)])).toBe(reset)
  expect(limitedUntil([refused(10)], { now: Date.parse(reset) })).toBeUndefined()
  expect(limitedUntil([turn(10, { status: 'failed' })])).toBeUndefined()
})

it('holds every configuration of the refused account and leaves other accounts alone', () => {
  const other = (account: string): AccountTurn => ({
    ...turn(9, { agentId: 'other', usageAccount: { id: account, label: account } }),
    agent: agent('other', { env: { PROFILE: 'other' } }),
  })
  const from = { agent: agent('other', { env: { PROFILE: 'other' } }) }
  expect(limitedUntil([refused(10), other('work')], from)).toBe(reset)
  expect(limitedUntil([refused(10), other('personal')], from)).toBeUndefined()
  // Without a reported account, only the same configuration counts.
  expect(limitedUntil([refused(10, { usageAccount: undefined })], from)).toBeUndefined()
  expect(limitedUntil([refused(10, { usageAccount: undefined })])).toBe(reset)
})

it('releases the hold when the account or its quota changed', () => {
  expect(limitedUntil([refused(10)], { switchedAt: at(11) })).toBeUndefined()
  expect(
    limitedUntil([refused(10), turn(11, { usageAccount: { id: 'personal', label: 'Personal' } })]),
  ).toBeUndefined()
  expect(limitedUntil([refused(10), turn(11)])).toBeUndefined()
  // Another model can still have quota while this one waits.
  expect(limitedUntil([refused(10), turn(11, { model: 'sonnet' })])).toBe(reset)
  expect(limitedUntil([refused(10)], { limits: [reading(11, 4)] })).toBeUndefined()
  expect(
    limitedUntil([refused(10)], { limits: [reading(11, 4), reading(11, 100, 'Weekly')] }),
  ).toBe(reset)
  expect(limitedUntil([refused(10)], { limits: [reading(9, 99)] })).toBe(reset)
})
