import { randomUUID } from 'node:crypto'
import { Effect } from 'effect'
import { startPolling } from '@dovo/client-runtime'
import {
  BOT_WAKEUP_MAX_PER_BOT,
  applyBotWakeupDispatchOutcome,
  botPaused,
  botPausedMessage,
  botWakeupMessageText,
  buildBotAutoWakePrompt,
  inferBotAutoWakeChecks,
  isBotWakeupDue,
  nextWakeupTime,
  resolveWakeupTime,
  type BotAutoWakeCheck,
  type BotAutoWakeContext,
  type BotWakeup,
  type BotWakeupSource,
  type BotWakeupUpsert,
} from '@dovo/protocol'
import type { Activity } from '../storage/activity.js'
import type { WorkspaceStore } from '../storage/workspace.js'
import type { Tasks } from '../agents/tasks/tasks.js'
import { errorMessage, HttpError } from '../errors.js'

const WAKEUP_POLL_MS = 15_000

export class BotWakeups {
  private poller?: ReturnType<typeof startPolling>
  private stopping = false
  private running = false

  constructor(
    private deps: {
      store: WorkspaceStore
      tasks: Tasks
      activity: Activity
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

  private formatWakeupText(botId: string, label: string, explicitPrompt?: string): string {
    const context = this.deps.resolveContext?.(botId)
    if (!context) {
      return botWakeupMessageText({
        label,
        prompt:
          explicitPrompt?.trim() ||
          'Check your ongoing responsibilities, connected MCP servers and integrations, mail/messages, server health/updates, and open work, then report anything that needs attention.',
      })
    }
    return buildBotAutoWakePrompt(context, {
      mode: 'wakeup',
      label,
      ...(explicitPrompt?.trim() ? { explicitPrompt: explicitPrompt.trim() } : {}),
    })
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
      } catch (error) {
        throw new HttpError(400, errorMessage(error))
      }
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
        ...(existing?.lastFiredAt ? { lastFiredAt: existing.lastFiredAt } : {}),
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

  async trigger(botId: string, options: { wakeupId?: string; prompt?: string } = {}) {
    const task = this.deps.store.get().tasks.find((item) => item.id === botId)
    if (!task?.bot || task.archivedAt) throw new HttpError(404, 'Bot not found')
    if (botPaused(task)) throw new HttpError(409, botPausedMessage)
    const wakeup = options.wakeupId
      ? (task.bot.wakeups ?? []).find((item) => item.id === options.wakeupId)
      : undefined
    if (options.wakeupId && !wakeup) throw new HttpError(404, 'Wake-up not found')
    const text = wakeup
      ? this.formatWakeupText(botId, wakeup.label, wakeup.prompt)
      : this.formatWakeupText(botId, 'Manual wake-up', options.prompt)
    const messageId = `wakeup:manual:${randomUUID()}`
    await this.deps.tasks.send(botId, messageId, text, [], {
      kind: 'system',
      label: wakeup ? `Wake-up: ${wakeup.label}` : 'Wake-up',
    })
    if (wakeup) {
      const nowIso = new Date().toISOString()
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

  async tick(nowMs = Date.now()) {
    if (this.stopping || this.running) return
    this.running = true
    try {
      const now = new Date(nowMs)
      const nowIso = now.toISOString()
      const candidates: Array<{ botId: string; wakeup: BotWakeup; scheduledMs: number }> = []
      for (const task of this.deps.store.get().tasks) {
        if (!task.bot || task.archivedAt || task.replica || botPaused(task)) continue
        for (const wakeup of task.bot.wakeups ?? []) {
          if (!isBotWakeupDue(wakeup, nowMs)) continue
          const scheduledMs = Date.parse(wakeup.wakeAt)
          candidates.push({ botId: task.id, wakeup, scheduledMs })
        }
      }
      for (const { botId, wakeup, scheduledMs } of candidates) {
        if (this.stopping) break
        const messageId = `wakeup:${wakeup.id}:${scheduledMs}`
        let nextError: string | undefined
        try {
          // Advance state before sending or idempotently send with deterministic messageId so a
          // restart never fires the same scheduled slot twice.
          const existing = this.deps.store.task(botId)
          const alreadySent =
            existing.messages.some((m) => m.id === messageId) ||
            this.deps.store.taskSummary(botId).queue?.some((q) => q.id === messageId)
          if (!alreadySent) {
            await this.deps.tasks.send(
              botId,
              messageId,
              this.formatWakeupText(botId, wakeup.label, wakeup.prompt),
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
        this.deps.store.transaction(() => {
          const task = this.deps.store.get().tasks.find((item) => item.id === botId)
          if (!task?.bot) return
          const current = task.bot.wakeups ?? []
          const nextWakeups = current.map((item) => {
            if (item.id !== wakeup.id) return item
            if (nextError) {
              return applyBotWakeupDispatchOutcome(item, { ok: false, error: nextError }, nowMs)
            }
            if (item.kind === 'recurring' && item.schedule) {
              let nextWakeAt: string | undefined
              let scheduleError: string | undefined
              try {
                nextWakeAt = nextWakeupTime(item.schedule, item.timezone, now)
              } catch (error) {
                scheduleError = errorMessage(error).slice(0, 500)
              }
              return applyBotWakeupDispatchOutcome(
                item,
                { ok: true, nextWakeAt, scheduleError },
                nowMs,
              )
            }
            return applyBotWakeupDispatchOutcome(item, { ok: true }, nowMs)
          })
          this.deps.store.updateTask(botId, (t) => ({
            ...t,
            bot: t.bot ? { ...t.bot, wakeups: nextWakeups, updatedAt: nowIso } : t.bot,
          }))
        })
      }
    } finally {
      this.running = false
    }
  }
}
