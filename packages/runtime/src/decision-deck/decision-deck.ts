import { randomUUID } from 'node:crypto'
import { studioPeers } from '../studio/peers.js'
import { Schema } from 'effect'
import {
  createRuntimeClient,
  autopilotBudgetSchema,
  decisionDeckItemSchema,
  decisionDeckResolutionSchema,
  decode,
  morningExecutiveBriefSchema,
  shouldTriggerRunawayLoopBreaker,
  sortDecisionDeckItems,
  type DecisionDeckItem,
  type DecisionDeckToolInput,
  type TaskDecisionDeckPause,
} from '@dovo/protocol'
import type { Services } from '../services.js'
import { egressPromptSchema, type EgressPrompt } from '../policy/egress-proxy.js'
import { HttpError } from '../errors.js'
import { now, required, sha256, type RuntimeRecordStore } from '../storage/runtime-records.js'
import { workStats } from '../vaults/client-vaults.js'

export const DECISION_DECK_PAUSE_ERROR =
  'Review this task’s pause in the Decision Deck before starting another turn.'

const loopSchema = Schema.Struct({
  errors: Schema.Array(Schema.String),
  paused: Schema.Boolean,
  updatedAt: Schema.String,
})
const choices = (...ids: string[]) =>
  ids.map((id) => ({ id, label: id, style: 'secondary' as const }))
