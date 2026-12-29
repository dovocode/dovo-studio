import {
  modelDiscoveryInput,
  type Agent,
  type PlanLimit,
  type TaskTurnSummary,
} from '@dovo/protocol'

export type AccountTurn = { agent: Agent; turn: TaskTurnSummary }

const loginKey = (agent: Agent) => JSON.stringify(modelDiscoveryInput(agent))
const time = (value: string | undefined) => Date.parse(value ?? '') || 0

/** The account that this configuration signed in with most recently, when a provider named it. */
function signedInAccount(
  agent: Agent,
  turns: readonly AccountTurn[],
  limits: readonly PlanLimit[],
  since: number,
) {
  const login = loginKey(agent)
  return [
    ...turns
      .filter((entry) => loginKey(entry.agent) === login)
      .map(({ turn }) => ({ account: turn.usageAccount?.id, at: time(turn.startedAt) })),
    ...limits
      .filter((limit) => limit.provider === agent.provider && limit.agentId === agent.id)
      .map((limit) => ({ account: limit.account?.id, at: time(limit.updatedAt) })),
  ]
    .filter((seen) => !!seen.account && seen.at >= since)
    .sort((a, b) => b.at - a.at)[0]?.account
}

/**
 * When a refused account works again, or undefined when nothing shows that it is limited now.
 * Only a refused turn starts a hold. A later completed turn on the same model, or a later reading
 * with quota left in every window, ends it before the reported reset.
 */
export function accountLimitedUntil(input: {
  agent: Agent
  turns: readonly AccountTurn[]
  limits: readonly PlanLimit[]
  /** Turns from before the last account switch say nothing about the account in use now. */
  switchedAt?: string
  now: number
}): string | undefined {
  const { agent, limits, now } = input
  const since = time(input.switchedAt)
  const turns = input.turns.filter(({ turn }) => time(turn.finishedAt) >= since)
  const account = signedInAccount(agent, turns, limits, since)
  const login = loginKey(agent)
  const sameAccount = turns.filter(
    (entry) =>
      entry.turn.provider === agent.provider &&
      (account && entry.turn.usageAccount
        ? entry.turn.usageAccount.id === account
        : loginKey(entry.agent) === login),
  )
  const refusal = sameAccount
    .map(({ turn }) => turn)
    .filter((turn) => turn.status === 'failed' && time(turn.quotaRetryAt) > now)
    .sort((a, b) => time(b.finishedAt) - time(a.finishedAt))[0]
  if (!refusal) return undefined
  const refusedAt = time(refusal.finishedAt)
  const workedSince = sameAccount.some(
    ({ turn }) =>
      turn.status === 'completed' &&
      (turn.requestedModel ?? turn.model) === agent.model &&
      time(turn.startedAt) >= refusedAt,
  )
  const readings = limits.filter(
    (limit) => !!account && limit.provider === agent.provider && limit.account?.id === account,
  )
  const quotaLeft =
    readings.length > 0 &&
    readings.every((limit) => time(limit.updatedAt) > refusedAt && limit.usedPercent < 100)
  return workedSince || quotaLeft ? undefined : refusal.quotaRetryAt
}
