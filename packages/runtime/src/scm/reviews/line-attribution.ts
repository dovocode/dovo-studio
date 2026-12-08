import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3'
import {
  computeAiAttributionSummary,
  computeNextLineAttributions,
  decode,
  lineAttributionSpanSchema,
  mutableArray,
  type LineAttributionAuthor,
  type LineAttributionSpan,
} from '@dovo/protocol'

const spansSchema = mutableArray(lineAttributionSpanSchema)

/** Local-only AI vs. Human line attribution ledger.
 * Stored exclusively in runtime SQLite — never touches Git commits, notes, or trailers. */
export class LineAttributionStore {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS diff_line_attributions (
      checkout_id TEXT NOT NULL,
      file_path TEXT NOT NULL,
      content_sha256 TEXT NOT NULL,
      last_text TEXT NOT NULL,
      spans_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (checkout_id, file_path)
    )`)
  }

  get(
    checkoutId: string,
    filePath: string,
  ):
    | {
        spans: LineAttributionSpan[]
        contentSha256: string
        updatedAt: string
      }
    | undefined {
    const row = this.db
      .prepare<
        [string, string],
        { content_sha256: string; spans_json: string; updated_at: string }
      >(
        'SELECT content_sha256, spans_json, updated_at FROM diff_line_attributions WHERE checkout_id = ? AND file_path = ?',
      )
      .get(checkoutId, filePath)
    if (!row) return undefined
    return {
      spans: decode(spansSchema, JSON.parse(row.spans_json)),
      contentSha256: row.content_sha256,
      updatedAt: row.updated_at,
    }
  }

  recordEdit(input: {
    checkoutId: string
    filePath: string
    nextText: string
    author: LineAttributionAuthor
    taskId?: string
    turnId?: string
    model?: string
  }): { spans: LineAttributionSpan[]; aiRatio: number } {
    const existing = this.db
      .prepare<[string, string], { last_text: string; spans_json: string }>(
        'SELECT last_text, spans_json FROM diff_line_attributions WHERE checkout_id = ? AND file_path = ?',
      )
      .get(input.checkoutId, input.filePath)
    const previousText = existing?.last_text ?? ''
    const previousSpans = existing ? decode(spansSchema, JSON.parse(existing.spans_json)) : []
    const nowIso = new Date().toISOString()
    const spans = computeNextLineAttributions(previousText, input.nextText, previousSpans, {
      author: input.author,
      taskId: input.taskId,
      turnId: input.turnId,
      model: input.model,
      nowIso,
    })
    const sha = createHash('sha256').update(input.nextText).digest('hex')
    this.db
      .prepare(
        `INSERT INTO diff_line_attributions (checkout_id, file_path, content_sha256, last_text, spans_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(checkout_id, file_path) DO UPDATE SET
           content_sha256 = excluded.content_sha256,
           last_text = excluded.last_text,
           spans_json = excluded.spans_json,
           updated_at = excluded.updated_at`,
      )
      .run(input.checkoutId, input.filePath, sha, input.nextText, JSON.stringify(spans), nowIso)

    const totalLines = input.nextText ? input.nextText.split('\n').length : 0
    const summary = computeAiAttributionSummary(spans, totalLines)
    return { spans, aiRatio: summary.aiRatio }
  }

  summarizeCheckout(
    checkoutId: string,
  ): Record<string, { aiLines: number; humanLines: number; aiRatio: number }> {
    const rows = this.db
      .prepare<[string], { file_path: string; last_text: string; spans_json: string }>(
        'SELECT file_path, last_text, spans_json FROM diff_line_attributions WHERE checkout_id = ?',
      )
      .all(checkoutId)
    const result: Record<string, { aiLines: number; humanLines: number; aiRatio: number }> = {}
    for (const row of rows) {
      const spans = decode(spansSchema, JSON.parse(row.spans_json))
      const totalLines = row.last_text ? row.last_text.split('\n').length : 0
      result[row.file_path] = computeAiAttributionSummary(spans, totalLines)
    }
    return result
  }
}
