import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { Schema } from 'effect'
import { decode, mutableStruct, taskWaitingSchema, watchMessage } from '@dovo/protocol'
import type { AgentAdapter } from '../../agents/execution/types.js'
import type { ForgePipelineDetail } from '@dovo/protocol'
import { startRuntime } from '../../index.js'
import { fixture } from '../../testing/fixture.js'
import { PipelineWatch } from './pipeline-watch.js'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  vi.restoreAllMocks()
})
const runId = (input: unknown) => decode(mutableStruct({ id: Schema.String }), input).id
const token = 'pipeline-watch-owner-token-at-least-32-characters'
const detail = (
  id = '7',
  status = 'in_progress',
  extra: Partial<ForgePipelineDetail> = {},
): ForgePipelineDetail & { cachedAt: string } => ({
  run: {
    id,
    title: 'Build',
    url: `https://github.com/team/project/actions/runs/${id}`,
    ref: 'fix',
    sha: 'a'.repeat(40),
    actor: 'author',
    status,
    createdAt: '2026-10-09T10:00:00Z',
    updatedAt: '2026-10-09T10:00:00Z',
  },
  jobs: [],
  ...extra,
  cachedAt: extra.cachedAt ?? new Date().toISOString(),
})
async function setup(persistent = false) {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: persistent ? join(f.directory, 'runtime.sqlite') : ':memory:',
    ownerToken: token,
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => f.workspace)
  const task = s.tasks.create({
    title: 'Fix',
    agentId: 'agent',
    repositoryId: 'repo',
    objective: '',
  })
  s.store.updateTask(task.id, (task) => ({ ...task, queuePaused: true, queue: [] }))
  s.preferences.save({ enablePipelineWatching: true })
  const read = vi
    .spyOn(s.forgeWork, 'request')
    .mockImplementation(async (_repo, _operation, input) => {
      const id = runId(input)
      return detail(id)
    })
  const watch = (runIds = ['7']) =>
    s.pipelineWatch.command({ taskId: task.id, action: 'watch', runIds })
  const status = () => s.pipelineWatch.command({ taskId: task.id, action: 'status' })
  return { f, runtime, s, taskId: task.id, read, watch, status }
}
const watchChildren = (store: Awaited<ReturnType<typeof setup>>['s']['store'], parentId: string) =>
  store.get().tasks.filter((task) => task.delegation?.parentTaskId === parentId)
const watchQueue = (store: Awaited<ReturnType<typeof setup>>['s']['store'], parentId: string) =>
  watchChildren(store, parentId).flatMap((child) => child.queue ?? [])

it('registers a watch when a concurrent pipeline refresh verifies the same account', async () => {
  const f = await setup()
  f.read.mockRestore()
  const { git, forgeWork } = f.s
  const repository = 'team/project'
  const url = `https://github.com/${repository}`
  await git.command(f.f.directory, ['remote', 'add', 'origin', url])
  vi.spyOn(git, 'github').mockResolvedValue(JSON.stringify({ nameWithOwner: repository, url }))
  vi.spyOn(git, 'githubCredential').mockImplementation(async () => ({
    host: 'github.com',
    token: 'fixture-credential',
  }))
  const deferred = () => {
    let resolve!: () => void
    const promise = new Promise<void>((r) => {
      resolve = r
    })
    return { promise, resolve }
  }
  const readingRun = deferred()
  const finishRead = deferred()
  vi.spyOn(git, 'githubAccount').mockImplementation(async (args) => {
    const path = args[3]
    if (path === 'user') return JSON.stringify({ id: 42, login: 'viewer' })
    if (path?.includes('/jobs?')) return JSON.stringify({ jobs: [] })
    const id = path?.match(/\/actions\/runs\/(7|8)$/)?.[1]
    if (!id) throw new Error(`Unexpected GitHub request: ${path}`)
    if (id === '7') {
      readingRun.resolve()
      await finishRead.promise
    }
    return JSON.stringify({
      id: Number(id),
      html_url: `${url}/actions/runs/${id}`,
      status: 'in_progress',
      head_sha: 'a'.repeat(40),
    })
  })
  const registration = f.watch()
  try {
    await Promise.race([readingRun.promise, registration])
    await forgeWork.request('repo', 'pipelines/detail', { id: '8', refresh: true, section: 'jobs' })
  } finally {
    finishRead.resolve()
  }
  await expect(registration).resolves.toMatchObject({
    watches: [{ runId: '7', status: 'watching' }],
  })
  expect((await f.status()).watches).toMatchObject([{ runId: '7', status: 'watching' }])
})

/** Reads runs through the real forge service, with GitHub replaced below the account checks. */
async function githubSetup(onRun: (id: string) => void = () => {}) {
  const f = await setup()
  f.read.mockRestore()
  const { git } = f.s
  const repository = 'team/project'
  const url = `https://github.com/${repository}`
  await git.command(f.f.directory, ['remote', 'add', 'origin', url])
  vi.spyOn(git, 'github').mockResolvedValue(JSON.stringify({ nameWithOwner: repository, url }))
  const credential = vi.spyOn(git, 'githubCredential').mockImplementation(async () => ({
    host: 'github.com',
    token: 'fixture-credential',
  }))
  const requests: string[] = []
  vi.spyOn(git, 'githubAccount').mockImplementation(async (args) => {
    const path = args[3] ?? ''
    requests.push(path)
    if (path === 'user') return JSON.stringify({ id: 42, login: 'viewer' })
    if (path.includes('/jobs?')) return JSON.stringify({ jobs: [] })
    const id = path.match(/\/actions\/runs\/(\d+)$/)?.[1]
    if (!id) throw new Error(`Unexpected GitHub request: ${path}`)
    onRun(id)
    return JSON.stringify({
      id: Number(id),
      html_url: `${url}/actions/runs/${id}`,
      status: 'in_progress',
      head_sha: 'a'.repeat(40),
    })
  })
  return { ...f, credential, requests }
}

