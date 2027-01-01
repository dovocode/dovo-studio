import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vite-plus/test'
import { SCRATCH_PROJECT_ID } from '@dovo/protocol'
import { GitService } from '../git/git.js'
import { openDatabase } from '../../storage/database.js'
import { WorkspaceStore } from '../../storage/workspace.js'
import { ScratchWorkspaces } from './scratch-workspaces.js'

it('retries scratch inspection after a Git collision clears', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dovo-scratch-'))
  const db = openDatabase(':memory:')
  try {
    const git = new GitService()
    const inspect = vi
      .spyOn(git, 'isRepository')
      .mockResolvedValueOnce(true)
      .mockResolvedValue(false)
    const scratch = new ScratchWorkspaces(root, new WorkspaceStore(db), git)
    expect(await Promise.all([scratch.available(), scratch.available()])).toEqual([
      undefined,
      undefined,
    ])
    expect((await scratch.ensure()).id).toBe(SCRATCH_PROJECT_ID)
    expect(inspect).toHaveBeenCalledTimes(2)
  } finally {
    db.close()
    await rm(root, { recursive: true, force: true })
  }
})
