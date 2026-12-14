import { app, safeStorage } from 'electron'
import { randomUUID, createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { Schema } from 'effect'
import {
  decode,
  maxValue,
  mutableArray,
  strictStruct,
  threadWindowTargetSchema,
  uuidSchema,
  type RuntimeRegistry,
  type LayoutResult,
} from '@dovo/protocol'
import type { registerThreadWindows } from './thread-window.js'

const name = maxValue(Schema.String, 100)
const request = Schema.Union([
  strictStruct({ action: Schema.Literal('list') }),
  strictStruct({ action: Schema.Literal('save'), name }),
  strictStruct({ action: Schema.Literals(['restore', 'delete']), id: uuidSchema }),
])
const saved = maxValue(
  mutableArray(
    strictStruct({
      id: uuidSchema,
      name,
      windows: maxValue(
        mutableArray(
          strictStruct({
            target: threadWindowTargetSchema,
            identity: Schema.String,
            bounds: strictStruct({
              x: Schema.Int,
              y: Schema.Int,
              width: Schema.Int,
              height: Schema.Int,
            }),
          }),
        ),
        12,
      ),
    }),
  ),
  20,
)

export class LauncherLayouts {
  private readonly file =
    safeStorage.isEncryptionAvailable() &&
    (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
      ? join(app.getPath('userData'), 'launcher-layouts.bin')
      : undefined
  private data: typeof saved.Type =
    this.file && existsSync(this.file)
      ? decode(saved, JSON.parse(safeStorage.decryptString(readFileSync(this.file))))
      : []
  constructor(
    private readonly windows: Pick<ReturnType<typeof registerThreadWindows>, 'capture' | 'restore'>,
    private readonly registry: () => RuntimeRegistry,
  ) {}
  private identity(id: string) {
    const connection = this.registry().profiles.find((p) => p.id === id)?.connection
    if (!connection)
      throw new Error('A saved computer is missing. Check pairing before continuing.')
    return createHash('sha256')
      .update(connection.runtimeId ?? connection.token)
      .digest('hex')
  }
  private write(next: typeof saved.Type) {
    if (this.file) {
      writeFileSync(this.file + '.new', safeStorage.encryptString(JSON.stringify(next)), {
        mode: 0o600,
      })
      renameSync(this.file + '.new', this.file)
    }
    this.data = next
  }
  async request(raw: unknown): Promise<LayoutResult> {
    const input = decode(request, raw)
    let notice
    if (input.action === 'save') {
      const name = input.name.trim()
      if (!name || this.data.some((d) => d.name === name) || this.data.length >= 20)
        throw new Error('Use a unique layout name. You can save up to 20 layouts.')
      const windows = this.windows
        .capture()
        .map((w) => ({ ...w, identity: this.identity(w.target.runtimeId) }))
      if (!windows.length || windows.length > 12)
        throw new Error('Open between 1 and 12 thread pop-outs to save a layout.')
      this.write([...this.data, { id: randomUUID(), name, windows }])
    } else if (input.action === 'delete') this.write(this.data.filter((r) => r.id !== input.id))
    else if (input.action === 'restore') {
      const layout = this.data.find((r) => r.id === input.id)
      if (!layout) throw new Error('Choose a saved layout.')
      for (const w of layout.windows)
        if (w.identity !== this.identity(w.target.runtimeId))
          throw new Error('A computer changed. Check its pairing first.')
      for (const w of layout.windows) {
        if (w.identity !== this.identity(w.target.runtimeId))
          throw new Error('A computer changed while opening windows.')
        await this.windows.restore(w.target, w.bounds)
      }
      notice = 'Restored ' + layout.windows.length + ' thread windows.'
    }
    return {
      temporary: !this.file,
      notice,
      layouts: this.data.map((r) => ({
        name: r.name,
        id: r.id,
        titles: r.windows.map((w) => w.target.title),
      })),
    }
  }
}
