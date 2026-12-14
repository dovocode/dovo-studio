import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync, renameSync, rmSync } from 'node:fs'
import { Schema } from 'effect'
import {
  decode,
  launcherClipRequestSchema,
  launcherClipContentSchema,
  maxValue,
  mutableArray,
  strictStruct,
  uuidSchema,
  type LauncherClips,
} from '@dovo/protocol'
import { safeStorage } from 'electron'

const records = maxValue(
  mutableArray(
    strictStruct({
      id: uuidSchema,
      created: Schema.Int,
      expires: Schema.Int,
      content: launcherClipContentSchema,
    }),
  ),
  20,
)
const day = 86400000
// This separate vault never enters the shared text outbox or the warm launcher response.
export class LauncherClipsStore {
  private data?: typeof records.Type
  constructor(private readonly file?: string) {}
  private load() {
    if (!this.data) {
      this.data =
        this.file && existsSync(this.file)
          ? decode(records, JSON.parse(safeStorage.decryptString(readFileSync(this.file))))
          : []
    }
    return this.data
  }
  private commit(next: typeof records.Type) {
    if (this.file) {
      if (next.length) {
        const bytes = safeStorage.encryptString(JSON.stringify(next))
        writeFileSync(this.file + '.new', bytes, { mode: 0o600 })
        renameSync(this.file + '.new', this.file)
      } else rmSync(this.file, { force: true })
    }
    this.data = next
  }
  get active() {
    return !!this.data?.length
  }
  clear() {
    this.commit([])
  }
  prune(days: number, now = Date.now()) {
    const data = this.load()
    if (data.some((r) => r.expires <= now || r.expires > r.created + days * day)) {
      this.commit(
        data
          .map((r) => ({ ...r, expires: Math.min(r.expires, r.created + days * day) }))
          .filter((r) => r.expires > now),
      )
    }
  }
  request(raw: unknown, days: number): LauncherClips {
    const request = decode(launcherClipRequestSchema, raw)
    const now = Date.now()
    this.prune(days, now)
    const data = this.load()
    let content
    if (request.action === 'save') {
      const { png, text } = request.content
      if (!text.trim() || (png !== undefined && !/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(png)))
        throw new Error('Choose a text file or an image with readable text.')
      const next = [
        { id: randomUUID(), created: now, expires: now + days * day, content: request.content },
        ...data.filter(
          (r) =>
            r.content.text !== text ||
            r.content.png !== png ||
            r.content.name !== request.content.name,
        ),
      ]
      if (next.length > 20 || JSON.stringify(next).length > 8400000)
        throw new Error('Saved clips are full. Remove one before adding another.')
      this.commit(next)
    } else if (request.action === 'delete') this.commit(data.filter((r) => r.id !== request.id))
    else if (request.action === 'get') {
      content = data.find((r) => r.id === request.id)?.content
      if (!content) throw new Error('This item expired or was deleted.')
    }
    return {
      items: this.load().map(({ id, expires, content: c }) => ({
        id,
        expires,
        name: c.name,
        text: c.text,
        image: !!c.png,
      })),
      content,
      temporary: !this.file,
    }
  }
}
