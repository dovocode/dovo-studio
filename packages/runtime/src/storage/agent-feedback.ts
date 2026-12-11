import { randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  agentFeedbackPreviewSchema,
  decode,
  scrubFeedbackTraceEntries,
  type AgentFeedbackKind,
  type AgentFeedbackPreview,
  type AgentFeedbackTraceEntry,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'

/** Stores agent-initiated scrubbed feedback cards awaiting explicit human Send / Decline approval. */
export class AgentFeedbackStore {
  constructor(private readonly db: Database.Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS agent_feedback_cards (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        status TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `)
  }

  createPreview(input: {
    taskId: string
    kind: AgentFeedbackKind
    title: string
    description: string
    rawTrace: readonly AgentFeedbackTraceEntry[]
    knownSecrets?: readonly string[]
  }): AgentFeedbackPreview {
    const { entries, redactionsApplied } = scrubFeedbackTraceEntries(
      input.rawTrace,
      input.knownSecrets ?? [],
    )
    const preview = decode(agentFeedbackPreviewSchema, {
      id: randomUUID(),
      taskId: input.taskId,
      kind: input.kind,
      title: input.title.trim().slice(0, 200) || 'Agent feedback',
      description: input.description.trim().slice(0, 2000) || 'No description provided.',
      scrubbedTrace: entries,
      redactionsApplied,
      status: 'pending_approval' as const,
      createdAt: new Date().toISOString(),
    })
    this.db
      .prepare(
        'INSERT INTO agent_feedback_cards (id, task_id, status, payload, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(preview.id, preview.taskId, preview.status, JSON.stringify(preview), preview.createdAt)
    return preview
  }

  list(taskId?: string): AgentFeedbackPreview[] {
    const rows = taskId
      ? this.db
          .prepare<[string], { payload: string }>(
            'SELECT payload FROM agent_feedback_cards WHERE task_id = ? ORDER BY created_at DESC',
          )
          .all(taskId)
      : this.db
          .prepare<[], { payload: string }>(
            'SELECT payload FROM agent_feedback_cards ORDER BY created_at DESC',
          )
          .all()
    return rows.map((r) => decode(agentFeedbackPreviewSchema, JSON.parse(r.payload)))
  }

  decide(id: string, decision: 'sent' | 'declined'): AgentFeedbackPreview {
    const row = this.db
      .prepare<[string], { payload: string }>(
        'SELECT payload FROM agent_feedback_cards WHERE id = ?',
      )
      .get(id)
    if (!row) throw new HttpError(404, 'Feedback card not found.')
    const parsed = decode(agentFeedbackPreviewSchema, JSON.parse(row.payload))
    if (parsed.status !== 'pending_approval') {
      throw new HttpError(409, `Feedback card was already ${parsed.status}.`)
    }
    const updated: AgentFeedbackPreview = {
      ...parsed,
      status: decision,
      decidedAt: new Date().toISOString(),
    }
    this.db
      .prepare('UPDATE agent_feedback_cards SET status = ?, payload = ? WHERE id = ?')
      .run(updated.status, JSON.stringify(updated), id)
    return updated
  }
}
