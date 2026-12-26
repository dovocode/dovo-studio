import { randomUUID } from 'node:crypto'
import { Effect } from 'effect'
import { startPolling } from '@dovo/client-runtime'
import {
  BOT_WAKEUP_MAX_PER_BOT,
  botPaused,
  botPausedMessage,
  botWakeupMessageText,
  buildBotAutoWakePrompt,
  commitBotWakeupDispatch,
  CURATED_BOT_TEMPLATES,
  evaluateBotWakeupAdmission,
  inferBotAutoWakeChecks,
  nextWakeupTime,
  resolveWakeupTime,
  SCRATCH_PROJECT_ID,
  taskIsWorking,
  validateWakeupTimezone,
  type BotAutoWakeCheck,
  type BotAutoWakeContext,
  type BotSignalSnapshot,
  type BotWakeup,
  type BotWakeupDispatchOutcome,
  type BotWakeupSource,
  type BotWakeupUpsert,
  type TaskSummary,
} from '@dovo/protocol'
import type { Activity } from '../storage/activity.js'
import type { WorkspaceStore } from '../storage/workspace.js'
import type { Tasks } from '../agents/tasks/tasks.js'
import type { BotIntelligenceStore } from '../runtime-bot-intelligence.js'
import { errorMessage, HttpError } from '../errors.js'

const WAKEUP_POLL_MS = 15_000

/** The signal gate sees only local Bot items and threads. These starter routines check deploys,
 * other computers and MCP resources, so an unchanged local snapshot says nothing about them.
 * Bots created by earlier versions still have `onlyOnChange` saved on these routines. */
const EXTERNAL_CHECK_TEMPLATES = new Set([
  'deploy-watch',
  'cross-computer-fleet-health',
  'mcp-resource-watcher',
])
const externalCheckPrompts = new Set(
  CURATED_BOT_TEMPLATES.filter((template) => EXTERNAL_CHECK_TEMPLATES.has(template.id)).flatMap(
    (template) => template.starterRoutines.map((routine) => routine.objective),
  ),
)
const usesLocalSignalGate = (wakeup: BotWakeup) =>
  Boolean(wakeup.onlyOnChange) && !externalCheckPrompts.has(wakeup.prompt)

export class BotWakeups {
  private poller?: ReturnType<typeof startPolling>
  private stopping = false
  private running = false

  constructor(
    private deps: {
      store: WorkspaceStore
      tasks: Tasks
      activity: Activity
      botIntelligence?: Pick<BotIntelligenceStore, 'peekSignalGate' | 'ackSignalGate'>
      botItems?: { list?: (botId: string) => ReadonlyArray<{ id: string; status: string }> }
      resolveContext?: (botId: string) => BotAutoWakeContext | undefined
    },
  ) {}

  suggestions(botId: string): {
    context: BotAutoWakeContext
    checks: BotAutoWakeCheck[]
  } {
    const task = this.deps.store.get().tasks.find((item) => item.id === botId)
    if (!task?.bot || task.archivedAt) throw new HttpError(404, 'Bot not found')
    const context: BotAutoWakeContext = this.deps.resolveContext?.(botId) ?? {
      botTitle: task.title,
      ...(task.bot.role ? { role: task.bot.role } : {}),
      ...(task.bot.responsibilities ? { responsibilities: task.bot.responsibilities } : {}),
      mcpServers: [],
      skills: [],
      connectors: [],
    }
    return { context, checks: inferBotAutoWakeChecks(context) }
  }

  private formatWakeupText(
    botId: string,
    label: string,
    explicitPrompt?: string,
    signalDeltaSummary?: string,
  ): string {
    const context = this.deps.resolveContext?.(botId)
    const body = !context
      ? botWakeupMessageText({
          label,
          prompt:
            explicitPrompt?.trim() ||
            'Check your ongoing responsibilities, connected MCP servers and integrations, mail/messages, server health/updates, and open work, then report anything that needs attention.',
        })
      : buildBotAutoWakePrompt(context, {
          mode: 'wakeup',
          label,
          ...(explicitPrompt?.trim() ? { explicitPrompt: explicitPrompt.trim() } : {}),
        })
    return signalDeltaSummary ? `[Signal Delta: ${signalDeltaSummary}]\n\n${body}` : body
  }

