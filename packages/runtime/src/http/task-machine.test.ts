import { afterEach, expect, it } from 'vite-plus/test'
import { startRuntime } from '../index'
import { fixture } from '../testing/fixture'
import {
  decode,
  taskSchema,
  taskMachineDraftState,
  SCRATCH_PROJECT_ID,
  defaultTaskHarness,
  type Task,
} from '@dovo/protocol'
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})
it('receives drafts idempotently, verifies Git identity, and never starts a checkout before input', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const token = 'machine-test-owner-token-at-least-32-characters'
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => f.workspace)
  await s.git.command(f.directory, [
    'remote',
    'add',
    'origin',
    'https://token:secret@github.com/test/project.git',
  ])
  const post = (path: string, body: unknown) =>
    fetch(`http://127.0.0.1:${runtime.port}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  const task = decode(taskSchema, {
    id: 'moving',
    title: 'Draft',
    repositoryId: 'repo',
    agentId: '',
    status: 'draft',
    createdAt: new Date().toISOString(),
    messages: [],
    files: [],
    draft: 'Keep this text',
    execution: 'worktree',
    example: false,
  })
  const before = await s.git.command(f.directory, ['worktree', 'list', '--porcelain'])
  const received = await post('/api/tasks/draft-receive', {
    task,
    gitIdentity: 'github.com/test/project',
  })
  expect(received.status).toBe(200)
  expect(
    (
      await post('/api/tasks/draft-receive', {
        task: {
          ...task,
          id: 'forged-base',
          worktreeBase: { branch: 'dovo/task', ref: 'refs/heads/other' },
        },
        gitIdentity: 'github.com/test/project',
      })
    ).status,
  ).toBe(400)
  expect(s.store.get().tasks.some((task) => task.id === 'forged-base')).toBe(false)
  expect(
    (await post('/api/tasks/draft-receive', { task, gitIdentity: 'github.com/test/project' }))
      .status,
  ).toBe(200)
  const conflicts: Partial<Task>[] = [
    { draftTurnSettings: { provider: 'codex', model: 'other', reasoning: 'high' } },
    { agentOverrides: { model: 'other' } },
    { harness: defaultTaskHarness('claude') },
    { execution: 'main' },
    { setupCommand: 'echo destination setup' },
  ]
  for (const changed of conflicts) {
    s.store.updateTask(task.id, (current) => ({ ...current, ...changed }))
    const retained = taskMachineDraftState(s.store.task(task.id))
    const conflict = await post('/api/tasks/draft-receive', {
      task,
      gitIdentity: 'github.com/test/project',
    })
    expect(conflict.status).toBe(409)
    expect(await conflict.text()).toContain('different draft')
    expect(taskMachineDraftState(s.store.task(task.id))).toEqual(retained)
    s.store.updateTaskHistory(task.id, () => task)
  }
  expect(
    (
      await post('/api/tasks/draft-moved', {
        id: task.id,
        repositoryId: task.repositoryId,
        draft: task.draft,
        gitIdentity: 'github.com/test/project',
      })
    ).status,
  ).toBe(400)
  expect(s.store.task(task.id).archivedAt).toBeUndefined()
  expect(s.store.task(task.id).messages).toHaveLength(0)
  await expect(s.tasks.start(task.id)).rejects.toThrow('first prompt')
  await expect(s.checkouts.directory(task.id)).rejects.toThrow('first prompt')
  expect(await s.git.command(f.directory, ['worktree', 'list', '--porcelain'])).toBe(before)
  expect(
    (await post('/api/tasks/draft-receive', { task, gitIdentity: 'github.com/wrong/repo' })).status,
  ).toBe(409)
  const snapshot = await fetch(`http://127.0.0.1:${runtime.port}/api/snapshot`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  const data = await snapshot.text()
  expect(data).toContain('github.com/test/project')
  expect(data).not.toContain('token:secret')
  expect(
    (
      await post('/api/tasks/draft-moved', {
        id: task.id,
        repositoryId: 'repo',
        draft: 'stale text',
        expected: taskMachineDraftState(task),
        gitIdentity: 'github.com/test/project',
      })
    ).status,
  ).toBe(409)
  expect(s.store.task(task.id).archivedAt).toBeUndefined()
  const sourceDraft = s.store.task(task.id)
  expect(
    (
      await post('/api/tasks/draft-moved', {
        id: task.id,
        repositoryId: 'repo',
        gitIdentity: 'github.com/test/project',
        draft: task.draft,
        expected: taskMachineDraftState(sourceDraft),
      })
    ).status,
  ).toBe(200)
  expect(s.store.task(task.id).archivedAt).toBeTruthy()
  expect(
    (await post('/api/tasks/draft-receive', { task, gitIdentity: 'github.com/test/project' }))
      .status,
  ).toBe(200)
  expect(s.store.task(task.id).archivedAt).toBeUndefined()
  s.store.updateTaskHistory(task.id, (current) => ({
    ...current,
    messages: [{ id: 'sent', role: 'user', text: 'Start' }],
  }))
  expect(
    (
      await post('/api/tasks/draft-moved', {
        id: task.id,
        repositoryId: 'repo',
        gitIdentity: 'github.com/test/project',
        draft: task.draft,
        expected: taskMachineDraftState(task),
      })
    ).status,
  ).toBe(409)
  expect(
    (await post('/api/tasks/draft-receive', { task, gitIdentity: 'github.com/test/project' }))
      .status,
  ).toBe(409)
})