it('looks up the project account once for all runs in one registration', async () => {
  const f = await githubSetup()
  const command = vi.spyOn(f.s.git, 'command')
  await expect(f.watch(['7', '8', '9'])).resolves.toMatchObject({
    watches: [{ runId: '7' }, { runId: '8' }, { runId: '9' }],
  })
  expect(f.credential).toHaveBeenCalledTimes(1)
  expect(command.mock.calls.filter(([, args]) => args[0] === 'remote')).toEqual([
    [f.f.directory, ['remote']],
    [f.f.directory, ['remote', 'get-url', 'origin']],
  ])
  expect(f.requests.filter((path) => path === 'user')).toHaveLength(1)
  expect(f.requests.filter((path) => path.includes('/jobs?'))).toHaveLength(3)

  // A later registration checks the account again instead of reusing the finished lookup.
  await f.watch(['10'])
  expect(f.credential).toHaveBeenCalledTimes(2)
})

it('rejects a shared lookup when the project account changes during registration', async () => {
  const f = await githubSetup(() =>
    f.s.store.update((workspace) => ({
      ...workspace,
      repositories: workspace.repositories.map((repository) => ({
        ...repository,
        forge: { connectionId: 'other', repository: 'team/other' },
      })),
    })),
  )
  await expect(f.watch(['7', '8', '9'])).rejects.toMatchObject({ status: 409 })
  expect((await f.status()).watches).toEqual([])
})

it('shows only active pipelines in project info without erasing watch history', async () => {
  const f = await setup()
  f.read.mockImplementation(async (_repo, _operation, input) => {
    const id = runId(input)
    return detail(id, id === '7' ? 'success' : 'in_progress')
  })
  f.s.store.updateTask(f.taskId, (task) => ({
    ...task,
    status: 'review',
    workItem: {
      kind: 'pipeline',
      provider: 'github',
      id: '7',
      title: 'Build',
      url: detail('7').run.url,
      ref: 'fix',
      sha: 'a'.repeat(40),
    },
  }))
  await f.watch(['7', '8', '9'])
  await f.s.pipelineWatch.command({ taskId: f.taskId, action: 'stop', runIds: ['9'] })
  const { taskWaiting } = await import('../../http/endpoints/task-waiting.js')
  expect(await taskWaiting(f.s, { taskId: f.taskId })).toMatchObject({
    related: [],
    dependencies: [{ kind: 'pipeline', target: '8' }],
  })
  expect((await f.status()).watches.map((watch) => [watch.runId, watch.status])).toEqual([
    ['7', 'completed'],
    ['8', 'watching'],
    ['9', 'stopped'],
  ])
  await f.s.pipelineWatch.command({ taskId: f.taskId, action: 'stop', runIds: ['8'] })
  expect(await taskWaiting(f.s, { taskId: f.taskId })).toMatchObject({
    related: [],
    dependencies: [],
  })
})

it('publishes job progress from the watched snapshot and removes finished bars', async () => {
  const f = await setup()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review' }))
  const job = (id: string, status: string) => ({ id, name: id, status, url: detail().run.url })
  f.read.mockResolvedValue(
    detail('7', 'in_progress', {
      run: { ...detail().run, attempt: 2 },
      jobs: [job('build', 'success'), job('test', 'running'), job('package', 'queued')],
    }),
  )
  await f.watch()
  const { taskWaiting } = await import('../../http/endpoints/task-waiting.js')
  expect(
    decode(taskWaitingSchema, await taskWaiting(f.s, { taskId: f.taskId })).dependencies,
  ).toMatchObject([
    {
      label: 'Build',
      revision: detail().run.sha,
      attempt: 2,
      progress: { completed: 1, total: 3, partial: false },
    },
  ])
  f.read.mockImplementation(async (_repo, _operation, input) => {
    const cursor = decode(mutableStruct({ cursor: Schema.optional(Schema.String) }), input).cursor
    return detail(
      '7',
      'in_progress',
      cursor
        ? { jobs: [job('package', 'queued')] }
        : { jobs: [job('build', 'success'), job('test', 'skipped')], next: 'page-2' },
    )
  })
  await f.s.pipelineWatch.tick()
  expect((await taskWaiting(f.s, { taskId: f.taskId })).dependencies).toMatchObject([
    { progress: { completed: 2, total: 3, partial: false } },
  ])
  // Read failure keeps the last confirmed progress and reports the stale source.
  f.read.mockRejectedValue(new Error('Temporary forge outage'))
  await f.s.pipelineWatch.tick()
  expect((await taskWaiting(f.s, { taskId: f.taskId })).dependencies).toMatchObject([
    { progress: { completed: 2, total: 3, partial: false }, error: 'Temporary forge outage' },
  ])
  f.read.mockResolvedValue(detail('7', 'success', { jobs: [job('build', 'success')] }))
  await f.s.pipelineWatch.tick()
  expect((await taskWaiting(f.s, { taskId: f.taskId })).dependencies).toEqual([])
})

