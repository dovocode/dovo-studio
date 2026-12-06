import type Database from 'better-sqlite3'

export type TransferBlockProgress = {
  index: number
  sha256: string
  receivedBytes: number
  totalBytes: number
}

/**
 * Persists verified block offsets per authorized project transfer so interrupted or warm
 * copies between paired computers can query missing entries and skip already-received bytes.
 */
export class ProjectTransferBlockStore {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS project_transfer_blocks (
      transfer_id TEXT NOT NULL,
      device TEXT NOT NULL,
      entry_index INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      received_bytes INTEGER NOT NULL,
      total_bytes INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (transfer_id, entry_index)
    )`)
  }

  recordProgress(input: {
    transferId: string
    device: string
    index: number
    sha256: string
    receivedBytes: number
    totalBytes: number
  }): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO project_transfer_blocks
         (transfer_id, device, entry_index, sha256, received_bytes, total_bytes, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.transferId,
        input.device,
        input.index,
        input.sha256,
        input.receivedBytes,
        input.totalBytes,
        new Date().toISOString(),
      )
  }

  /** Return only the manifest entry indexes still missing or incomplete for this authorized device. */
  missingEntries(
    transferId: string,
    device: string,
    manifestEntries: readonly { sha256: string; bytes: number }[],
  ): { index: number; offset: number }[] {
    const rows = this.db
      .prepare<
        [string, string],
        { entry_index: number; sha256: string; received_bytes: number; total_bytes: number }
      >(
        `SELECT entry_index, sha256, received_bytes, total_bytes
         FROM project_transfer_blocks
         WHERE transfer_id = ? AND device = ?`,
      )
      .all(transferId, device)
    const byIndex = new Map(rows.map((row) => [row.entry_index, row]))
    const missing: { index: number; offset: number }[] = []
    for (let index = 0; index < manifestEntries.length; index++) {
      const target = manifestEntries[index]!
      const saved = byIndex.get(index)
      if (!saved || saved.sha256 !== target.sha256 || saved.total_bytes !== target.bytes) {
        missing.push({ index, offset: 0 })
      } else if (saved.received_bytes < target.bytes) {
        missing.push({ index, offset: saved.received_bytes })
      }
    }
    return missing
  }

  clearTransfer(transferId: string): void {
    this.db.prepare('DELETE FROM project_transfer_blocks WHERE transfer_id = ?').run(transferId)
  }
}