it.each(['scratch', 'folder'] as const)(
  'moves drafts between %s projects and rejects mismatched project kinds',
  async (kind) => {
    const f = await fixture()
    cleanups.push(f.cleanup)
    const token = 'scratch-machine-owner-token-at-least-32-characters'
    const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
    cleanups.push(() => runtime.close())
    const s = runtime.services
    s.store.update(() => ({
      ...f.workspace,
      repositories: [
        ...f.workspace.repositories,
        { id: 'scratch', name: 'Temporary', path: f.directory, branch: '', kind },
      ],
    }))
    const post = (path: string, body: unknown) =>
      fetch(`http://127.0.0.1:${runtime.port}${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    const task = decode(taskSchema, {
      id: 'temporary-moving',
      title: 'Draft',
      repositoryId: 'scratch',
      agentId: '',
      status: 'draft',
      createdAt: new Date().toISOString(),
      messages: [],
      files: [],
      draft: 'Keep this question',
      example: false,
    })
    expect(
      (await post('/api/tasks/draft-receive', { task, gitIdentity: '', projectKind: kind })).status,
    ).toBe(200)
    expect(s.store.task(task.id).draft).toBe('Keep this question')
    const managed = { ...task, id: 'managed-moving', repositoryId: SCRATCH_PROJECT_ID }
    expect(s.store.get().repositories.some((repo) => repo.id === SCRATCH_PROJECT_ID)).toBe(false)
    expect(
      (
        await post('/api/tasks/draft-receive', {
          task: managed,
          gitIdentity: '',
          projectKind: kind,
        })
      ).status,
    ).toBe(kind === 'scratch' ? 200 : 409)
    expect(s.store.get().tasks.find((item) => item.id === managed.id)?.draft).toBe(
      kind === 'scratch' ? task.draft : undefined,
    )
    expect(
      (
        await post('/api/tasks/draft-receive', {
          task: { ...task, repositoryId: 'repo' },
          gitIdentity: '',
          projectKind: kind,
        })
      ).status,
    ).toBe(409)
    expect(
      (
        await post('/api/tasks/draft-moved', {
          id: task.id,
          repositoryId: 'scratch',
          draft: task.draft,
          expected: taskMachineDraftState(task),
          gitIdentity: '',
          projectKind: kind,
        })
      ).status,
    ).toBe(200)
    expect(s.store.task(task.id).archivedAt).toBeTruthy()
  },
)