it('skips watch scans during streaming and restores ownership after a rolled-back archive', async () => {
  const f = await setup()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review' }))
  await f.watch()
  const prepare = vi.spyOn(f.s.db, 'prepare')
  for (let index = 0; index < 20; index++)
    f.s.store.updateTask(f.taskId, (task) => ({ ...task, activity: `token-${index}` }))
  const scans = () =>
    prepare.mock.calls.filter(([sql]) => sql === 'SELECT value FROM task_pipeline_watches').length
  expect(scans()).toBe(0)
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true)
  expect(() =>
    f.s.store.transaction(() => {
      f.s.store.updateTask(f.taskId, (task) => ({ ...task, archived: true }))
      throw new Error('Rollback archive')
    }),
  ).toThrow('Rollback archive')
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, activity: 'resumed' }))
  // Each lifecycle boundary refreshes ownership and the cached overview counts.
  expect(scans()).toBe(4)
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true)
  expect((await f.status()).watches[0]?.status).toBe('watching')
  await f.s.pipelineWatch.command({ taskId: f.taskId, action: 'stop' })
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBeUndefined()
})

async function linkedSetup(persistent = false) {
  const f = await setup(persistent)
  f.s.store.update((workspace) => ({
    ...workspace,
    repositories: [
      ...workspace.repositories,
      { id: 'linked', name: 'Linked', path: join(f.f.directory, 'linked'), branch: 'main' },
    ],
    tasks: workspace.tasks.map((task) =>
      task.id === f.taskId
        ? {
            ...task,
            status: 'review',
            linkedCheckouts: [
              { id: 'linked', repositoryId: 'linked', access: 'edit', execution: 'main' },
            ],
          }
        : task,
    ),
  }))
  const linkedWatch = (runIds = ['7']) =>
    f.s.pipelineWatch.command({ taskId: f.taskId, repositoryId: 'linked', action: 'watch', runIds })
  return { ...f, linkedWatch }
}

it('adds explicit runs, preserves existing watches and delivers each completion once without unpausing', async () => {
  const f = await setup()
  await f.watch(['7', '8'])
  await f.watch(['9'])
  await f.watch(['7'])
  expect((await f.status()).watches).toHaveLength(3)
  expect(f.read).toHaveBeenCalledWith(
    'repo',
    'pipelines/detail',
    { id: '7', refresh: true, section: 'jobs' },
    false,
    expect.objectContaining({ repositoryId: 'repo' }),
  )
  await f.s.pipelineWatch.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(0)
  f.read.mockImplementation(async (_repo, _operation, input) => detail(runId(input), 'failure'))
  await f.s.pipelineWatch.tick()
  await f.s.pipelineWatch.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchChildren(f.s.store, f.taskId)).toHaveLength(3)
  expect(watchChildren(f.s.store, f.taskId).every((child) => child.queuePaused)).toBe(true)
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(3)
  expect(f.s.store.task(f.taskId).queuePaused).toBe(true)
  expect(watchQueue(f.s.store, f.taskId)[0]?.text).toContain('Status: failure')
  expect((await f.status()).watches.every((state) => state.status === 'completed')).toBe(true)
})

it('returns already finished runs immediately, including successful and cancelled runs', async () => {
  const f = await setup()
  for (const status of ['success', 'cancelled']) {
    f.read.mockResolvedValue(detail('7', status))
    expect(await f.watch()).toMatchObject({
      watches: [{ status: 'completed', runStatus: status }],
      runs: [{ run: { status } }],
    })
  }
  await f.s.pipelineWatch.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
})

it('awaits fresh pipeline details on every poll instead of cycling through stale cached reads', async () => {
  const f = await setup()
  await f.watch()
  f.read.mockImplementation(async (_repo, _operation, input) => {
    const query = decode(mutableStruct({ id: Schema.String, refresh: Schema.Boolean }), input)
    return query.refresh
      ? detail(query.id, 'failure')
      : detail(query.id, 'in_progress', { stale: true })
  })
  await f.s.pipelineWatch.tick()
  expect(await f.status()).toMatchObject({
    watches: [{ status: 'completed', runStatus: 'failure' }],
  })
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
  await f.s.pipelineWatch.tick()
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
})

it('stops selected watches and rejects an in-flight registration after stop', async () => {
  const f = await setup()
  await f.watch(['7', '8'])
  await f.s.pipelineWatch.command({ taskId: f.taskId, action: 'stop', runIds: ['7'] })
  expect((await f.status()).watches.map((state) => state.status)).toEqual(['stopped', 'watching'])
  let resolve!: (value: ForgePipelineDetail & { cachedAt: string }) => void
  f.read.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done
      }),
  )
  const registration = f.watch(['9'])
  await f.s.pipelineWatch.command({ taskId: f.taskId, action: 'stop' })
  resolve(detail('9'))
  await expect(registration).rejects.toThrow('replaced or stopped')
  expect((await f.status()).watches).toHaveLength(2)
})

it('does not deliver an in-flight completion after its watch is stopped', async () => {
  const f = await setup()
  await f.watch()
  let resolve!: (value: ForgePipelineDetail & { cachedAt: string }) => void
  f.read.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done
      }),
  )
  const polling = f.s.pipelineWatch.tick()
  await f.s.pipelineWatch.command({ taskId: f.taskId, action: 'stop' })
  resolve(detail('7', 'success'))
  await polling
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
})

it('retains watches on failed/stale reads and retries queue admission without duplicate delivery', async () => {
  const f = await setup()
  await f.watch()
  f.read.mockResolvedValue(detail('7', 'failure', { stale: true, refreshError: 'offline' }))
  await f.s.pipelineWatch.tick()
  expect(await f.status()).toMatchObject({ watches: [{ status: 'watching', error: 'offline' }] })
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  f.read.mockResolvedValue(detail('7', 'failure'))
  const admission = vi.spyOn(f.s.tasks.queue, 'add').mockImplementationOnce(() => {
    throw new Error('Queue is full')
  })
  await f.s.pipelineWatch.tick()
  expect(await f.status()).toMatchObject({
    watches: [{ status: 'watching', error: 'Queue is full' }],
  })
  expect(watchChildren(f.s.store, f.taskId)).toHaveLength(0)
  admission.mockRestore()
  await f.s.pipelineWatch.tick()
  await f.s.pipelineWatch.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
})

