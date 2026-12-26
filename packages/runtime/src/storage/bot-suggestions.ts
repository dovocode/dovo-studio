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
  private byIdCache?: Map<string, BotSuggestion>
  private readonly getConfigStmt: Database.Statement<[string], { payload: string }>
  private readonly upsertConfigStmt: Database.Statement
  private readonly listAllStmt: Database.Statement<[], { payload: string }>
  private readonly getByIdStmt: Database.Statement<[string], { payload: string }>
  private readonly upsertSuggestionStmt: Database.Statement
  private readonly latestByFingerprintStmt: Database.Statement<
    [string, string],
    { payload: string }
  >
  private readonly deleteSuggestionsByBotStmt: Database.Statement<[string]>
  private readonly deleteConfigsByBotStmt: Database.Statement<[string]>

  get revision(): number {
    return this._revision
  }

  private invalidate(): void {
    this.allCache = undefined
    this.byIdCache = undefined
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
    this.getConfigStmt = db.prepare<[string], { payload: string }>(
      'SELECT payload FROM bot_look_around_configs WHERE bot_id = ?',
    )
    this.upsertConfigStmt = db.prepare(
      `INSERT INTO bot_look_around_configs (bot_id, payload, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(bot_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
    )
    this.listAllStmt = db.prepare<[], { payload: string }>(
      'SELECT payload FROM bot_suggestions ORDER BY updated_at DESC',
    )
    this.getByIdStmt = db.prepare<[string], { payload: string }>(
      'SELECT payload FROM bot_suggestions WHERE id = ?',
    )
    this.upsertSuggestionStmt = db.prepare(
      `INSERT INTO bot_suggestions (id, bot_id, fingerprint, status, payload, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         status = excluded.status,
         payload = excluded.payload,
         updated_at = excluded.updated_at`,
    )
    this.latestByFingerprintStmt = db.prepare<[string, string], { payload: string }>(
      'SELECT payload FROM bot_suggestions WHERE bot_id = ? AND fingerprint = ? ORDER BY updated_at DESC LIMIT 1',
    )
    this.deleteSuggestionsByBotStmt = db.prepare<[string]>(
      'DELETE FROM bot_suggestions WHERE bot_id = ?',
    )
    this.deleteConfigsByBotStmt = db.prepare<[string]>(
      'DELETE FROM bot_look_around_configs WHERE bot_id = ?',
    )
  }

  getSavedConfig(botId: string): BotLookAroundConfig | undefined {
    const row = this.getConfigStmt.get(botId)
    if (!row) return undefined
    return decode(botLookAroundConfigSchema, JSON.parse(row.payload))
  }

  getConfig(botId: string): BotLookAroundConfig {
    return this.getSavedConfig(botId) ?? defaultBotLookAroundConfig()
  }

  setConfig(botId: string, config: BotLookAroundConfig): BotLookAroundConfig {
    const validated = decode(botLookAroundConfigSchema, config)
    const now = new Date().toISOString()
    this.upsertConfigStmt.run(botId, JSON.stringify(validated), now)
    return validated
  }

  list(botId?: string): BotSuggestion[] {
    if (!this.allCache) {
      const rows = this.listAllStmt.all()
      const suggestions = rows.map((row) => decode(botSuggestionSchema, JSON.parse(row.payload)))
      this.allCache = suggestions
      this.byIdCache = new Map(suggestions.map((item) => [item.id, item]))
    }
    return botId ? this.allCache.filter((item) => item.botId === botId) : this.allCache
  }

  get(id: string): BotSuggestion | undefined {
    if (this.byIdCache) return this.byIdCache.get(id)
    const row = this.getByIdStmt.get(id)
    return row ? decode(botSuggestionSchema, JSON.parse(row.payload)) : undefined
  }

  private persistRow(s: BotSuggestion): void {
    this.upsertSuggestionStmt.run(
      s.id,
      s.botId,
      s.fingerprint,
      s.status,
      JSON.stringify(s),
      s.updatedAt,
    )
  }

  private persist(s: BotSuggestion): void {
    this.persistRow(s)
    this.invalidate()
  }

  propose(
    botId: string,
    input: BotSuggestToolInput,
    nowMs = Date.now(),
  ): { suggestion?: BotSuggestion; deduplicated: boolean; suppressedUntil?: string } {
    const fingerprint = computeBotSuggestionFingerprint(botId, input.title, input.link)
    const latestRow = this.latestByFingerprintStmt.get(botId, fingerprint)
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

  /** Record Useful / Not useful feedback and learned rules. The Bot's own `lookAround.enabled`
   * decides whether Look Around runs, so five Not useful ratings in a row only request a pause. */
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
    const pauseRequested = nextIgnored >= 5
    const validatedConfig = decode(botLookAroundConfigSchema, {
      ...config,
      proactiveRules: existingRules.slice(-50),
      consecutiveIgnoredCount: nextIgnored,
      ...(pauseRequested
        ? {
            autoPausedReason:
              'Paused after 5 consecutive Not useful suggestions. Re-enable anytime in Look around.',
          }
        : feedback === 'useful'
          ? { autoPausedReason: undefined }
          : {}),
    })
    this.db.transaction(() => {
      this.persistRow(updated)
      this.upsertConfigStmt.run(current.botId, JSON.stringify(validatedConfig), now)
    })()
    this.invalidate()
    return { suggestion: updated, config: validatedConfig }
  }

  /** Returns the reason for a requested pause once, and starts counting ratings again. */
  takePauseRequest(botId: string): string | undefined {
    const { autoPausedReason, ...config } = this.getConfig(botId)
    if (!autoPausedReason) return undefined
    this.setConfig(botId, { ...config, consecutiveIgnoredCount: 0 })
    return autoPausedReason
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
    this.db.transaction(() => {
      this.deleteSuggestionsByBotStmt.run(botId)
      this.deleteConfigsByBotStmt.run(botId)
    })()
    this.invalidate()
  }
}
