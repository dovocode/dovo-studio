import { mutableStruct } from '@dovo/protocol'
import { decode } from '@dovo/protocol'
import type Database from 'better-sqlite3'
import { mkdir, writeFile, rm, readdir } from 'node:fs/promises'
import { mkdtempSync } from 'node:fs'
import { dirname, join, resolve, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { fileTypeFromBuffer } from 'file-type'
import { Schema } from 'effect'
import {
  attachmentSchema,
  attachmentPrepareSchema,
  attachmentUploadResultSchema,
  attachmentUploadSchema,
  attachmentReplaceSchema,
  isImageAttachment,
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
  type Attachment,
} from '@dovo/protocol'
import type { WorkspaceStore } from './workspace.js'
import type { Activity } from './activity.js'
import { HttpError } from '../errors.js'
import { createHash, randomUUID } from 'node:crypto'
import { compressFramedBlob, decompressFramedBlob } from './compression.js'
import { openBlobStoreForDatabase, type FileBlobStore } from './blob-store.js'
const EMPTY_BLOB = Buffer.alloc(0)
const rowSchema = mutableStruct({
  task: Schema.String,
  metadata: Schema.String,
  data: Schema.instanceOf(Buffer),
  blob_hash: Schema.optional(Schema.NullOr(Schema.String)),
})
const metadataRowSchema = mutableStruct({
  task: Schema.String,
  metadata: Schema.String,
})
const PENDING_UPLOAD_LIFETIME = 24 * 60 * 60 * 1000
/** Reduces an uploaded name to the file name that is stored and later written to disk.
 * Validation runs on that normalized value, so `a/..` cannot pass as a raw name and then
 * materialize as a directory reference. */
const WINDOWS_RESERVED_NAME = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i
export function attachmentFileName(raw: string) {
  const base = basename(raw)
  const control = base.split('').some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
  if (!base || ['.', '..'].includes(base) || control) throw new HttpError(400, 'Invalid file name')
  const sanitized = base.replace(/[\\:*?"<>|]/g, '_').replace(/[. ]+$/, '')
  if (!sanitized || ['.', '..'].includes(sanitized)) throw new HttpError(400, 'Invalid file name')
  return WINDOWS_RESERVED_NAME.test(sanitized) ? `_${sanitized}` : sanitized
}
export class Attachments {
  private root: string
  private readonly blobStore: FileBlobStore | undefined
  private readonly hasBlobStore: boolean
  private readonly readStmt: Database.Statement
  private readonly readTaskStmt: Database.Statement
  private readonly readMetaStmt: Database.Statement
  private readonly insertStmt: Database.Statement
  private readonly hasBlobStmt?: Database.Statement
  private readonly insertBlobStmt?: Database.Statement
  private readonly upsertBlobRefStmt?: Database.Statement
  private readonly deleteBlobRefStmt?: Database.Statement
  private readonly pruneBlobRefsStmt?: Database.Statement
  private readonly pruneBlobsStmt?: Database.Statement
  private readonly existsStmt: Database.Statement
  private readonly listIdsTasksStmt: Database.Statement
  private readonly deleteStmt: Database.Statement
  constructor(
    private db: Database.Database,
    private store: WorkspaceStore,
    private activity: Activity,
  ) {
    this.blobStore = openBlobStoreForDatabase(db)
    if (!db.readonly) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS attachments (id TEXT PRIMARY KEY, task TEXT NOT NULL, metadata TEXT NOT NULL, data BLOB NOT NULL);
        CREATE INDEX IF NOT EXISTS attachments_task_id ON attachments(id, task);
        CREATE TABLE IF NOT EXISTS attachment_blobs (hash TEXT PRIMARY KEY, data BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS attachment_blob_refs (attachment_id TEXT PRIMARY KEY, blob_hash TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS attachment_blob_refs_hash ON attachment_blob_refs(blob_hash);
      `)
      this.hasBlobStore = true
    } else {
      this.hasBlobStore =
        !!db
          .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='attachment_blobs'")
          .get() &&
        !!db
          .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='attachment_blob_refs'")
          .get()
    }
    db.exec(
      'CREATE TABLE IF NOT EXISTS queued_attachment_uploads (id TEXT PRIMARY KEY, task TEXT NOT NULL, created_at INTEGER NOT NULL)',
    )
    db.exec(
      'CREATE TABLE IF NOT EXISTS cancelled_attachment_uploads (id TEXT PRIMARY KEY, task TEXT NOT NULL, created_at INTEGER NOT NULL)',
    )
    db.exec(
      'CREATE TABLE IF NOT EXISTS abandoned_attachment_uploads (id TEXT PRIMARY KEY, device TEXT NOT NULL, fingerprint TEXT NOT NULL)',
    )
    db.exec(
      'CREATE TABLE IF NOT EXISTS attachment_upload_receipts (id TEXT PRIMARY KEY, device TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL, acknowledged INTEGER NOT NULL DEFAULT 0, recovered INTEGER NOT NULL DEFAULT 0, task TEXT, queued_message TEXT)',
    )
    const receiptColumns = db.prepare('PRAGMA table_info(attachment_upload_receipts)').all()
    if (
      !receiptColumns.some(
        (column) => decode(mutableStruct({ name: Schema.String }), column).name === 'recovered',
      )
    )
      db.exec(
        'ALTER TABLE attachment_upload_receipts ADD COLUMN recovered INTEGER NOT NULL DEFAULT 0',
      )
    const names = receiptColumns.map(
      (column) => decode(mutableStruct({ name: Schema.String }), column).name,
    )
    if (!names.includes('task'))
      db.exec('ALTER TABLE attachment_upload_receipts ADD COLUMN task TEXT')
    if (!names.includes('queued_message'))
      db.exec('ALTER TABLE attachment_upload_receipts ADD COLUMN queued_message TEXT')
    if (!names.includes('replace_id'))
      db.exec('ALTER TABLE attachment_upload_receipts ADD COLUMN replace_id TEXT')
    if (!names.includes('commit_guard'))
      db.exec('ALTER TABLE attachment_upload_receipts ADD COLUMN commit_guard TEXT')
    if (!names.includes('handled'))
      db.exec(
        'ALTER TABLE attachment_upload_receipts ADD COLUMN handled INTEGER NOT NULL DEFAULT 0',
      )
    this.readStmt = this.hasBlobStore
      ? db.prepare(
          `SELECT a.task, a.metadata, COALESCE(b.data, a.data) AS data, r.blob_hash
           FROM attachments AS a
           LEFT JOIN attachment_blob_refs AS r ON r.attachment_id = a.id
           LEFT JOIN attachment_blobs AS b ON b.hash = r.blob_hash
           WHERE a.id = ?`,
        )
      : db.prepare('SELECT task,metadata,data FROM attachments WHERE id=?')
    this.readTaskStmt = db.prepare('SELECT task FROM attachments WHERE id=?')
    this.readMetaStmt = db.prepare('SELECT task,metadata FROM attachments WHERE id=?')
    this.insertStmt = db.prepare('INSERT INTO attachments VALUES(?,?,?,?)')
    if (this.hasBlobStore && !db.readonly) {
      this.hasBlobStmt = db.prepare('SELECT 1 FROM attachment_blobs WHERE hash = ?')
      this.insertBlobStmt = db.prepare(
        'INSERT OR IGNORE INTO attachment_blobs (hash, data) VALUES (?, ?)',
      )
      this.upsertBlobRefStmt = db.prepare(
        'INSERT INTO attachment_blob_refs (attachment_id, blob_hash) VALUES (?, ?) ON CONFLICT(attachment_id) DO UPDATE SET blob_hash = excluded.blob_hash',
      )
      this.deleteBlobRefStmt = db.prepare(
        'DELETE FROM attachment_blob_refs WHERE attachment_id = ?',
      )
      this.pruneBlobRefsStmt = db.prepare(
        'DELETE FROM attachment_blob_refs WHERE attachment_id NOT IN (SELECT id FROM attachments)',
      )
      this.pruneBlobsStmt = db.prepare(
        'DELETE FROM attachment_blobs WHERE hash NOT IN (SELECT blob_hash FROM attachment_blob_refs)',
      )
    }
    this.existsStmt = db.prepare('SELECT 1 FROM attachments WHERE id=?')
    this.listIdsTasksStmt = db.prepare('SELECT id, task FROM attachments')
    this.deleteStmt = db.prepare('DELETE FROM attachments WHERE id=?')
    this.root =
      db.name === ':memory:'
        ? mkdtempSync(join(tmpdir(), 'dovo-attachments-'))
        : join(dirname(resolve(db.name)), 'attachments')
  }
  private decodeRow(value: unknown) {
    const row = decode(rowSchema, value)
    let data: Buffer
    if (row.blob_hash) {
      if (row.data.length > 0) {
        data = decompressFramedBlob(row.data)
      } else {
        const external = this.blobStore?.get(row.blob_hash)
        if (!external) {
          throw new HttpError(
            500,
            'Attachment blob is missing from storage. Restore the runtime database from a backup.',
          )
        }
        data = decompressFramedBlob(external)
      }
    } else {
      data = row.data
    }
    return {
      task: row.task,
      metadata: row.metadata,
      data,
      blobHash: row.blob_hash ?? null,
    }
  }
  private insertAttachment(
    id: string,
    taskId: string,
    metadata: string,
    data: Buffer,
    existingBlobHash?: string | null,
  ) {
    if (
      !this.hasBlobStore ||
      !this.insertBlobStmt ||
      !this.hasBlobStmt ||
      !this.upsertBlobRefStmt
    ) {
      this.insertStmt.run(id, taskId, metadata, data)
      return
    }
    const hash = existingBlobHash ?? createHash('sha256').update(data).digest('base64url')
    if (!existingBlobHash && !this.hasBlobStmt.get(hash)) {
      const encoded = compressFramedBlob(data).encoded
      if (this.blobStore) {
        this.blobStore.put(hash, encoded)
        this.insertBlobStmt.run(hash, EMPTY_BLOB)
      } else {
        this.insertBlobStmt.run(hash, encoded)
      }
    }
    this.insertStmt.run(id, taskId, metadata, EMPTY_BLOB)
    this.upsertBlobRefStmt.run(id, hash)
  }
  read(taskId: string, id: string) {
    const value = this.readStmt.get(id)
    if (!value) throw new HttpError(404, 'Attachment not found')
    const row = this.decodeRow(value)
    if (row.task !== taskId) throw new HttpError(400, 'Attachment belongs to another task')
    return {
      attachment: decode(attachmentSchema, JSON.parse(row.metadata)),
      data: row.data.toString('base64'),
    }
  }
  /** Resolve a materialized attachment path strictly owned by `taskId`. */
  readByMaterializedPath(taskId: string, candidatePath: string) {
    const root = resolve(this.root)
    const target = resolve(candidatePath)
    if (!target.startsWith(`${root}/`) && !target.startsWith(`${root}\\`)) return undefined
    const rel = target.slice(root.length + 1).replaceAll('\\', '/')
    const slash = rel.indexOf('/')
    if (slash <= 0 || rel.indexOf('/', slash + 1) !== -1) return undefined
    const id = rel.slice(0, slash)
    const fileName = rel.slice(slash + 1)
    const value = this.readStmt.get(id)
    if (!value) return undefined
    const row = this.decodeRow(value)
    if (row.task !== taskId) return undefined
    const attachment = decode(attachmentSchema, JSON.parse(row.metadata))
    if (attachment.name !== fileName) return undefined
    return { attachment, data: row.data.toString('base64') }
  }
  /** Check availability without returning file bytes. Renew pending edit/answer uploads. */
  prepare(value: unknown) {
    const { taskId, ids } = decode(attachmentPrepareSchema, value)
    return this.store.transaction(() => {
      this.store.taskSummary(taskId)
      const missing: string[] = []
      for (const id of ids) {
        const row = this.readTaskStmt.get(id)
        if (!row) {
          missing.push(id)
          continue
        }
        if (decode(mutableStruct({ task: Schema.String }), row).task !== taskId)
          throw new HttpError(400, 'Attachment belongs to another task')
        this.db
          .prepare('UPDATE queued_attachment_uploads SET created_at=? WHERE id=? AND task=?')
          .run(Date.now(), id, taskId)
      }
      return { missing }
    })
  }
  metadata(taskId: string, ids: string[]): Attachment[] {
    return ids.map((id) => {
      const value = this.readMetaStmt.get(id)
      if (!value) throw new HttpError(404, 'Attachment not found')
      const row = decode(metadataRowSchema, value)
      if (row.task !== taskId) throw new HttpError(400, 'Attachment belongs to another task')
      return decode(attachmentSchema, JSON.parse(row.metadata))
    })
  }
  /** Called only after the paired transfer verifies the blob hash and thread references. */
  receiveHandoff(taskId: string, file: Attachment, data: Buffer): Attachment {
    if (data.length !== file.size || data.length > MAX_ATTACHMENT_BYTES)
      throw new HttpError(400, 'Transferred attachment size does not match its metadata')
    const attachment = decode(attachmentSchema, {
      ...file,
      id: randomUUID(),
      name: attachmentFileName(file.name),
    })
    this.insertAttachment(attachment.id, taskId, JSON.stringify(attachment), data)
    return attachment
  }
  /** A fork owns independent attachment records, including inherited conversation files. */
  copy(sourceId: string, taskId: string, ids: string[]): Attachment[] {
    return ids.map((id) => {
      const value = this.readStmt.get(id)
      if (!value) throw new HttpError(404, 'Attachment not found')
      const row = this.decodeRow(value)
      if (row.task !== sourceId) throw new HttpError(400, 'Attachment belongs to another task')
      const attachment = { ...decode(attachmentSchema, JSON.parse(row.metadata)), id: randomUUID() }
      this.insertAttachment(
        attachment.id,
        taskId,
        JSON.stringify(attachment),
        row.data,
        row.blobHash,
      )
      return attachment
    })
  }
  /** Gives `taskId` its own copy of each file in copied conversation history. A turn fork from an
   * older runtime kept the ids of its source thread, so each file is read from the thread that
   * owns it. A file whose thread was deleted is left out and its message stays. Pass stored
   * history only: this does not check that the caller may read the owning thread. */
  copyHistory<M extends { attachments?: Attachment[] }>(taskId: string, messages: readonly M[]) {
    return messages.map((message): M => {
      if (!message.attachments?.length) return message
      const attachments = message.attachments.flatMap((file) => {
        const value = this.readStmt.get(file.id)
        if (!value) return []
        const row = this.decodeRow(value)
        const attachment = {
          ...decode(attachmentSchema, JSON.parse(row.metadata)),
          id: randomUUID(),
        }
        this.insertAttachment(
          attachment.id,
          taskId,
          JSON.stringify(attachment),
          row.data,
          row.blobHash,
        )
        return [attachment]
      })
      return { ...message, attachments }
    })
  }
  replace(value: unknown) {
    const { replaceId, ...input } = decode(attachmentReplaceSchema, value)
    if (replaceId === input.id) throw new HttpError(400, 'Edited images need a new attachment ID')
    return this.upload(input, replaceId)
  }
  private assertUploadActive(id: string) {
    if (
      this.db.prepare('SELECT 1 FROM cancelled_attachment_uploads WHERE id=?').get(id) ||
      this.db.prepare('SELECT 1 FROM abandoned_attachment_uploads WHERE id=?').get(id)
    )
      throw new HttpError(409, 'This attachment upload was cancelled. Choose the file again.')
  }
  abandonUpload(device: string, value: unknown, replacement = false) {
    const decoded = decode(replacement ? attachmentReplaceSchema : attachmentUploadSchema, value)
    const { replaceId, ...input } =
      'replaceId' in decoded ? decoded : { ...decoded, replaceId: undefined }
    const fingerprint = createHash('sha256')
      .update(JSON.stringify({ input, replaceId: replaceId ?? null }))
      .digest('hex')
    this.store.transaction(() => {
      for (const table of ['attachment_upload_receipts', 'abandoned_attachment_uploads']) {
        const row = this.db
          .prepare(`SELECT device,fingerprint FROM ${table} WHERE id=?`)
          .get(input.id)
        if (row) {
          const existing = decode(
            mutableStruct({ device: Schema.String, fingerprint: Schema.String }),
            row,
          )
          if (existing.device !== device || existing.fingerprint !== fingerprint)
            throw new HttpError(409, 'Upload ID already belongs to another request')
        }
      }
      this.db
        .prepare('INSERT OR IGNORE INTO abandoned_attachment_uploads VALUES(?,?,?)')
        .run(input.id, device, fingerprint)
      this.db
        .prepare('UPDATE attachment_upload_receipts SET acknowledged=1 WHERE id=?')
        .run(input.id)
    })
  }
  uploadReceipt(device: string, id: string) {
    const row = this.db
      .prepare('SELECT device,result FROM attachment_upload_receipts WHERE id=?')
      .get(id)
    if (!row) return null
    const receipt = decode(mutableStruct({ device: Schema.String, result: Schema.String }), row)
    if (receipt.device !== device) throw new HttpError(403, 'Upload belongs to another device')
    return decode(attachmentUploadResultSchema, JSON.parse(receipt.result))
  }
  acknowledgeUpload(device: string, id: string) {
    const receipt = this.uploadReceipt(device, id)
    if (!receipt) throw new HttpError(409, 'Upload outcome is not yet known')
    const row = decode(
      mutableStruct({ acknowledged: Schema.Number }),
      this.db.prepare('SELECT acknowledged FROM attachment_upload_receipts WHERE id=?').get(id),
    )
    if (row.acknowledged) return
    if (!this.uploadHandled(device, id))
      throw new HttpError(409, 'Upload has not been committed to its destination')
    this.db.prepare('UPDATE attachment_upload_receipts SET acknowledged=1 WHERE id=?').run(id)
  }
  uploadAvailable(device: string, id: string) {
    if (!this.uploadReceipt(device, id)) return false
    return !!this.db.prepare('SELECT 1 FROM attachments WHERE id=?').get(id)
  }
  uploadHandled(device: string, id: string) {
    if (!this.uploadAvailable(device, id)) return false
    const row = decode(
      mutableStruct({
        task: Schema.NullOr(Schema.String),
        queued_message: Schema.NullOr(Schema.String),
        recovered: Schema.Number,
        handled: Schema.Number,
      }),
      this.db
        .prepare(
          'SELECT task,queued_message,recovered,handled FROM attachment_upload_receipts WHERE id=?',
        )
        .get(id),
    )
    if (!row.task) return false
    if (this.store.questionAttachmentIds(row.task).includes(id)) return true
    let summary: ReturnType<WorkspaceStore['taskSummary']>
    try {
      summary = this.store.taskSummary(row.task)
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) return false
      throw error
    }
    if (row.recovered) {
      if (summary.draftAttachments?.some((file) => file.id === id)) return true
      if (summary.queue?.some((message) => message.attachments?.some((file) => file.id === id)))
        return true
    } else if (row.queued_message) {
      const queued = summary.queue?.find((message) => message.id === row.queued_message)
      if (queued) return !!queued.attachments?.some((file) => file.id === id)
    } else if (summary.draftAttachments?.some((file) => file.id === id)) return true
    return this.store
      .task(row.task)
      .messages.some(
        (message) =>
          (row.recovered || !row.queued_message || message.id === row.queued_message) &&
          message.attachments?.some((file) => file.id === id),
      )
  }
  confirmUploadHandled(device: string, id: string) {
    return this.store.transaction(() => {
      if (!this.uploadHandled(device, id)) return false
      this.db.prepare('UPDATE attachment_upload_receipts SET handled=1 WHERE id=?').run(id)
      return true
    })
  }
  recoverUploadToDraft(device: string, id: string) {
    return this.store.transaction(() => {
      const result = this.uploadReceipt(device, id)
      if (!result) throw new HttpError(404, 'Upload receipt not found')
      const row = decode(
        mutableStruct({ recovered: Schema.Number }),
        this.db.prepare('SELECT recovered FROM attachment_upload_receipts WHERE id=?').get(id),
      )
      const owner = this.db.prepare('SELECT task FROM attachments WHERE id=?').get(id)
      if (!owner) throw new HttpError(404, 'Attachment not found')
      const attachmentRow = decode(mutableStruct({ task: Schema.String }), owner)
      const task = this.store.taskSummary(attachmentRow.task)
      if (task.machineHandoff)
        throw new HttpError(
          409,
          'This thread is continuing on another computer. Its attachments are read-only.',
        )
      if (row.recovered) {
        if (!this.uploadHandled(device, id))
          throw new HttpError(409, 'The recovered attachment is no longer in its destination')
        return result
      }
      if (task.archivedAt) throw new HttpError(409, 'Restore the task before attaching files')
      if (!task.draftAttachments?.some((file) => file.id === id)) {
        if ((task.draftAttachments?.length ?? 0) >= MAX_ATTACHMENTS)
          throw new HttpError(409, 'Attach up to 5 files per message')
        this.store.updateTask(attachmentRow.task, (current) => ({
          ...current,
          draftAttachments: [...(current.draftAttachments ?? []), result.attachment],
        }))
        this.activity.add(
          'attachment',
          attachmentRow.task,
          `Attached ${result.attachment.name}`,
          result.attachment,
        )
      }
      this.db.prepare('UPDATE attachment_upload_receipts SET recovered=1 WHERE id=?').run(id)
      return result
    })
  }
  draftUploadGuard(taskId: string) {
    const task = this.store.taskSummary(taskId)
    if (task.machineHandoff)
      throw new HttpError(
        409,
        'This thread is continuing on another computer. Its attachments are read-only.',
      )
    if (task.archivedAt) throw new HttpError(409, 'Restore the task before attaching files')
    return createHash('sha256')
      .update(
        JSON.stringify([
          task.draft,
          (task.draftAttachments ?? []).map((file) => file.id),
          task.history.messages,
          (task.queue ?? []).map((message) => message.id),
        ]),
      )
      .digest('hex')
  }
  reuseInDraft(taskId: string, ids: string[], guard: string) {
    return this.store.transaction(() => {
      if (this.draftUploadGuard(taskId) !== guard)
        throw new HttpError(
          409,
          'The draft changed. Review it and try again. Saved answers are unchanged.',
        )
      const added = this.metadata(taskId, ids)
      const task = this.store.taskSummary(taskId)
      const files = [...(task.draftAttachments ?? [])]
      for (const file of added)
        if (!files.some((current) => current.id === file.id)) files.push(file)
      if (files.length > MAX_ATTACHMENTS)
        throw new HttpError(409, 'Attach up to 5 files per message')
      this.store.updateTask(taskId, (current) => ({ ...current, draftAttachments: files }))
      return { ok: true as const }
    })
  }
  commitUploadToDraft(device: string, id: string, guard: string) {
    return this.store.transaction(() => {
      const result = this.uploadReceipt(device, id)
      if (!result) throw new HttpError(404, 'Upload receipt not found')
      this.assertUploadActive(id)
      const row = decode(
        mutableStruct({
          task: Schema.NullOr(Schema.String),
          queued_message: Schema.NullOr(Schema.String),
          replace_id: Schema.NullOr(Schema.String),
          commit_guard: Schema.NullOr(Schema.String),
          recovered: Schema.Number,
        }),
        this.db
          .prepare(
            'SELECT task,queued_message,replace_id,commit_guard,recovered FROM attachment_upload_receipts WHERE id=?',
          )
          .get(id),
      )
      if (!row.task || row.queued_message)
        throw new HttpError(409, 'Upload belongs to another destination')
      if (!this.uploadAvailable(device, id)) throw new HttpError(410, 'Attachment not found')
      if (
        !this.db
          .prepare('SELECT 1 FROM queued_attachment_uploads WHERE id=? AND task=?')
          .get(id, row.task)
      )
        throw new HttpError(409, 'Upload is not awaiting a draft destination')
      if (row.recovered) {
        if (!this.uploadHandled(device, id))
          throw new HttpError(409, 'The attachment is no longer in its destination')
        if (!row.commit_guard) throw new HttpError(409, 'The attachment was recovered separately')
        return { ...result, nextGuard: row.commit_guard }
      }
      if (this.draftUploadGuard(row.task) !== guard)
        throw new HttpError(409, 'The draft changed. Review the saved attachment.')
      const task = this.store.taskSummary(row.task)
      const files = task.draftAttachments ?? []
      if (row.replace_id && !files.some((file) => file.id === row.replace_id))
        throw new HttpError(409, 'The original attachment is no longer in the draft')
      if (!row.replace_id && files.length >= MAX_ATTACHMENTS)
        throw new HttpError(409, 'Attach up to 5 files per message')
      this.store.updateTask(row.task, (current) => ({
        ...current,
        draftAttachments: row.replace_id
          ? (current.draftAttachments ?? []).map((file) =>
              file.id === row.replace_id ? result.attachment : file,
            )
          : [...(current.draftAttachments ?? []), result.attachment],
      }))
      this.activity.add(
        'attachment',
        row.task,
        `Attached ${result.attachment.name}`,
        result.attachment,
      )
      const nextGuard = this.draftUploadGuard(row.task)
      this.db
        .prepare('UPDATE attachment_upload_receipts SET recovered=1,commit_guard=? WHERE id=?')
        .run(nextGuard, id)
      return { ...result, revision: this.store.version(), nextGuard }
    })
  }
  async uploadRecoverable(device: string, value: unknown, replacement = false) {
    if (replacement) {
      const { replaceId, ...input } = decode(attachmentReplaceSchema, value)
      if (replaceId === input.id) throw new HttpError(400, 'Edited images need a new attachment ID')
      return this.upload(input, replaceId, device)
    }
    return this.upload(value, undefined, device)
  }
  async upload(value: unknown, replaceId?: string, device?: string, authorize?: () => void) {
    authorize?.()
    const input = decode(attachmentUploadSchema, value)
    const fingerprint = device
      ? createHash('sha256')
          .update(JSON.stringify({ input, replaceId: replaceId ?? null }))
          .digest('hex')
      : undefined
    const previousReceipt = () => {
      if (!device) return null
      if (this.db.prepare('SELECT 1 FROM abandoned_attachment_uploads WHERE id=?').get(input.id))
        throw new HttpError(409, 'This attachment upload was discarded')
      const row = this.db
        .prepare('SELECT device,fingerprint,result FROM attachment_upload_receipts WHERE id=?')
        .get(input.id)
      if (!row) return null
      const receipt = decode(
        mutableStruct({ device: Schema.String, fingerprint: Schema.String, result: Schema.String }),
        row,
      )
      if (receipt.device !== device || receipt.fingerprint !== fingerprint)
        throw new HttpError(409, 'Upload ID already belongs to another request')
      if (!this.db.prepare('SELECT 1 FROM attachments WHERE id=?').get(input.id))
        throw new HttpError(410, 'The committed attachment is no longer available')
      return decode(attachmentUploadResultSchema, JSON.parse(receipt.result))
    }
    const completed = previousReceipt()
    if (completed) return completed
    const task = this.store.taskSummary(input.taskId)
    if (task.machineHandoff)
      throw new HttpError(
        409,
        'This thread is continuing on another computer. Its attachments are read-only.',
      )
    if (
      input.queuedMessageId &&
      !task.queue?.some((message) => message.id === input.queuedMessageId)
    )
      throw new HttpError(409, 'This message already started or was removed')
    if (task.archivedAt) throw new HttpError(409, 'Restore the task before attaching files')
    this.assertUploadActive(input.id)
    const data = Buffer.from(input.data, 'base64')
    if (data.toString('base64') !== input.data) throw new HttpError(400, 'Invalid file data')
    const name = attachmentFileName(input.name)
    if (data.length > MAX_ATTACHMENT_BYTES)
      throw new HttpError(413, 'Files must be 5 MB or smaller')
    const existing = this.db.prepare('SELECT id FROM attachments WHERE id=?').get(input.id)
    if (existing) {
      if (device) throw new HttpError(409, 'Upload ID already belongs to an earlier upload')
      const previous = this.read(input.taskId, input.id)
      if (previous.data !== input.data || previous.attachment.name !== name)
        throw new HttpError(409, 'Upload ID already has different contents')
      if (
        replaceId &&
        !input.queuedMessageId &&
        (task.draftAttachments?.some((file) => file.id === replaceId) ||
          !task.draftAttachments?.some((file) => file.id === input.id))
      )
        throw new HttpError(409, 'The draft attachment has changed. Reopen the image to edit it.')
      if (
        input.draftGuard !== undefined &&
        !input.detached &&
        !input.queuedMessageId &&
        !task.draftAttachments?.some((file) => file.id === input.id)
      )
        throw new HttpError(
          409,
          'This file already left the draft. Review the conversation before attaching it again.',
        )
      return {
        attachment: previous.attachment,
        revision: this.store.version(),
        ...(input.draftGuard !== undefined
          ? { nextGuard: this.draftUploadGuard(input.taskId) }
          : {}),
      }
    }
    const detected = await fileTypeFromBuffer(data).catch((error) => {
      if (error instanceof Error && error.name === 'EndOfStreamError') return undefined
      throw error
    })
    const attachment = decode(attachmentSchema, {
      id: input.id,
      name,
      mime: detected?.mime ?? 'application/octet-stream',
      size: data.length,
    })
    return this.store.transaction(() => {
      authorize?.()
      const completed = previousReceipt()
      if (completed) return completed
      this.assertUploadActive(input.id)
      const current = this.store.taskSummary(input.taskId)
      if (current.machineHandoff)
        throw new HttpError(
          409,
          'This thread is continuing on another computer. Its attachments are read-only.',
        )
      if (current.archivedAt) throw new HttpError(409, 'Restore the task before attaching files')
      if (
        !input.queuedMessageId &&
        !input.detached &&
        input.draftGuard !== undefined &&
        this.draftUploadGuard(input.taskId) !== input.draftGuard
      )
        throw new HttpError(
          409,
          'The draft changed. Review the draft before attaching the file again.',
        )
      if (this.db.prepare('SELECT id FROM attachments WHERE id=?').get(input.id)) {
        if (device) throw new HttpError(409, 'Upload ID already belongs to an earlier upload')
        const previous = this.read(input.taskId, input.id)
        if (previous.data !== input.data || previous.attachment.name !== attachment.name)
          throw new HttpError(409, 'Upload ID already has different contents')
        return {
          attachment: previous.attachment,
          revision: this.store.version(),
          ...(input.draftGuard !== undefined
            ? { nextGuard: this.draftUploadGuard(input.taskId) }
            : {}),
        }
      }
      if (
        input.queuedMessageId &&
        !current.queue?.some((message) => message.id === input.queuedMessageId)
      )
        throw new HttpError(409, 'This message already started or was removed')
      if (replaceId) {
        const original =
          input.queuedMessageId || input.detached
            ? this.read(input.taskId, replaceId).attachment
            : current.draftAttachments?.find((file) => file.id === replaceId)
        if (!original)
          throw new HttpError(
            409,
            'The image is no longer in the composer. Reopen it before editing.',
          )
        if (!isImageAttachment(original) || !isImageAttachment(attachment))
          throw new HttpError(400, 'Only image attachments can be edited')
      }
      if (
        !input.queuedMessageId &&
        !input.detached &&
        !replaceId &&
        (current.draftAttachments?.length ?? 0) >= MAX_ATTACHMENTS
      )
        throw new HttpError(409, 'Attach up to 5 files per message')
      this.insertAttachment(input.id, input.taskId, JSON.stringify(attachment), data)
      if (input.queuedMessageId || input.detached) {
        this.db
          .prepare('INSERT INTO queued_attachment_uploads VALUES(?,?,?)')
          .run(input.id, input.taskId, Date.now())
      } else {
        this.store.updateTask(input.taskId, (t) => ({
          ...t,
          draftAttachments: replaceId
            ? (t.draftAttachments ?? []).map((file) => (file.id === replaceId ? attachment : file))
            : [...(t.draftAttachments ?? []), attachment],
        }))
        this.activity.add('attachment', input.taskId, `Attached ${attachment.name}`, attachment)
      }
      const result = {
        attachment,
        revision: this.store.version(),
        ...(input.draftGuard !== undefined
          ? { nextGuard: this.draftUploadGuard(input.taskId) }
          : {}),
      }
      if (device && fingerprint)
        this.db
          .prepare(
            'INSERT INTO attachment_upload_receipts (id,device,fingerprint,result,task,queued_message,replace_id) VALUES (?,?,?,?,?,?,?)',
          )
          .run(
            input.id,
            device,
            fingerprint,
            JSON.stringify(result),
            input.taskId,
            input.queuedMessageId ?? null,
            replaceId ?? null,
          )
      return result
    })
  }
  removeDraft(taskId: string, id: string) {
    this.store.transaction(() => {
      if (this.store.taskSummary(taskId).machineHandoff)
        throw new HttpError(
          409,
          'This thread is continuing on another computer. Its attachments are read-only.',
        )
      const owner = this.db.prepare('SELECT task FROM attachments WHERE id=?').get(id)
      const cancelled = this.db
        .prepare('SELECT task FROM cancelled_attachment_uploads WHERE id=?')
        .get(id)
      for (const row of [owner, cancelled])
        if (row && decode(mutableStruct({ task: Schema.String }), row).task !== taskId)
          throw new HttpError(400, 'Attachment belongs to another task')
      // IDs are immutable. Record removal before an in-flight upload can commit so a
      // lost response or cancellation during MIME detection cannot reattach the file.
      this.db
        .prepare(
          'INSERT INTO cancelled_attachment_uploads VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET created_at=excluded.created_at',
        )
        .run(id, taskId, Date.now())
      this.store.updateTask(taskId, (t) => ({
        ...t,
        draftAttachments: t.draftAttachments?.filter((f) => f.id !== id),
      }))
      this.activity.add('attachment', taskId, 'Removed draft attachment', { id })
    })
  }
  async materialize(taskId: string, file: Attachment) {
    const { attachment, data } = this.read(taskId, file.id)
    const directory = join(this.root, attachment.id)
    await mkdir(directory, {
      recursive: true,
      mode: 0o700,
    })
    const path = join(directory, attachment.name)
    await writeFile(path, Buffer.from(data, 'base64'), {
      mode: 0o600,
    })
    return {
      ...attachment,
      path,
      data,
    }
  }
  /** Reference-aware collection also repairs disk leftovers from interrupted task deletion. */
  async prune() {
    // An unacknowledged receipt keeps an uncertain outcome recoverable. Once its device is
    // revoked or its task is durably deleted, no request can recover it, so it stops pinning the
    // bytes. A task missing only from the hydrated workspace is not a deletion. The receipt itself
    // remains, keeping its ID bound to the original request.
    this.db
      .prepare(
        `UPDATE attachment_upload_receipts SET acknowledged=1 WHERE acknowledged=0 AND (
          device IN (SELECT id FROM devices WHERE revoked_at IS NOT NULL) OR
          EXISTS (
            SELECT 1 FROM attachments
            WHERE attachments.id=attachment_upload_receipts.id
            AND EXISTS (SELECT 1 FROM documents WHERE documents.id='workspace-deleted:tasks:'||attachments.task)
            AND NOT EXISTS (SELECT 1 FROM workspace_tasks WHERE task_id=attachments.task)
          )
        )`,
      )
      .run()
    const retained = new Set([
      ...this.store
        .get()
        .tasks.flatMap((task) => [
          ...(task.draftAttachments ?? []),
          ...(task.queue ?? []).flatMap((message) => message.attachments ?? []),
        ])
        .map((file) => file.id),
      ...this.store.messageAttachmentIds(),
      ...this.store.questionAttachmentIds(),
      ...this.db
        .prepare('SELECT id FROM attachment_upload_receipts WHERE acknowledged=0')
        .all()
        .map((row) => decode(mutableStruct({ id: Schema.String }), row).id),
    ])
    // Keep attachments referenced by unrestored selective compaction snapshots so restoring
    // compacted conversation history never produces dangling attachment references.
    try {
      const snapshotTable = this.db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='selective_compaction_snapshots'",
        )
        .get()
      if (snapshotTable) {
        const snapshotRows = this.db
          .prepare(
            'SELECT original_messages_json FROM selective_compaction_snapshots WHERE restored = 0',
          )
          .all() as Array<{ original_messages_json?: string }>
        for (const row of snapshotRows) {
          if (typeof row.original_messages_json !== 'string') continue
          try {
            const messages = JSON.parse(row.original_messages_json) as Array<{
              attachments?: Array<{ id?: unknown }>
            }>
            if (!Array.isArray(messages)) continue
            for (const msg of messages) {
              if (!Array.isArray(msg?.attachments)) continue
              for (const att of msg.attachments) {
                if (typeof att?.id === 'string' && att.id) retained.add(att.id)
              }
            }
          } catch {
            // Ignore malformed snapshot JSON during prune.
          }
        }
      }
    } catch {
      // Table may not exist in minimal test databases.
    }
    // A task row that the runtime kept but could not load still owns its files. Its draft,
    // queue and edit references cannot be read, so keep every file it owns until the row loads
    // again or the task is deleted.
    const unreadable = new Set(this.store.unreadableTaskIds())
    // Edits keep uploads separate from the ordinary draft. Unreferenced uploads can be collected after a day.
    const taskIds = new Set([...this.store.get().tasks.map((task) => task.id), ...unreadable])
    const pendingUploads = this.db
      .prepare('SELECT id, task, created_at FROM queued_attachment_uploads')
      .all()
    const removePending = this.db.prepare('DELETE FROM queued_attachment_uploads WHERE id=?')
    for (const row of pendingUploads) {
      const upload = decode(
        mutableStruct({ id: Schema.String, task: Schema.String, created_at: Schema.Number }),
        row,
      )
      if (taskIds.has(upload.task) && upload.created_at > Date.now() - PENDING_UPLOAD_LIFETIME)
        retained.add(upload.id)
      else removePending.run(upload.id)
    }
    const cancellations = this.db
      .prepare('SELECT id, task, created_at FROM cancelled_attachment_uploads')
      .all()
    const removeCancellation = this.db.prepare(
      'DELETE FROM cancelled_attachment_uploads WHERE id=?',
    )
    for (const row of cancellations) {
      const cancelled = decode(
        mutableStruct({ id: Schema.String, task: Schema.String, created_at: Schema.Number }),
        row,
      )
      if (
        !taskIds.has(cancelled.task) ||
        cancelled.created_at <= Date.now() - PENDING_UPLOAD_LIFETIME
      )
        removeCancellation.run(cancelled.id)
    }
    const rows = this.listIdsTasksStmt
      .all()
      .map((row) => decode(mutableStruct({ id: Schema.String, task: Schema.String }), row))
    this.db.transaction(() => {
      for (const row of rows)
        if (!retained.has(row.id) && !unreadable.has(row.task)) {
          this.deleteStmt.run(row.id)
          this.deleteBlobRefStmt?.run(row.id)
        }
      this.pruneBlobRefsStmt?.run()
      this.pruneBlobsStmt?.run()
    })()
    let entries: string[]
    try {
      entries = await readdir(this.root)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return
      throw error
    }
    for (const id of entries) {
      // Check again after asynchronous directory I/O; a new upload may have just committed.
      if (!this.existsStmt.get(id)) await rm(join(this.root, id), { recursive: true, force: true })
    }
  }
  async dispose() {
    if (this.db.name === ':memory:')
      await rm(this.root, {
        recursive: true,
        force: true,
      })
  }
}
