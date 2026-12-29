import { Schema } from 'effect'
import { decodeResult, mutableArray, mutableStruct } from '@dovo/protocol'

const recordSchema = mutableStruct({
  draft: Schema.String,
  id: Schema.String,
  /** File name only. iOS moves the app folder during an update, so a saved path would break. */
  file: Schema.String,
  name: Schema.String,
  mimeType: Schema.optional(Schema.String),
  replaceId: Schema.optional(Schema.String),
  savedAt: Schema.Number,
})
const indexSchema = mutableArray(recordSchema)
type DraftRecord = typeof recordSchema.Type

export type DraftAttachment = Pick<DraftRecord, 'id' | 'name' | 'mimeType' | 'replaceId'>

export type DraftAttachmentDisk = {
  files: () => string[]
  uri: (file: string) => string
  copy: (sourceUri: string, file: string) => Promise<void>
  remove: (file: string) => void
  readIndex: () => Promise<string | null>
  writeIndex: (value: string) => Promise<void>
}

/** A thread that was deleted elsewhere leaves its files behind. They expire after this time. */
export const draftAttachmentLifetimeMs = 30 * 24 * 60 * 60_000

function savedRecords(raw: string | null): DraftRecord[] {
  if (!raw) return []
  try {
    const result = decodeResult(indexSchema, JSON.parse(raw))
    return result.success ? result.data : []
  } catch {
    return []
  }
}

/**
 * Keeps the files of unsent drafts until they are uploaded or removed. A file stays while a
 * running operation holds it or a saved draft lists it, and is deleted after the last of those.
 */
export class DraftAttachmentStore {
  private readonly holds = new Map<string, number>()
  private records: DraftRecord[] = []
  private ready: Promise<void> | undefined
  private writes: Promise<void> = Promise.resolve()
  private readonly disk: DraftAttachmentDisk
  private readonly now: () => number

  constructor(disk: DraftAttachmentDisk, now = Date.now) {
    this.disk = disk
    this.now = now
  }

  /** A new place in the draft folder. Release it when the operation ends. */
  open(file: string) {
    return { uri: this.disk.uri(file), release: this.holdFile(file) }
  }

  /** Keeps a saved file readable while it uploads, also when the draft drops it meanwhile. */
  hold(uri: string): () => void {
    const file = this.fileName(uri)
    return file ? this.holdFile(file) : () => {}
  }

  async restore(draft: string): Promise<(DraftAttachment & { uri: string })[]> {
    await this.load()
    return this.records
      .filter((record) => record.draft === draft)
      .map(({ id, name, mimeType, replaceId, file }) => ({
        id,
        name,
        mimeType,
        replaceId,
        uri: this.disk.uri(file),
      }))
  }

  /** Saves the file with its draft and returns the path that survives a restart. */
  async save(draft: string, attachment: DraftAttachment, sourceUri: string): Promise<string> {
    await this.load()
    const file = this.fileName(sourceUri) ?? `pending-attachment-${attachment.id}`
    const uri = this.disk.uri(file)
    const release = this.holdFile(file)
    try {
      if (uri !== sourceUri) await this.disk.copy(sourceUri, file)
      await this.update((records) => [
        ...records.filter((record) => record.draft !== draft || record.id !== attachment.id),
        {
          draft,
          id: attachment.id,
          name: attachment.name,
          file,
          savedAt: this.now(),
          ...(attachment.mimeType ? { mimeType: attachment.mimeType } : {}),
          ...(attachment.replaceId ? { replaceId: attachment.replaceId } : {}),
        },
      ])
    } finally {
      release()
    }
    return uri
  }

  /** Forgets one file after it uploads or the user removes it. */
  async discard(draft: string, id: string): Promise<void> {
    await this.load()
    await this.update((records) =>
      records.filter((record) => record.draft !== draft || record.id !== id),
    )
  }

  private fileName(uri: string) {
    const file = uri.slice(uri.lastIndexOf('/') + 1)
    return file && this.disk.uri(file) === uri ? file : undefined
  }

  private holdFile(file: string) {
    this.holds.set(file, (this.holds.get(file) ?? 0) + 1)
    let released = false
    return () => {
      if (released) return
      released = true
      const remaining = (this.holds.get(file) ?? 1) - 1
      if (remaining) this.holds.set(file, remaining)
      else this.holds.delete(file)
      this.removeUnused(file)
    }
  }

  private removeUnused(file: string) {
    if (!this.holds.has(file) && !this.records.some((record) => record.file === file))
      this.disk.remove(file)
  }

  private load() {
    this.ready ??= this.disk.readIndex().then(
      async (raw) => {
        const saved = savedRecords(raw)
        const present = new Set(this.disk.files())
        const oldest = this.now() - draftAttachmentLifetimeMs
        this.records = saved.filter(
          (record) => present.has(record.file) && record.savedAt >= oldest,
        )
        // Files from an operation that the system stopped halfway have no record.
        for (const file of present) this.removeUnused(file)
        if (this.records.length !== saved.length) await this.write()
      },
      (cause: unknown) => {
        // Nothing was read, so nothing may be deleted. The next call tries again.
        this.ready = undefined
        throw cause
      },
    )
    return this.ready
  }

  private async update(change: (records: DraftRecord[]) => DraftRecord[]) {
    const previous = this.records
    this.records = change(previous)
    await this.write()
    for (const { file } of previous) this.removeUnused(file)
  }

  /** Overlapping saves are not ordered. The last state must be the last one written. */
  private write() {
    const next = this.writes.then(() => this.disk.writeIndex(JSON.stringify(this.records)))
    this.writes = next.catch(() => {})
    return next
  }
}