it('pauses on disable/read-only, removes watches on settlement, stops on project change and cleans deleted threads', async () => {
  const f = await setup()
  await f.watch()
  f.read.mockResolvedValue(detail('7', 'success'))
  f.s.preferences.save({ enablePipelineWatching: false })
  await f.s.pipelineWatch.tick()
  await expect(f.status()).rejects.toThrow('Enable the experimental pipeline watcher')
  f.s.preferences.save({ enablePipelineWatching: true })
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, archived: true }))
  await f.s.pipelineWatch.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(await f.status()).toEqual({ watches: [] })
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, archived: false }))
  f.read.mockResolvedValue(detail())
  await f.watch()
  f.s.store.update((workspace) => ({
    ...workspace,
    agents: workspace.agents.map((agent) => ({ ...agent, permission: 'read-only' })),
  }))
  await f.s.pipelineWatch.tick()
  await expect(f.status()).rejects.toThrow('read-only')
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  f.s.store.update((workspace) => ({ ...workspace, agents: f.f.workspace.agents }))
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, repositoryId: 'another' }))
  await f.s.pipelineWatch.tick()
  expect(await f.status()).toMatchObject({ watches: [{ status: 'stopped' }] })
  f.s.store.update((workspace) => ({ ...workspace, tasks: [] }))
  await f.s.pipelineWatch.tick()
  expect(f.s.db.prepare('SELECT * FROM task_pipeline_watches').all()).toEqual([])
})

it('persists watches and completion receipts across runtime restarts', async () => {
  const f = await setup(true)
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review' }))
  await f.watch(['7', '8'])
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true)
  await f.runtime.close()
  const restarted = await startRuntime({
    databasePath: join(f.f.directory, 'runtime.sqlite'),
    ownerToken: token,
    port: 0,
  })
  cleanups.push(() => restarted.close())
  expect(restarted.services.store.task(f.taskId).waitingForFeedback).toBe(true)
  vi.spyOn(restarted.services.forgeWork, 'request').mockImplementation(
    async (_repo, _operation, input) => detail(runId(input), 'failure'),
  )
  await restarted.services.pipelineWatch.tick()
  await restarted.services.pipelineWatch.tick()
  expect(restarted.services.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchQueue(restarted.services.store, f.taskId)).toHaveLength(2)
  expect(
    await restarted.services.pipelineWatch.command({ taskId: f.taskId, action: 'status' }),
  ).toMatchObject({ watches: [{ status: 'completed' }, { status: 'completed' }] })
})

it('requires explicit IDs, validates all registrations before saving, and bounds active runs', async () => {
  const f = await setup()
  await expect(f.s.pipelineWatch.command({ taskId: f.taskId, action: 'watch' })).rejects.toThrow(
    'Supply either a pipeline URL or run IDs',
  )
  f.read.mockResolvedValue(detail('wrong'))
  await expect(f.watch()).rejects.toThrow('identity changed')
  expect((await f.status()).watches).toHaveLength(0)
  f.read.mockImplementation(async (_repo, _operation, input) => detail(runId(input)))
  await f.watch(Array.from({ length: 20 }, (_, index) => String(index)))
  await expect(f.watch(['21'])).rejects.toThrow('at most 20')
  expect((await f.status()).watches).toHaveLength(20)
})

it('spawns a subagent for a failed run and calls home to the parent thread after finishing', async () => {
  const f = await setup()
  const run = vi.fn<AgentAdapter['run']>(async (input) => {
    input.onText(
      input.prompt.includes('Dovo child result')
        ? 'Parent received fix summary'
        : 'Handled completion',
    )
  })
  vi.spyOn(f.s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review' }))
  await f.watch()
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true)
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, queuePaused: false }))
  f.read.mockResolvedValue(detail('7', 'failure'))
  await f.s.pipelineWatch.tick()
  const [child] = watchChildren(f.s.store, f.taskId)
  expect(child).toBeDefined()
  expect(child?.delegation).toMatchObject({ parentTaskId: f.taskId })
  expect(child?.title).toBe('CI · Build')
  await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2))
  await vi.waitFor(() => expect(f.s.store.task(f.taskId).status).toBe('review'))
  expect(f.s.store.task(child!.id).status).toBe('review')
  expect(f.s.store.task(child!.id).delegation?.completion).toBe('read')
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBeUndefined()
  expect(
    f.s.store
      .task(child!.id)
      .messages.some(
        (message) =>
          message.text.includes('Dovo pipeline completion') &&
          message.text.includes('reported back to the main thread automatically'),
      ),
  ).toBe(true)
  expect(
    run.mock.calls.some(
      ([input]) =>
        input.prompt.includes('Dovo child result') && input.prompt.includes('Handled completion'),
    ),
  ).toBe(true)
  expect(
    f.s.store
      .task(f.taskId)
      .messages.some(
        (message) =>
          message.role === 'assistant' && message.text.includes('Parent received fix summary'),
      ),
  ).toBe(true)
})

it('rolls back queue admission when persisting completion fails', async () => {
  const f = await setup()
  await f.watch()
  f.read.mockResolvedValue(detail('7', 'failure'))
  f.s.db.exec(`CREATE TRIGGER reject_pipeline_completion BEFORE INSERT ON task_pipeline_watches
    WHEN json_extract(NEW.value, '$.status') = 'completed'
    BEGIN SELECT RAISE(ABORT, 'completion save failed'); END`)
  await f.s.pipelineWatch.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchChildren(f.s.store, f.taskId)).toHaveLength(0)
  expect(await f.status()).toMatchObject({
    watches: [{ status: 'watching', error: 'completion save failed' }],
  })
  f.s.db.exec('DROP TRIGGER reject_pipeline_completion')
  await f.s.pipelineWatch.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
})

