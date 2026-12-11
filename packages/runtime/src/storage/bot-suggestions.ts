import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  BOT_SUGGESTION_SUPPRESSION_MS,
  botLookAroundConfigSchema,
  botSuggestionSchema,
  computeBotSuggestionFingerprint,
  decode,
  defaultBotLookAroundConfig,
  isSuggestionSuppressed,
  type BotLookAroundConfig,
  type BotSuggestion,
  type BotSuggestToolInput,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'

export class BotSuggestionStore {
  private _revision = 0
  private allCache?: BotSuggestion[]

  get revision(): number {
    return this._revision
  }

  private invalidate(): void {
    this.allCache = undefined
    this._revision++
  }

  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS bot_suggestions (
      id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      status TEXT NOT NULL,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_bot_suggestions_bot_fp ON bot_suggestions (bot_id, fingerprint, updated_at DESC)`,
    )
    db.exec(`CREATE TABLE IF NOT EXISTS bot_look_around_configs (
      bot_id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
  }

  getConfig(botId: string): BotLookAroundConfig {
    const row = this.db
      .prepare<[string], { payload: string }>(
        'SELECT payload FROM bot_look_around_configs WHERE bot_id = ?',
      )
      .get(botId)
    if (!row) return defaultBotLookAroundConfig()
    return decode(botLookAroundConfigSchema, JSON.parse(row.payload))
  }

  setConfig(botId: string, config: BotLookAroundConfig): BotLookAroundConfig {
    const validated = decode(botLookAroundConfigSchema, config)
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO bot_look_around_configs (bot_id, payload, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(bot_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run(botId, JSON.stringify(validated), now)
    return validated
  }

  list(botId?: string): BotSuggestion[] {
    if (!this.allCache) {
      const rows = this.db
        .prepare<[], { payload: string }>(
          'SELECT payload FROM bot_suggestions ORDER BY updated_at DESC',
        )
        .all()
      this.allCache = rows.map((row) => decode(botSuggestionSchema, JSON.parse(row.payload)))
    }
    return botId ? this.allCache.filter((item) => item.botId === botId) : this.allCache
  }

  get(id: string): BotSuggestion | undefined {
    const row = this.db
      .prepare<[string], { payload: string }>('SELECT payload FROM bot_suggestions WHERE id = ?')
      .get(id)
    return row ? decode(botSuggestionSchema, JSON.parse(row.payload)) : undefined
  }

  private persist(s: BotSuggestion): void {
    this.db
      .prepare(
        `INSERT INTO bot_suggestions (id, bot_id, fingerprint, status, payload, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status,
           payload = excluded.payload,
           updated_at = excluded.updated_at`,
      )
      .run(s.id, s.botId, s.fingerprint, s.status, JSON.stringify(s), s.updatedAt)
    this.invalidate()
  }

  propose(
    botId: string,
    input: BotSuggestToolInput,
    nowMs = Date.now(),
  ): { suggestion?: BotSuggestion; deduplicated: boolean; suppressedUntil?: string } {
    const fingerprint = computeBotSuggestionFingerprint(botId, input.title, input.link)
    const latestRow = this.db
      .prepare<[string, string], { payload: string }>(
        'SELECT payload FROM bot_suggestions WHERE bot_id = ? AND fingerprint = ? ORDER BY updated_at DESC LIMIT 1',
      )
      .get(botId, fingerprint)
    const latest = latestRow
      ? decode(botSuggestionSchema, JSON.parse(latestRow.payload))
      : undefined
    if (isSuggestionSuppressed(latest, nowMs)) {
      return {
        deduplicated: true,
        ...(latest?.suppressedUntil ? { suppressedUntil: latest.suppressedUntil } : {}),
      }
    }
    const nowIso = new Date(nowMs).toISOString()
    const created = decode(botSuggestionSchema, {
      id: randomUUID(),
      botId,
      fingerprint,
      title: input.title,
      why: input.why,
      ...(input.link ? { link: input.link } : {}),
      proposedAction: input.proposedAction ?? 'bot_item',
      status: 'open',
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    this.persist(created)
    return { suggestion: created, deduplicated: false }
  }

  dismiss(id: string, nowMs = Date.now()): BotSuggestion {
    const current = this.get(id)
    if (!current) throw new HttpError(404, 'Suggestion not found.')
    const updated: BotSuggestion = {
      ...current,
      status: 'dismissed',
      suppressedUntil: new Date(nowMs + BOT_SUGGESTION_SUPPRESSION_MS).toISOString(),
      updatedAt: new Date(nowMs).toISOString(),
    }
    this.persist(updated)
    return updated
  }

  restore(id: string, nowMs = Date.now()): BotSuggestion {
    const current = this.get(id)
    if (!current) throw new HttpError(404, 'Suggestion not found.')
    const updated: BotSuggestion = {
      ...current,
      status: 'open',
      updatedAt: new Date(nowMs).toISOString(),
    }
    delete updated.suppressedUntil
    this.persist(updated)
    return updated
  }

  markAccepted(id: string, promotedItemId?: string, nowMs = Date.now()): BotSuggestion {
    const current = this.get(id)
    if (!current) throw new HttpError(404, 'Suggestion not found.')
    const updated: BotSuggestion = {
      ...current,
      status: 'accepted',
      suppressedUntil: new Date(nowMs + BOT_SUGGESTION_SUPPRESSION_MS).toISOString(),
      ...(promotedItemId ? { promotedItemId } : {}),
      updatedAt: new Date(nowMs).toISOString(),
    }
    this.persist(updated)
    return updated
  }

  /** Record Useful / Not useful feedback, update learned proactive rules, and auto-pause noisy Look Around. */
  recordFeedback(
    id: string,
    feedback: 'useful' | 'not_useful',
    ruleText?: string,
    nowMs = Date.now(),
  ): { suggestion: BotSuggestion; config: BotLookAroundConfig } {
    const current = this.get(id)
    if (!current) throw new HttpError(404, 'Suggestion not found.')
    const now = new Date(nowMs).toISOString()
    const updated: BotSuggestion = {
      ...current,
      feedback,
      ...(feedback === 'not_useful'
        ? {
            status: 'dismissed',
            suppressedUntil: new Date(nowMs + BOT_SUGGESTION_SUPPRESSION_MS).toISOString(),
          }
        : {}),
      updatedAt: now,
    }
    this.persist(updated)

    const config = this.getConfig(current.botId)
    const existingRules = [...(config.proactiveRules ?? [])]
    const learnedText =
      ruleText?.trim() ||
      (feedback === 'useful'
        ? `Keep raising items like: ${current.title}`
        : `Do not raise items like: ${current.title}`)
    if (!existingRules.some((r) => r.text.toLowerCase() === learnedText.toLowerCase())) {
      existingRules.push({
        id: randomUUID(),
        text: learnedText.slice(0, 300),
        source: 'feedback',
        createdAt: now,
      })
    }
    const nextIgnored = feedback === 'useful' ? 0 : (config.consecutiveIgnoredCount ?? 0) + 1
    const autoPaused = nextIgnored >= 5 && config.enabled
    const nextConfig = this.setConfig(current.botId, {
      ...config,
      enabled: autoPaused ? false : config.enabled,
      proactiveRules: existingRules.slice(-50),
      consecutiveIgnoredCount: nextIgnored,
      ...(autoPaused
        ? {
            autoPausedReason:
              'Paused after 5 consecutive Not useful suggestions. Re-enable anytime in Look around.',
          }
        : feedback === 'useful'
          ? { autoPausedReason: undefined }
          : {}),
    })
    return { suggestion: updated, config: nextConfig }
  }

  /** Replace a Bot's editable plain-language proactive rules list. */
  setProactiveRules(
    botId: string,
    rules: NonNullable<BotLookAroundConfig['proactiveRules']>,
  ): BotLookAroundConfig {
    const config = this.getConfig(botId)
    return this.setConfig(botId, {
      ...config,
      proactiveRules: rules.slice(0, 50),
    })
  }

  deleteByBot(botId: string): void {
    this.db.prepare('DELETE FROM bot_suggestions WHERE bot_id = ?').run(botId)
    this.db.prepare('DELETE FROM bot_look_around_configs WHERE bot_id = ?').run(botId)
    this.invalidate()
  }
}
