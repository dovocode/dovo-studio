import type Database from 'better-sqlite3'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import {
  BRIEF_DEFAULT_DECISIONS_PATH,
  BRIEF_DEFAULT_PAGES_PATH,
  BRIEF_PROTOTYPE_MAX_BYTES,
  canTransitionBriefWorkStatus,
  computeBriefContentHash,
  nextDecisionKey,
  slugifyBriefSegment,
  type Brief,
  type BriefComment,
  type BriefCommentTargetKind,
  type BriefDecision,
  type BriefDecisionStatus,
  type BriefDeliveryKind,
  type BriefDeliveryReceipt,
  type BriefDiagnostic,
  type BriefExternalGrant,
  type BriefForgeLink,
  type BriefGitSyncState,
  type BriefPage,
  type BriefPrototype,
  type BriefPrototypeFile,
  type BriefPrototypeStatus,
  type BriefWorkAttempt,
  type BriefWorkItem,
  type BriefWorkStatus,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

function parseJsonArray<T>(raw: unknown, fallback: T[] = []): T[] {
  if (typeof raw !== 'string' || !raw) return fallback
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as T[]) : fallback
  } catch {
    return fallback
  }
}

export interface GitIndexedRecord {
  repositoryId: string
  ref: string
  commitSha: string
  filePath: string
  kind: 'decision' | 'page'
  recordId: string
  parsed: Record<string, unknown>
  indexedAt: string
}

export class BriefStore {
  revision = 0

