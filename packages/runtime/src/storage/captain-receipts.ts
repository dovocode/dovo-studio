import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import type { CaptainConfig, TaskMetadata } from '@dovo/protocol'

export interface CaptainDeliveryReceiptRow {
  readonly taskId: string
  readonly sessionEpoch: string
  readonly enabled: boolean
  readonly revision: string
  readonly rulesRevision: string
  readonly parentRulesRevision: string
  readonly deliveredAt: string
}

export interface PendingCaptainDelivery {
  readonly taskId: string
  readonly sessionEpoch: string
  readonly enabled: boolean
  readonly revision: string
  readonly rulesRevision: string
  readonly parentRulesRevision: string
}

function hashText(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 24)
}

function stripControlChars(value: string): string {
  let out = ''
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0x7f
    ) {
      continue
    }
    out += value[i]
  }
  return out
}

function sanitizeXmlBlock(value: string, tag: string): string {
  const cleaned = stripControlChars(value)
  const pattern = new RegExp(`</${tag}\\s*>`, 'gi')
  return cleaned.replace(pattern, `<\\/${tag}>`)
}

function buildCaptainContextBlock(captain: CaptainConfig): string {
  const rules = captain.rules?.trim()
  const lines = [
    '<captain_context>',
    'You are acting as a Captain coordinating work in this Dovo thread.',
    '- Prefer Dovo `subagent_spawn` (use `execution: "worktree"` for code edits and `permission: "read-only"` for audits or reviews) instead of hidden provider-native subagents so workers, branches, diffs, and approvals stay visible in the Crew cockpit.',
    '- Answer routine worker questions with `subagent_answer` when user intent or Crew Rules clearly resolve them. Escalate permissions, secrets, or product choices to the user (omit `answers` to escalate).',
    '- When workers finish in isolated worktrees, inspect their results and explicitly integrate or summarize their branches before reporting done.',
    `- Watched thread wake mode: ${captain.wake ?? 'manual'}.`,
  ]
  if (captain.briefId) {
    lines.push(`- Bound Brief plan ID: ${captain.briefId}.`)
  }
  if (captain.missionProgramId) {
    lines.push(`- Bound Mission Program guardrail ID: ${captain.missionProgramId}.`)
  }
  if (rules) {
    lines.push('<crew_rules>', sanitizeXmlBlock(rules, 'crew_rules'), '</crew_rules>')
  }
  lines.push('</captain_context>')
  return lines.join('\n')
}

function buildCaptainUpdateBlock(captain: CaptainConfig): string {
  const rules = captain.rules?.trim()
  const lines = [
    '<captain_update>',
    'Captain settings were updated for this thread. Apply these current settings from this turn forward.',
    `- Watched thread wake mode: ${captain.wake ?? 'manual'}.`,
  ]
  if (captain.briefId) {
    lines.push(`- Bound Brief plan ID: ${captain.briefId}.`)
  }
  if (captain.missionProgramId) {
    lines.push(`- Bound Mission Program guardrail ID: ${captain.missionProgramId}.`)
  }
  if (rules) {
    lines.push('<crew_rules>', sanitizeXmlBlock(rules, 'crew_rules'), '</crew_rules>')
  } else {
    lines.push('- Crew Rules: none set.')
  }
  lines.push('</captain_update>')
  return lines.join('\n')
}

function buildCaptainDeactivatedBlock(): string {
  return [
    '<captain_mode_deactivated>',
    'Captain mode has been disabled for this thread. Resume acting as a standard direct thread unless re-enabled.',
    '</captain_mode_deactivated>',
  ].join('\n')
}

function buildDelegatedCrewRulesBlock(parentRules: string): string {
  return [
    '<captain_crew_rules>',
    'Follow these Crew Rules from your parent Captain thread for this delegated work:',
    sanitizeXmlBlock(parentRules.trim(), 'captain_crew_rules'),
    '</captain_crew_rules>',
  ].join('\n')
}

