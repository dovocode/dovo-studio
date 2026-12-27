import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'

export const MEMORY_READD_GUARD_TTL_MS = 14 * 24 * 60 * 60 * 1000
const SIMILARITY_THRESHOLD = 0.65

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'your',
  'about',
  'have',
  'will',
  'should',
  'always',
  'never',
  'when',
  'what',
  'where',
  'which',
  'note',
  'user',
  'owner',
])

function extractMemoryTokens(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9_/-]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !STOPWORDS.has(w)),
    ),
  )
}

function tokenJaccardSimilarity(a: readonly string[], b: readonly string[]): number {
  if (!a.length || !b.length) return 0
  const setA = new Set(a)
  const setB = new Set(b)
  let intersection = 0
  for (const t of setA) if (setB.has(t)) intersection++
  const union = setA.size + setB.size - intersection
  return union === 0 ? 0 : intersection / union
}

/** 14-day fuzzy Bot memory re-add guard.
 * Prevents stale long-lived sessions from silently re-inserting facts recently deleted/expired
 * by the owner or nightly review unless the current turn carries verified owner-request provenance. */
export class BotMemoryReaddGuard {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS bot_memory_tombstones (
      id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL,
      normalized_key TEXT NOT NULL,
      tokens_json TEXT NOT NULL,
      removed_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )`)
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_bot_memory_tombstones_bot ON bot_memory_tombstones (bot_id, expires_at)`,
    )
  }

  recordTombstone(botId: string, key: string, content: string, nowMs = Date.now()): void {
    this.pruneExpired(nowMs)
    const normalizedKey = key.trim().toLowerCase()
    const tokens = extractMemoryTokens(content)
    const removedAt = new Date(nowMs).toISOString()
    const expiresAt = new Date(nowMs + MEMORY_READD_GUARD_TTL_MS).toISOString()
    this.db
      .prepare(
        `INSERT INTO bot_memory_tombstones (id, bot_id, normalized_key, tokens_json, removed_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(randomUUID(), botId, normalizedKey, JSON.stringify(tokens), removedAt, expiresAt)
  }

  pruneExpired(nowMs = Date.now()): void {
    this.db
      .prepare('DELETE FROM bot_memory_tombstones WHERE expires_at <= ?')
      .run(new Date(nowMs).toISOString())
  }

  checkWrite(
    botId: string,
    key: string,
    content: string,
    hasVerifiedOwnerRequest: boolean,
    nowMs = Date.now(),
  ):
    | { allowed: true }
    | { allowed: false; matchedKey: string; similarity: number; reason: string } {
    this.pruneExpired(nowMs)
    if (hasVerifiedOwnerRequest) {
      this.clearMatching(botId, key, content, nowMs)
      return { allowed: true }
    }
    const nowIso = new Date(nowMs).toISOString()
    const normalizedKey = key.trim().toLowerCase()
    const candidateTokens = extractMemoryTokens(content)
    const rows = this.db
      .prepare<[string, string], { normalized_key: string; tokens_json: string }>(
        'SELECT normalized_key, tokens_json FROM bot_memory_tombstones WHERE bot_id = ? AND expires_at > ?',
      )
      .all(botId, nowIso)

    for (const row of rows) {
      if (row.normalized_key && row.normalized_key === normalizedKey) {
        return {
          allowed: false,
          matchedKey: row.normalized_key,
          similarity: 1,
          reason: 'Blocked re-adding a memory key deleted within the last 14 days.',
        }
      }
      const deadTokens = JSON.parse(row.tokens_json) as string[]
      const sim = tokenJaccardSimilarity(candidateTokens, deadTokens)
      if (sim >= SIMILARITY_THRESHOLD) {
        return {
          allowed: false,
          matchedKey: row.normalized_key,
          similarity: sim,
          reason:
            'Blocked re-adding a memory note closely matching one deleted within the last 14 days.',
        }
      }
    }
    return { allowed: true }
  }

  clearMatching(botId: string, key: string, content: string, nowMs = Date.now()): void {
    const normalizedKey = key.trim().toLowerCase()
    const candidateTokens = extractMemoryTokens(content)
    const rows = this.db
      .prepare<[string, string], { id: string; normalized_key: string; tokens_json: string }>(
        'SELECT id, normalized_key, tokens_json FROM bot_memory_tombstones WHERE bot_id = ? AND expires_at > ?',
      )
      .all(botId, new Date(nowMs).toISOString())
    for (const row of rows) {
      const deadTokens = JSON.parse(row.tokens_json) as string[]
      if (
        row.normalized_key === normalizedKey ||
        tokenJaccardSimilarity(candidateTokens, deadTokens) >= SIMILARITY_THRESHOLD
      ) {
        this.db.prepare('DELETE FROM bot_memory_tombstones WHERE id = ?').run(row.id)
      }
    }
  }

  deleteByBot(botId: string): void {
    this.db.prepare('DELETE FROM bot_memory_tombstones WHERE bot_id = ?').run(botId)
  }
}