it('finishes successful runs silently and keeps Waiting until the last watch ends', async () => {
  const f = await setup()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review' }))
  await f.watch(['7', '8'])
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true)
  const send = vi.spyOn(f.s.tasks, 'send')
  f.read.mockImplementation(async (_repo, _operation, input) =>
    detail(runId(input), runId(input) === '7' ? 'success' : 'running'),
  )
  await f.s.pipelineWatch.tick()
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true)
  f.read.mockImplementation(async (_repo, _operation, input) => detail(runId(input), 'success'))
  await f.s.pipelineWatch.tick()
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBeUndefined()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(send).not.toHaveBeenCalled()
})

it.each(['failure', 'startup_failure'])(
  'updates repeated registrations to returned %s without a later duplicate notification',
  async (status) => {
    const f = await setup()
    await f.watch()
    f.read.mockResolvedValue(detail('7', status))
    expect(await f.watch()).toMatchObject({
      watches: [{ status: 'completed', runStatus: status }],
    })
    await f.s.pipelineWatch.tick()
    expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  },
)

it('reports blocked or waiting runs once per transition and continues watching for completion', async () => {
  const f = await setup()
  await f.watch()
  for (const status of ['waiting', 'blocked', 'paused', 'running', 'waiting', 'failure']) {
    f.read.mockResolvedValue(detail('7', status))
    await f.s.pipelineWatch.tick()
    await f.s.pipelineWatch.tick()
  }
  const queue = watchQueue(f.s.store, f.taskId)
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchChildren(f.s.store, f.taskId)).toHaveLength(1)
  expect(queue).toHaveLength(5)
  expect(queue[0]?.text).toContain('attention required')
  expect(queue[0]?.text).toContain('continues watching this run')
  expect(queue[4]?.text).toContain('This run watch is complete')
  expect(await f.status()).toMatchObject({ watches: [{ status: 'completed' }] })
})

it('baselines attention states returned at registration and ignores cancellation in progress', async () => {
  const f = await setup()
  f.read.mockResolvedValue(detail('7', 'waiting'))
  await f.watch()
  await f.s.pipelineWatch.tick()
  f.read.mockResolvedValue(detail('7', 'cancelling'))
  await f.s.pipelineWatch.tick()
  f.read.mockResolvedValue(detail('7', 'cancelled'))
  await f.s.pipelineWatch.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(await f.status()).toMatchObject({ watches: [{ status: 'completed' }] })
})

it('isolates colliding run IDs across repositories and scopes stop/status without losing Waiting', async () => {
  const f = await linkedSetup()
  await Promise.all([f.watch(), f.linkedWatch()])
  expect((await f.status()).watches.map((state) => state.repositoryId).sort()).toEqual([
    'linked',
    'repo',
  ])
  await f.s.pipelineWatch.command({
    taskId: f.taskId,
    action: 'stop',
    repositoryId: 'repo',
    runIds: ['7'],
  })
  expect(
    await f.s.pipelineWatch.command({ taskId: f.taskId, action: 'status', repositoryId: 'linked' }),
  ).toMatchObject({ watches: [{ status: 'watching' }] })
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true)
  f.read.mockClear().mockResolvedValue(detail('7', 'failure'))
  await f.s.pipelineWatch.tick()
  expect(f.read).toHaveBeenCalledTimes(1)
  expect(f.read).toHaveBeenCalledWith(
    'linked',
    'pipelines/detail',
    { id: '7', refresh: true, section: 'jobs' },
    true,
    undefined,
  )
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
  await expect(
    f.s.pipelineWatch.command({
      taskId: f.taskId,
      action: 'watch',
      repositoryId: 'unrelated',
      runIds: ['7'],
    }),
  ).rejects.toMatchObject({ status: 403 })
})

it('preserves non-overlapping registrations and only cancels selected pending runs', async () => {
  const f = await setup()
  const releases = new Map<string, (value: ReturnType<typeof detail>) => void>()
  f.read.mockImplementation(
    (_repo, _operation, input) =>
      new Promise<ReturnType<typeof detail>>((resolve) => releases.set(runId(input), resolve)),
  )
  const first = f.watch(['7'])
  const second = f.watch(['8'])
  await f.s.pipelineWatch.command({ taskId: f.taskId, action: 'stop', runIds: ['7'] })
  releases.get('7')?.(detail('7'))
  releases.get('8')?.(detail('8'))
  await expect(first).rejects.toThrow('replaced or stopped')
  await second
  expect(await f.status()).toMatchObject({ watches: [{ runId: '8', status: 'watching' }] })
})

it('discards an older in-flight completion after explicit registration of a rerun', async () => {
  const f = await setup()
  const attempt = (number: number, status: string) => ({
    ...detail('7', status),
    run: { ...detail('7', status).run, attempt: number },
  })
  f.read.mockResolvedValue(attempt(1, 'running'))
  await f.watch()
  let release!: (value: ReturnType<typeof detail>) => void
  f.read.mockImplementationOnce(
    () =>
      new Promise<ReturnType<typeof detail>>((resolve) => {
        release = resolve
      }),
  )
  const polling = f.s.pipelineWatch.tick()
  f.read.mockResolvedValue(attempt(2, 'running'))
  await f.watch()
  release(attempt(1, 'failure'))
  await polling
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(await f.status()).toMatchObject({ watches: [{ status: 'watching', attempt: 2 }] })
  f.read.mockResolvedValue(attempt(1, 'failure'))
  await f.s.pipelineWatch.tick()
  expect(await f.status()).toMatchObject({
    watches: [
      { status: 'watching', attempt: 2, error: 'Waiting for the current pipeline attempt' },
    ],
  })
  f.read.mockResolvedValue(attempt(2, 'failure'))
  await f.s.pipelineWatch.tick()
  await f.s.pipelineWatch.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
  expect(watchQueue(f.s.store, f.taskId)[0]?.text).toContain('Attempt: 2')
})

