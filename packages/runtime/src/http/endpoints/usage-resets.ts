import type Database from 'better-sqlite3'
import { decode, mutableStruct, resetCreditPreview, resolveTaskAgent } from '@dovo/protocol'
import { Schema, Effect } from 'effect'
import type { IncomingMessage } from 'node:http'
import { readResetCredits, consumeResetCredit } from '../../agents/tasks/reset-credits.js'
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError } from '../../errors.js'
import { body } from '../support/body.js'
import { serviceResult } from '../support/effect.js'
const attempts = new WeakMap<
  object,
  Map<string, { key: string; result?: Promise<string>; settled: boolean }>
>()
const storedAttemptSchema = mutableStruct({
  key: Schema.String,
  settled: Schema.Boolean,
  outcome: Schema.optional(Schema.String),
})
function accountAttempts(db: Database.Database, accountId: string) {
  let cache = attempts.get(db)
  if (!cache) {
    cache = new Map()
    attempts.set(db, cache)
  }
  if (!cache.has(accountId)) {
    const row = db
      .prepare('SELECT value FROM documents WHERE id = ?')
      .get(`usage-reset:${accountId}`)
    if (row) {
      const record = decode(mutableStruct({ value: Schema.String }), row)
      const stored = decode(storedAttemptSchema, JSON.parse(record.value))
      cache.set(accountId, {
        key: stored.key,
        settled: stored.settled,
        ...(stored.outcome ? { result: Promise.resolve(stored.outcome) } : {}),
      })
    }
  }
  return cache
}
function saveAttempt(db: Database.Database, accountId: string, key: string, outcome?: string) {
  db.prepare('INSERT OR REPLACE INTO documents VALUES (?, ?)').run(
    `usage-reset:${accountId}`,
    JSON.stringify({ key, settled: outcome !== undefined, ...(outcome ? { outcome } : {}) }),
  )
}
const text = Schema.String.pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.check(Schema.isMaxLength(200)),
)
export const usageResets = (request: IncomingMessage, path: string) =>
  Effect.gen(function* () {
    const s = yield* RuntimeServices
    const input = decode(
      mutableStruct({
        taskId: Schema.optional(text),
        agentId: Schema.optional(text),
        accountId: text,
        creditId: Schema.optional(text),
        confirmation: Schema.optional(Schema.String.pipe(Schema.check(Schema.isMaxLength(16000)))),
        idempotencyKey: Schema.optional(
          Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/))),
        ),
      }),
      yield* serviceResult(body(request)),
    )
    const workspace = s.store.get()
    const task = input.taskId ? s.store.task(input.taskId) : undefined
    const agent = task
      ? resolveTaskAgent(task, workspace.agents)
      : workspace.agents.find((agent) => agent.id === input.agentId)
    const account = task
      ? [...(task.turns ?? [])].reverse().find((turn) => turn.usageAccount?.id === input.accountId)
          ?.usageAccount
      : workspace.planLimits?.find(
          (limit) => limit.agentId === input.agentId && limit.account?.id === input.accountId,
        )?.account
    if (!agent || !account)
      throw new HttpError(400, 'No verified provider account. Refresh account limits first.')
    const generation = s.agents.secretGeneration
    const resolved = yield* serviceResult(
      s.agents.secretReferences.resolve(s.agents.configure(agent)),
    )
    if (s.agents.secretGeneration !== generation)
      throw new HttpError(409, 'Secret references changed. Refresh account limits again.')
    if (path === '/api/usage/resets/read') {
      const read = yield* serviceResult(readResetCredits(resolved, account))
      if (s.agents.secretGeneration !== generation)
        throw new HttpError(409, 'Secret references changed. Refresh account limits again.')
      if (read.limits.length)
        s.store.update((workspace) => ({
          ...workspace,
          planLimits: [
            ...(workspace.planLimits ?? []).filter(
              (previous) =>
                !(previous.provider === agent.provider && previous.account?.id === account.id),
            ),
            ...read.limits.map((limit) => ({
              ...limit,
              account,
              agentId: agent.id,
              ...(task ? { sourceTaskId: task.id } : {}),
            })),
          ],
        }))
      const pending = accountAttempts(s.db, account.id).get(account.id)
      return {
        ...read.credits,
        preview: resetCreditPreview(agent.provider, account.id, read.credits, read.limits),
        ...(pending && !pending.settled ? { pendingAttemptId: pending.key } : {}),
      }
    }
    if (!input.idempotencyKey) throw new HttpError(400, 'A reset attempt ID is required.')
    const key = input.idempotencyKey
    const byAccount = accountAttempts(s.db, account.id)
    const prior = byAccount.get(account.id)
    if (prior && !prior.settled && prior.key !== key)
      throw new HttpError(
        409,
        'A reset attempt is already recorded for this account. Refresh before starting another.',
      )
    if (prior?.key === key && prior.settled && prior.result) {
      return { outcome: yield* serviceResult(prior.result) }
    }
    saveAttempt(s.db, account.id, key)
    const result =
      (prior?.key === key ? prior.result : undefined) ??
      (input.confirmation === undefined
        ? consumeResetCredit(resolved, account, input.creditId, key)
        : consumeResetCredit(resolved, account, input.creditId, key, input.confirmation))
    byAccount.set(account.id, { key, result, settled: false })
    const cache = byAccount
    const outcome = yield* serviceResult(result).pipe(
      Effect.tapError(() =>
        Effect.sync(() => {
          // Reissue the same logical attempt after a transport failure.
          cache.set(account.id, { key, settled: false })
        }),
      ),
      Effect.tap((outcome) =>
        Effect.sync(() => {
          saveAttempt(s.db, account.id, key, outcome)
          cache.set(account.id, { key, result, settled: true })
        }),
      ),
    )
    return { outcome }
  })