/** Tracks per-session-epoch delivery of Captain posture, updates, deactivation notices, and
 * delegated child Crew Rules without mutating provider session fingerprints or tool catalogs. */
export class CaptainReceiptStore {
  constructor(private readonly db: Database.Database) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS captain_delivery_receipts (
        task_id TEXT NOT NULL,
        session_epoch TEXT NOT NULL,
        enabled INTEGER NOT NULL,
        revision TEXT NOT NULL,
        rules_revision TEXT NOT NULL,
        parent_rules_revision TEXT NOT NULL DEFAULT '',
        delivered_at TEXT NOT NULL,
        PRIMARY KEY (task_id, session_epoch)
      );
      CREATE INDEX IF NOT EXISTS captain_delivery_receipts_task
        ON captain_delivery_receipts(task_id);

      CREATE TABLE IF NOT EXISTS captain_session_epochs (
        task_id TEXT PRIMARY KEY,
        epoch INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
    `)
  }

  currentEpochNumber(taskId: string): number {
    const row = this.db
      .prepare('SELECT epoch FROM captain_session_epochs WHERE task_id = ?')
      .get(taskId) as { epoch?: number } | undefined
    return typeof row?.epoch === 'number' ? row.epoch : 0
  }

  bumpEpoch(taskId: string): number {
    const next = this.currentEpochNumber(taskId) + 1
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO captain_session_epochs (task_id, epoch, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(task_id) DO UPDATE SET epoch = excluded.epoch, updated_at = excluded.updated_at`,
      )
      .run(taskId, next, now)
    return next
  }

  sessionEpochKey(
    taskId: string,
    sessionId: string | undefined,
    activeCompactionCount: number,
    epochOverride?: number,
  ): string {
    const epoch = epochOverride ?? this.currentEpochNumber(taskId)
    return `${sessionId || 'fresh'}:${epoch}:${activeCompactionCount}`
  }

  getReceipt(taskId: string, sessionEpoch: string): CaptainDeliveryReceiptRow | undefined {
    const row = this.db
      .prepare(
        'SELECT * FROM captain_delivery_receipts WHERE task_id = ? AND session_epoch = ? LIMIT 1',
      )
      .get(taskId, sessionEpoch) as Record<string, unknown> | undefined
    if (!row) return undefined
    return {
      taskId: String(row.task_id),
      sessionEpoch: String(row.session_epoch),
      enabled: Number(row.enabled) === 1,
      revision: String(row.revision),
      rulesRevision: String(row.rules_revision),
      parentRulesRevision:
        typeof row.parent_rules_revision === 'string' ? row.parent_rules_revision : '',
      deliveredAt: String(row.delivered_at),
    }
  }

  prepareTurnContext(input: {
    readonly task: Pick<TaskMetadata, 'id' | 'bot' | 'captain' | 'delegation'>
    readonly parentCaptain?: CaptainConfig
    readonly sessionEpoch: string
  }): { readonly prefix: string; readonly pending?: PendingCaptainDelivery } {
    const { task, parentCaptain, sessionEpoch } = input
    if (task.bot) return { prefix: '' }

    const prior = this.getReceipt(task.id, sessionEpoch)
    const blocks: string[] = []
    let nextEnabled = prior?.enabled ?? false
    let nextRevision = prior?.revision ?? ''
    let nextRulesRevision = prior?.rulesRevision ?? ''
    let nextParentRulesRevision = prior?.parentRulesRevision ?? ''
    let changed = false

    // 1. Thread's own Captain posture (context, update, or one-time deactivation).
    if (task.captain) {
      const rulesHash = hashText(
        JSON.stringify([
          task.captain.rules?.trim() ?? '',
          task.captain.wake ?? 'manual',
          task.captain.briefId ?? '',
          task.captain.missionProgramId ?? '',
        ]),
      )
      if (task.captain.enabled) {
        if (!prior || !prior.enabled) {
          blocks.push(buildCaptainContextBlock(task.captain))
          nextEnabled = true
          nextRevision = task.captain.revision
          nextRulesRevision = rulesHash
          changed = true
        } else if (prior.revision !== task.captain.revision || prior.rulesRevision !== rulesHash) {
          blocks.push(buildCaptainUpdateBlock(task.captain))
          nextEnabled = true
          nextRevision = task.captain.revision
          nextRulesRevision = rulesHash
          changed = true
        }
      } else if (prior?.enabled) {
        blocks.push(buildCaptainDeactivatedBlock())
        nextEnabled = false
        nextRevision = task.captain.revision
        nextRulesRevision = rulesHash
        changed = true
      }
    }

    // 2. Delegated child rules inheritance (ONLY for verified delegated children, never attached threads).
    const parentRules =
      task.delegation?.parentTaskId && parentCaptain?.enabled ? parentCaptain.rules?.trim() : ''
    if (parentRules) {
      const parentHash = hashText(parentRules)
      if (nextParentRulesRevision !== parentHash) {
        blocks.push(buildDelegatedCrewRulesBlock(parentRules))
        nextParentRulesRevision = parentHash
        changed = true
      }
    }

    if (!blocks.length || !changed) return { prefix: '' }
    return {
      prefix: blocks.join('\n\n'),
      pending: {
        taskId: task.id,
        sessionEpoch,
        enabled: nextEnabled,
        revision: nextRevision,
        rulesRevision: nextRulesRevision,
        parentRulesRevision: nextParentRulesRevision,
      },
    }
  }

  commitReceipt(pending: PendingCaptainDelivery, sessionEpochOverride?: string) {
    const now = new Date().toISOString()
    const epoch = sessionEpochOverride ?? pending.sessionEpoch
    this.db
      .prepare(
        `INSERT INTO captain_delivery_receipts (
           task_id, session_epoch, enabled, revision, rules_revision, parent_rules_revision, delivered_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(task_id, session_epoch) DO UPDATE SET
           enabled = excluded.enabled,
           revision = excluded.revision,
           rules_revision = excluded.rules_revision,
           parent_rules_revision = excluded.parent_rules_revision,
           delivered_at = excluded.delivered_at`,
      )
      .run(
        pending.taskId,
        epoch,
        pending.enabled ? 1 : 0,
        pending.revision,
        pending.rulesRevision,
        pending.parentRulesRevision,
        now,
      )
  }

  /** When a fresh turn receives its provider `sessionId`, re-key the committed receipt so the
   * next resumed turn in that session does not re-inject `<captain_context>`. */
  backfillSessionEpoch(taskId: string, fromEpoch: string, toEpoch: string) {
    if (!fromEpoch || !toEpoch || fromEpoch === toEpoch) return
    const existing = this.getReceipt(taskId, fromEpoch)
    if (!existing) return
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO captain_delivery_receipts (
             task_id, session_epoch, enabled, revision, rules_revision, parent_rules_revision, delivered_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(task_id, session_epoch) DO UPDATE SET
             enabled = excluded.enabled,
             revision = excluded.revision,
             rules_revision = excluded.rules_revision,
             parent_rules_revision = excluded.parent_rules_revision,
             delivered_at = excluded.delivered_at`,
        )
        .run(
          existing.taskId,
          toEpoch,
          existing.enabled ? 1 : 0,
          existing.revision,
          existing.rulesRevision,
          existing.parentRulesRevision,
          existing.deliveredAt,
        )
      this.db
        .prepare('DELETE FROM captain_delivery_receipts WHERE task_id = ? AND session_epoch = ?')
        .run(taskId, fromEpoch)
    })()
  }

  forgetTasks(taskIds: readonly string[]) {
    if (!taskIds.length) return
    this.db.transaction(() => {
      const delReceipts = this.db.prepare('DELETE FROM captain_delivery_receipts WHERE task_id = ?')
      const delEpochs = this.db.prepare('DELETE FROM captain_session_epochs WHERE task_id = ?')
      for (const taskId of taskIds) {
        delReceipts.run(taskId)
        delEpochs.run(taskId)
      }
    })()
  }
}