  private collectSignalSnapshot(botTask: TaskSummary): BotSignalSnapshot {
    const workspace = this.deps.store.get()
    const dueBotItemIds = (this.deps.botItems?.list?.(botTask.id) ?? [])
      .filter((item) => item.status !== 'done' && item.status !== 'canceled')
      .map((item) => item.id)
    const openPrStates: Record<string, string> = {}
    for (const t of workspace.tasks) {
      if (t.archived || !t.linkedPullRequests?.length) continue
      if (
        botTask.repositoryId &&
        botTask.repositoryId !== SCRATCH_PROJECT_ID &&
        t.repositoryId !== botTask.repositoryId
      ) {
        continue
      }
      for (const pr of t.linkedPullRequests) {
        openPrStates[`${pr.repositoryUrl}#${pr.number}`] = `${t.status}:${t.files.length}`
      }
    }
    return { dueBotItemIds, openPrStates }
  }

  start() {
    if (this.poller || this.stopping) return
    this.poller = startPolling(
      Effect.promise(() => this.tick()),
      {
        interval: WAKEUP_POLL_MS,
        immediate: true,
        onError: (error) => console.error('Bot wake-up scheduler failed', error),
      },
    )
  }

  dispose() {
    this.stopping = true
    void this.poller?.stop()
    this.poller = undefined
  }

  list(botId: string): BotWakeup[] {
    const task = this.deps.store.get().tasks.find((item) => item.id === botId)
    if (!task?.bot || task.archivedAt) throw new HttpError(404, 'Bot not found')
    return [...(task.bot.wakeups ?? [])]
  }

  upsert(botId: string, input: Omit<BotWakeupUpsert, 'id'>, source: BotWakeupSource): BotWakeup {
    const now = new Date()
    const nowIso = now.toISOString()
    let saved!: BotWakeup
    this.deps.store.transaction(() => {
      const task = this.deps.store.get().tasks.find((item) => item.id === botId)
      if (!task?.bot || task.archivedAt) throw new HttpError(404, 'Bot not found')
      const current = task.bot.wakeups ?? []
      const existing = input.wakeupId
        ? current.find((item) => item.id === input.wakeupId)
        : undefined
      if (input.wakeupId && !existing) throw new HttpError(404, 'Wake-up not found')
      if (!existing && current.length >= BOT_WAKEUP_MAX_PER_BOT)
        throw new HttpError(400, `A Bot can have at most ${BOT_WAKEUP_MAX_PER_BOT} wake-ups.`)
      let resolved: { wakeAt: string; schedule?: string; timezone?: string }
      try {
        resolved = resolveWakeupTime(input, now)
        if (input.quietHours) validateWakeupTimezone(input.quietHours.timezone)
      } catch (error) {
        throw new HttpError(400, errorMessage(error))
      }
      const nextQuietHours =
        input.quietHours === null
          ? undefined
          : input.quietHours !== undefined
            ? {
                ...input.quietHours,
                timezone: validateWakeupTimezone(input.quietHours.timezone),
              }
            : existing?.quietHours
      const nextSnoozedUntil =
        input.snoozedUntil === null
          ? undefined
          : input.snoozedUntil !== undefined
            ? input.snoozedUntil
            : existing?.snoozedUntil
      const nextSkipIfBusy =
        input.skipIfBusy !== undefined ? input.skipIfBusy : existing?.skipIfBusy
      const nextOnlyOnChange =
        input.onlyOnChange !== undefined ? input.onlyOnChange : existing?.onlyOnChange

      saved = {
        id: existing?.id ?? randomUUID(),
        label: input.label.trim(),
        prompt: input.prompt.trim(),
        kind: input.kind,
        wakeAt: resolved.wakeAt,
        ...(resolved.schedule ? { schedule: resolved.schedule } : {}),
        ...(resolved.timezone ? { timezone: resolved.timezone } : {}),
        enabled: input.enabled ?? existing?.enabled ?? true,
        source: existing?.source ?? source,
        revision: (existing?.revision ?? 0) + 1,
        ...(nextSnoozedUntil ? { snoozedUntil: nextSnoozedUntil } : {}),
        ...(nextQuietHours ? { quietHours: nextQuietHours } : {}),
        ...(nextSkipIfBusy !== undefined ? { skipIfBusy: nextSkipIfBusy } : {}),
        ...(nextOnlyOnChange !== undefined ? { onlyOnChange: nextOnlyOnChange } : {}),
        ...(existing?.lastFiredAt ? { lastFiredAt: existing.lastFiredAt } : {}),
        ...(existing?.lastOutcome ? { lastOutcome: existing.lastOutcome } : {}),
        ...(existing?.lastOutcomeReason ? { lastOutcomeReason: existing.lastOutcomeReason } : {}),
        ...(existing?.recentRuns?.length ? { recentRuns: [...existing.recentRuns] } : {}),
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
      }
      const nextWakeups = existing
        ? current.map((item) => (item.id === existing.id ? saved : item))
        : [...current, saved]
      this.deps.store.updateTask(botId, (t) => ({
        ...t,
        bot: t.bot ? { ...t.bot, wakeups: nextWakeups, updatedAt: nowIso } : t.bot,
      }))
      this.deps.activity.add(
        'task',
        botId,
        existing ? `Bot wake-up updated: ${saved.label}` : `Bot wake-up scheduled: ${saved.label}`,
      )
    })
    return saved
  }

