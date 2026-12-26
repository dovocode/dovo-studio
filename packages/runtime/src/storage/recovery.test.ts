import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vite-plus/test'
import { openDatabase } from './database.js'
import { WorkspaceStore } from './workspace.js'
import { rehearseRuntimeRestore } from './recovery.js'

it('rejects broken JSON, invalid tasks and mismatched IDs even when history counts agree', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'restore-task-'))
  const path = join(dir, 'runtime.sqlite')
  const db = openDatabase(path)
  try {
    const store = new WorkspaceStore(db)
    store.update((w) => ({
      ...w,
      tasks: [
        {
          id: 'one',
          title: 'Task',
          repositoryId: 'repo',
          agentId: 'agent',
          draft: '',
          status: 'draft',
          messages: [],
          files: [],
          example: false,
          createdAt: new Date().toISOString(),
        },
      ],
    }))
    expect((await rehearseRuntimeRestore(path)).historyValid).toBe(true)
    const row = db.prepare('SELECT value FROM workspace_tasks WHERE task_id=?').get('one') as {
      value: string
    }
    for (const value of [
      '{',
      '{"id":"one"}',
      JSON.stringify({ ...JSON.parse(row.value), id: 'two' }),
    ]) {
      db.prepare('UPDATE workspace_tasks SET value=? WHERE task_id=?').run(value, 'one')
      expect((await rehearseRuntimeRestore(path)).historyValid).toBe(false)
    }
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})
