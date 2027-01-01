import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vite-plus/test'
import { probeCopyOnWrite } from './cow-clone.js'
vi.mock(import('node:fs/promises'), async (original) => ({
  ...(await original()),
  copyFile: vi.fn<typeof copyFile>(),
}))

it.skipIf(process.platform === 'win32')(
  'retries transient clone errors and remembers unsupported filesystems',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'dovo-cow-retry-'))
    try {
      for (const code of ['ENOSPC', 'EACCES', 'EOPNOTSUPP']) {
        vi.mocked(copyFile).mockRejectedValueOnce(Object.assign(new Error(code), { code }))
        expect(await probeCopyOnWrite(root, root)).toMatchObject({ supported: false, reason: code })
      }
      expect(await probeCopyOnWrite(root, root)).toMatchObject({
        supported: false,
        reason: 'EOPNOTSUPP',
      })
      expect(copyFile).toHaveBeenCalledTimes(3)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  },
)