  toggle(botId: string, wakeupId: string, enabled: boolean): BotWakeup {
    const now = new Date()
    const nowIso = now.toISOString()
    let saved!: BotWakeup
    this.deps.store.transaction(() => {
      const task = this.deps.store.get().tasks.find((item) => item.id === botId)
      if (!task?.bot || task.archivedAt) throw new HttpError(404, 'Bot not found')
      const current = task.bot.wakeups ?? []
      const existing = current.find((item) => item.id === wakeupId)
      if (!existing) throw new HttpError(404, 'Wake-up not found')
      let wakeAt = existing.wakeAt
      if (enabled && existing.kind === 'recurring' && existing.schedule) {
        if (Date.parse(existing.wakeAt) <= now.getTime()) {
          wakeAt = nextWakeupTime(existing.schedule, existing.timezone, now)
        }
      }
      saved = {
        ...existing,
        enabled,
        wakeAt,
        revision: (existing.revision ?? 0) + 1,
        ...(enabled ? { snoozedUntil: undefined } : {}),
        updatedAt: nowIso,
        lastError: undefined,
        consecutiveFailures: undefined,
        retryAfter: undefined,
      }
      this.deps.store.updateTask(botId, (t) => ({
        ...t,
        bot: t.bot
          ? {
              ...t.bot,
              wakeups: current.map((item) => (item.id === wakeupId ? saved : item)),
              updatedAt: nowIso,
            }
          : t.bot,
      }))
      this.deps.activity.add(
        'task',
        botId,
        enabled ? `Bot wake-up enabled: ${saved.label}` : `Bot wake-up paused: ${saved.label}`,
      )
    })
    return saved
  }

  snooze(botId: string, wakeupId: string, snoozedUntil: string | null): BotWakeup {
    const now = new Date()
    const nowIso = now.toISOString()
    if (snoozedUntil !== null && !Number.isFinite(Date.parse(snoozedUntil))) {
      throw new HttpError(400, 'Invalid snooze timestamp.')
    }
    let saved!: BotWakeup
    this.deps.store.transaction(() => {
      const task = this.deps.store.get().tasks.find((item) => item.id === botId)
      if (!task?.bot || task.archivedAt) throw new HttpError(404, 'Bot not found')
      const current = task.bot.wakeups ?? []
      const existing = current.find((item) => item.id === wakeupId)
      if (!existing) throw new HttpError(404, 'Wake-up not found')
      // Snoozing keeps the revision: it does not change the work, so a dispatch already in
      // flight still completes this occurrence instead of running again after the snooze.
      saved = {
        ...existing,
        snoozedUntil: snoozedUntil ?? undefined,
        updatedAt: nowIso,
      }
      this.deps.store.updateTask(botId, (t) => ({
        ...t,
        bot: t.bot
          ? {
              ...t.bot,
              wakeups: current.map((item) => (item.id === wakeupId ? saved : item)),
              updatedAt: nowIso,
            }
          : t.bot,
      }))
      this.deps.activity.add(
        'task',
        botId,
        snoozedUntil
          ? `Bot wake-up snoozed: ${saved.label}`
          : `Bot wake-up snooze cleared: ${saved.label}`,
      )
    })
    return saved
  }

  remove(botId: string, wakeupId: string) {
    const nowIso = new Date().toISOString()
    this.deps.store.transaction(() => {
      const task = this.deps.store.get().tasks.find((item) => item.id === botId)
      if (!task?.bot || task.archivedAt) throw new HttpError(404, 'Bot not found')
      const current = task.bot.wakeups ?? []
      const existing = current.find((item) => item.id === wakeupId)
      if (!existing) return
      const next = current.filter((item) => item.id !== wakeupId)
      this.deps.store.updateTask(botId, (t) => ({
        ...t,
        bot: t.bot
          ? {
              ...t.bot,
              wakeups: next.length ? next : undefined,
              updatedAt: nowIso,
            }
          : t.bot,
      }))
      this.deps.activity.add('task', botId, `Bot wake-up deleted: ${existing.label}`)
    })
  }

