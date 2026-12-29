import { Schema } from 'effect'
import { botDvrFrameSchema, type BotDvrFrame } from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { now, sha256, type RuntimeRecordStore } from '../storage/runtime-records.js'

export class BotRecorder {
  private records
  constructor(private store: RuntimeRecordStore) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS bot_keyframes(
      bot TEXT NOT NULL, seq INTEGER NOT NULL, image BLOB NOT NULL, mime TEXT NOT NULL,
      PRIMARY KEY(bot,seq))`)
    this.records = store.collection(
      'bot_frames',
      Schema.Struct({
        enabled: Schema.Boolean,
        paused: Schema.Boolean,
        frames: Schema.Array(botDvrFrameSchema),
      }),
    )
  }
  read(botId: string) {
    return this.records.get(botId) ?? { enabled: false, paused: false, frames: [] }
  }
  enable(botId: string, enabled: boolean) {
    this.records.put(botId, { ...this.read(botId), enabled })
  }
  takeover(botId: string, paused: boolean) {
    const current = this.read(botId)
    if (current.paused === paused) return
    if (paused) this.record(botId, 'takeover_paused')
    this.records.put(botId, { ...this.read(botId), paused })
  }
  seek(botId: string, seq: number) {
    const row = this.store.db
      .prepare<[string, number], { image: Buffer; mime: string }>(
        'SELECT image,mime FROM bot_keyframes WHERE bot=? AND seq=?',
      )
      .get(botId, seq)
    if (!row) throw new HttpError(404, 'Frame unavailable or expired')
    return { seq, mimeType: row.mime, data: row.image.toString('base64') }
  }
  record(
    botId: string,
    actionKind: BotDvrFrame['actionKind'],
    image?: { mimeType: string; data: string },
  ) {
    const current = this.read(botId)
    if (!current.enabled || current.paused) return
    const bytes =
      image &&
      ['image/jpeg', 'image/png', 'image/webp'].includes(image.mimeType) &&
      image.data.length <= 2_000_000
        ? Buffer.from(image.data, 'base64')
        : undefined
    const frame = {
      seq: (current.frames.at(-1)?.seq ?? 0) + 1,
      timestamp: now(),
      actionKind,
      label: actionKind,
      redactedForTakeover: actionKind === 'takeover_paused',
      keyframeHash: bytes ? sha256(bytes) : undefined,
    }
    this.store.db.transaction(() => {
      this.records.put(botId, { ...current, frames: [...current.frames, frame].slice(-256) })
      if (bytes && image)
        this.store.db
          .prepare('INSERT INTO bot_keyframes VALUES(?,?,?,?)')
          .run(botId, frame.seq, bytes, image.mimeType)
      this.store.db
        .prepare('DELETE FROM bot_keyframes WHERE bot=? AND seq<=?')
        .run(botId, frame.seq - 64)
    })()
  }
}
