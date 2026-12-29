import { afterEach, expect, it, vi } from 'vite-plus/test'
import { mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from './database.js'

const { statfs, chattr } = vi.hoisted(() => ({ statfs: vi.fn(), chattr: vi.fn() }))
vi.mock('node:fs', async (original) => ({
  ...(await original<typeof import('node:fs')>()),
  statfsSync: statfs,
}))
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  execFileSync: chattr,
}))
afterEach(() => {
  vi.restoreAllMocks()
  vi.resetAllMocks()
})

it.runIf(process.platform === 'linux')(
  'sets No_COW before SQLite creation only on empty btrfs directories and tolerates unsupported chattr',
  () => {
    const root = mkdtempSync(join(tmpdir(), 'dovo-db-'))
    const db = (dir: string) => openDatabase(join(root, dir, 'studio.db')).close()
    try {
      statfs.mockReturnValue({ type: 0xef53 })
      db('ext4')
      expect(chattr).not.toHaveBeenCalled()
      statfs.mockReturnValue({ type: 0x9123683e })
      const contents: string[][] = []
      chattr.mockImplementation((_cmd, [, path]) => contents.push(readdirSync(path)))
      db('btrfs')
      db('btrfs')
      expect(contents).toEqual([[]])
      expect(chattr).toHaveBeenCalledWith(
        'chattr',
        ['+C', join(root, 'btrfs')],
        expect.objectContaining({ timeout: 2000 }),
      )
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      chattr.mockImplementation(() => {
        throw new Error('Unsupported')
      })
      db('unsupported')
      db('also-unsupported')
      expect(warn).toHaveBeenCalledOnce()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  },
)
