import { expect, it, vi } from 'vite-plus/test'
import { startRuntime } from '../../index'

it('chains past a deleted ancestor, detects a cycle, and rejects ineligible targets', async () => {
  const ownerToken = 'start-after-owner-token-at-least-thirty-two-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken, port: 0 })
  try {
    const { store, tasks } = runtime.services
    const draft = (title: string) =>
      tasks.create({ title, repositoryId: '', agentId: '', objective: 'Work' })
    const ancestor = draft('Ancestor')
    const source = draft('Source')
    const target = draft('Target')
    const chain = (id: string, sourceId: string | null) =>
      fetch(`http://127.0.0.1:${runtime.port}/api/tasks/start-after`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, sourceId }),
      })
    expect((await chain(source.id, ancestor.id)).status).toBe(200)
    store.update((workspace) => ({
      ...workspace,
      tasks: workspace.tasks.filter(({ id }) => id !== ancestor.id),
    }))
    expect((await chain(target.id, source.id)).status).toBe(200)
    expect(store.taskSummary(target.id).startAfter?.taskId).toBe(source.id)
    expect((await chain(source.id, target.id)).status).toBe(400)
    expect((await chain(target.id, ancestor.id)).status).toBe(404)

    const now = new Date().toISOString()
    for (const changes of [
      { archived: true },
      {
        bot: {
          role: 'Reviewer',
          responsibilities: '',
          state: 'active' as const,
          revision: crypto.randomUUID(),
          createdAt: now,
          updatedAt: now,
        },
      },
      {
        machineHandoff: { id: 'handoff', targetRuntimeId: 'destination', state: 'moved' as const },
      },
    ]) {
      const ineligible = draft('Ineligible')
      store.updateTask(ineligible.id, (task) => ({ ...task, ...changes }))
      expect((await chain(ineligible.id, source.id)).status).toBe(409)
      expect(store.taskSummary(ineligible.id).startAfter).toBeUndefined()
    }
    const example = draft('Legacy example')
    const getTask = store.task.bind(store)
    const legacy = vi
      .spyOn(store, 'task')
      .mockImplementation((id) =>
        id === example.id ? { ...getTask(id), example: true } : getTask(id),
      )
    try {
      expect((await chain(example.id, source.id)).status).toBe(409)
    } finally {
      legacy.mockRestore()
    }
    store.updateTask(target.id, (task) => ({ ...task, archived: true }))
    expect((await chain(target.id, null)).status).toBe(200)
    expect(store.taskSummary(target.id).startAfter).toBeUndefined()
  } finally {
    await runtime.close()
  }
})
