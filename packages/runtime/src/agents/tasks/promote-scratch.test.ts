import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vite-plus/test'
import { defaultTaskHarness, SCRATCH_PROJECT_ID } from '@dovo/protocol'
import { startRuntime } from '../../index.js'
import { promoteScratchThreadToProject } from './promote-scratch.js'

it('opens a promoted ordinary folder without requiring Git', async () => {
  const projectPath = await mkdtemp(join(tmpdir(), 'promoted-'))
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'promotion-test-owner-token-at-least-32-characters',
    port: 0,
  })
  try {
    const s = runtime.services
    const task = s.tasks.create({
      title: 'Scratch',
      agentId: '',
      harness: defaultTaskHarness('codex'),
      repositoryId: SCRATCH_PROJECT_ID,
      execution: 'main',
      objective: 'hello',
    })
    const result = promoteScratchThreadToProject(s, { taskId: task.id, projectPath })
    expect(s.store.get().repositories.find((r) => r.id === result.repositoryId)).toMatchObject({
      kind: 'folder',
      branch: '',
    })
    expect(await s.checkouts.directory(task.id)).toBe(projectPath)
  } finally {
    await runtime.close()
    await rm(projectPath, { recursive: true, force: true })
  }
})
