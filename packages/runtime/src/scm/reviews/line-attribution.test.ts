import { describe, expect, it } from 'vite-plus/test'
import { openDatabase } from '../../storage/database.js'
import { LineAttributionStore } from './line-attribution.js'

describe('LineAttributionStore (SQLite local-only ledger)', () => {
  it('persists AI edits, flips human edits back, and summarizes checkout AI ratio', () => {
    const db = openDatabase(':memory:')
    try {
      const store = new LineAttributionStore(db)
      const r1 = store.recordEdit({
        checkoutId: 'chk-1',
        filePath: 'src/auth.ts',
        nextText: 'export function login() {\n  return true\n}',
        author: 'ai',
        taskId: 't-1',
        model: 'claude',
      })
      expect(r1.aiRatio).toBe(1)

      const r2 = store.recordEdit({
        checkoutId: 'chk-1',
        filePath: 'src/auth.ts',
        nextText: 'export function login() {\n  return verify()\n}',
        author: 'human',
      })
      expect(r2.aiRatio).toBeCloseTo(2 / 3, 2)
      const summary = store.summarizeCheckout('chk-1')
      expect(summary['src/auth.ts']!.aiLines).toBe(2)
      expect(summary['src/auth.ts']!.humanLines).toBe(1)
    } finally {
      db.close()
    }
  })
})
