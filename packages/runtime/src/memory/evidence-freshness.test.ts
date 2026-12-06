import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { computeFileSha256, verifyMemoryEvidence } from './evidence-freshness'

describe('Self-Expiring Bot Memory Evidence', () => {
  it('marks cited notes fresh while unchanged, stale after edit, and missing after delete', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dovo-mem-fresh-'))
    try {
      const pkg = join(dir, 'package.json')
      await writeFile(pkg, '{"scripts":{"test":"vitest"}}\n', 'utf8')
      const digest = await computeFileSha256(pkg)

      const fresh = await verifyMemoryEvidence(dir, [
        { relativePath: 'package.json', sha256: digest },
      ])
      expect(fresh.status).toBe('fresh')

      await writeFile(pkg, '{"scripts":{"test":"vp test"}}\n', 'utf8')
      const stale = await verifyMemoryEvidence(dir, [
        { relativePath: 'package.json', sha256: digest },
      ])
      expect(stale.status).toBe('stale')
      expect(stale.changedFiles).toEqual(['package.json'])
      expect(stale.marker).toContain('Stale memory')

      await rm(pkg)
      const missing = await verifyMemoryEvidence(dir, [
        { relativePath: 'package.json', sha256: digest },
      ])
      expect(missing.status).toBe('missing')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
