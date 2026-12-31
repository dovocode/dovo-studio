import type Database from 'better-sqlite3'
import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream, mkdtempSync, realpathSync } from 'node:fs'
import { mkdir, readdir, realpath, rename, rm, stat } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  decode,
  MAX_SERVER_UPLOAD_BYTES,
  serverFileUploadResultSchema,
  uuidSchema,
  type ServerFileUploadResult,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
import type { Activity } from './activity.js'
import { attachmentFileName } from './attachments.js'
import type { WorkspaceStore } from './workspace.js'

const UNSAVED_UPLOAD_LIFETIME_MS = 24 * 60 * 60 * 1000
const MAX_TASK_ID_LENGTH = 200
const MAX_FILE_NAME_LENGTH = 250

export function safeUploadTaskDir(taskId: string) {
  if (!taskId || taskId.length > MAX_TASK_ID_LENGTH) throw new HttpError(400, 'Invalid task ID')
  if (/^[A-Za-z0-9._-]+$/.test(taskId) && taskId !== '.' && taskId !== '..') return taskId
  const prefix = taskId.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64) || 'task'
  const hash = createHash('sha256').update(taskId).digest('hex').slice(0, 12)
  return `${prefix}-${hash}`
}

export class ServerUploads {
  private readonly ephemeralRoot?: string
  private readonly dbDataRoot?: string

  constructor(
    private readonly db: Database.Database,
    private readonly store: WorkspaceStore,
    private readonly activity: Activity,
  ) {
    if (db.name === ':memory:')
      this.ephemeralRoot = realpathSync(mkdtempSync(join(tmpdir(), 'dovo-server-uploads-')))
    else if (db.name) this.dbDataRoot = dirname(resolve(db.name))
  }

  rootDir() {
    if (process.env.DOVO_DATA_ROOT) return join(process.env.DOVO_DATA_ROOT, 'uploads')
    if (this.ephemeralRoot) return this.ephemeralRoot
    if (this.dbDataRoot) return join(this.dbDataRoot, 'uploads')
    return join(homedir(), '.dovo', 'uploads')
  }

  taskDir(taskId: string) {
    return join(this.rootDir(), safeUploadTaskDir(taskId))
  }

  async uploadStream(
    input: {
      taskId: string
      name: string
      id?: string
      contentLength?: number
    },
    stream: IncomingMessage,
  ): Promise<ServerFileUploadResult> {
    const taskId = input.taskId.trim()
    if (!taskId || taskId.length > MAX_TASK_ID_LENGTH) throw new HttpError(400, 'Invalid task ID')
    const rawName = input.name.trim()
    if (!rawName || rawName.length > MAX_FILE_NAME_LENGTH)
      throw new HttpError(400, 'Invalid file name')
    const name = attachmentFileName(rawName)
    const id = input.id ? decode(uuidSchema, input.id) : randomUUID()

    const existingTask = this.store.get().tasks.find((task) => task.id === taskId)
    if (existingTask?.machineHandoff)
      throw new HttpError(
        409,
        'This thread is continuing on another computer. Its files are read-only.',
      )
    if (existingTask?.archivedAt)
      throw new HttpError(409, 'Restore the task before uploading files')

    if (
      input.contentLength !== undefined &&
      Number.isFinite(input.contentLength) &&
      input.contentLength > MAX_SERVER_UPLOAD_BYTES
    )
      throw new HttpError(413, 'Files must be 1 GB or smaller')

    const dir = join(this.taskDir(taskId), id)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const canonicalDir = await realpath(dir)
    const partPath = join(canonicalDir, `.${id}.part`)
    const finalPath = join(canonicalDir, name)

    let size = 0
    let aborted = false
    const onAborted = () => {
      aborted = true
    }
    stream.once('aborted', onAborted)

    const limiter = new Transform({
      transform(chunk, _encoding, callback) {
        const bytes = Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(chunk)
        size += bytes
        if (size > MAX_SERVER_UPLOAD_BYTES) {
          callback(new HttpError(413, 'Files must be 1 GB or smaller'))
          return
        }
        callback(null, chunk)
      },
    })

    try {
      await pipeline(stream, limiter, createWriteStream(partPath, { mode: 0o600 }))
      if (aborted || !stream.complete)
        throw new HttpError(499, 'Upload was cancelled before completion')
      await rename(partPath, finalPath)
    } catch (error) {
      await rm(canonicalDir, { recursive: true, force: true }).catch(() => undefined)
      throw error
    } finally {
      stream.off('aborted', onAborted)
    }

    const result = decode(serverFileUploadResultSchema, {
      id,
      name,
      path: finalPath,
      size,
    })
    if (existingTask)
      this.activity.add('attachment', taskId, `Uploaded ${name} to server`, {
        id: result.id,
        name: result.name,
        path: result.path,
        size: result.size,
      })
    return result
  }