it('prioritizes failed jobs and includes failed step diagnostics in bounded feedback', async () => {
  const f = await setup()
  await f.watch()
  const jobs = Array.from({ length: 30 }, (_, index) => ({
    id: String(index),
    name: `Passed ${index}`,
    status: 'success',
    url: detail().run.url,
  }))
  const failedStep = { name: 'Compile', url: `${detail().run.url}/job/42#compile` }
  jobs.push({ id: 'failed', name: 'Failing build', status: 'failure', url: detail().run.url })
  f.read.mockResolvedValue(
    detail('7', 'failure', {
      run: { ...detail('7', 'failure').run, attempt: 2 },
      jobs: jobs.map((job) =>
        job.id === 'failed'
          ? {
              ...job,
              steps: [
                { id: 'setup', name: 'Set up', status: 'success', url: detail().run.url },
                { id: 'lint', name: 'Lint', status: 'failure' },
                {
                  id: 'compile',
                  ...failedStep,
                  status: 'failure',
                  errors: ['Type error in app.ts'],
                },
              ],
            }
          : job,
      ),
    }),
  )
  await f.s.pipelineWatch.tick()
  const message = watchQueue(f.s.store, f.taskId)[0]
  const text = message?.text ?? ''
  expect(text).toContain('Failing build')
  expect(text).toContain('Type error in app.ts')
  expect(text).toContain(`Step link: ${failedStep.url}`)
  expect(message && watchMessage(message)).toMatchObject({
    commit: detail().run.sha,
    attempt: 2,
    failedStep,
  })
  expect(await f.status()).toMatchObject({ watches: [{ failedStep }] })
  expect(text).toContain('Partial job context')
  expect(text.length).toBeLessThan(20000)
})

it('migrates legacy pipeline watches without losing active runs', async () => {
  const f = await setup()
  await f.watch()
  f.s.db.exec(`ALTER TABLE task_pipeline_watches RENAME TO task_pipeline_watches_new;
    CREATE TABLE task_pipeline_watches (task_id TEXT NOT NULL, run_id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (task_id, run_id));
    INSERT INTO task_pipeline_watches SELECT task_id, run_id, json_remove(value, '$.primaryRepositoryId', '$.attempt', '$.notifiedStatus') FROM task_pipeline_watches_new;
    DROP TABLE task_pipeline_watches_new;`)
  const watcher = new PipelineWatch(f.s.db, f.s)
  f.read.mockResolvedValue(detail('7', 'failure'))
  await watcher.tick()
  await watcher.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
  expect(await f.status()).toMatchObject({
    watches: [{ repositoryId: 'repo', status: 'completed' }],
  })
})

