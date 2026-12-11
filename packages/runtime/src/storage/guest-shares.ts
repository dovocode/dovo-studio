import { randomBytes, randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  canAcceptGuestProposal,
  decode,
  GUEST_SHARE_DEFAULT_TTL_HOURS,
  guestMessageSchema,
  threadGuestShareSchema,
  type GuestMessage,
  type ThreadGuestShare,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'

/** Local SQLite-backed guest thread sharing (24h TTL, max 3 pending guest proposals,
 * owner-only approve/dismiss, zero mandatory cloud account). */
export class GuestShareStore {
  constructor(private readonly db: Database.Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS guest_shares (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        token TEXT NOT NULL UNIQUE,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS guest_messages (
        id TEXT PRIMARY KEY,
        share_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        status TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `)
  }

  private pendingCount(shareId: string): number {
    const row = this.db
      .prepare<[string], { count: number }>(
        "SELECT COUNT(*) as count FROM guest_messages WHERE share_id = ? AND status = 'pending'",
      )
      .get(shareId)
    return row?.count ?? 0
  }

  createShare(input: {
    taskId: string
    label?: string
    allowProposals?: boolean
    ttlHours?: number
  }): ThreadGuestShare {
    const id = randomUUID()
    const token = randomBytes(24).toString('base64url')
    const ttlHours = Math.max(1, Math.min(input.ttlHours ?? GUEST_SHARE_DEFAULT_TTL_HOURS, 168))
    const now = Date.now()
    const share = decode(threadGuestShareSchema, {
      id,
      taskId: input.taskId,
      token,
      ...(input.label?.trim() ? { label: input.label.trim().slice(0, 160) } : {}),
      allowProposals: input.allowProposals ?? true,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlHours * 60 * 60 * 1000).toISOString(),
      pendingCount: 0,
    })
    this.db
      .prepare(
        'INSERT INTO guest_shares (id, task_id, token, payload, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(share.id, share.taskId, share.token, JSON.stringify(share), share.createdAt)
    return share
  }

  listShares(taskId?: string): ThreadGuestShare[] {
    const rows = taskId
      ? this.db
          .prepare<[string], { payload: string }>(
            'SELECT payload FROM guest_shares WHERE task_id = ? ORDER BY created_at DESC',
          )
          .all(taskId)
      : this.db
          .prepare<[], { payload: string }>(
            'SELECT payload FROM guest_shares ORDER BY created_at DESC',
          )
          .all()
    return rows.map((r) => {
      const parsed = decode(threadGuestShareSchema, JSON.parse(r.payload))
      return { ...parsed, pendingCount: this.pendingCount(parsed.id) }
    })
  }

  revokeShare(shareId: string): ThreadGuestShare {
    const row = this.db
      .prepare<[string], { payload: string }>('SELECT payload FROM guest_shares WHERE id = ?')
      .get(shareId)
    if (!row) throw new HttpError(404, 'Guest share link not found.')
    const parsed = decode(threadGuestShareSchema, JSON.parse(row.payload))
    const revoked: ThreadGuestShare = {
      ...parsed,
      revokedAt: parsed.revokedAt ?? new Date().toISOString(),
      pendingCount: this.pendingCount(parsed.id),
    }
    this.db
      .prepare('UPDATE guest_shares SET payload = ? WHERE id = ?')
      .run(JSON.stringify(revoked), shareId)
    return revoked
  }

  proposeMessage(input: {
    token: string
    guestName: string
    text: string
    attachmentNames?: string[]
  }): GuestMessage {
    const row = this.db
      .prepare<[string], { payload: string }>('SELECT payload FROM guest_shares WHERE token = ?')
      .get(input.token)
    if (!row) throw new HttpError(404, 'Guest share link is invalid.')
    const share = decode(threadGuestShareSchema, JSON.parse(row.payload))
    const gate = canAcceptGuestProposal({
      share,
      pendingMessagesCount: this.pendingCount(share.id),
    })
    if (!gate.allowed) throw new HttpError(403, gate.reason)

    const msg = decode(guestMessageSchema, {
      id: randomUUID(),
      shareId: share.id,
      taskId: share.taskId,
      guestName: input.guestName.trim().slice(0, 100) || 'Guest',
      text: input.text.trim().slice(0, 8000),
      ...(input.attachmentNames?.length
        ? { attachmentNames: input.attachmentNames.slice(0, 4) }
        : {}),
      status: 'pending' as const,
      createdAt: new Date().toISOString(),
    })
    this.db
      .prepare(
        'INSERT INTO guest_messages (id, share_id, task_id, status, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(msg.id, msg.shareId, msg.taskId, msg.status, JSON.stringify(msg), msg.createdAt)
    return msg
  }

  listMessages(taskId: string): GuestMessage[] {
    const rows = this.db
      .prepare<[string], { payload: string }>(
        'SELECT payload FROM guest_messages WHERE task_id = ? ORDER BY created_at ASC',
      )
      .all(taskId)
    return rows.map((r) => decode(guestMessageSchema, JSON.parse(r.payload)))
  }

  decideMessage(messageId: string, decision: 'sent' | 'dismissed'): GuestMessage {
    const row = this.db
      .prepare<[string], { payload: string }>('SELECT payload FROM guest_messages WHERE id = ?')
      .get(messageId)
    if (!row) throw new HttpError(404, 'Guest proposed message not found.')
    const parsed = decode(guestMessageSchema, JSON.parse(row.payload))
    if (parsed.status !== 'pending') {
      throw new HttpError(409, `Guest message was already ${parsed.status}.`)
    }
    const updated: GuestMessage = {
      ...parsed,
      status: decision,
      decidedAt: new Date().toISOString(),
    }
    this.db
      .prepare('UPDATE guest_messages SET status = ?, payload = ? WHERE id = ?')
      .run(updated.status, JSON.stringify(updated), messageId)
    return updated
  }
}
