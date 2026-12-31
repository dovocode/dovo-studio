import type Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { Schema } from 'effect'
import {
  ARTIFACT_COMMENT_CONTEXT_MAX,
  artifactCommentAnchorResolutionSchema,
  artifactCommentAnchorSchema,
  artifactCommentAuthorSchema,
  artifactCommentCreateRequestSchema,
  artifactCommentDeleteRequestSchema,
  artifactCommentReopenRequestSchema,
  artifactCommentReplyRequestSchema,
  artifactCommentResolveRequestSchema,
  artifactCommentsListRequestSchema,
  decode,
  extractArtifactCanonicalText,
  mutableStruct,
  resolveQuoteAnchor,
  type Artifact,
  type ArtifactCanonicalText,
  type ArtifactComment,
  type ArtifactCommentAnchor,
  type ArtifactCommentAnchorResolution,
  type ArtifactCommentAuthor,
  type ArtifactCommentCreateRequest,
  type ArtifactCommentDeleteRequest,
  type ArtifactCommentDeleteResponse,
  type ArtifactCommentReopenRequest,
  type ArtifactCommentReplyRequest,
  type ArtifactCommentResolveRequest,
  type ArtifactCommentsListRequest,
  type ArtifactCommentsListResponse,
  type ArtifactCommentThread,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'

const threadRowSchema = mutableStruct({
  id: Schema.String,
  task_id: Schema.String,
  artifact_id: Schema.String,
  created_revision: Schema.Number,
  anchor_json: Schema.String,
  status: Schema.Literals(['open', 'resolved']),
  resolved_at: Schema.NullOr(Schema.String),
  resolved_by_json: Schema.NullOr(Schema.String),
  resolved_in_revision: Schema.NullOr(Schema.Number),
  created_at: Schema.String,
  updated_at: Schema.String,
})

const commentRowSchema = mutableStruct({
  id: Schema.String,
  thread_id: Schema.String,
  body: Schema.String,
  author_json: Schema.String,
  created_at: Schema.String,
})

const anchorCacheRowSchema = mutableStruct({
  resolution_json: Schema.String,
})

export class ArtifactComments {
  private readonly hasTables: boolean

  constructor(
    private readonly db: Database.Database,
    private readonly readArtifact: (taskId: string, id: string, revision?: number) => Artifact,
  ) {
    if (!db.readonly) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS artifact_comment_threads (
          id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL,
          artifact_id TEXT NOT NULL,
          created_revision INTEGER NOT NULL,
          anchor_json TEXT NOT NULL,
          status TEXT NOT NULL,
          resolved_at TEXT,
          resolved_by_json TEXT,
          resolved_in_revision INTEGER,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS artifact_comment_threads_artifact
          ON artifact_comment_threads(task_id, artifact_id, created_at);
        CREATE TABLE IF NOT EXISTS artifact_comments (
          id TEXT PRIMARY KEY,
          thread_id TEXT NOT NULL,
          body TEXT NOT NULL,
          author_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS artifact_comments_thread
          ON artifact_comments(thread_id, created_at);
        CREATE TABLE IF NOT EXISTS artifact_comment_anchors (
          thread_id TEXT NOT NULL,
          revision INTEGER NOT NULL,
          resolution_json TEXT NOT NULL,
          PRIMARY KEY (thread_id, revision)
        );
      `)
      this.hasTables = true
    } else {
      this.hasTables = !!db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'artifact_comment_threads'",
        )
        .get()
    }
  }

  removeForTask(taskId: string) {
    if (!this.hasTables || this.db.readonly) return
    this.db
      .prepare(
        'DELETE FROM artifact_comment_anchors WHERE thread_id IN (SELECT id FROM artifact_comment_threads WHERE task_id=?)',
      )
      .run(taskId)
    this.db
      .prepare(
        'DELETE FROM artifact_comments WHERE thread_id IN (SELECT id FROM artifact_comment_threads WHERE task_id=?)',
      )
      .run(taskId)
    this.db.prepare('DELETE FROM artifact_comment_threads WHERE task_id=?').run(taskId)
  }

  removeForArtifact(taskId: string, artifactId: string) {
    if (!this.hasTables || this.db.readonly) return
    this.db
      .prepare(
        'DELETE FROM artifact_comment_anchors WHERE thread_id IN (SELECT id FROM artifact_comment_threads WHERE task_id=? AND artifact_id=?)',
      )
      .run(taskId, artifactId)
    this.db
      .prepare(
        'DELETE FROM artifact_comments WHERE thread_id IN (SELECT id FROM artifact_comment_threads WHERE task_id=? AND artifact_id=?)',
      )
      .run(taskId, artifactId)
    this.db
      .prepare('DELETE FROM artifact_comment_threads WHERE task_id=? AND artifact_id=?')
      .run(taskId, artifactId)
  }

  private resolveAnchorForRevision(
    threadId: string,
    anchor: ArtifactCommentAnchor,
    artifact: Artifact,
    getCanonical: () => ArtifactCanonicalText,
  ): ArtifactCommentAnchorResolution {
    if (this.hasTables) {
      const cached = this.db
        .prepare(
          'SELECT resolution_json FROM artifact_comment_anchors WHERE thread_id=? AND revision=?',
        )
        .get(threadId, artifact.revision)
      if (cached) {
        return decode(
          artifactCommentAnchorResolutionSchema,
          JSON.parse(decode(anchorCacheRowSchema, cached).resolution_json),
        )
      }
    }
    const resolution = resolveQuoteAnchor(getCanonical(), anchor)
    if (this.hasTables && !this.db.readonly) {
      this.db
        .prepare(
          'INSERT INTO artifact_comment_anchors (thread_id, revision, resolution_json) VALUES (?, ?, ?) ON CONFLICT(thread_id, revision) DO UPDATE SET resolution_json = excluded.resolution_json',
        )
        .run(threadId, artifact.revision, JSON.stringify(resolution))
    }
    return resolution
  }

  private commentsForThread(threadId: string): ArtifactComment[] {
    if (!this.hasTables) return []
    return this.db
      .prepare(
        'SELECT id, thread_id, body, author_json, created_at FROM artifact_comments WHERE thread_id=? ORDER BY created_at ASC, rowid ASC',
      )
      .all(threadId)
      .map((raw) => {
        const row = decode(commentRowSchema, raw)
        return {
          id: row.id,
          threadId: row.thread_id,
          body: row.body,
          author: decode(artifactCommentAuthorSchema, JSON.parse(row.author_json)),
          createdAt: row.created_at,
        }
      })
  }

  private hydrateThread(
    raw: unknown,
    artifact: Artifact,
    getCanonical: () => ArtifactCanonicalText,
  ): ArtifactCommentThread {
    const row = decode(threadRowSchema, raw)
    const anchor = decode(artifactCommentAnchorSchema, JSON.parse(row.anchor_json))
    const anchorState = this.resolveAnchorForRevision(row.id, anchor, artifact, getCanonical)
    const resolvedBy = row.resolved_by_json
      ? decode(artifactCommentAuthorSchema, JSON.parse(row.resolved_by_json))
      : undefined
    return {
      id: row.id,
      taskId: row.task_id,
      artifactId: row.artifact_id,
      createdRevision: row.created_revision,
      anchor,
      anchorState,
      status: row.status,
      ...(row.resolved_at ? { resolvedAt: row.resolved_at } : {}),
      ...(resolvedBy ? { resolvedBy } : {}),
      ...(row.resolved_in_revision !== null
        ? { resolvedInRevision: row.resolved_in_revision }
        : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      comments: this.commentsForThread(row.id),
    }
  }

  private requireThreadRow(taskId: string, artifactId: string, threadId: string) {
    if (!this.hasTables) throw new HttpError(404, 'Comment thread not found')
    const row = this.db
      .prepare(
        'SELECT id, task_id, artifact_id, created_revision, anchor_json, status, resolved_at, resolved_by_json, resolved_in_revision, created_at, updated_at FROM artifact_comment_threads WHERE id=? AND task_id=? AND artifact_id=?',
      )
      .get(threadId, taskId, artifactId)
    if (!row) throw new HttpError(404, 'Comment thread not found')
    return row
  }

  list(rawInput: ArtifactCommentsListRequest): ArtifactCommentsListResponse {
    const input = decode(artifactCommentsListRequestSchema, rawInput)
    const artifact = this.readArtifact(input.taskId, input.id, input.revision)
    if (!this.hasTables) {
      return {
        artifactId: artifact.id,
        revision: artifact.revision,
        threads: [],
        openCount: 0,
        resolvedCount: 0,
        orphanedCount: 0,
      }
    }
    let canonical: ArtifactCanonicalText | undefined
    const getCanonical = () => (canonical ??= extractArtifactCanonicalText(artifact))
    const rows = this.db
      .prepare(
        'SELECT id, task_id, artifact_id, created_revision, anchor_json, status, resolved_at, resolved_by_json, resolved_in_revision, created_at, updated_at FROM artifact_comment_threads WHERE task_id=? AND artifact_id=? ORDER BY created_at ASC, rowid ASC',
      )
      .all(input.taskId, input.id)
    const allThreads = rows.map((row) => this.hydrateThread(row, artifact, getCanonical))
    const openCount = allThreads.filter((thread) => thread.status === 'open').length
    const resolvedCount = allThreads.length - openCount
    const orphanedCount = allThreads.filter(
      (thread) => thread.anchorState.status === 'orphaned',
    ).length
    const status = input.status ?? 'all'
    const threads =
      status === 'all' ? allThreads : allThreads.filter((thread) => thread.status === status)
    return {
      artifactId: artifact.id,
      revision: artifact.revision,
      threads,
      openCount,
      resolvedCount,
      orphanedCount,
    }
  }

  create(
    rawInput: ArtifactCommentCreateRequest,
    author: ArtifactCommentAuthor,
  ): ArtifactCommentThread {
    const input = decode(artifactCommentCreateRequestSchema, rawInput)
    const resolvedAuthor = decode(artifactCommentAuthorSchema, author)
    const artifact = this.readArtifact(input.taskId, input.id, input.revision)
    const canonical = extractArtifactCanonicalText(artifact)
    const resolution = resolveQuoteAnchor(canonical, input.anchor)
    if (
      resolution.status !== 'anchored' ||
      resolution.start === undefined ||
      resolution.end === undefined
    ) {
      throw new HttpError(
        400,
        'Quote anchor could not be uniquely matched in this artifact revision. Quote an exact passage or include surrounding prefix and suffix context.',
      )
    }

    // Automatically capture surrounding context and section id from the matched span so
    // the anchor stays disambiguated across future edits even if the caller only passed exact.
    const prefix =
      input.anchor.prefix ??
      (resolution.start > 0
        ? canonical.text.slice(
            Math.max(0, resolution.start - ARTIFACT_COMMENT_CONTEXT_MAX),
            resolution.start,
          )
        : undefined)
    const suffix =
      input.anchor.suffix ??
      (resolution.end < canonical.text.length
        ? canonical.text.slice(resolution.end, resolution.end + ARTIFACT_COMMENT_CONTEXT_MAX)
        : undefined)
    const section = input.anchor.section ?? resolution.section
    const anchor: ArtifactCommentAnchor = decode(artifactCommentAnchorSchema, {
      exact: input.anchor.exact,
      ...(prefix ? { prefix } : {}),
      ...(suffix ? { suffix } : {}),
      ...(section ? { section } : {}),
    })

    const now = new Date().toISOString()
    const threadId = randomUUID()
    const commentId = randomUUID()
    return this.db.transaction(() => {
      this.db
        .prepare(
          'INSERT INTO artifact_comment_threads (id, task_id, artifact_id, created_revision, anchor_json, status, resolved_at, resolved_by_json, resolved_in_revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)',
        )
        .run(
          threadId,
          input.taskId,
          artifact.id,
          artifact.revision,
          JSON.stringify(anchor),
          'open',
          now,
          now,
        )
      this.db
        .prepare(
          'INSERT INTO artifact_comments (id, thread_id, body, author_json, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(commentId, threadId, input.body, JSON.stringify(resolvedAuthor), now)
      this.db
        .prepare(
          'INSERT INTO artifact_comment_anchors (thread_id, revision, resolution_json) VALUES (?, ?, ?)',
        )
        .run(threadId, artifact.revision, JSON.stringify(resolution))
      return {
        id: threadId,
        taskId: input.taskId,
        artifactId: artifact.id,
        createdRevision: artifact.revision,
        anchor,
        anchorState: resolution,
        status: 'open' as const,
        createdAt: now,
        updatedAt: now,
        comments: [
          {
            id: commentId,
            threadId,
            body: input.body,
            author: resolvedAuthor,
            createdAt: now,
          },
        ],
      }
    })()
  }

  reply(
    rawInput: ArtifactCommentReplyRequest,
    author: ArtifactCommentAuthor,
  ): ArtifactCommentThread {
    const input = decode(artifactCommentReplyRequestSchema, rawInput)
    const resolvedAuthor = decode(artifactCommentAuthorSchema, author)
    const artifact = this.readArtifact(input.taskId, input.id, input.revision)
    const now = new Date().toISOString()
    const commentId = randomUUID()
    const row = this.db.transaction(() => {
      this.requireThreadRow(input.taskId, input.id, input.threadId)
      this.db
        .prepare(
          'INSERT INTO artifact_comments (id, thread_id, body, author_json, created_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(commentId, input.threadId, input.body, JSON.stringify(resolvedAuthor), now)
      this.db
        .prepare('UPDATE artifact_comment_threads SET updated_at=? WHERE id=?')
        .run(now, input.threadId)
      return this.requireThreadRow(input.taskId, input.id, input.threadId)
    })()
    let canonical: ArtifactCanonicalText | undefined
    return this.hydrateThread(
      row,
      artifact,
      () => (canonical ??= extractArtifactCanonicalText(artifact)),
    )
  }

  resolve(
    rawInput: ArtifactCommentResolveRequest,
    author: ArtifactCommentAuthor,
  ): ArtifactCommentThread {
    const input = decode(artifactCommentResolveRequestSchema, rawInput)
    const resolvedAuthor = decode(artifactCommentAuthorSchema, author)
    const artifact = this.readArtifact(input.taskId, input.id, input.revision)
    const latest = this.readArtifact(input.taskId, input.id)
    const resolvedInRevision = input.resolvedInRevision ?? latest.revision
    if (resolvedInRevision !== latest.revision) {
      // Verify the cited revision actually exists.
      this.readArtifact(input.taskId, input.id, resolvedInRevision)
    }
    const now = new Date().toISOString()
    const row = this.db.transaction(() => {
      this.requireThreadRow(input.taskId, input.id, input.threadId)
      this.db
        .prepare(
          'UPDATE artifact_comment_threads SET status=?, resolved_at=?, resolved_by_json=?, resolved_in_revision=?, updated_at=? WHERE id=?',
        )
        .run(
          'resolved',
          now,
          JSON.stringify(resolvedAuthor),
          resolvedInRevision,
          now,
          input.threadId,
        )
      return this.requireThreadRow(input.taskId, input.id, input.threadId)
    })()
    let canonical: ArtifactCanonicalText | undefined
    return this.hydrateThread(
      row,
      artifact,
      () => (canonical ??= extractArtifactCanonicalText(artifact)),
    )
  }

  reopen(rawInput: ArtifactCommentReopenRequest): ArtifactCommentThread {
    const input = decode(artifactCommentReopenRequestSchema, rawInput)
    const artifact = this.readArtifact(input.taskId, input.id, input.revision)
    const now = new Date().toISOString()
    const row = this.db.transaction(() => {
      this.requireThreadRow(input.taskId, input.id, input.threadId)
      this.db
        .prepare(
          'UPDATE artifact_comment_threads SET status=?, resolved_at=NULL, resolved_by_json=NULL, resolved_in_revision=NULL, updated_at=? WHERE id=?',
        )
        .run('open', now, input.threadId)
      return this.requireThreadRow(input.taskId, input.id, input.threadId)
    })()
    let canonical: ArtifactCanonicalText | undefined
    return this.hydrateThread(
      row,
      artifact,
      () => (canonical ??= extractArtifactCanonicalText(artifact)),
    )
  }

  deleteComment(rawInput: ArtifactCommentDeleteRequest): ArtifactCommentDeleteResponse {
    const input = decode(artifactCommentDeleteRequestSchema, rawInput)
    const artifact = this.readArtifact(input.taskId, input.id, input.revision)
    const now = new Date().toISOString()
    const result = this.db.transaction(() => {
      this.requireThreadRow(input.taskId, input.id, input.threadId)
      const comments = this.commentsForThread(input.threadId)
      const index = comments.findIndex((comment) => comment.id === input.commentId)
      if (index === -1) throw new HttpError(404, 'Comment not found in this thread')
      if (index === 0) {
        this.db
          .prepare('DELETE FROM artifact_comment_anchors WHERE thread_id=?')
          .run(input.threadId)
        this.db.prepare('DELETE FROM artifact_comments WHERE thread_id=?').run(input.threadId)
        this.db.prepare('DELETE FROM artifact_comment_threads WHERE id=?').run(input.threadId)
        return { threadDeleted: true as const }
      }
      this.db
        .prepare('DELETE FROM artifact_comments WHERE id=? AND thread_id=?')
        .run(input.commentId, input.threadId)
      this.db
        .prepare('UPDATE artifact_comment_threads SET updated_at=? WHERE id=?')
        .run(now, input.threadId)
      return {
        threadDeleted: false as const,
        row: this.requireThreadRow(input.taskId, input.id, input.threadId),
      }
    })()
    if (result.threadDeleted) {
      return { ok: true, threadDeleted: true }
    }
    let canonical: ArtifactCanonicalText | undefined
    return {
      ok: true,
      threadDeleted: false,
      thread: this.hydrateThread(
        result.row,
        artifact,
        () => (canonical ??= extractArtifactCanonicalText(artifact)),
      ),
    }
  }
}
