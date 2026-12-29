import { it, expect } from 'vite-plus/test'
import { mkdtemp, writeFile, mkdir, rename, rm, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { finishCleanup, inspectCleanup, decodeCleanup } from './locked-worktree'
it('limits interrupted Git cleanup to surviving original files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-worktree-cleanup-'))
  const checkout = join(root, 'checkout')
  try {
    await mkdir(checkout)
    await writeFile(join(checkout, 'locked.dll'), 'original')
    await writeFile(join(checkout, '.git'), 'fixture')
    const receipt = decodeCleanup(JSON.stringify(await inspectCleanup(checkout, 'thread')))
    await rm(join(checkout, '.git'))
    await writeFile(join(checkout, 'local'), 'new')
    await expect(finishCleanup(checkout, receipt)).rejects.toThrow('changed')
    expect(await readFile(join(checkout, 'locked.dll'), 'utf8')).toBe('original')
    await rm(join(checkout, 'local'))
    await rename(checkout, join(root, 'original'))
    await mkdir(checkout)
    await expect(finishCleanup(checkout, receipt)).rejects.toThrow('changed')
    await rm(checkout, { recursive: true })
    await rename(join(root, 'original'), checkout)
    await finishCleanup(checkout, receipt)
    await mkdir(checkout)
    await writeFile(join(checkout, 'locked.dll'), 'replacement')
    await expect(finishCleanup(checkout, receipt)).rejects.toThrow('changed')
    expect(await readFile(join(checkout, 'locked.dll'), 'utf8')).toBe('replacement')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