export class DecisionDeck {
  private resolutions
  private loops
  private budgets
  private pending
  private egressPrompts
  private pauses
  constructor(
    private store: RuntimeRecordStore,
    private runtimeId: string,
    private onChange?: () => void,
  ) {
    this.resolutions = store.collection('resolution', decisionDeckResolutionSchema)
    this.loops = store.collection('loop', loopSchema)
    this.budgets = store.collection('budget', autopilotBudgetSchema)
    this.pauses = store.collection('pause_history', decisionDeckItemSchema)
    this.pending = store.collection('pending', decisionDeckItemSchema)
    this.egressPrompts = store.collection('egress_prompt', egressPromptSchema)
  }
  budget() {
    return this.budgets.get('runtime') ?? { active: true, maxRepeatedErrorCount: 3 }
  }
  setBudget(cmd: DecisionDeckToolInput, active?: boolean) {
    const old = this.budget()
    if (cmd.maxSpendUsd !== undefined && cmd.maxSpendUsd < 0)
      throw new HttpError(400, 'Negative budget')
    const budget = this.budgets.put('runtime', {
      active: active ?? old.active,
      maxSpendUsd: cmd.maxSpendUsd ?? old.maxSpendUsd,
      maxRepeatedErrorCount: cmd.maxRepeatedErrorCount ?? old.maxRepeatedErrorCount,
    })
    this.onChange?.()
    return budget
  }
  private pendingBudgetPauses(taskId: string) {
    return this.pending
      .list()
      .filter((item) => item.kind === 'budget_pause' && item.taskId === taskId)
  }
  paused(taskId: string) {
    return (
      this.budget().active &&
      !!this.loops.get(taskId)?.paused &&
      this.pendingBudgetPauses(taskId).length > 0
    )
  }
  activeTaskPauses(): Map<string, TaskDecisionDeckPause> {
    const result = new Map<string, TaskDecisionDeckPause>()
    if (!this.budget().active) return result
    for (const item of this.pending.list()) {
      if (item.kind !== 'budget_pause' || !item.taskId) continue
      if (!this.loops.get(item.taskId)?.paused) continue
      result.set(item.taskId, {
        itemId: item.id,
        title: item.title,
        summary: item.summary,
        createdAt: item.createdAt,
      })
    }
    return result
  }
  clearTaskPause(taskId: string) {
    const previous = this.loops.get(taskId)
    const items = this.pendingBudgetPauses(taskId)
    if (!previous?.paused && !items.length) return false
    this.store.db.transaction(() => {
      if (previous) this.loops.remove(taskId)
      for (const item of items) this.pending.remove(item.id)
    })()
    this.onChange?.()
    return true
  }
  record(
    taskId: string,
    error?: string,
    spent = 0,
    source: 'turn' | 'verification' = 'verification',
  ) {
    const budget = this.budget()
    const previous = this.loops.get(taskId)
    const trimmedError = error?.trim()
    const exceeded = budget.maxSpendUsd !== undefined && spent >= budget.maxSpendUsd
    if (!trimmedError && !exceeded) {
      const pendingItems = this.pendingBudgetPauses(taskId)
      const hadPause = !!previous?.paused || pendingItems.length > 0
      const hadErrors = (previous?.errors.length ?? 0) > 0
      if (hadPause || hadErrors) {
        this.store.db.transaction(() => {
          this.loops.put(taskId, { errors: [], paused: false, updatedAt: now() })
          for (const item of pendingItems) this.pending.remove(item.id)
        })()
        if (hadPause) this.onChange?.()
      }
      return false
    }
    if (previous?.paused && budget.active && this.pendingBudgetPauses(taskId).length > 0)
      return true
    const errors = trimmedError
      ? [...(previous?.errors ?? []), sha256(trimmedError)].slice(-20)
      : []
    const paused =
      budget.active &&
      (exceeded || shouldTriggerRunawayLoopBreaker(errors, budget.maxRepeatedErrorCount))
    this.store.db.transaction(() => {
      this.loops.put(taskId, { errors, paused, updatedAt: now() })
      if (paused) {
        const title = exceeded
          ? 'Spend ceiling reached'
          : source === 'turn'
            ? 'Repeated turn error'
            : 'Repeated verification error'
        const summary = exceeded
          ? `Estimated spend $${spent.toFixed(2)} reached the $${budget.maxSpendUsd!.toFixed(2)} ceiling.`
          : trimmedError
            ? trimmedError.slice(0, 500)
            : title
        const item = this.addPending(
          'budget_pause',
          taskId,
          title,
          choices('approve', 'snooze'),
          undefined,
          summary,
        )
        this.pauses.put(item.id, item)
      }
    })()
    if (paused) this.onChange?.()
    return paused
  }
  enqueue(
    kind: 'budget_pause' | 'bot_takeover',
    taskId: string,
    title: string,
    actionChoices = choices('takeover', 'deny'),
    botId?: string,
  ) {
    const item = this.addPending(kind, taskId, title, actionChoices, botId)
    this.onChange?.()
    return item
  }
  enqueueEgress(prompt: EgressPrompt) {
    const { scopeKind, scopeId, host } = prompt
    if (
      this.egressPrompts
        .list()
        .some((p) => p.scopeKind === scopeKind && p.scopeId === scopeId && p.host === host)
    )
      return
    this.store.db.transaction(() => {
      const item = this.addPending(
        'egress_prompt',
        undefined,
        `Allow access to ${host}?`,
        [
          { id: 'approve', label: 'Approve (Allow domain)', style: 'primary' },
          { id: 'deny', label: 'Deny', style: 'secondary' },
        ],
        scopeKind === 'bot' ? scopeId : undefined,
        `The ${scopeKind} ${scopeId} requested outbound access to ${host}.`,
      )
      this.egressPrompts.put(item.id, prompt)
    })()
    this.onChange?.()
  }
  private addPending(
    kind: 'budget_pause' | 'bot_takeover' | 'egress_prompt',
    taskId: string | undefined,
    title: string,
    actionChoices: DecisionDeckItem['actionChoices'],
    botId?: string,
    summary = title,
  ) {
    const id = randomUUID()
    return this.pending.put(id, {
      id,
      kind,
      taskId,
      botId,
      runtimeId: this.runtimeId,
      runtimeName: this.runtimeId,
      title,
      summary,
      urgency: 'high',
      createdAt: now(),
      actionChoices,
    })
  }
  list(s: Services, taskId?: string) {
    const base = { runtimeId: this.runtimeId, runtimeName: this.runtimeId }
    const items: DecisionDeckItem[] = [
      ...this.pending.list(),
      ...s.approvals.list().map((a) => ({
        ...base,
        kind: 'approval' as const,
        id: a.id,
        taskId: a.taskId,
        title: a.title.slice(0, 400),
        summary: a.detail.slice(0, 2000),
        urgency: 'high' as const,
        createdAt: a.createdAt,
        expiresAt: a.expiresAt,
        actionChoices: choices('approve', 'deny', 'snooze'),
      })),
      ...s.questions
        .list()
        .filter((q) => q.routing !== 'parent')
        .map((q) => ({
          ...base,
          kind: 'question' as const,
          id: q.id,
          taskId: q.taskId,
          title: q.prompt.title.slice(0, 400),
          summary: q.prompt.questions
            .filter((item) => !item.secret)
            .map((item) => item.question)
            .join('\n')
            .slice(0, 2000),
          urgency: 'normal' as const,
          createdAt: q.createdAt,
          actionChoices: choices('answer', 'deny', 'snooze'),
        })),
      ...s.knowledgeBrain.lessons
        .list()
        .filter((l) => l.status === 'proposed')
        .map((l) => ({
          ...base,
          kind: 'lesson_proposal' as const,
          id: l.id,
          taskId: l.sourceTaskId,
          title: l.title,
          summary: l.errorSignature,
          urgency: 'normal' as const,
          createdAt: l.createdAt,
          actionChoices: choices('approve', 'deny', 'snooze'),
        })),
      ...s.operationJournal.list({ state: 'awaiting_decision' }).map((op) => ({
        ...base,
        kind: 'operation_approval' as const,
        id: op.id,
        operationId: op.id,
        digest: op.digest,
        taskId: op.taskId,
        title: (op.payload.title ?? op.actionKey).slice(0, 400),
        summary:
          `${op.actionKey} (${op.digest.slice(0, 19)}) ${JSON.stringify(op.payload.target)}`.slice(
            0,
            2000,
          ),
        urgency: 'high' as const,
        createdAt: op.createdAt,
        actionChoices: [
          { id: 'approve', label: 'Approve exact action', style: 'primary' as const },
          { id: 'deny', label: 'Deny', style: 'secondary' as const },
          { id: 'snooze', label: 'Snooze', style: 'secondary' as const },
        ],
      })),
    ]
    if (!items.length) return []
    const snoozed = new Set(
      this.resolutions
        .list()
        .filter((r) => r.decision === 'snooze' && Date.parse(r.resolvedAt) > Date.now() - 3600000)
        .map((r) => r.itemId),
    )
    return sortDecisionDeckItems(
      items.filter(
        (i) =>
          (!taskId || taskId === i.taskId) &&
          ![...snoozed].some(
            (id) => id === i.id || id.endsWith(':' + i.kind + ':' + i.id + ':' + i.createdAt),
          ),
      ),
    )
  }
  async fleet(s: Services, cmd: DecisionDeckToolInput, selectedRuntime?: string) {
    const peers = new Map(
      studioPeers(s)
        .list()
        .map((p) => [p.connection.runtimeId ?? p.id, p]),
    )
    peers.delete(s.runtimeId)
    const options = { method: 'POST', timeoutMs: 5000, signal: s.acpController.signal }
    if (cmd.action === 'resolve') {
      const peer = peers.get(required(selectedRuntime, 'runtimeId'))
      if (!peer) throw new HttpError(409, 'Reconnect to the paired runtime first')
      return createRuntimeClient(peer.connection).request(
        '/api/decision-deck',
        { command: cmd },
        Schema.Struct({ resolution: decisionDeckResolutionSchema }),
        options,
      )
    }
    const items = this.list(s)
    const unavailable: string[] = []
    await Promise.all(
      [...peers].map(async ([runtimeId, peer]) => {
        try {
          const result = await createRuntimeClient(peer.connection).request(
            '/api/decision-deck',
            { command: { action: 'list' } },
            Schema.Struct({ items: Schema.Array(decisionDeckItemSchema) }),
            options,
          )
          items.push(...result.items.map((i) => ({ ...i, runtimeId, runtimeName: peer.name })))
        } catch {
          unavailable.push(runtimeId)
        }
      }),
    )
    return { items: sortDecisionDeckItems(items), unavailable }
  }
  async resolve(
    s: Services,
    cmd: DecisionDeckToolInput,
    deviceId: string,
  ): Promise<import('@dovo/protocol').DecisionDeckResolution> {
    const itemId = required(cmd.itemId, 'itemId'),
      requestId = required(cmd.requestId, 'requestId'),
      decision = required(cmd.decision, 'decision')
    const receipt = () => {
      const previous = this.resolutions.get(requestId)
      if (previous) {
        if (
          previous.itemId !== itemId ||
          previous.decision !== decision ||
          previous.note !== cmd.note ||
          previous.deviceId !== deviceId
        )
          throw new HttpError(409, 'Request already used for a different decision')
        return previous
      }
    }
    const saved = receipt()
    if (saved) return saved
    const item =
      this.list(s).find(
        (i) =>
          i.id === itemId ||
          ((i.kind === 'approval' || i.kind === 'question') &&
            itemId.endsWith(':' + i.kind + ':' + i.id + ':' + i.createdAt)),
      ) ??
      (decision !== 'snooze'
        ? (() => {
            const pending = this.pending.get(itemId)
            return pending?.kind === 'budget_pause' ? pending : undefined
          })()
        : undefined)
    if (!item) throw new HttpError(409, 'Decision expired or resolved')
    if (!item.actionChoices.some((c) => c.id === decision) && decision !== 'pause_all')
      throw new HttpError(400, 'Invalid decision for this item')
    const root =
      item.kind === 'lesson_proposal' && item.taskId
        ? await s.checkouts.reviewDirectory(item.taskId)
        : undefined
    if (root) {
      const concurrent = receipt()
      if (concurrent) return concurrent
      if (!this.list(s).some((i) => i.id === item.id)) throw new HttpError(409, 'Already resolved')
    }
    const resolution = this.store.db.transaction(() => {
      if (decision === 'pause_all') {
        for (const t of s.store.get().tasks)
          if (t.status === 'running') s.tasks.cancel(t.id, t.activeRunId)
      } else if (decision !== 'snooze') {
        if (item.kind === 'approval')
          s.approvals.decide(item.id, decision === 'approve' ? 'approve' : 'deny')
        if (item.kind === 'question') {
          const q = s.questions.list().find((q) => q.id === item.id)
          if (
            !q ||
            (decision === 'answer' &&
              (q.prompt.questions.length !== 1 || q.prompt.questions[0].secret))
          )
            throw new HttpError(409, 'Use the original question form')
          s.questions.respond(
            item.id,
            decision === 'deny'
              ? null
              : { [q.prompt.questions[0].id]: [required(cmd.note, 'note')] },
          )
        }
        if (item.kind === 'lesson_proposal') {
          const lesson = s.knowledgeBrain.lessons.require(itemId)
          const scope = s.clientVaults.scope(
            required(lesson.repositoryId, 'repositoryId'),
            lesson.vaultId,
          )
          s.knowledgeBrain.refresh(
            scope,
            itemId,
            required(root, 'checkout'),
            decision === 'approve' ? 'accepted' : 'dismissed',
          )
        }
        if (item.kind === 'bot_takeover' && decision === 'takeover') {
          s.computerUseBroker.botDesktops.requestHumanControl({
            runtimeId: this.runtimeId,
            botId: required(item.botId, 'botId'),
          })
        }
        if (item.kind === 'budget_pause' && item.taskId) {
          this.loops.remove(item.taskId)
          for (const extra of this.pendingBudgetPauses(item.taskId)) {
            if (extra.id !== itemId) this.pending.remove(extra.id)
          }
        }
        if (item.kind === 'egress_prompt') {
          if (decision === 'approve')
            s.egressProxy.approveDomain(this.egressPrompts.require(item.id))
          this.egressPrompts.remove(item.id)
        }
        if (item.kind === 'operation_approval') {
          const expectedDigest = cmd.expectedDigest ?? item.digest
          if (decision === 'approve') {
            if (!expectedDigest) {
              throw new HttpError(400, 'Missing content digest for operation approval.')
            }
            s.operationJournal.approve(item.id, {
              deviceId,
              expectedDigest,
              note: cmd.note,
            })
          } else {
            s.operationJournal.cancel(item.id, { deviceId, note: cmd.note })
          }
        }
        this.pending.remove(itemId)
      }
      return this.resolutions.put(requestId, {
        requestId,
        itemId,
        deviceId,
        decision,
        note: cmd.note,
        resolvedAt: now(),
      })
    })()
    this.onChange?.()
    if (item.kind === 'budget_pause' && item.taskId && decision === 'approve') {
      s.tasks.resumeDecisionDeckPause(item.taskId)
    }
    return resolution
  }
  brief(s: Services, periodHours = 24, taskId?: string) {
    const periodStart = new Date(Date.now() - periodHours * 3600000).toISOString()
    const stats = workStats(s, periodStart, undefined, taskId)
    const items = this.list(s, taskId)
    return decode(morningExecutiveBriefSchema, {
      id: randomUUID(),
      periodHours,
      generatedAt: now(),
      shippedPrs: stats.shippedPrs,
      verifiedTurns: stats.verifiedTurns,
      blockedCount: items.length,
      totalSpendUsd: stats.estimatedSpendUsd,
      savedByLocalLlmUsd: 0,
      loopBreakerPauses: this.pauses
        .list()
        .filter((i) => (!taskId || i.taskId === taskId) && i.createdAt >= periodStart).length,
      highlights: items.slice(0, 20).map((i) => i.title),
    })
  }
}
