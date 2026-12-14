import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  botAccessRequestSchema,
  botExternalTrustPolicySchema,
  decode,
  defaultBotExternalTrustPolicy,
  evaluateExternalTriggerTrust,
  type BotAccessRequest,
  type BotExternalTrustPolicy,
  type ExternalExecutionMode,
  type LocalConnectorKind,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'

const WEBHOOK_REPLAY_WINDOW_SEC = 300
const DUAL_KEY_GRACE_MS = 24 * 60 * 60 * 1000
const MAX_NONCES = 2000

export interface SignedWebhookConfig {
  id: string
  botId: string
  label: string
  primarySecret: string
  secondarySecret?: string
  secondaryExpiresAt?: string
  createdAt: string
}

export function computeWebhookSignature(
  secret: string,
  timestampSec: number,
  rawBody: string,
): string {
  return 'sha256=' + createHmac('sha256', secret).update(`${timestampSec}.${rawBody}`).digest('hex')
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

/** Local-first External Connectors & "Who can ask" Trust Store.
 * Zero mandatory cloud relay — supports Slack Socket Mode, local-direct Google OAuth,
 * GitHub/Linear polling, MCP events, and signed LAN/Tailscale/NetBird webhooks. */
export class ExternalTrustAndConnectorStore {
  private _revision = 0
  private accessRequestsCache?: BotAccessRequest[]
  get revision() {
    return this._revision
  }
  private invalidateAccessRequests() {
    this.accessRequestsCache = undefined
    this._revision++
  }
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS bot_external_trust (
      bot_id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
    db.exec(`CREATE TABLE IF NOT EXISTS bot_access_requests (
      id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL,
      connector TEXT NOT NULL,
      external_user_id TEXT NOT NULL,
      status TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`)
    db.exec(`CREATE TABLE IF NOT EXISTS bot_signed_webhooks (
      id TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL,
      label TEXT NOT NULL,
      primary_secret TEXT NOT NULL,
      secondary_secret TEXT,
      secondary_expires_at TEXT,
      created_at TEXT NOT NULL
    )`)
    db.exec(`CREATE TABLE IF NOT EXISTS bot_webhook_deliveries (
      id TEXT PRIMARY KEY,
      hook_id TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      status TEXT NOT NULL,
      redacted_preview TEXT NOT NULL,
      received_at TEXT NOT NULL
    )`)
    db.exec(`CREATE TABLE IF NOT EXISTS bot_webhook_nonces (
      nonce_key TEXT PRIMARY KEY,
      bot_id TEXT NOT NULL,
      expires_at_ms INTEGER NOT NULL
    )`)
    db.exec(
      `CREATE INDEX IF NOT EXISTS idx_bot_webhook_nonces_exp ON bot_webhook_nonces (expires_at_ms)`,
    )
  }

  getPolicy(botId: string): BotExternalTrustPolicy {
    const row = this.db
      .prepare<[string], { payload: string }>(
        'SELECT payload FROM bot_external_trust WHERE bot_id = ?',
      )
      .get(botId)
    return row
      ? decode(botExternalTrustPolicySchema, JSON.parse(row.payload))
      : defaultBotExternalTrustPolicy()
  }

  setPolicy(botId: string, policy: BotExternalTrustPolicy): BotExternalTrustPolicy {
    const validated = decode(botExternalTrustPolicySchema, policy)
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO bot_external_trust (bot_id, payload, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(bot_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run(botId, JSON.stringify(validated), now)
    return validated
  }

  listAccessRequests(botId?: string): BotAccessRequest[] {
    if (!this.accessRequestsCache) {
      const rows = this.db
        .prepare<[], { payload: string }>(
          'SELECT payload FROM bot_access_requests ORDER BY created_at DESC',
        )
        .all()
      this.accessRequestsCache = rows.map((r) =>
        decode(botAccessRequestSchema, JSON.parse(r.payload)),
      )
    }
    if (!botId) return this.accessRequestsCache
    return this.accessRequestsCache.filter((request) => request.botId === botId)
  }

  evaluateIncomingSender(input: {
    botId: string
    connector: LocalConnectorKind
    externalUserId: string
    senderName: string
    preview: string
    isOwner: boolean
  }): {
    allowed: boolean
    executionMode?: ExternalExecutionMode
    accessRequest?: BotAccessRequest
    reason?: string
  } {
    const policy = this.getPolicy(input.botId)
    const existingPending = this.db
      .prepare<[string, string, string], { id: string }>(
        `SELECT id FROM bot_access_requests
         WHERE bot_id = ? AND connector = ? AND external_user_id = ? AND status = 'pending' LIMIT 1`,
      )
      .get(input.botId, input.connector, input.externalUserId)

    const decision = evaluateExternalTriggerTrust({
      policy,
      connector: input.connector,
      externalUserId: input.externalUserId,
      isOwner: input.isOwner,
      hasExistingPendingRequest: Boolean(existingPending),
    })

    if (decision.allowed) {
      return { allowed: true, executionMode: decision.executionMode }
    }

    let accessRequest: BotAccessRequest | undefined
    if (decision.queueAccessRequest) {
      const now = new Date().toISOString()
      accessRequest = decode(botAccessRequestSchema, {
        id: randomUUID(),
        botId: input.botId,
        connector: input.connector,
        externalUserId: input.externalUserId,
        senderName: input.senderName.slice(0, 160) || input.externalUserId,
        preview: input.preview.slice(0, 280),
        status: 'pending',
        revision: randomUUID(),
        createdAt: now,
      })
      this.db
        .prepare(
          `INSERT INTO bot_access_requests
            (id, bot_id, connector, external_user_id, status, payload, created_at)
           VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
        )
        .run(
          accessRequest.id,
          accessRequest.botId,
          accessRequest.connector,
          accessRequest.externalUserId,
          JSON.stringify(accessRequest),
          now,
        )
      this.invalidateAccessRequests()
    }

    return { allowed: false, accessRequest, reason: decision.reason }
  }

  decideAccessRequest(
    requestId: string,
    decision: 'allow-once' | 'allow-sender' | 'deny',
    executionMode: ExternalExecutionMode = 'review-first',
    onAllowed?: (request: BotAccessRequest) => void,
  ): BotAccessRequest {
    return this.db.transaction(() => {
      const row = this.db
        .prepare<[string], { payload: string }>(
          'SELECT payload FROM bot_access_requests WHERE id = ?',
        )
        .get(requestId)
      if (!row) throw new HttpError(404, 'Access request not found.')
      const current = decode(botAccessRequestSchema, JSON.parse(row.payload))
      const nextStatus = decision === 'deny' ? 'denied' : 'allowed'
      if (current.status !== 'pending') {
        if (
          current.status === nextStatus &&
          (current.decision === decision || (!current.decision && decision !== 'allow-once'))
        )
          return current
        throw new HttpError(
          409,
          'This request was already decided. Refresh to see the current access.',
        )
      }
      const updated: BotAccessRequest = {
        ...current,
        decision,
        status: nextStatus,
        revision: randomUUID(),
      }
      this.db
        .prepare('UPDATE bot_access_requests SET status = ?, payload = ? WHERE id = ?')
        .run(nextStatus, JSON.stringify(updated), requestId)
      this.invalidateAccessRequests()

      if (decision === 'allow-sender') {
        const policy = this.getPolicy(current.botId)
        if (policy.mode === 'owner-only' && policy.allowedSenders.length)
          throw new HttpError(409, 'Review the saved sender list before enabling external access.')
        const exists = policy.allowedSenders.some(
          (s) => s.connector === current.connector && s.externalUserId === current.externalUserId,
        )
        if (!exists) {
          this.setPolicy(current.botId, {
            mode: 'allowlist',
            allowedSenders: [
              ...policy.allowedSenders,
              {
                connector: current.connector,
                externalUserId: current.externalUserId,
                displayName: current.senderName,
                executionMode,
                addedAt: new Date().toISOString(),
              },
            ],
          })
        }
      }
      if (nextStatus === 'allowed') onAllowed?.(updated)
      return updated
    })()
  }

  // --- Signed Local/VPN Webhooks (Dual-key rotation + HMAC-SHA256 + replay check) ---

  createWebhook(botId: string, label: string): SignedWebhookConfig {
    const hook: SignedWebhookConfig = {
      id: randomUUID(),
      botId,
      label: label.trim().slice(0, 120) || 'Signed webhook',
      primarySecret: randomBytes(32).toString('hex'),
      createdAt: new Date().toISOString(),
    }
    this.db
      .prepare(
        `INSERT INTO bot_signed_webhooks (id, bot_id, label, primary_secret, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(hook.id, hook.botId, hook.label, hook.primarySecret, hook.createdAt)
    return hook
  }

  rotateWebhookKey(hookId: string, nowMs = Date.now()): SignedWebhookConfig {
    const row = this.db
      .prepare<
        [string],
        { id: string; bot_id: string; label: string; primary_secret: string; created_at: string }
      >(
        'SELECT id, bot_id, label, primary_secret, created_at FROM bot_signed_webhooks WHERE id = ?',
      )
      .get(hookId)
    if (!row) throw new HttpError(404, 'Webhook not found.')
    const nextPrimary = randomBytes(32).toString('hex')
    const expiresAt = new Date(nowMs + DUAL_KEY_GRACE_MS).toISOString()
    this.db
      .prepare(
        `UPDATE bot_signed_webhooks
         SET primary_secret = ?, secondary_secret = ?, secondary_expires_at = ?
         WHERE id = ?`,
      )
      .run(nextPrimary, row.primary_secret, expiresAt, hookId)
    return {
      id: row.id,
      botId: row.bot_id,
      label: row.label,
      primarySecret: nextPrimary,
      secondarySecret: row.primary_secret,
      secondaryExpiresAt: expiresAt,
      createdAt: row.created_at,
    }
  }

  getWebhookBotId(hookId: string): string | undefined {
    const row = this.db
      .prepare<[string], { bot_id: string }>('SELECT bot_id FROM bot_signed_webhooks WHERE id = ?')
      .get(hookId)
    return row?.bot_id
  }

  verifySignedWebhookDelivery(input: {
    botId: string
    hookId: string
    timestampHeader: string | undefined
    signatureHeader: string | undefined
    nonceHeader?: string | undefined
    rawBody: string
    nowMs?: number
  }):
    | { ok: true; usedSecondaryKey: boolean }
    | { ok: false; status: 401 | 404 | 409; error: string } {
    const nowMs = input.nowMs ?? Date.now()
    const row = this.db
      .prepare<
        [string, string],
        {
          primary_secret: string
          secondary_secret: string | null
          secondary_expires_at: string | null
        }
      >(
        'SELECT primary_secret, secondary_secret, secondary_expires_at FROM bot_signed_webhooks WHERE id = ? AND bot_id = ?',
      )
      .get(input.hookId, input.botId)
    if (!row) return { ok: false, status: 404, error: 'Webhook not found.' }

    const tsSec = Number(input.timestampHeader)
    if (
      !Number.isFinite(tsSec) ||
      Math.abs(Math.floor(nowMs / 1000) - tsSec) > WEBHOOK_REPLAY_WINDOW_SEC
    ) {
      return { ok: false, status: 401, error: 'Webhook timestamp outside 300s replay window.' }
    }
    if (!input.signatureHeader) {
      return { ok: false, status: 401, error: 'Missing X-Dovo-Signature-256 header.' }
    }

    const expectedPrimary = computeWebhookSignature(row.primary_secret, tsSec, input.rawBody)
    let matchedPrimary = safeEqual(expectedPrimary, input.signatureHeader)
    let matchedSecondary = false
    if (!matchedPrimary && row.secondary_secret && row.secondary_expires_at) {
      const expMs = Date.parse(row.secondary_expires_at)
      if (Number.isFinite(expMs) && expMs > nowMs) {
        const expectedSecondary = computeWebhookSignature(
          row.secondary_secret,
          tsSec,
          input.rawBody,
        )
        matchedSecondary = safeEqual(expectedSecondary, input.signatureHeader)
      }
    }
    if (!matchedPrimary && !matchedSecondary) {
      return { ok: false, status: 401, error: 'Invalid webhook HMAC signature.' }
    }

    const nonceKey = `${input.hookId}:${input.nonceHeader ?? input.signatureHeader}:${tsSec}`
    const nonceExpiresAtMs = nowMs + (WEBHOOK_REPLAY_WINDOW_SEC + 60) * 1000
    const preview = input.rawBody
      .replace(/(?:token|secret|password|key)["']?\s*[:=]\s*["']?[^\s,"'}]+/gi, '[REDACTED]')
      .slice(0, 2000)

    const recorded = this.db.transaction((): boolean => {
      this.db.prepare('DELETE FROM bot_webhook_nonces WHERE expires_at_ms <= ?').run(nowMs)
      const inserted = this.db
        .prepare(
          `INSERT OR IGNORE INTO bot_webhook_nonces (nonce_key, bot_id, expires_at_ms)
           VALUES (?, ?, ?)`,
        )
        .run(nonceKey, input.botId, nonceExpiresAtMs)
      if (inserted.changes === 0) return false
      this.db
        .prepare(
          `DELETE FROM bot_webhook_nonces
           WHERE nonce_key NOT IN (
             SELECT nonce_key FROM bot_webhook_nonces ORDER BY expires_at_ms DESC LIMIT ?
           )`,
        )
        .run(MAX_NONCES)
      this.db
        .prepare(
          `INSERT INTO bot_webhook_deliveries (id, hook_id, bot_id, status, redacted_preview, received_at)
           VALUES (?, ?, ?, 'accepted', ?, ?)`,
        )
        .run(randomUUID(), input.hookId, input.botId, preview, new Date(nowMs).toISOString())
      return true
    })()

    if (!recorded) {
      return { ok: false, status: 409, error: 'Duplicate webhook delivery (replay rejected).' }
    }

    return { ok: true, usedSecondaryKey: matchedSecondary }
  }

  deleteByBot(botId: string): void {
    this.db.prepare('DELETE FROM bot_external_trust WHERE bot_id = ?').run(botId)
    this.db.prepare('DELETE FROM bot_access_requests WHERE bot_id = ?').run(botId)
    this.db.prepare('DELETE FROM bot_signed_webhooks WHERE bot_id = ?').run(botId)
    this.db.prepare('DELETE FROM bot_webhook_deliveries WHERE bot_id = ?').run(botId)
    this.db.prepare('DELETE FROM bot_webhook_nonces WHERE bot_id = ?').run(botId)
    this.invalidateAccessRequests()
  }
}
