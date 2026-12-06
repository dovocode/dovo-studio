import { describe, expect, it } from 'vite-plus/test'
import { openDatabase } from '../../storage/database'
import { ProjectTransferBlockStore } from './project-transfer-blocks'

describe('ProjectTransferBlockStore', () => {
  it('skips verified entries, resumes partial entries, and enforces device authorization', () => {
    const db = openDatabase(':memory:')
    try {
      const blocks = new ProjectTransferBlockStore(db)
      const manifest = [
        { sha256: 'hash-0', bytes: 1024 },
        { sha256: 'hash-1', bytes: 2048 },
        { sha256: 'hash-2', bytes: 512 },
      ]
      blocks.recordProgress({
        transferId: 'tx-1',
        device: 'dev-a',
        index: 0,
        sha256: 'hash-0',
        receivedBytes: 1024,
        totalBytes: 1024,
      })
      blocks.recordProgress({
        transferId: 'tx-1',
        device: 'dev-a',
        index: 1,
        sha256: 'hash-1',
        receivedBytes: 1000,
        totalBytes: 2048,
      })
      // Authorized device resumes cleanly:
      expect(blocks.missingEntries('tx-1', 'dev-a', manifest)).toEqual([
        { index: 1, offset: 1000 },
        { index: 2, offset: 0 },
      ])
      // Different device cannot probe cached blocks:
      expect(blocks.missingEntries('tx-1', 'dev-other', manifest)).toEqual([
        { index: 0, offset: 0 },
        { index: 1, offset: 0 },
        { index: 2, offset: 0 },
      ])
    } finally {
      db.close()
    }
  })
})