  /** Resolve a file strictly owned by `taskId`'s upload directory for thread file previews. */
  async resolveOwnedFile(taskId: string, candidatePath: string): Promise<string | undefined> {
    let base: string
    let target: string
    try {
      base = await realpath(this.taskDir(taskId))
      target = await realpath(candidatePath)
    } catch {
      return undefined
    }
    const normalizedBase = resolve(base)
    const normalizedTarget = resolve(target)
    if (
      normalizedTarget !== normalizedBase &&
      normalizedTarget.startsWith(`${normalizedBase}${sep}`)
    )
      return normalizedTarget
    return undefined
  }

  async prune(now = Date.now()) {
    const root = this.rootDir()
    let entries: string[]
    try {
      entries = await readdir(root)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return
      throw error
    }
    const activeDirs = new Set(
      [...this.store.get().tasks.map((task) => task.id), ...this.store.unreadableTaskIds()].map(
        (taskId) => safeUploadTaskDir(taskId),
      ),
    )
    const deletedDocs = this.db
      .prepare(
        "SELECT id FROM documents WHERE id >= 'workspace-deleted:tasks:' AND id < 'workspace-deleted:tasks;'",
      )
      .all() as Array<{ id?: string }>
    const deletedDirs = new Set(
      deletedDocs
        .map((row) => row.id?.slice('workspace-deleted:tasks:'.length))
        .filter((id): id is string => !!id)
        .map((taskId) => safeUploadTaskDir(taskId)),
    )

    for (const entry of entries) {
      const entryPath = join(root, entry)
      if (activeDirs.has(entry)) {
        await this.pruneStaleParts(entryPath, now)
        continue
      }
      if (deletedDirs.has(entry)) {
        await rm(entryPath, { recursive: true, force: true }).catch(() => undefined)
        continue
      }
      try {
        const info = await stat(entryPath)
        if (now - info.mtimeMs >= UNSAVED_UPLOAD_LIFETIME_MS)
          await rm(entryPath, { recursive: true, force: true }).catch(() => undefined)
      } catch {
        // Ignore vanished entries during concurrent cleanup.
      }
    }
  }

  private async pruneStaleParts(taskDirectory: string, now: number) {
    let uploadDirs: string[]
    try {
      uploadDirs = await readdir(taskDirectory)
    } catch {
      return
    }
    for (const id of uploadDirs) {
      const dir = join(taskDirectory, id)
      try {
        const expectedPart = `.${id}.part`
        const files = await readdir(dir)
        for (const file of files) {
          if (file !== expectedPart) continue
          const part = join(dir, file)
          const info = await stat(part)
          if (now - info.mtimeMs >= UNSAVED_UPLOAD_LIFETIME_MS)
            await rm(part, { force: true }).catch(() => undefined)
        }
      } catch {
        // Ignore vanished entries.
      }
    }
  }

  async dispose() {
    if (this.ephemeralRoot)
      await rm(this.ephemeralRoot, { recursive: true, force: true }).catch(() => undefined)
  }
}