  async trigger(
    botId: string,
    options: { wakeupId?: string; prompt?: string; requestId?: string } = {},
  ) {
    const task = this.deps.store.get().tasks.find((item) => item.id === botId)
    if (!task?.bot || task.archivedAt) throw new HttpError(404, 'Bot not found')
    if (botPaused(task)) throw new HttpError(409, botPausedMessage)
    const wakeup = options.wakeupId
      ? (task.bot.wakeups ?? []).find((item) => item.id === options.wakeupId)
      : undefined
    if (options.wakeupId && !wakeup) throw new HttpError(404, 'Wake-up not found')
    const normalizedRequestId = options.requestId?.trim()
    const messageId = normalizedRequestId
      ? `wakeup:manual:${normalizedRequestId}`
      : `wakeup:manual:${randomUUID()}`
    if (normalizedRequestId) {
      const fullTask = this.deps.store.task(botId)
      const alreadySent =
        fullTask.messages.some((message) => message.id === messageId) ||
        (fullTask.queue ?? []).some((entry) => entry.id === messageId) ||
        (wakeup?.recentRuns ?? []).some((run) => run.messageId === messageId)
      if (alreadySent) {
        return { messageId, deduplicated: true as const }
      }
    }
    const text = wakeup
      ? this.formatWakeupText(botId, wakeup.label, wakeup.prompt)
      : this.formatWakeupText(botId, 'Manual wake-up', options.prompt)
    await this.deps.tasks.send(botId, messageId, text, [], {
      kind: 'system',
      label: wakeup ? `Wake-up: ${wakeup.label}` : 'Wake-up',
    })
    if (wakeup) {
      const nowIso = new Date().toISOString()
      const recent = [
        { at: nowIso, outcome: 'fired' as const, reason: 'Manual wake-up', messageId },
        ...(wakeup.recentRuns ?? []),
      ].slice(0, 10)
      this.deps.store.updateTask(botId, (t) => ({
        ...t,
        bot: t.bot
          ? {
              ...t.bot,
              wakeups: (t.bot.wakeups ?? []).map((item) =>
                item.id === wakeup.id
                  ? {
                      ...item,
                      lastFiredAt: nowIso,
                      lastOutcome: 'fired' as const,
                      lastOutcomeReason: 'Manual wake-up',
                      recentRuns: recent,
                      lastError: undefined,
                      consecutiveFailures: undefined,
                      retryAfter: undefined,
                      updatedAt: nowIso,
                    }
                  : item,
              ),
              updatedAt: nowIso,
            }
          : t.bot,
      }))
    }
    this.deps.activity.add(
      'task',
      botId,
      wakeup ? `Bot woken: ${wakeup.label}` : 'Bot woken manually',
    )
    return { messageId }
  }

  private commitOutcome(
    botId: string,
    claimed: BotWakeup,
    outcome: BotWakeupDispatchOutcome,
    nowMs: number,
  ) {
    const expectedRevision = claimed.revision ?? 0
    const nowIso = new Date(nowMs).toISOString()
    this.deps.store.transaction(() => {
      const task = this.deps.store.get().tasks.find((item) => item.id === botId)
      if (!task?.bot) return
      const current = task.bot.wakeups ?? []
      let changed = false
      const nextWakeups = current.map((item) => {
        if (item.id !== claimed.id) return item
        const next = commitBotWakeupDispatch(item, { expectedRevision }, outcome, nowMs)
        if (next === item) return item
        changed = true
        // A snooze chosen during the dispatch applies to the next occurrence.
        return next.enabled && item.snoozedUntil !== claimed.snoozedUntil
          ? { ...next, snoozedUntil: item.snoozedUntil }
          : next
      })
      if (!changed) return
      this.deps.store.updateTask(botId, (t) => ({
        ...t,
        bot: t.bot ? { ...t.bot, wakeups: nextWakeups, updatedAt: nowIso } : t.bot,
      }))
    })
  }

  private computeNextRecurring(
    wakeup: BotWakeup,
    now: Date,
  ): { nextWakeAt?: string; scheduleError?: string } {
    if (wakeup.kind !== 'recurring' || !wakeup.schedule) return {}
    try {
      return { nextWakeAt: nextWakeupTime(wakeup.schedule, wakeup.timezone, now) }
    } catch (error) {
      return { scheduleError: errorMessage(error).slice(0, 500) }
    }
  }