it('shares a fresh pipeline read across threads watching the same run', async () => {
  const f = await setup()
  const other = f.s.tasks.create({
    title: 'Other',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  f.s.store.updateTask(other.id, (task) => ({ ...task, queuePaused: true }))
  await f.watch()
  await f.s.pipelineWatch.command({ taskId: other.id, action: 'watch', runIds: ['7'] })
  f.read.mockClear().mockResolvedValue(detail('7', 'failure'))
  await f.s.pipelineWatch.tick()
  expect(f.read).toHaveBeenCalledTimes(1)
  expect(f.s.store.task(f.taskId).queue ?? []).toHaveLength(0)
  expect(f.s.store.task(other.id).queue ?? []).toHaveLength(0)
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
  expect(watchQueue(f.s.store, other.id)).toHaveLength(1)
})

it('rejects a registration whose agent turn retires during its forge read', async () => {
  const f = await setup()
  let release!: (value: ReturnType<typeof detail>) => void
  f.read.mockImplementation(
    () =>
      new Promise<ReturnType<typeof detail>>((resolve) => {
        release = resolve
      }),
  )
  let registration: ReturnType<typeof f.s.pipelineWatch.command> | undefined
  vi.spyOn(f.s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async () => {
      registration = f.s.pipelineWatch.command({
        taskId: f.taskId,
        parentRunId: f.s.store.task(f.taskId).activeRunId,
        action: 'watch',
        runIds: ['7'],
      })
    },
  })
  f.s.tasks.queue.add(f.taskId, 'initial', 'Watch the run')
  await (
    await f.s.tasks.start(f.taskId, true)
  ).done
  if (!registration) throw new Error('Expected an in-flight registration')
  release(detail())
  await expect(registration).rejects.toThrow('parent turn has ended')
  expect(await f.status()).toEqual({ watches: [] })
})

it('lets paired devices inspect and selectively unlink waiting runs while preserving other watches', async () => {
  const f = await setup()
  const phone = 'waiting-panel-phone-token-at-least-32-characters'
  f.s.devices.add('Phone', phone)
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review' }))
  await f.watch(['7', '8'])
  const origin = `http://127.0.0.1:${f.runtime.port}`
  const request = (input: unknown, bearer = phone) =>
    fetch(origin + '/api/tasks/waiting', {
      method: 'POST',
      headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
  const { taskWaitingSchema } = await import('@dovo/protocol')
  const first = await request({ taskId: f.taskId })
  expect(first.status).toBe(200)
  expect(decode(taskWaitingSchema, await first.json()).dependencies).toMatchObject([
    { kind: 'pipeline', target: '7', status: 'in_progress' },
    { kind: 'pipeline', target: '8', status: 'in_progress' },
  ])
  expect((await request({ taskId: f.taskId }, 'invalid')).status).toBe(401)
  expect((await request({ taskId: f.taskId, unlink: { kind: 'pipeline' } })).status).toBe(400)
  f.s.preferences.save({ enablePipelineWatching: false })
  const unlink = (target: string) =>
    request({ taskId: f.taskId, unlink: { kind: 'pipeline', repositoryId: 'repo', target } })
  const stopped = await unlink('7')
  expect(stopped.status).toBe(200)
  expect(
    decode(taskWaitingSchema, await stopped.json()).dependencies.map((item) => item.target),
  ).toEqual(['8'])
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBeUndefined()
  expect((await unlink('8')).status).toBe(200)
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBeUndefined()
  expect((await unlink('8')).status).toBe(200)
})

it.each(['job', 'step'])(
  'wakes the thread once on an early %s failure and records the final run',
  async (part) => {
    const f = await setup()
    f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review' }))
    await f.watch()
    f.read.mockResolvedValue(
      detail('7', 'in_progress', {
        jobs: [
          {
            id: 'build',
            name: 'Build',
            url: detail().run.url,
            status: part === 'job' ? 'failure' : 'in_progress',
            steps: [
              { id: 'compile', name: 'Compile', status: 'failure', errors: ['Compilation failed'] },
            ],
          },
        ],
      }),
    )
    await f.s.pipelineWatch.tick()
    await f.s.pipelineWatch.tick()
    expect(await f.status()).toMatchObject({
      watches: [{ status: 'watching', runStatus: 'in_progress' }],
    })
    expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
    expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
    expect(watchQueue(f.s.store, f.taskId)[0]?.text).toContain('Compilation failed')
    expect(watchQueue(f.s.store, f.taskId)[0]?.text).toContain('continues watching this run')
    expect(f.s.pipelineWatch.counts(f.taskId)).toEqual({ active: 1, failures: 1 })
    expect(f.s.store.taskSummary(f.taskId).watchCounts?.failures).toBe(1)
    const laterFailure = { id: 'test', name: 'Test', url: detail().run.url + '/job/2' }
    f.read.mockResolvedValue(
      detail('7', 'failure', { jobs: [{ ...laterFailure, status: 'failure' }] }),
    )
    await new PipelineWatch(f.s.db, f.s).tick()
    expect(await f.status()).toMatchObject({
      watches: [
        {
          status: 'completed',
          runStatus: 'failure',
          failedJobs: [{ name: laterFailure.name, url: laterFailure.url }],
        },
      ],
    })
    expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
    expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
  },
)

it('returns an already failed part at registration and keeps the watch without duplicate delivery', async () => {
  const f = await setup()
  f.read.mockResolvedValue(
    detail('7', 'running', {
      jobs: [{ id: 'build', name: 'Build', url: detail().run.url, status: 'failure' }],
    }),
  )
  expect(await f.watch()).toMatchObject({ watches: [{ status: 'watching', failed: true }] })
  await f.s.pipelineWatch.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
})

it('reads all job pages for registration and detects early failures beyond the first page', async () => {
  const f = await setup()
  const querySchema = mutableStruct({ id: Schema.String, cursor: Schema.optional(Schema.String) })
  const passed = Array.from({ length: 50 }, (_, index) => ({
    id: String(index),
    name: `Passed ${index}`,
    status: 'success',
    url: detail().run.url,
  }))
  let failed = false
  f.read.mockImplementation(async (_repo, _operation, input) => {
    const query = decode(querySchema, input)
    if (!query.cursor) return detail(query.id, 'running', { jobs: passed, next: '2' })
    if (query.cursor === '2')
      return detail(query.id, 'running', {
        jobs: [
          {
            id: '50',
            name: 'Late build',
            status: failed ? 'failure' : 'running',
            url: detail().run.url,
          },
        ],
        next: '3',
      })
    return detail(query.id, 'running', {
      jobs: [{ id: '51', name: 'Last build', status: 'running', url: detail().run.url }],
    })
  })
  expect(await f.watch()).toMatchObject({
    runs: [
      {
        jobs: expect.arrayContaining([
          { id: '51', name: 'Last build', status: 'running', url: detail().run.url },
        ]),
      },
    ],
  })
  expect(f.read).toHaveBeenCalledWith(
    'repo',
    'pipelines/detail',
    {
      id: '7',
      cursor: '3',
      refresh: true,
      section: 'jobs',
    },
    false,
    expect.objectContaining({ repositoryId: 'repo' }),
  )
  failed = true
  await f.s.pipelineWatch.tick()
  await f.s.pipelineWatch.tick()
  expect(await f.status()).toMatchObject({ watches: [{ status: 'watching', failed: true }] })
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
  expect(watchQueue(f.s.store, f.taskId)[0]?.text).toContain('Late build: failure')
})

it.each(['stale', 'changed-attempt', 'repeated-cursor'])(
  'retains a watch when job pagination is %s',
  async (problem) => {
    const f = await setup()
    await f.watch()
    f.read.mockImplementation(async (_repo, _operation, input) => {
      const query = decode(mutableStruct({ cursor: Schema.optional(Schema.String) }), input)
      if (!query.cursor) return detail('7', 'running', { next: '2' })
      if (problem === 'stale')
        return detail('7', 'success', { stale: true, refreshError: 'Jobs unavailable' })
      if (problem === 'changed-attempt')
        return { ...detail('7', 'success'), run: { ...detail().run, attempt: 2 } }
      return detail('7', 'running', { next: '2' })
    })
    await f.s.pipelineWatch.tick()
    expect(await f.status()).toMatchObject({
      watches: [{ status: 'watching', error: expect.any(String) }],
    })
    expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
    expect(f.read).toHaveBeenCalledTimes(3)
  },
)

it('shows retained pipeline watches as paused and restores Waiting immediately on re-enable', async () => {
  const f = await setup()
  const { taskWaiting } = await import('../../http/endpoints/task-waiting.js')
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review' }))
  await f.watch()
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true)
  f.s.preferences.save({ enablePipelineWatching: false })
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBeUndefined()
  expect(await taskWaiting(f.s, { taskId: f.taskId })).toMatchObject({
    dependencies: [
      { target: '7', pausedReason: 'Monitoring paused: watcher disabled in runtime settings' },
    ],
  })
  f.s.preferences.save({ enablePipelineWatching: true })
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true)
  expect(
    (await taskWaiting(f.s, { taskId: f.taskId })).dependencies[0]?.pausedReason,
  ).toBeUndefined()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'running' }))
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBeUndefined()
  expect((await taskWaiting(f.s, { taskId: f.taskId })).dependencies).toHaveLength(1)
})