  constructor(private readonly db: Database.Database) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS briefs (
        id TEXT PRIMARY KEY,
        repository_id TEXT,
        slug TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        designated_ref TEXT,
        decisions_path TEXT NOT NULL,
        pages_path TEXT NOT NULL,
        revision INTEGER NOT NULL,
        archived_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS briefs_repo ON briefs(repository_id, archived_at);

      CREATE TABLE IF NOT EXISTS brief_decisions (
        id TEXT PRIMARY KEY,
        brief_id TEXT NOT NULL,
        decision_key TEXT NOT NULL,
        title TEXT NOT NULL,
        ruling TEXT NOT NULL,
        body TEXT NOT NULL,
        status TEXT NOT NULL,
        owner TEXT,
        supersedes_json TEXT NOT NULL,
        superseded_by TEXT,
        source_task_id TEXT,
        source_message_id TEXT,
        source_question_id TEXT,
        promoted_commit_sha TEXT,
        promoted_path TEXT,
        content_hash TEXT,
        revision INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS brief_decisions_brief ON brief_decisions(brief_id, decision_key);

      CREATE TABLE IF NOT EXISTS brief_git_index (
        repository_id TEXT NOT NULL,
        ref TEXT NOT NULL,
        commit_sha TEXT NOT NULL,
        file_path TEXT NOT NULL,
        kind TEXT NOT NULL,
        record_id TEXT NOT NULL,
        parsed_json TEXT NOT NULL,
        indexed_at TEXT NOT NULL,
        PRIMARY KEY (repository_id, ref, file_path)
      );
      CREATE INDEX IF NOT EXISTS brief_git_index_lookup ON brief_git_index(repository_id, ref, kind);

      CREATE TABLE IF NOT EXISTS brief_git_sync_state (
        repository_id TEXT NOT NULL,
        ref TEXT NOT NULL,
        last_sha TEXT,
        last_synced_at TEXT,
        last_error TEXT,
        diagnostics_json TEXT NOT NULL,
        PRIMARY KEY (repository_id, ref)
      );

      CREATE TABLE IF NOT EXISTS brief_delivery_receipts (
        task_id TEXT NOT NULL,
        brief_id TEXT NOT NULL,
        decision_key TEXT NOT NULL,
        revision_key TEXT NOT NULL,
        delivered_at TEXT NOT NULL,
        delivery_kind TEXT NOT NULL,
        PRIMARY KEY (task_id, decision_key, revision_key)
      );
      CREATE INDEX IF NOT EXISTS brief_receipts_brief_decision ON brief_delivery_receipts(brief_id, decision_key);
      CREATE INDEX IF NOT EXISTS brief_receipts_task ON brief_delivery_receipts(task_id, brief_id);

      CREATE TABLE IF NOT EXISTS brief_delivery_receipts_v2 (
        task_id TEXT NOT NULL,
        brief_id TEXT NOT NULL,
        decision_key TEXT NOT NULL,
        revision_key TEXT NOT NULL,
        session_epoch TEXT NOT NULL DEFAULT '',
        delivered_at TEXT NOT NULL,
        delivery_kind TEXT NOT NULL,
        PRIMARY KEY (task_id, brief_id, decision_key, revision_key, session_epoch)
      );
      CREATE INDEX IF NOT EXISTS brief_receipts_v2_brief_decision ON brief_delivery_receipts_v2(brief_id, decision_key);
      CREATE INDEX IF NOT EXISTS brief_receipts_v2_task ON brief_delivery_receipts_v2(task_id, brief_id);

      CREATE TABLE IF NOT EXISTS brief_pages (
        id TEXT PRIMARY KEY,
        brief_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        promoted_commit_sha TEXT,
        promoted_path TEXT,
        revision INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS brief_pages_brief ON brief_pages(brief_id, slug);

      CREATE TABLE IF NOT EXISTS brief_comments (
        id TEXT PRIMARY KEY,
        brief_id TEXT NOT NULL,
        target_kind TEXT NOT NULL,
        target_id TEXT NOT NULL,
        anchor_key TEXT,
        author TEXT NOT NULL,
        body TEXT NOT NULL,
        resolved_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS brief_comments_brief ON brief_comments(brief_id, target_kind, target_id);

      CREATE TABLE IF NOT EXISTS brief_work_items (
        id TEXT PRIMARY KEY,
        brief_id TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        status TEXT NOT NULL,
        decision_keys_json TEXT NOT NULL,
        assignee TEXT,
        active_task_id TEXT,
        revision INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS brief_work_brief ON brief_work_items(brief_id, status);

      CREATE TABLE IF NOT EXISTS brief_work_attempts (
        id TEXT PRIMARY KEY,
        work_item_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        status TEXT NOT NULL,
        summary TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS brief_attempts_work ON brief_work_attempts(work_item_id, created_at);

      CREATE TABLE IF NOT EXISTS brief_prototypes (
        id TEXT PRIMARY KEY,
        brief_id TEXT NOT NULL,
        title TEXT NOT NULL,
        version INTEGER NOT NULL,
        status TEXT NOT NULL,
        entry_path TEXT NOT NULL,
        source_task_id TEXT,
        source_artifact_id TEXT,
        source_revision INTEGER,
        byte_size INTEGER NOT NULL,
        file_count INTEGER NOT NULL,
        revision INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS brief_prototypes_brief ON brief_prototypes(brief_id, version);

      CREATE TABLE IF NOT EXISTS brief_prototype_files (
        prototype_id TEXT NOT NULL,
        path TEXT NOT NULL,
        media_type TEXT NOT NULL,
        content TEXT NOT NULL,
        PRIMARY KEY (prototype_id, path)
      );

      CREATE TABLE IF NOT EXISTS brief_forge_links (
        id TEXT PRIMARY KEY,
        brief_id TEXT NOT NULL,
        work_item_id TEXT,
        provider TEXT NOT NULL,
        issue_id TEXT NOT NULL,
        issue_key TEXT,
        title TEXT,
        url TEXT NOT NULL,
        state TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS brief_forge_links_brief ON brief_forge_links(brief_id, work_item_id);

      CREATE TABLE IF NOT EXISTS brief_external_grants (
        id TEXT PRIMARY KEY,
        brief_id TEXT NOT NULL,
        label TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        revoked_at TEXT
      );
      CREATE INDEX IF NOT EXISTS brief_grants_brief ON brief_external_grants(brief_id);

      CREATE TABLE IF NOT EXISTS brief_action_receipts (
        scope TEXT NOT NULL,
        request_id TEXT NOT NULL,
        result_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (scope, request_id)
      );
    `)
  }

  private bump() {
    this.revision += 1
  }

  private mapBrief(row: Record<string, unknown>): Brief {
    return {
      id: String(row.id),
      ...(row.repository_id ? { repositoryId: String(row.repository_id) } : {}),
      slug: String(row.slug),
      title: String(row.title),
      summary: String(row.summary),
      ...(row.designated_ref ? { designatedRef: String(row.designated_ref) } : {}),
      decisionsPath: String(row.decisions_path),
      pagesPath: String(row.pages_path),
      revision: Number(row.revision),
      ...(row.archived_at ? { archivedAt: String(row.archived_at) } : {}),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }
  }

  private mapDecision(row: Record<string, unknown>): BriefDecision {
    return {
      id: String(row.id),
      briefId: String(row.brief_id),
      decisionKey: String(row.decision_key),
      title: String(row.title),
      ruling: String(row.ruling),
      body: String(row.body),
      status: String(row.status) as BriefDecisionStatus,
      ...(row.owner ? { owner: String(row.owner) } : {}),
      supersedes: parseJsonArray<string>(row.supersedes_json),
      ...(row.superseded_by ? { supersededBy: String(row.superseded_by) } : {}),
      ...(row.source_task_id ? { sourceTaskId: String(row.source_task_id) } : {}),
      ...(row.source_message_id ? { sourceMessageId: String(row.source_message_id) } : {}),
      ...(row.source_question_id ? { sourceQuestionId: String(row.source_question_id) } : {}),
      ...(row.promoted_commit_sha ? { promotedCommitSha: String(row.promoted_commit_sha) } : {}),
      ...(row.promoted_path ? { promotedPath: String(row.promoted_path) } : {}),
      ...(row.content_hash ? { contentHash: String(row.content_hash) } : {}),
      source: 'local',
      revision: Number(row.revision),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }
  }

  private mapPage(row: Record<string, unknown>): BriefPage {
    return {
      id: String(row.id),
      briefId: String(row.brief_id),
      slug: String(row.slug),
      title: String(row.title),
      body: String(row.body),
      ...(row.promoted_commit_sha ? { promotedCommitSha: String(row.promoted_commit_sha) } : {}),
      ...(row.promoted_path ? { promotedPath: String(row.promoted_path) } : {}),
      source: 'local',
      revision: Number(row.revision),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }
  }

  private mapComment(row: Record<string, unknown>): BriefComment {
    return {
      id: String(row.id),
      briefId: String(row.brief_id),
      targetKind: String(row.target_kind) as BriefCommentTargetKind,
      targetId: String(row.target_id),
      ...(row.anchor_key ? { anchorKey: String(row.anchor_key) } : {}),
      author: String(row.author),
      body: String(row.body),
      ...(row.resolved_at ? { resolvedAt: String(row.resolved_at) } : {}),
      createdAt: String(row.created_at),
    }
  }

  private mapAttempt(row: Record<string, unknown>): BriefWorkAttempt {
    return {
      id: String(row.id),
      workItemId: String(row.work_item_id),
      taskId: String(row.task_id),
      status: String(row.status),
      ...(row.summary ? { summary: String(row.summary) } : {}),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }
  }

  private mapForgeLink(row: Record<string, unknown>): BriefForgeLink {
    return {
      id: String(row.id),
      briefId: String(row.brief_id),
      ...(row.work_item_id ? { workItemId: String(row.work_item_id) } : {}),
      provider: String(row.provider),
      issueId: String(row.issue_id),
      ...(row.issue_key ? { issueKey: String(row.issue_key) } : {}),
      ...(row.title ? { title: String(row.title) } : {}),
      url: String(row.url),
      ...(row.state ? { state: String(row.state) } : {}),
      createdAt: String(row.created_at),
    }
  }

  private mapPrototype(row: Record<string, unknown>): BriefPrototype {
    return {
      id: String(row.id),
      briefId: String(row.brief_id),
      title: String(row.title),
      version: Number(row.version),
      status: String(row.status) as BriefPrototypeStatus,
      entryPath: String(row.entry_path),
      ...(row.source_task_id ? { sourceTaskId: String(row.source_task_id) } : {}),
      ...(row.source_artifact_id ? { sourceArtifactId: String(row.source_artifact_id) } : {}),
      ...(row.source_revision !== null && row.source_revision !== undefined
        ? { sourceRevision: Number(row.source_revision) }
        : {}),
      byteSize: Number(row.byte_size),
      fileCount: Number(row.file_count),
      revision: Number(row.revision),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }
  }

  private mapGrant(row: Record<string, unknown>): BriefExternalGrant {
    return {
      id: String(row.id),
      briefId: String(row.brief_id),
      label: String(row.label),
      createdAt: String(row.created_at),
      ...(row.revoked_at ? { revokedAt: String(row.revoked_at) } : {}),
    }
  }

  // ─── Briefs ────────────────────────────────────────────────────────────────

  listBriefs(options: { repositoryId?: string; includeArchived?: boolean } = {}): Brief[] {
    const clauses: string[] = []
    const params: unknown[] = []
    if (options.repositoryId !== undefined) {
      clauses.push('repository_id = ?')
      params.push(options.repositoryId)
    }
    if (!options.includeArchived) {
      clauses.push('archived_at IS NULL')
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = this.db
      .prepare(`SELECT * FROM briefs ${where} ORDER BY updated_at DESC`)
      .all(...params) as Record<string, unknown>[]
    return rows.map((row) => this.mapBrief(row))
  }

  getBrief(id: string): Brief | undefined {
    const row = this.db.prepare('SELECT * FROM briefs WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined
    return row ? this.mapBrief(row) : undefined
  }

  requireBrief(id: string): Brief {
    const brief = this.getBrief(id)
    if (!brief) throw new HttpError(404, 'Brief not found.')
    return brief
  }

  saveBrief(input: {
    id?: string
    expectedRevision?: number
    repositoryId?: string | null
    title: string
    summary?: string
    slug?: string
    designatedRef?: string | null
    decisionsPath?: string
    pagesPath?: string
  }): Brief {
    const now = new Date().toISOString()
    if (input.id) {
      const existing = this.requireBrief(input.id)
      if (input.expectedRevision !== undefined && existing.revision !== input.expectedRevision) {
        throw new HttpError(409, 'This Brief changed elsewhere. Reload and try again.', {
          mutationRejected: true,
        })
      }
      const nextRev = existing.revision + 1
      const repositoryId =
        input.repositoryId === undefined ? (existing.repositoryId ?? null) : input.repositoryId
      const designatedRef =
        input.designatedRef === undefined ? (existing.designatedRef ?? null) : input.designatedRef
      const slug = input.slug ? slugifyBriefSegment(input.slug) : existing.slug
      const summary = input.summary ?? existing.summary
      const decisionsPath = input.decisionsPath ?? existing.decisionsPath
      const pagesPath = input.pagesPath ?? existing.pagesPath
      this.db
        .prepare(
          `UPDATE briefs
           SET repository_id = ?, slug = ?, title = ?, summary = ?, designated_ref = ?,
               decisions_path = ?, pages_path = ?, revision = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          repositoryId,
          slug,
          input.title.trim(),
          summary,
          designatedRef,
          decisionsPath,
          pagesPath,
          nextRev,
          now,
          existing.id,
        )
      this.bump()
      return this.requireBrief(existing.id)
    }

    const id = randomUUID()
    const slug = slugifyBriefSegment(input.slug ?? input.title)
    this.db
      .prepare(
        `INSERT INTO briefs (
           id, repository_id, slug, title, summary, designated_ref,
           decisions_path, pages_path, revision, archived_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)`,
      )
      .run(
        id,
        input.repositoryId ?? null,
        slug,
        input.title.trim(),
        input.summary ?? '',
        input.designatedRef ?? null,
        input.decisionsPath ?? BRIEF_DEFAULT_DECISIONS_PATH,
        input.pagesPath ?? BRIEF_DEFAULT_PAGES_PATH,
        now,
        now,
      )
    this.bump()
    return this.requireBrief(id)
  }

  archiveBrief(id: string, archived: boolean, expectedRevision: number): Brief {
    const existing = this.requireBrief(id)
    if (existing.revision !== expectedRevision) {
      throw new HttpError(409, 'This Brief changed elsewhere. Reload and try again.', {
        mutationRejected: true,
      })
    }
    const now = new Date().toISOString()
    this.db
      .prepare('UPDATE briefs SET archived_at = ?, revision = ?, updated_at = ? WHERE id = ?')
      .run(archived ? now : null, existing.revision + 1, now, id)
    this.bump()
    return this.requireBrief(id)
  }

  detachRepository(repositoryId: string): number {
    const now = new Date().toISOString()
    const result = this.db
      .prepare(
        'UPDATE briefs SET repository_id = NULL, revision = revision + 1, updated_at = ? WHERE repository_id = ?',
      )
      .run(now, repositoryId)
    if (result.changes > 0) this.bump()
    return result.changes
  }

  // ─── Decisions ─────────────────────────────────────────────────────────────

  listLocalDecisions(briefId: string): BriefDecision[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM brief_decisions WHERE brief_id = ? ORDER BY decision_key ASC, created_at ASC',
      )
      .all(briefId) as Record<string, unknown>[]
    return rows.map((row) => this.mapDecision(row))
  }

  getDecision(id: string): BriefDecision | undefined {
    const row = this.db.prepare('SELECT * FROM brief_decisions WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined
    return row ? this.mapDecision(row) : undefined
  }

  saveDecision(
    input: {
      briefId: string
      id?: string
      expectedRevision?: number
      decisionKey?: string
      title: string
      ruling: string
      body?: string
      status?: 'draft' | 'local-accepted'
      owner?: string
      supersedes?: readonly string[]
      sourceTaskId?: string
      sourceMessageId?: string
      sourceQuestionId?: string
    },
    existingKeysForAllocation?: readonly string[],
  ): BriefDecision {
    this.requireBrief(input.briefId)
    const now = new Date().toISOString()
    if (input.id) {
      const existing = this.getDecision(input.id)
      if (!existing || existing.briefId !== input.briefId) {
        throw new HttpError(404, 'Brief decision not found.')
      }
      if (input.expectedRevision !== undefined && existing.revision !== input.expectedRevision) {
        throw new HttpError(409, 'This decision changed elsewhere. Reload and try again.', {
          mutationRejected: true,
        })
      }
      const nextBody = input.body ?? existing.body
      const nextStatus = input.status ?? existing.status
      const nextSupersedes = input.supersedes ? [...input.supersedes] : existing.supersedes
      const contentHash = computeBriefContentHash(`${input.title}\n${input.ruling}\n${nextBody}`)
      this.db
        .prepare(
          `UPDATE brief_decisions
           SET title = ?, ruling = ?, body = ?, status = ?, owner = ?,
               supersedes_json = ?, content_hash = ?, revision = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.title.trim(),
          input.ruling.trim(),
          nextBody,
          nextStatus,
          input.owner ?? existing.owner ?? null,
          JSON.stringify(nextSupersedes),
          contentHash,
          existing.revision + 1,
          now,
          existing.id,
        )
      this.db.prepare('UPDATE briefs SET updated_at = ? WHERE id = ?').run(now, input.briefId)
      this.bump()
      return this.getDecision(existing.id)!
    }

    const id = randomUUID()
    const keys =
      existingKeysForAllocation ?? this.listLocalDecisions(input.briefId).map((d) => d.decisionKey)
    const decisionKey = input.decisionKey?.trim() || nextDecisionKey(keys)
    const body = input.body ?? ''
    const status = input.status ?? 'draft'
    const supersedes = [...(input.supersedes ?? [])]
    const contentHash = computeBriefContentHash(`${input.title}\n${input.ruling}\n${body}`)
    this.db
      .prepare(
        `INSERT INTO brief_decisions (
           id, brief_id, decision_key, title, ruling, body, status, owner,
           supersedes_json, superseded_by, source_task_id, source_message_id, source_question_id,
           promoted_commit_sha, promoted_path, content_hash, revision, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, NULL, ?, 1, ?, ?)`,
      )
      .run(
        id,
        input.briefId,
        decisionKey,
        input.title.trim(),
        input.ruling.trim(),
        body,
        status,
        input.owner ?? null,
        JSON.stringify(supersedes),
        input.sourceTaskId ?? null,
        input.sourceMessageId ?? null,
        input.sourceQuestionId ?? null,
        contentHash,
        now,
        now,
      )
    this.db.prepare('UPDATE briefs SET updated_at = ? WHERE id = ?').run(now, input.briefId)
    this.bump()
    return this.getDecision(id)!
  }

  markDecisionSuperseded(briefId: string, decisionKey: string, supersededByKey: string) {
    const now = new Date().toISOString()
    this.db
      .prepare(
        `UPDATE brief_decisions
         SET status = 'superseded', superseded_by = ?, revision = revision + 1, updated_at = ?
         WHERE brief_id = ? AND decision_key = ?`,
      )
      .run(supersededByKey, now, briefId, decisionKey)
    this.bump()
  }

  markDecisionPromoted(decisionId: string, commitSha: string, promotedPath: string) {
    const now = new Date().toISOString()
    this.db
      .prepare(
        `UPDATE brief_decisions
         SET status = CASE WHEN status = 'superseded' THEN 'superseded' ELSE 'git-accepted' END,
             promoted_commit_sha = ?, promoted_path = ?, revision = revision + 1, updated_at = ?
         WHERE id = ?`,
      )
      .run(commitSha, promotedPath, now, decisionId)
    this.bump()
  }

  // ─── Git Index & Sync State ────────────────────────────────────────────────

  replaceGitIndex(
    repositoryId: string,
    ref: string,
    commitSha: string,
    entries: readonly Omit<GitIndexedRecord, 'repositoryId' | 'ref' | 'commitSha' | 'indexedAt'>[],
    diagnostics: readonly BriefDiagnostic[],
    pathPrefixes?: readonly string[],
  ) {
    const now = new Date().toISOString()
    const normalizedPrefixes = (pathPrefixes ?? [])
      .map((prefix) => prefix.replace(/^\/+|\/+$/g, ''))
      .filter(Boolean)
    this.db.transaction(() => {
      if (normalizedPrefixes.length > 0) {
        const del = this.db.prepare(
          `DELETE FROM brief_git_index
           WHERE repository_id = ? AND ref = ? AND (file_path = ? OR file_path LIKE ? ESCAPE '\\')`,
        )
        for (const prefix of normalizedPrefixes) {
          const escaped = prefix.replace(/[\\%_]/g, '\\$&')
          del.run(repositoryId, ref, prefix, `${escaped}/%`)
        }
      } else {
        this.db
          .prepare('DELETE FROM brief_git_index WHERE repository_id = ? AND ref = ?')
          .run(repositoryId, ref)
      }
      const insert = this.db.prepare(
        `INSERT OR REPLACE INTO brief_git_index (
           repository_id, ref, commit_sha, file_path, kind, record_id, parsed_json, indexed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      for (const entry of entries) {
        insert.run(
          repositoryId,
          ref,
          commitSha,
          entry.filePath,
          entry.kind,
          entry.recordId,
          JSON.stringify(entry.parsed),
          now,
        )
      }
      this.db
        .prepare(
          `INSERT INTO brief_git_sync_state (repository_id, ref, last_sha, last_synced_at, last_error, diagnostics_json)
           VALUES (?, ?, ?, ?, NULL, ?)
           ON CONFLICT(repository_id, ref) DO UPDATE SET
             last_sha = excluded.last_sha,
             last_synced_at = excluded.last_synced_at,
             last_error = NULL,
             diagnostics_json = excluded.diagnostics_json`,
        )
        .run(repositoryId, ref, commitSha, now, JSON.stringify(diagnostics))
    })()
    this.bump()
  }

  recordGitSyncError(repositoryId: string, ref: string, errorMessage: string) {
    const existing = this.getGitSyncState(repositoryId, ref)
    this.db
      .prepare(
        `INSERT INTO brief_git_sync_state (repository_id, ref, last_sha, last_synced_at, last_error, diagnostics_json)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(repository_id, ref) DO UPDATE SET last_error = excluded.last_error`,
      )
      .run(
        repositoryId,
        ref,
        existing?.lastSha ?? null,
        existing?.lastSyncedAt ?? null,
        errorMessage.slice(0, 1000),
        JSON.stringify(existing?.diagnostics ?? []),
      )
  }

  getGitSyncState(repositoryId: string, ref: string): BriefGitSyncState | undefined {
    const row = this.db
      .prepare('SELECT * FROM brief_git_sync_state WHERE repository_id = ? AND ref = ?')
      .get(repositoryId, ref) as Record<string, unknown> | undefined
    if (!row) return undefined
    return {
      repositoryId: String(row.repository_id),
      ref: String(row.ref),
      ...(row.last_sha ? { lastSha: String(row.last_sha) } : {}),
      ...(row.last_synced_at ? { lastSyncedAt: String(row.last_synced_at) } : {}),
      ...(row.last_error ? { lastError: String(row.last_error) } : {}),
      diagnostics: parseJsonArray<BriefDiagnostic>(row.diagnostics_json),
    }
  }

  listGitIndex(
    repositoryId: string,
    ref: string,
    kind?: 'decision' | 'page',
    pathPrefix?: string,
  ): GitIndexedRecord[] {
    const normalizedPrefix = pathPrefix?.replace(/^\/+|\/+$/g, '')
    const escapedPrefix = normalizedPrefix?.replace(/[\\%_]/g, '\\$&')
    const rows = (
      kind && normalizedPrefix
        ? this.db
            .prepare(
              `SELECT * FROM brief_git_index
               WHERE repository_id = ? AND ref = ? AND kind = ?
                 AND (file_path = ? OR file_path LIKE ? ESCAPE '\\')
               ORDER BY record_id ASC`,
            )
            .all(repositoryId, ref, kind, normalizedPrefix, `${escapedPrefix}/%`)
        : kind
          ? this.db
              .prepare(
                'SELECT * FROM brief_git_index WHERE repository_id = ? AND ref = ? AND kind = ? ORDER BY record_id ASC',
              )
              .all(repositoryId, ref, kind)
          : normalizedPrefix
            ? this.db
                .prepare(
                  `SELECT * FROM brief_git_index
                   WHERE repository_id = ? AND ref = ?
                     AND (file_path = ? OR file_path LIKE ? ESCAPE '\\')
                   ORDER BY record_id ASC`,
                )
                .all(repositoryId, ref, normalizedPrefix, `${escapedPrefix}/%`)
            : this.db
                .prepare(
                  'SELECT * FROM brief_git_index WHERE repository_id = ? AND ref = ? ORDER BY record_id ASC',
                )
                .all(repositoryId, ref)
    ) as Record<string, unknown>[]
    return rows.map((row) => ({
      repositoryId: String(row.repository_id),
      ref: String(row.ref),
      commitSha: String(row.commit_sha),
      filePath: String(row.file_path),
      kind: String(row.kind) as 'decision' | 'page',
      recordId: String(row.record_id),
      parsed: JSON.parse(String(row.parsed_json)) as Record<string, unknown>,
      indexedAt: String(row.indexed_at),
    }))
  }

  // ─── Delivery Receipts ─────────────────────────────────────────────────────

  recordDeliveryReceipt(input: {
    taskId: string
    briefId: string
    decisionKey: string
    revisionKey: string
    deliveryKind: BriefDeliveryKind
    sessionEpoch?: string
  }): boolean {
    const now = new Date().toISOString()
    const epoch = input.sessionEpoch ?? ''
    const v2 = this.db
      .prepare(
        `INSERT OR IGNORE INTO brief_delivery_receipts_v2 (
           task_id, brief_id, decision_key, revision_key, session_epoch, delivered_at, delivery_kind
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.taskId,
        input.briefId,
        input.decisionKey,
        input.revisionKey,
        epoch,
        now,
        input.deliveryKind,
      )
    // Maintain legacy table for rollback safety.
    this.db
      .prepare(
        `INSERT OR IGNORE INTO brief_delivery_receipts (
           task_id, brief_id, decision_key, revision_key, delivered_at, delivery_kind
         ) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.taskId,
        input.briefId,
        input.decisionKey,
        input.revisionKey,
        now,
        input.deliveryKind,
      )
    return v2.changes > 0
  }

  hasDeliveryReceipt(
    taskId: string,
    decisionKey: string,
    revisionKey: string,
    briefId?: string,
    sessionEpoch = '',
  ): boolean {
    const v2Row = briefId
      ? this.db
          .prepare(
            `SELECT 1 FROM brief_delivery_receipts_v2
             WHERE task_id = ? AND brief_id = ? AND decision_key = ? AND revision_key = ? AND session_epoch = ?
             LIMIT 1`,
          )
          .get(taskId, briefId, decisionKey, revisionKey, sessionEpoch)
      : this.db
          .prepare(
            `SELECT 1 FROM brief_delivery_receipts_v2
             WHERE task_id = ? AND decision_key = ? AND revision_key = ? AND session_epoch = ?
             LIMIT 1`,
          )
          .get(taskId, decisionKey, revisionKey, sessionEpoch)
    if (v2Row) return true
    if (sessionEpoch) return false
    const legacyRow = briefId
      ? this.db
          .prepare(
            `SELECT 1 FROM brief_delivery_receipts
             WHERE task_id = ? AND brief_id = ? AND decision_key = ? AND revision_key = ?
             LIMIT 1`,
          )
          .get(taskId, briefId, decisionKey, revisionKey)
      : this.db
          .prepare(
            `SELECT 1 FROM brief_delivery_receipts
             WHERE task_id = ? AND decision_key = ? AND revision_key = ?
             LIMIT 1`,
          )
          .get(taskId, decisionKey, revisionKey)
    return !!legacyRow
  }

  listReceiptsForTask(
    taskId: string,
    briefId?: string,
    sessionEpoch?: string,
  ): BriefDeliveryReceipt[] {
    if (sessionEpoch) {
      const rows = (
        briefId
          ? this.db
              .prepare(
                'SELECT * FROM brief_delivery_receipts_v2 WHERE task_id = ? AND brief_id = ? AND session_epoch = ? ORDER BY delivered_at ASC',
              )
              .all(taskId, briefId, sessionEpoch)
          : this.db
              .prepare(
                'SELECT * FROM brief_delivery_receipts_v2 WHERE task_id = ? AND session_epoch = ? ORDER BY delivered_at ASC',
              )
              .all(taskId, sessionEpoch)
      ) as Record<string, unknown>[]
      return rows.map((row) => ({
        taskId: String(row.task_id),
        briefId: String(row.brief_id),
        decisionKey: String(row.decision_key),
        revisionKey: String(row.revision_key),
        deliveredAt: String(row.delivered_at),
        deliveryKind: String(row.delivery_kind) as BriefDeliveryKind,
      }))
    }
    const v2Rows = (
      briefId
        ? this.db
            .prepare(
              'SELECT * FROM brief_delivery_receipts_v2 WHERE task_id = ? AND brief_id = ? ORDER BY delivered_at ASC',
            )
            .all(taskId, briefId)
        : this.db
            .prepare(
              'SELECT * FROM brief_delivery_receipts_v2 WHERE task_id = ? ORDER BY delivered_at ASC',
            )
            .all(taskId)
    ) as Record<string, unknown>[]
    const legacyRows = (
      briefId
        ? this.db
            .prepare(
              'SELECT * FROM brief_delivery_receipts WHERE task_id = ? AND brief_id = ? ORDER BY delivered_at ASC',
            )
            .all(taskId, briefId)
        : this.db
            .prepare(
              'SELECT * FROM brief_delivery_receipts WHERE task_id = ? ORDER BY delivered_at ASC',
            )
            .all(taskId)
    ) as Record<string, unknown>[]
    const merged = new Map<string, BriefDeliveryReceipt>()
    for (const row of [...legacyRows, ...v2Rows]) {
      const receipt: BriefDeliveryReceipt = {
        taskId: String(row.task_id),
        briefId: String(row.brief_id),
        decisionKey: String(row.decision_key),
        revisionKey: String(row.revision_key),
        deliveredAt: String(row.delivered_at),
        deliveryKind: String(row.delivery_kind) as BriefDeliveryKind,
      }
      merged.set(`${receipt.briefId}:${receipt.decisionKey}:${receipt.revisionKey}`, receipt)
    }
    return [...merged.values()]
  }

  backfillSessionEpoch(taskId: string, fromEpoch: string, toEpoch: string) {
    if (!fromEpoch || !toEpoch || fromEpoch === toEpoch) return
    const rows = this.db
      .prepare('SELECT * FROM brief_delivery_receipts_v2 WHERE task_id = ? AND session_epoch = ?')
      .all(taskId, fromEpoch) as Record<string, unknown>[]
    if (!rows.length) return
    this.db.transaction(() => {
      const upsert = this.db.prepare(
        `INSERT OR IGNORE INTO brief_delivery_receipts_v2 (
           task_id, brief_id, decision_key, revision_key, session_epoch, delivered_at, delivery_kind
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      for (const row of rows) {
        upsert.run(
          String(row.task_id),
          String(row.brief_id),
          String(row.decision_key),
          String(row.revision_key),
          toEpoch,
          String(row.delivered_at),
          String(row.delivery_kind),
        )
      }
      this.db
        .prepare('DELETE FROM brief_delivery_receipts_v2 WHERE task_id = ? AND session_epoch = ?')
        .run(taskId, fromEpoch)
    })()
  }

  listReceiptsForBrief(briefId: string): BriefDeliveryReceipt[] {
    const v2Rows = this.db
      .prepare(
        'SELECT * FROM brief_delivery_receipts_v2 WHERE brief_id = ? ORDER BY delivered_at ASC',
      )
      .all(briefId) as Record<string, unknown>[]
    const legacyRows = this.db
      .prepare('SELECT * FROM brief_delivery_receipts WHERE brief_id = ? ORDER BY delivered_at ASC')
      .all(briefId) as Record<string, unknown>[]
    const merged = new Map<string, BriefDeliveryReceipt>()
    for (const row of [...legacyRows, ...v2Rows]) {
      const receipt: BriefDeliveryReceipt = {
        taskId: String(row.task_id),
        briefId: String(row.brief_id),
        decisionKey: String(row.decision_key),
        revisionKey: String(row.revision_key),
        deliveredAt: String(row.delivered_at),
        deliveryKind: String(row.delivery_kind) as BriefDeliveryKind,
      }
      merged.set(
        `${receipt.taskId}:${receipt.briefId}:${receipt.decisionKey}:${receipt.revisionKey}`,
        receipt,
      )
    }
    return [...merged.values()]
  }

  // ─── Spec Pages & Block Comments ───────────────────────────────────────────

  listLocalPages(briefId: string): BriefPage[] {
    const rows = this.db
      .prepare('SELECT * FROM brief_pages WHERE brief_id = ? ORDER BY updated_at DESC')
      .all(briefId) as Record<string, unknown>[]
    return rows.map((row) => this.mapPage(row))
  }

  getPage(id: string): BriefPage | undefined {
    const row = this.db.prepare('SELECT * FROM brief_pages WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined
    return row ? this.mapPage(row) : undefined
  }

  savePage(input: {
    briefId: string
    id?: string
    expectedRevision?: number
    slug?: string
    title: string
    body: string
  }): BriefPage {
    this.requireBrief(input.briefId)
    const now = new Date().toISOString()
    if (input.id) {
      const existing = this.getPage(input.id)
      if (!existing || existing.briefId !== input.briefId) {
        throw new HttpError(404, 'Brief page not found.')
      }
      if (input.expectedRevision !== undefined && existing.revision !== input.expectedRevision) {
        throw new HttpError(409, 'This page changed elsewhere. Reload and try again.', {
          mutationRejected: true,
        })
      }
      const slug = input.slug ? slugifyBriefSegment(input.slug) : existing.slug
      this.db
        .prepare(
          'UPDATE brief_pages SET slug = ?, title = ?, body = ?, revision = ?, updated_at = ? WHERE id = ?',
        )
        .run(slug, input.title.trim(), input.body, existing.revision + 1, now, existing.id)
      this.db.prepare('UPDATE briefs SET updated_at = ? WHERE id = ?').run(now, input.briefId)
      this.bump()
      return this.getPage(existing.id)!
    }
    const id = randomUUID()
    const slug = slugifyBriefSegment(input.slug ?? input.title)
    this.db
      .prepare(
        `INSERT INTO brief_pages (
           id, brief_id, slug, title, body, promoted_commit_sha, promoted_path, revision, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, NULL, NULL, 1, ?, ?)`,
      )
      .run(id, input.briefId, slug, input.title.trim(), input.body, now, now)
    this.db.prepare('UPDATE briefs SET updated_at = ? WHERE id = ?').run(now, input.briefId)
    this.bump()
    return this.getPage(id)!
  }

  markPagePromoted(pageId: string, commitSha: string, promotedPath: string) {
    const now = new Date().toISOString()
    this.db
      .prepare(
        'UPDATE brief_pages SET promoted_commit_sha = ?, promoted_path = ?, revision = revision + 1, updated_at = ? WHERE id = ?',
      )
      .run(commitSha, promotedPath, now, pageId)
    this.bump()
  }

  listComments(briefId: string): BriefComment[] {
    const rows = this.db
      .prepare('SELECT * FROM brief_comments WHERE brief_id = ? ORDER BY created_at ASC')
      .all(briefId) as Record<string, unknown>[]
    return rows.map((row) => this.mapComment(row))
  }

  addComment(input: {
    briefId: string
    targetKind: BriefCommentTargetKind
    targetId: string
    anchorKey?: string
    author: string
    body: string
  }): BriefComment {
    this.requireBrief(input.briefId)
    const id = randomUUID()
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO brief_comments (id, brief_id, target_kind, target_id, anchor_key, author, body, resolved_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
      )
      .run(
        id,
        input.briefId,
        input.targetKind,
        input.targetId,
        input.anchorKey ?? null,
        input.author,
        input.body.trim(),
        now,
      )
    this.bump()
    const row = this.db.prepare('SELECT * FROM brief_comments WHERE id = ?').get(id) as Record<
      string,
      unknown
    >
    return this.mapComment(row)
  }

  resolveComment(briefId: string, commentId: string, resolved: boolean): BriefComment {
    const row = this.db
      .prepare('SELECT * FROM brief_comments WHERE id = ? AND brief_id = ?')
      .get(commentId, briefId) as Record<string, unknown> | undefined
    if (!row) throw new HttpError(404, 'Comment not found.')
    const now = new Date().toISOString()
    this.db
      .prepare('UPDATE brief_comments SET resolved_at = ? WHERE id = ?')
      .run(resolved ? now : null, commentId)
    this.bump()
    return this.mapComment(
      this.db.prepare('SELECT * FROM brief_comments WHERE id = ?').get(commentId) as Record<
        string,
        unknown
      >,
    )
  }

  // ─── Work Items, Attempts & Forge Links ────────────────────────────────────

  listWorkItems(briefId: string, supersededKeys: ReadonlySet<string> = new Set()): BriefWorkItem[] {
    const rows = this.db
      .prepare('SELECT * FROM brief_work_items WHERE brief_id = ? ORDER BY created_at ASC')
      .all(briefId) as Record<string, unknown>[]
    const attemptRows = this.db
      .prepare(
        `SELECT a.* FROM brief_work_attempts a
         JOIN brief_work_items w ON w.id = a.work_item_id
         WHERE w.brief_id = ? ORDER BY a.created_at ASC`,
      )
      .all(briefId) as Record<string, unknown>[]
    const linkRows = this.db
      .prepare('SELECT * FROM brief_forge_links WHERE brief_id = ? ORDER BY created_at ASC')
      .all(briefId) as Record<string, unknown>[]

    const attemptsByWork = new Map<string, BriefWorkAttempt[]>()
    for (const row of attemptRows) {
      const attempt = this.mapAttempt(row)
      const list = attemptsByWork.get(attempt.workItemId) ?? []
      list.push(attempt)
      attemptsByWork.set(attempt.workItemId, list)
    }
    const linksByWork = new Map<string, BriefForgeLink[]>()
    for (const row of linkRows) {
      const link = this.mapForgeLink(row)
      if (!link.workItemId) continue
      const list = linksByWork.get(link.workItemId) ?? []
      list.push(link)
      linksByWork.set(link.workItemId, list)
    }

    return rows.map((row) => {
      const id = String(row.id)
      const decisionKeys = parseJsonArray<string>(row.decision_keys_json)
      return {
        id,
        briefId: String(row.brief_id),
        title: String(row.title),
        description: String(row.description),
        status: String(row.status) as BriefWorkStatus,
        decisionKeys,
        staleDecisionKeys: decisionKeys.filter((key) => supersededKeys.has(key)),
        ...(row.assignee ? { assignee: String(row.assignee) } : {}),
        ...(row.active_task_id ? { activeTaskId: String(row.active_task_id) } : {}),
        attempts: attemptsByWork.get(id) ?? [],
        forgeLinks: linksByWork.get(id) ?? [],
        revision: Number(row.revision),
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
      }
    })
  }

  getWorkItem(
    id: string,
    supersededKeys: ReadonlySet<string> = new Set(),
  ): BriefWorkItem | undefined {
    const row = this.db.prepare('SELECT * FROM brief_work_items WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined
    if (!row) return undefined
    const briefId = String(row.brief_id)
    return this.listWorkItems(briefId, supersededKeys).find((item) => item.id === id)
  }

  saveWorkItem(input: {
    briefId: string
    id?: string
    expectedRevision?: number
    title: string
    description?: string
    decisionKeys?: readonly string[]
    assignee?: string
  }): BriefWorkItem {
    this.requireBrief(input.briefId)
    const now = new Date().toISOString()
    if (input.id) {
      const existing = this.getWorkItem(input.id)
      if (!existing || existing.briefId !== input.briefId) {
        throw new HttpError(404, 'Work item not found.')
      }
      if (input.expectedRevision !== undefined && existing.revision !== input.expectedRevision) {
        throw new HttpError(409, 'This work item changed elsewhere. Reload and try again.', {
          mutationRejected: true,
        })
      }
      this.db
        .prepare(
          `UPDATE brief_work_items
           SET title = ?, description = ?, decision_keys_json = ?, assignee = ?, revision = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.title.trim(),
          input.description ?? existing.description,
          JSON.stringify(input.decisionKeys ? [...input.decisionKeys] : existing.decisionKeys),
          input.assignee ?? existing.assignee ?? null,
          existing.revision + 1,
          now,
          existing.id,
        )
      this.db.prepare('UPDATE briefs SET updated_at = ? WHERE id = ?').run(now, input.briefId)
      this.bump()
      return this.getWorkItem(existing.id)!
    }
    const id = randomUUID()
    this.db
      .prepare(
        `INSERT INTO brief_work_items (
           id, brief_id, title, description, status, decision_keys_json, assignee, active_task_id, revision, created_at, updated_at
         ) VALUES (?, ?, ?, ?, 'ready', ?, ?, NULL, 1, ?, ?)`,
      )
      .run(
        id,
        input.briefId,
        input.title.trim(),
        input.description ?? '',
        JSON.stringify([...(input.decisionKeys ?? [])]),
        input.assignee ?? null,
        now,
        now,
      )
    this.db.prepare('UPDATE briefs SET updated_at = ? WHERE id = ?').run(now, input.briefId)
    this.bump()
    return this.getWorkItem(id)!
  }

  transitionWorkItem(input: {
    briefId: string
    workItemId: string
    status: BriefWorkStatus
    expectedRevision: number
    assignee?: string
    activeTaskId?: string | null
  }): BriefWorkItem {
    const existing = this.getWorkItem(input.workItemId)
    if (!existing || existing.briefId !== input.briefId) {
      throw new HttpError(404, 'Work item not found.')
    }
    if (existing.revision !== input.expectedRevision) {
      throw new HttpError(409, 'This work item changed elsewhere. Reload and try again.', {
        mutationRejected: true,
      })
    }
    if (!canTransitionBriefWorkStatus(existing.status, input.status)) {
      throw new HttpError(
        409,
        `Cannot move work item from "${existing.status}" to "${input.status}".`,
      )
    }
    const now = new Date().toISOString()
    const nextActiveTask =
      input.activeTaskId === undefined ? (existing.activeTaskId ?? null) : input.activeTaskId
    this.db
      .prepare(
        `UPDATE brief_work_items
         SET status = ?, assignee = ?, active_task_id = ?, revision = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        input.status,
        input.assignee ?? existing.assignee ?? null,
        nextActiveTask,
        existing.revision + 1,
        now,
        existing.id,
      )
    this.bump()
    return this.getWorkItem(existing.id)!
  }

  recordWorkAttempt(input: {
    workItemId: string
    taskId: string
    status: string
    summary?: string
  }): BriefWorkAttempt {
    const now = new Date().toISOString()
    const existing = this.db
      .prepare('SELECT * FROM brief_work_attempts WHERE work_item_id = ? AND task_id = ?')
      .get(input.workItemId, input.taskId) as Record<string, unknown> | undefined
    if (existing) {
      this.db
        .prepare(
          'UPDATE brief_work_attempts SET status = ?, summary = ?, updated_at = ? WHERE id = ?',
        )
        .run(input.status, input.summary ?? existing.summary ?? null, now, String(existing.id))
      this.bump()
      return this.mapAttempt(
        this.db
          .prepare('SELECT * FROM brief_work_attempts WHERE id = ?')
          .get(String(existing.id)) as Record<string, unknown>,
      )
    }
    const id = randomUUID()
    this.db
      .prepare(
        `INSERT INTO brief_work_attempts (id, work_item_id, task_id, status, summary, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.workItemId, input.taskId, input.status, input.summary ?? null, now, now)
    this.db
      .prepare('UPDATE brief_work_items SET active_task_id = ?, updated_at = ? WHERE id = ?')
      .run(input.taskId, now, input.workItemId)
    this.bump()
    return this.mapAttempt(
      this.db.prepare('SELECT * FROM brief_work_attempts WHERE id = ?').get(id) as Record<
        string,
        unknown
      >,
    )
  }

  addForgeLink(input: {
    briefId: string
    workItemId?: string
    provider: string
    issueId: string
    issueKey?: string
    title?: string
    url: string
    state?: string
  }): BriefForgeLink {
    this.requireBrief(input.briefId)
    const id = randomUUID()
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO brief_forge_links (id, brief_id, work_item_id, provider, issue_id, issue_key, title, url, state, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.briefId,
        input.workItemId ?? null,
        input.provider,
        input.issueId,
        input.issueKey ?? null,
        input.title ?? null,
        input.url,
        input.state ?? null,
        now,
      )
    this.bump()
    return this.mapForgeLink(
      this.db.prepare('SELECT * FROM brief_forge_links WHERE id = ?').get(id) as Record<
        string,
        unknown
      >,
    )
  }

  // ─── Immutable SQLite-Backed Prototypes ────────────────────────────────────

  listPrototypes(briefId: string): BriefPrototype[] {
    const rows = this.db
      .prepare('SELECT * FROM brief_prototypes WHERE brief_id = ? ORDER BY version DESC')
      .all(briefId) as Record<string, unknown>[]
    return rows.map((row) => this.mapPrototype(row))
  }

  getPrototype(id: string): BriefPrototype | undefined {
    const row = this.db.prepare('SELECT * FROM brief_prototypes WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined
    return row ? this.mapPrototype(row) : undefined
  }

  getPrototypeFiles(prototypeId: string): BriefPrototypeFile[] {
    const rows = this.db
      .prepare(
        'SELECT path, media_type, content FROM brief_prototype_files WHERE prototype_id = ? ORDER BY path ASC',
      )
      .all(prototypeId) as Record<string, unknown>[]
    return rows.map((row) => ({
      path: String(row.path),
      mediaType: String(row.media_type),
      content: String(row.content),
    }))
  }

  savePrototypeVersion(input: {
    briefId: string
    title: string
    entryPath: string
    files: readonly BriefPrototypeFile[]
    sourceTaskId?: string
    sourceArtifactId?: string
    sourceRevision?: number
  }): BriefPrototype {
    this.requireBrief(input.briefId)
    if (!input.files.length) {
      throw new HttpError(400, 'A prototype version requires at least one file.')
    }
    let byteSize = 0
    for (const file of input.files) {
      byteSize += Buffer.byteLength(file.content, 'utf8')
    }
    if (byteSize > BRIEF_PROTOTYPE_MAX_BYTES) {
      throw new HttpError(413, 'Prototype exceeds the 8 MiB Brief storage limit.')
    }
    const id = randomUUID()
    const now = new Date().toISOString()
    const maxRow = this.db
      .prepare(
        'SELECT COALESCE(MAX(version), 0) AS max_ver FROM brief_prototypes WHERE brief_id = ?',
      )
      .get(input.briefId) as { max_ver: number }
    const nextVersion = Number(maxRow.max_ver) + 1

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO brief_prototypes (
             id, brief_id, title, version, status, entry_path,
             source_task_id, source_artifact_id, source_revision,
             byte_size, file_count, revision, created_at, updated_at
           ) VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .run(
          id,
          input.briefId,
          input.title.trim(),
          nextVersion,
          input.entryPath,
          input.sourceTaskId ?? null,
          input.sourceArtifactId ?? null,
          input.sourceRevision ?? null,
          byteSize,
          input.files.length,
          now,
          now,
        )
      const insertFile = this.db.prepare(
        'INSERT INTO brief_prototype_files (prototype_id, path, media_type, content) VALUES (?, ?, ?, ?)',
      )
      for (const file of input.files) {
        insertFile.run(id, file.path, file.mediaType, file.content)
      }
      this.db.prepare('UPDATE briefs SET updated_at = ? WHERE id = ?').run(now, input.briefId)
    })()
    this.bump()
    return this.getPrototype(id)!
  }

  setPrototypeStatus(
    briefId: string,
    prototypeId: string,
    status: BriefPrototypeStatus,
    expectedRevision: number,
  ): BriefPrototype {
    const existing = this.getPrototype(prototypeId)
    if (!existing || existing.briefId !== briefId) {
      throw new HttpError(404, 'Prototype version not found.')
    }
    if (existing.revision !== expectedRevision) {
      throw new HttpError(409, 'This prototype changed elsewhere. Reload and try again.', {
        mutationRejected: true,
      })
    }
    const now = new Date().toISOString()
    this.db
      .prepare('UPDATE brief_prototypes SET status = ?, revision = ?, updated_at = ? WHERE id = ?')
      .run(status, existing.revision + 1, now, prototypeId)
    this.bump()
    return this.getPrototype(prototypeId)!
  }

  // ─── External Per-Brief MCP Grants ─────────────────────────────────────────

  listGrants(briefId: string): BriefExternalGrant[] {
    const rows = this.db
      .prepare(
        'SELECT id, brief_id, label, created_at, revoked_at FROM brief_external_grants WHERE brief_id = ? ORDER BY created_at DESC',
      )
      .all(briefId) as Record<string, unknown>[]
    return rows.map((row) => this.mapGrant(row))
  }

  createGrant(briefId: string, label: string): { grant: BriefExternalGrant; token: string } {
    this.requireBrief(briefId)
    const id = randomUUID()
    const token = `dovo_brief_${randomBytes(24).toString('hex')}`
    const tokenHash = sha256Hex(token)
    const now = new Date().toISOString()
    this.db
      .prepare(
        'INSERT INTO brief_external_grants (id, brief_id, label, token_hash, created_at, revoked_at) VALUES (?, ?, ?, ?, ?, NULL)',
      )
      .run(id, briefId, label.trim(), tokenHash, now)
    this.bump()
    return {
      grant: { id, briefId, label: label.trim(), createdAt: now },
      token,
    }
  }

  revokeGrant(briefId: string, grantId: string): BriefExternalGrant {
    const row = this.db
      .prepare(
        'SELECT id, brief_id, label, created_at, revoked_at FROM brief_external_grants WHERE id = ? AND brief_id = ?',
      )
      .get(grantId, briefId) as Record<string, unknown> | undefined
    if (!row) throw new HttpError(404, 'External Brief grant not found.')
    const now = new Date().toISOString()
    this.db
      .prepare('UPDATE brief_external_grants SET revoked_at = ? WHERE id = ?')
      .run(now, grantId)
    this.bump()
    return this.mapGrant(
      this.db
        .prepare(
          'SELECT id, brief_id, label, created_at, revoked_at FROM brief_external_grants WHERE id = ?',
        )
        .get(grantId) as Record<string, unknown>,
    )
  }

  authenticateGrant(
    token: string,
  ): { grantId: string; briefId: string; label: string } | undefined {
    if (!token.startsWith('dovo_brief_')) return undefined
    const tokenHash = sha256Hex(token)
    const row = this.db
      .prepare(
        'SELECT id, brief_id, label FROM brief_external_grants WHERE token_hash = ? AND revoked_at IS NULL',
      )
      .get(tokenHash) as Record<string, unknown> | undefined
    if (!row) return undefined
    return {
      grantId: String(row.id),
      briefId: String(row.brief_id),
      label: String(row.label),
    }
  }

  // ─── Action Idempotency Receipts ───────────────────────────────────────────

  getActionReceipt<T>(scope: string, requestId: string): T | undefined {
    const row = this.db
      .prepare('SELECT result_json FROM brief_action_receipts WHERE scope = ? AND request_id = ?')
      .get(scope, requestId) as { result_json: string } | undefined
    if (!row) return undefined
    return JSON.parse(row.result_json) as T
  }

  saveActionReceipt(scope: string, requestId: string, result: unknown) {
    const now = new Date().toISOString()
    this.db
      .prepare(
        'INSERT OR IGNORE INTO brief_action_receipts (scope, request_id, result_json, created_at) VALUES (?, ?, ?, ?)',
      )
      .run(scope, requestId, JSON.stringify(result), now)
  }
}