  async tick(nowMs = Date.now()) {
    if (this.stopping || this.running) return
    this.running = true
    try {
      const now = new Date(nowMs)
      const candidates: Array<{ botId: string; wakeupId: string }> = []
      for (const task of this.deps.store.get().tasks) {
        if (!task.bot || task.archivedAt || task.replica || botPaused(task)) continue
        for (const wakeup of task.bot.wakeups ?? []) {
          if (!wakeup.enabled) continue
          candidates.push({ botId: task.id, wakeupId: wakeup.id })
        }
      }

      for (const { botId, wakeupId } of candidates) {
        if (this.stopping) break
        // Re-read live task & wakeup immediately before dispatch so deletions, pauses, or edits
        // made while an earlier candidate was sending are strictly respected.
        const liveTask = this.deps.store.get().tasks.find((item) => item.id === botId)
        if (!liveTask?.bot || liveTask.archivedAt || liveTask.replica) continue
        const wakeup = (liveTask.bot.wakeups ?? []).find((item) => item.id === wakeupId)
        if (!wakeup) continue

        const expectedRevision = wakeup.revision ?? 0
        const summary = this.deps.store.taskSummary(botId)
        const pendingSameWakeup =
          summary.queue?.some((q) => q.id.startsWith(`wakeup:${wakeup.id}:`)) ?? false
        const admission = evaluateBotWakeupAdmission(wakeup, nowMs, {
          botPaused: botPaused(liveTask),
          spendPaused: Boolean(liveTask.spendPause),
          botBusy: taskIsWorking(liveTask),
          pendingSameWakeup,
        })

        if (admission.kind === 'ineligible') continue
        if (admission.kind === 'defer') {
          this.commitOutcome(
            botId,
            wakeup,
            { deferred: true, outcome: admission.outcome, reason: admission.reason },
            nowMs,
          )
          continue
        }

        // Optional zero-token signal gate for monitoring wake-ups: peek before send, and only
        // acknowledge a changed snapshot after dispatch succeeds.
        let signalDeltaSummary: string | undefined
        let pendingSignalAck: { scopeKey: string; snapshot: BotSignalSnapshot } | undefined
        if (usesLocalSignalGate(wakeup) && this.deps.botIntelligence) {
          const scopeKey = `wakeup:${botId}:${wakeup.id}`
          const snapshot = this.collectSignalSnapshot(liveTask)
          const gate = this.deps.botIntelligence.peekSignalGate(scopeKey, snapshot)
          if (!gate.changed) {
            const { nextWakeAt, scheduleError } = this.computeNextRecurring(wakeup, now)
            this.deps.botIntelligence.ackSignalGate(scopeKey, snapshot, false, botId)
            this.commitOutcome(
              botId,
              wakeup,
              {
                skippedNoChange: true,
                nextWakeAt,
                scheduleError,
                reason: 'No signal changes since last check (0 tokens spent).',
              },
              nowMs,
            )
            continue
          }
          signalDeltaSummary = gate.summary
          pendingSignalAck = { scopeKey, snapshot }
        }

        const scheduledMs = Date.parse(wakeup.wakeAt)
        const messageId = `wakeup:${wakeup.id}:r${expectedRevision}:${scheduledMs}`
        let nextError: string | undefined
        try {
          const existing = this.deps.store.task(botId)
          const alreadySent =
            existing.messages.some((m) => m.id === messageId) ||
            summary.queue?.some((q) => q.id === messageId)
          if (!alreadySent) {
            await this.deps.tasks.send(
              botId,
              messageId,
              this.formatWakeupText(botId, wakeup.label, wakeup.prompt, signalDeltaSummary),
              [],
              {
                kind: 'system',
                label: `Wake-up: ${wakeup.label}`,
              },
            )
          }
        } catch (error) {
          nextError = errorMessage(error).slice(0, 500)
        }

        if (nextError) {
          this.commitOutcome(botId, wakeup, { ok: false, error: nextError }, nowMs)
          continue
        }

        if (pendingSignalAck && this.deps.botIntelligence) {
          this.deps.botIntelligence.ackSignalGate(
            pendingSignalAck.scopeKey,
            pendingSignalAck.snapshot,
            true,
            botId,
          )
        }
        const { nextWakeAt, scheduleError } = this.computeNextRecurring(wakeup, now)
        this.commitOutcome(
          botId,
          wakeup,
          {
            ok: true,
            nextWakeAt,
            scheduleError,
            messageId,
            ...(signalDeltaSummary ? { reason: `Signal delta: ${signalDeltaSummary}` } : {}),
          },
          nowMs,
        )
      }
    } finally {
      this.running = false
    }
  }
}