it('shows read-only monitoring as paused without leaving the thread in Waiting', async () => {
  const f = await setup()
  const { taskWaiting } = await import('../../http/endpoints/task-waiting.js')
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review' }))
  await f.watch()
  f.s.store.update((workspace) => ({
    ...workspace,
    agents: workspace.agents.map((agent) => ({ ...agent, permission: 'read-only' })),
  }))
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBeUndefined()
  expect((await taskWaiting(f.s, { taskId: f.taskId })).dependencies[0]?.pausedReason).toContain(
    'read-only',
  )
  f.s.store.update((workspace) => ({ ...workspace, agents: f.f.workspace.agents }))
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true)
})

it('polls with background quota and retains last success when a later poll fails', async () => {
  const f = await setup()
  await f.watch()
  const registered = (await f.status()).watches[0]!
  expect(registered.lastSuccessAt).toBe(registered.checkedAt)
  f.read.mockClear()
  await f.s.pipelineWatch.tick()
  expect(f.read).toHaveBeenCalledWith(
    'repo',
    'pipelines/detail',
    { id: '7', refresh: true, section: 'jobs' },
    true,
    undefined,
  )
  const success = (await f.status()).watches[0]!
  f.read.mockRejectedValue(new Error('Background quota reserved for interactive work'))
  await f.s.pipelineWatch.tick()
  const failed = (await f.status()).watches[0]!
  expect(failed.error).toContain('quota reserved')
  expect(failed.lastSuccessAt).toBe(success.lastSuccessAt)
  f.read.mockResolvedValue(detail())
  await f.s.pipelineWatch.tick()
  expect((await f.status()).watches[0]!.error).toBeUndefined()
})

it('lets spawned children own pipeline watches and rolls counts up without delivering to the parent', async () => {
  const f = await setup()
  const parent = f.s.tasks.create({
    title: 'Parent',
    agentId: 'agent',
    repositoryId: 'repo',
    objective: '',
  })
  f.s.store.updateTask(parent.id, (task) => ({ ...task, status: 'review', queuePaused: true }))
  f.s.store.updateTask(f.taskId, (task) => ({
    ...task,
    status: 'review',
    delegation: {
      parentTaskId: parent.id,
      parentRunId: 'previous-run',
      completion: 'read',
      key: 'ci',
    },
  }))
  await f.watch()
  expect(f.s.store.taskSummary(parent.id).watchCounts?.pipelines).toBe(1)
  expect(f.s.store.taskSummary(parent.id).waitingForFeedback).toBe(true)
  f.read.mockResolvedValue(detail('7', 'failure'))
  await f.s.pipelineWatch.tick()
  expect(f.s.store.taskSummary(f.taskId).queue).toHaveLength(1)
  expect(f.s.store.taskSummary(parent.id).queue ?? []).toHaveLength(0)
  expect(f.s.store.taskSummary(parent.id).watchCounts).toMatchObject({ pipelines: 0, failures: 1 })
})

it('reports active watches only while a run is watched and watching is enabled', async () => {
  const f = await setup()
  const active = () => f.s.pipelineWatch.hasActiveWatches()
  expect(active()).toBe(false)
  await f.s.pipelineWatch.command({ taskId: f.taskId, action: 'watch', runIds: ['7'] })
  expect(active()).toBe(true)
  f.s.preferences.save({ enablePipelineWatching: false })
  expect(active()).toBe(false)
  f.s.preferences.save({ enablePipelineWatching: true })
  expect(active()).toBe(true)
  await f.s.pipelineWatch.command({ taskId: f.taskId, action: 'stop' })
  expect(active()).toBe(false)
})

it('revokes an approved retry even before the replacement watch is registered', async () => {
  const { s, taskId } = await setup()
  const key = { taskId, repositoryId: 'repo', runId: '7' }
  const allowance = { limit: 3, expires: Date.now() + 60_000 }
  const job = {
    url: detail().run.url,
    sha: detail().run.sha!,
    attempt: 1,
    jobName: 'Mac',
    label: 'xcode-27',
    jobId: '30',
    dependencies: ['Publish'],
  }
  s.forgeWork.runnerRetries.reserve(key, job, allowance)
  const other = { ...key, runId: '8' }
  s.forgeWork.runnerRetries.reserve(other, { ...job, url: detail('8').run.url }, allowance)
  await s.pipelineWatch.manage({ taskId, action: 'stop', url: job.url })
  expect(s.forgeWork.runnerRetries.read(key)).toMatchObject({ left: 0, stopped: true })
  expect(s.forgeWork.runnerRetries.read(other)).toMatchObject({ left: 2, stopped: false })
})
