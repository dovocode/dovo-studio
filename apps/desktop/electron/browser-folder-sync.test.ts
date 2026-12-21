import { describe, expect, it } from 'vite-plus/test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createHlcClock,
  deriveSyncKeyHierarchy,
  formatHlc,
  generateRecoveryPhrase,
  orderKeyBetween,
} from '@dovo/protocol'
import { createFolderSyncAdapter, FOLDER_SYNC_EXTENSION } from './browser-folder-sync.js'

describe('Folder-backed zero-knowledge encrypted sync adapter', () => {
  it('syncs bookmarks, pins, and tombstones across two devices via an opaque folder without any server', async () => {
    const syncDir = mkdtempSync(join(tmpdir(), 'dovo-folder-sync-'))
    try {
      const phrase = await generateRecoveryPhrase()
      const keys = await deriveSyncKeyHierarchy(phrase, { iterations: 1_000 })
      const deviceA = createFolderSyncAdapter(syncDir, keys)
      const deviceB = createFolderSyncAdapter(syncDir, keys)

      let now = 1_750_000_000_000
      const clockA = createHlcClock('laptop-a', () => now)
      const clockB = createHlcClock('desktop-b', () => now)

      const pushed = await deviceA.pushRecord({
        scope: 'bookmarks',
        id: 'bm-lan-dashboard',
        kind: 'record',
        hlc: formatHlc(clockA.tick()),
        deviceId: 'laptop-a',
        seq: 1,
        order: orderKeyBetween(null, null),
        data: { url: 'http://100.64.5.9:3000/', title: 'Internal Dashboard' },
      })

      const files = readdirSync(syncDir).filter((f) => f.endsWith(FOLDER_SYNC_EXTENSION))
      expect(files).toEqual([pushed.fileName])
      expect(pushed.fileName).not.toContain('bm-lan-dashboard')
      expect(statSync(pushed.fullPath).mode & 0o777).toBe(0o600)
      const onDisk = readFileSync(pushed.fullPath, 'utf8')
      expect(onDisk).not.toContain('100.64.5.9')
      expect(onDisk).not.toContain('Internal Dashboard')

      const pulledB = await deviceB.pullAndMerge(new Map())
      expect(pulledB.applied).toBe(1)
      expect(pulledB.rejected).toEqual([])
      expect(pulledB.records.get('bookmarks:bm-lan-dashboard')?.data).toEqual({
        url: 'http://100.64.5.9:3000/',
        title: 'Internal Dashboard',
      })

      writeFileSync(
        join(syncDir, 'attacker.dovo-sync'),
        '{"magic":"DOVO-SYNC-V2","version":2,"scope":"bookmarks","id":"bm-lan-dashboard","kind":"tombstone","ivBase64":"AAAAAAAAAAAAAAAA","tagBase64":"AAAAAAAAAAAAAAAAAAAAAA==","ciphertextBase64":"AAAA"}',
      )
      writeFileSync(join(syncDir, 'halfwritten.dovo-sync'), '{not-json')

      const pulledAfterTamper = await deviceB.pullAndMerge(pulledB.records)
      expect(pulledAfterTamper.malformedFiles).toEqual(['halfwritten.dovo-sync'])
      expect(pulledAfterTamper.rejected.length).toBe(1)
      expect(pulledAfterTamper.records.get('bookmarks:bm-lan-dashboard')?.kind).toBe('record')

      now += 2000
      await deviceB.pushRecord({
        scope: 'bookmarks',
        id: 'bm-lan-dashboard',
        kind: 'tombstone',
        hlc: formatHlc(clockB.tick()),
        deviceId: 'desktop-b',
        seq: 1,
      })
      const pulledA = await deviceA.pullAndMerge(pulledB.records)
      expect(pulledA.records.get('bookmarks:bm-lan-dashboard')?.kind).toBe('tombstone')
    } finally {
      rmSync(syncDir, { recursive: true, force: true })
    }
  })
})
