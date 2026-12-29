import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import type { PullComment, PullDetail } from '@dovo/protocol'
import type { AgentAdapter } from '../../agents/execution/types.js'
import { startRuntime } from '../../index.js'
import { fixture } from '../../testing/fixture.js'
import { PullRequestWatch } from './pull-request-watch.js'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  vi.restoreAllMocks()
})
const url = 'https://github.com/team/project/pull/7'
const token = 'pr-watch-test-owner-token-at-least-32-characters'
const comment = (id: string, extra: Partial<PullComment> = {}): PullComment => ({
  id,
  kind: 'comment',
  author: 'reviewer',
  body: `Feedback ${id}`,
  date: '2026-10-07T12:00:00Z',
  url: `${url}#${id}`,
  ...extra,
})
const detail = (extra: Partial<PullDetail> = {}): PullDetail => ({
  pull: {
    number: 7,
    title: 'Fix',
    url,
    state: 'open',
    draft: false,
    author: 'author',
    updatedAt: '2026-10-07T10:00:00Z',
    head: 'fix',
    base: 'main',
    labels: [],
    repositoryUrl: 'https://github.com/team/project',
    headSha: 'a'.repeat(40),
    baseSha: 'b'.repeat(40),
    body: '',
    additions: 1,
    deletions: 1,
    changedFiles: 1,
    mergeable: true,
    reviewers: [],
    assignees: [],
  },
  comments: [comment('old')],
  checks: [],
  files: [],
  warnings: [],
  ...extra,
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
  s.preferences.save({ enablePullRequestWatching: true })
  vi.spyOn(s.pulls, 'watchSource').mockImplementation(async (_url, id) => ({
    repositoryId: id ?? 'repo',
  }))
  const read = vi.spyOn(s.pullCache, 'feedback').mockResolvedValue(detail())
  const watch = (watchUrl = url) =>
    s.pullRequestWatch.command({ taskId: task.id, action: 'watch', url: watchUrl })
  const status = (repositoryId?: string) =>
    s.pullRequestWatch.command({ taskId: task.id, repositoryId, action: 'status' })
  return { f, runtime, s, taskId: task.id, read, watch, status }
}
const watchChildren = (store: Awaited<ReturnType<typeof setup>>['s']['store'], parentId: string) =>
  store.get().tasks.filter((task) => task.delegation?.parentTaskId === parentId)
const watchQueue = (store: Awaited<ReturnType<typeof setup>>['s']['store'], parentId: string) =>
  watchChildren(store, parentId).flatMap((child) => child.queue ?? [])
it('skips watch scans during streaming and restores ownership after a rolled-back archive', async () => {
  const f = await setup()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review' }))
  await f.watch()
  const prepare = vi.spyOn(f.s.db, 'prepare')
  for (let index = 0; index < 20; index++)
    f.s.store.updateTask(f.taskId, (task) => ({ ...task, activity: `token-${index}` }))
  const scans = () =>
    prepare.mock.calls.filter(([sql]) => sql === 'SELECT value FROM task_pull_watches').length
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
  await f.s.pullRequestWatch.command({ taskId: f.taskId, action: 'stop' })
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
  const linkedUrl = 'https://github.com/team/linked/pull/7'
  f.read.mockImplementation(async (path) =>
    path === f.f.directory
      ? detail()
      : detail({
          pull: {
            ...detail().pull,
            url: linkedUrl,
            repositoryUrl: 'https://github.com/team/linked',
          },
          comments: [],
        }),
  )
  const linkedWatch = () =>
    f.s.pullRequestWatch.command({
      taskId: f.taskId,
      repositoryId: 'linked',
      action: 'watch',
      url: linkedUrl,
    })
  return { ...f, linkedUrl, linkedWatch }
}

it('baselines old feedback, returns existing failures, delivers every feedback kind once and preserves a paused queue', async () => {
  const f = await setup()
  const existingFailure = { id: 'check-old', name: 'lint', status: 'failure' }
  f.read.mockResolvedValue(detail({ checks: [existingFailure] }))
  expect(await f.watch()).toMatchObject({
    watches: [{ status: 'watching' }],
    failedChecks: [existingFailure],
  })
  await f.s.pullRequestWatch.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  f.read.mockResolvedValue(
    detail({
      comments: [
        comment('old'),
        comment('new'),
        comment('review', { kind: 'review', body: '', state: 'CHANGES_REQUESTED' }),
        comment('inline', { kind: 'inline', path: 'app.ts', line: 12 }),
      ],
      checks: [
        existingFailure,
        { id: 'test-1', name: 'tests', status: 'failure', summary: 'Assertion failed' },
      ],
    }),
  )
  // Idempotent registration must not consume feedback that arrived since the first call.
  await f.watch()
  await f.s.pullRequestWatch.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  const children = watchChildren(f.s.store, f.taskId)
  expect(children).toHaveLength(1)
  expect(children[0]?.title).toBe('PR #7 · Fix')
  expect(children[0]?.queuePaused).toBe(true)
  const queued = watchQueue(f.s.store, f.taskId)
  expect(queued).toHaveLength(1)
  expect(queued[0]?.text).toContain('Feedback new')
  expect(queued[0]?.text).toContain('CHANGES_REQUESTED')
  expect(queued[0]?.text).toContain('app.ts:12')
  expect(queued[0]?.text).toContain('Failed check: tests')
  expect(queued[0]?.text).not.toContain('Feedback old')
  expect(queued[0]?.text).not.toContain('Failed check: lint')
  expect(f.s.store.task(f.taskId).queuePaused).toBe(true)
  await f.s.pullRequestWatch.tick()
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
})

it('spawns a subagent on PR feedback, queues behind its active turn, and spawns a fresh subagent once settled', async () => {
  const f = await setup()
  const prompts: string[] = []
  let finishFirst: () => void = () => {
    throw new Error('The first turn has not started')
  }
  const firstFinished = new Promise<void>((resolve) => {
    finishFirst = resolve
  })
  vi.spyOn(f.s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      prompts.push(run.prompt)
      if (prompts.length === 1)
        await Promise.race([
          firstFinished,
          new Promise<void>((resolve) =>
            run.signal.addEventListener('abort', () => resolve(), { once: true }),
          ),
        ])
      run.onText('Reviewed feedback')
    },
  })
  await f.watch()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, queuePaused: false }))
  f.read.mockResolvedValue(detail({ comments: [comment('new')] }))
  await f.s.pullRequestWatch.tick()
  await vi.waitFor(() => expect(prompts).toHaveLength(1))
  expect(prompts[0]).toContain('Feedback new')
  const [firstChild] = watchChildren(f.s.store, f.taskId)
  expect(firstChild).toBeDefined()
  expect(f.s.store.task(firstChild!.id).status).toBe('running')
  expect(f.s.store.task(f.taskId).messages).toHaveLength(0)
  f.read.mockResolvedValue(detail({ comments: [comment('new'), comment('next')] }))
  await f.s.pullRequestWatch.tick()
  expect(prompts).toHaveLength(1)
  expect(watchChildren(f.s.store, f.taskId)).toHaveLength(1)
  expect(f.s.store.task(firstChild!.id).queue).toHaveLength(1)
  finishFirst()
  await vi.waitFor(() => expect(prompts).toHaveLength(3))
  await vi.waitFor(() => expect(f.s.store.task(firstChild!.id).status).toBe('review'))
  await vi.waitFor(() => expect(f.s.store.task(f.taskId).status).toBe('review'))
  expect(prompts[1]).toContain('Feedback next')
  expect(prompts[2]).toContain('Dovo child result')
  expect(f.s.store.task(firstChild!.id).queue).toHaveLength(0)
  // Once settled, a later review return spawns a fresh subagent.
  f.read.mockResolvedValue(
    detail({ comments: [comment('new'), comment('next'), comment('later')] }),
  )
  await f.s.pullRequestWatch.tick()
  await vi.waitFor(() => expect(prompts).toHaveLength(5))
  const allChildren = watchChildren(f.s.store, f.taskId)
  expect(allChildren).toHaveLength(2)
  await vi.waitFor(() => expect(f.s.store.task(allChildren[1]!.id).status).toBe('review'))
  await vi.waitFor(() => expect(f.s.store.task(f.taskId).status).toBe('review'))
  expect(prompts[3]).toContain('Feedback later')
  expect(prompts[4]).toContain('Dovo child result')
})

it('does not wake for pending/passing checks, but delivers a rerun or a newly failing head', async () => {
  const f = await setup()
  await f.watch()
  const check = { id: '1', name: 'tests', status: 'pending' }
  f.read.mockResolvedValue(detail({ checks: [check] }))
  await f.s.pullRequestWatch.tick()
  check.status = 'failure'
  await f.s.pullRequestWatch.tick()
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
  await f.s.pullRequestWatch.tick()
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
  check.status = 'success'
  await f.s.pullRequestWatch.tick()
  check.status = 'failure'
  await f.s.pullRequestWatch.tick()
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(2)
  f.read.mockResolvedValue(detail({ checks: [{ ...check, id: '2' }] }))
  await f.s.pullRequestWatch.tick()
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(3)
  f.read.mockResolvedValue(
    detail({
      pull: { ...detail().pull, headSha: 'c'.repeat(40) },
      checks: [{ ...check, id: '2' }],
    }),
  )
  await f.s.pullRequestWatch.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(4)
})

it('retains progress through unavailable sections, stale results and a full queue', async () => {
  const f = await setup()
  await f.watch()
  f.read.mockResolvedValue(detail({ comments: [comment('new')], stale: true }))
  await f.s.pullRequestWatch.tick()
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(0)
  f.read.mockResolvedValue(
    detail({ comments: [comment('new')], warnings: ['Conversation: offline'] }),
  )
  f.s.pullRequestWatch.refresh()
  await f.s.pullRequestWatch.tick()
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(0)
  expect(await f.status()).toMatchObject({ watches: [{ error: 'Conversation: offline' }] })
  f.read.mockResolvedValue(detail({ comments: [comment('new')] }))
  const admission = vi.spyOn(f.s.tasks.queue, 'add').mockImplementationOnce(() => {
    throw new Error('Queue is full')
  })
  await f.s.pullRequestWatch.tick()
  expect(await f.status()).toMatchObject({
    watches: [{ error: expect.stringContaining('Queue is full') }],
  })
  expect(watchChildren(f.s.store, f.taskId)).toHaveLength(0)
  admission.mockRestore()
  await f.s.pullRequestWatch.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
  await f.s.pullRequestWatch.tick()
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
})

it('survives a runtime restart without replaying delivered feedback', async () => {
  const f = await setup(true)
  await f.watch()
  f.read.mockResolvedValue(detail({ comments: [comment('new')] }))
  await f.s.pullRequestWatch.tick()
  await f.runtime.close()
  cleanups.pop()
  const restarted = await startRuntime({
    databasePath: join(f.f.directory, 'runtime.sqlite'),
    ownerToken: token,
    port: 0,
  })
  cleanups.push(() => restarted.close())
  const read = vi
    .spyOn(restarted.services.pullCache, 'feedback')
    .mockResolvedValue(detail({ comments: [comment('new')] }))
  await restarted.services.pullRequestWatch.tick()
  expect(restarted.services.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchQueue(restarted.services.store, f.taskId)).toHaveLength(1)
  read.mockResolvedValue(detail({ comments: [comment('new'), comment('after-restart')] }))
  await restarted.services.pullRequestWatch.tick()
  expect(watchQueue(restarted.services.store, f.taskId)).toHaveLength(2)
  expect(restarted.services.store.task(f.taskId).queuePaused).toBe(true)
})

it('pauses disabled/archived/read-only threads, stops on closure or project change and cleans deleted threads', async () => {
  const f = await setup()
  await f.watch()
  f.read.mockClear().mockResolvedValue(detail({ comments: [comment('new')] }))
  f.s.preferences.save({ enablePullRequestWatching: false })
  await f.s.pullRequestWatch.tick()
  await expect(f.status()).rejects.toMatchObject({ status: 403 })
  expect(f.read).not.toHaveBeenCalled()
  f.s.preferences.save({ enablePullRequestWatching: true })
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, archived: true }))
  await f.s.pullRequestWatch.tick()
  expect(f.read).not.toHaveBeenCalled()
  expect(await f.status()).toEqual({ watches: [] })
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, archived: false }))
  f.read.mockResolvedValue(detail())
  await f.watch()
  f.read.mockClear()
  f.s.store.update((workspace) => ({
    ...workspace,
    agents: workspace.agents.map((agent) => ({ ...agent, permission: 'read-only' })),
  }))
  await f.s.pullRequestWatch.tick()
  await expect(f.watch()).rejects.toMatchObject({ status: 403 })
  expect(f.read).not.toHaveBeenCalled()
  f.s.store.update((workspace) => ({
    ...workspace,
    agents: workspace.agents.map((agent) => ({ ...agent, permission: 'ask' })),
  }))
  f.read.mockResolvedValue(
    detail({ pull: { ...detail().pull, state: 'merged' }, comments: [comment('new')] }),
  )
  await f.s.pullRequestWatch.tick()
  expect(await f.status()).toMatchObject({ watches: [{ status: 'closed' }] })
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
  f.read.mockClear()
  await f.s.pullRequestWatch.tick()
  expect(f.read).not.toHaveBeenCalled()
  f.read.mockResolvedValue(detail())
  await f.watch()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, repositoryId: 'other' }))
  await f.s.pullRequestWatch.tick()
  expect(await f.status()).toMatchObject({
    watches: [{ status: 'stopped', error: 'The thread’s project changed' }],
  })
  f.s.store.update((workspace) => ({ ...workspace, tasks: [] }))
  await f.s.pullRequestWatch.tick()
  expect(f.s.db.prepare('SELECT * FROM task_pull_watches').all()).toEqual([])
})

it('rejects mismatched responses and incomplete baselines, and cancels in-flight registration/polling', async () => {
  const f = await setup()
  await expect(f.watch('https://github.com/foreign/project/pull/7')).rejects.toThrow(
    'different project',
  )
  f.read.mockResolvedValue(detail({ warnings: ['Inline comments: permission denied'] }))
  await expect(f.watch()).rejects.toMatchObject({ status: 503 })
  let resolveRead: (value: PullDetail) => void = () => {
    throw new Error('Not waiting')
  }
  f.read.mockImplementation(
    () =>
      new Promise<PullDetail>((resolve) => {
        resolveRead = resolve
      }),
  )
  const registering = f.watch()
  await Promise.resolve()
  await f.s.pullRequestWatch.command({ taskId: f.taskId, action: 'stop' })
  resolveRead(detail())
  await expect(registering).rejects.toMatchObject({ status: 409 })
  f.read.mockResolvedValue(detail())
  await f.watch()
  f.read.mockImplementation(
    () =>
      new Promise<PullDetail>((resolve) => {
        resolveRead = resolve
      }),
  )
  const polling = f.s.pullRequestWatch.tick()
  await f.s.pullRequestWatch.command({ taskId: f.taskId, action: 'stop' })
  resolveRead(detail({ comments: [comment('new')] }))
  await polling
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(await f.status()).toMatchObject({ watches: [{ status: 'stopped' }] })
})

it('drains large batches without dropping comments and ignores unsubmitted reviews', async () => {
  const f = await setup()
  f.read.mockResolvedValue(
    detail({ comments: [comment('pending', { kind: 'review', state: 'PENDING', date: '' })] }),
  )
  await f.watch()
  const comments = Array.from({ length: 12 }, (_, i) =>
    comment(String(i), { body: `${i}: ${'x'.repeat(6000)}` }),
  )
  f.read.mockResolvedValue(
    detail({
      comments: [...comments, comment('pending', { kind: 'review', state: 'PENDING', date: '' })],
    }),
  )
  for (let i = 0; i < 5; i++) await f.s.pullRequestWatch.tick()
  const queue = watchQueue(f.s.store, f.taskId)
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(queue).toHaveLength(4)
  expect(queue.every((message) => message.text.length <= 20000)).toBe(true)
  for (const comment of comments)
    expect(queue.filter((message) => message.text.includes(`${comment.url}\n`))).toHaveLength(1)
  f.read.mockResolvedValue(
    detail({ comments: [...comments, comment('pending', { kind: 'review', state: 'COMMENTED' })] }),
  )
  await f.s.pullRequestWatch.tick()
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(5)
})

it('polls on the runtime schedule, not on agent turns, and stops when disposed', async () => {
  const f = await setup()
  await f.watch()
  const watcher = new PullRequestWatch(f.s.db, f.s)
  vi.useFakeTimers()
  try {
    f.read.mockClear()
    watcher.start()
    await vi.advanceTimersByTimeAsync(119999)
    expect(f.read).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(() => expect(f.read).toHaveBeenCalledTimes(1))
    await watcher.dispose()
    await vi.advanceTimersByTimeAsync(120000)
    expect(f.read).toHaveBeenCalledTimes(1)
  } finally {
    await watcher.dispose()
    vi.useRealTimers()
  }
})

it('revives Waiting for PR feedback and returns to Waiting after the agent handles it', async () => {
  const f = await setup()
  const run = vi.fn<AgentAdapter['run']>(async (input) => {
    input.onText('Handled feedback')
  })
  vi.spyOn(f.s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review', queuePaused: false }))
  await f.watch()
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true)
  f.read.mockResolvedValue(detail({ comments: [comment('old'), comment('new')] }))
  await f.s.pullRequestWatch.tick()
  const [child] = watchChildren(f.s.store, f.taskId)
  expect(child).toBeDefined()
  await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2))
  await vi.waitFor(() => expect(f.s.store.task(child!.id).status).toBe('review'))
  // The turn saves its result before it releases the run. Waiting returns only after the release.
  await vi.waitFor(() => expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true))
  expect(f.s.store.task(f.taskId).status).toBe('review')
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(f.s.store.task(child!.id).queue).toHaveLength(0)
  await f.s.pullRequestWatch.command({ taskId: f.taskId, action: 'stop' })
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBeUndefined()
})

it.each(['settle', 'archive'] as const)(
  'removes both PR and pipeline watches on %s without restoring them',
  async (action) => {
    const f = await setup()
    f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review' }))
    await f.watch()
    f.s.preferences.save({ enablePipelineWatching: true })
    vi.spyOn(f.s.forgeWork, 'request').mockResolvedValue({
      run: {
        id: '7',
        title: 'Build',
        url: 'https://github.com/team/project/actions/runs/7',
        ref: 'main',
        sha: 'a'.repeat(40),
        actor: 'author',
        status: 'running',
        createdAt: '',
        updatedAt: '',
      },
      jobs: [],
      cachedAt: new Date().toISOString(),
    })
    await f.s.pipelineWatch.command({ taskId: f.taskId, action: 'watch', runIds: ['7'] })
    f.s.store.patch({
      collection: 'tasks',
      id: f.taskId,
      changes: { archived: { before: undefined, after: true } },
    })
    if (action === 'archive')
      f.s.store.updateTask(f.taskId, (task) => ({ ...task, archivedAt: new Date().toISOString() }))
    expect(await f.status()).toEqual({ watches: [] })
    expect(await f.s.pipelineWatch.command({ taskId: f.taskId, action: 'status' })).toEqual({
      watches: [],
    })
    expect(f.s.store.task(f.taskId).waitingForFeedback).toBeUndefined()
    f.s.store.updateTask(f.taskId, (task) => ({ ...task, archived: false, archivedAt: undefined }))
    expect(await f.status()).toEqual({ watches: [] })
    f.read.mockResolvedValue(detail({ comments: [comment('new')] }))
    await f.s.pullRequestWatch.tick()
    await f.s.pipelineWatch.tick()
    expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  },
)

it('keeps Waiting for a pipeline after the PR watcher ends, and cancels registrations during settlement', async () => {
  const f = await setup()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review' }))
  await f.watch()
  f.s.preferences.save({ enablePipelineWatching: true })
  vi.spyOn(f.s.forgeWork, 'request').mockResolvedValue({
    run: {
      id: '7',
      title: 'Build',
      url: 'https://github.com/team/project/actions/runs/7',
      ref: 'main',
      sha: 'a'.repeat(40),
      actor: 'author',
      status: 'running',
      createdAt: '',
      updatedAt: '',
    },
    jobs: [],
    cachedAt: new Date().toISOString(),
  })
  await f.s.pipelineWatch.command({ taskId: f.taskId, action: 'watch', runIds: ['7'] })
  await f.s.pullRequestWatch.command({ taskId: f.taskId, action: 'stop' })
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true)
  let complete!: (value: PullDetail) => void
  f.read.mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve
      }),
  )
  const registration = f.watch()
  await Promise.resolve()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, archived: true }))
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, archived: false }))
  complete(detail())
  await expect(registration).rejects.toThrow('replaced or stopped')
  // The earlier Stop outlives settlement; the cancelled registration adds no watch.
  expect((await f.status()).watches.map((watch) => watch.status)).toEqual(['stopped'])
})

it('rolls back watch removal and Waiting together when settlement cannot commit', async () => {
  const f = await setup()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review' }))
  await f.watch()
  expect(() =>
    f.s.store.transaction(() => {
      f.s.store.updateTask(f.taskId, (task) => ({ ...task, archived: true }))
      throw new Error('settlement failed')
    }),
  ).toThrow('settlement failed')
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true)
  expect(f.s.store.task(f.taskId).archived).not.toBe(true)
  expect(await f.status()).toMatchObject({ watches: [{ status: 'watching' }] })
})

it('waits for fresh feedback on each poll instead of rejecting expired cache entries', async () => {
  const f = await setup()
  await f.watch()
  f.read.mockImplementation(async (_path, _number, force) =>
    detail({
      comments: [comment('fresh')],
      stale: !force,
    }),
  )
  await f.s.pullRequestWatch.tick()
  expect(f.read).toHaveBeenLastCalledWith(f.f.directory, 7, true, true)
  expect(watchQueue(f.s.store, f.taskId)[0]?.text).toContain('Feedback fresh')
})

it('delivers edited comments and changed review decisions once, retaining versions on failed sections', async () => {
  const f = await setup()
  const review = comment('review', { kind: 'review', state: 'APPROVED', body: '' })
  f.read.mockResolvedValue(detail({ comments: [comment('old'), review] }))
  await f.watch()
  const edited = comment('old', { body: 'Please fix the race' })
  f.read.mockResolvedValue(
    detail({
      comments: [edited, { ...review, state: 'CHANGES_REQUESTED' }],
      warnings: ['Conversation: offline'],
    }),
  )
  await f.s.pullRequestWatch.tick()
  expect(watchQueue(f.s.store, f.taskId)[0]?.text).toContain('Updated review')
  expect(watchQueue(f.s.store, f.taskId)[0]?.text).not.toContain(edited.body)
  f.read.mockResolvedValue(
    detail({ comments: [edited, { ...review, state: 'CHANGES_REQUESTED' }] }),
  )
  await f.s.pullRequestWatch.tick()
  await f.s.pullRequestWatch.tick()
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(2)
  expect(watchQueue(f.s.store, f.taskId)[1]?.text).toContain(`Updated comment`)
  expect(watchQueue(f.s.store, f.taskId)[1]?.text).toContain(edited.body)
})

it('keeps PR watches independent across repositories, selects stops and replaces only one project', async () => {
  const f = await linkedSetup()
  await Promise.all([f.watch(), f.linkedWatch()])
  expect((await f.status()).watches).toHaveLength(2)
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true)
  f.read.mockImplementation(async (path, number) =>
    path === f.f.directory
      ? detail({
          pull: { ...detail().pull, number, url: url.replace('/7', `/${number}`) },
          comments: [comment('primary')],
        })
      : detail({
          pull: { ...detail().pull, url: f.linkedUrl },
          comments: [comment('linked', { url: `${f.linkedUrl}#linked` })],
        }),
  )
  await f.s.pullRequestWatch.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchChildren(f.s.store, f.taskId)).toHaveLength(2)
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(2)
  await f.watch(url.replace('/7', '/8'))
  expect(
    (await f.status()).watches
      .map((state) => [state.repositoryId, state.number] as const)
      .sort(([left], [right]) => left.localeCompare(right)),
  ).toEqual([
    ['linked', 7],
    ['repo', 8],
  ])
  await f.s.pullRequestWatch.command({ taskId: f.taskId, action: 'stop', url: f.linkedUrl })
  expect(await f.status('repo')).toMatchObject({ watches: [{ status: 'watching' }] })
  expect(await f.status('linked')).toMatchObject({ watches: [{ status: 'stopped' }] })
  await f.s.pullRequestWatch.command({ taskId: f.taskId, action: 'stop', repositoryId: 'repo' })
  expect((await f.status()).watches.every((state) => state.status === 'stopped')).toBe(true)
})

it('keeps Waiting for another repository when one PR closes and cancels removed/read-only links', async () => {
  const f = await linkedSetup()
  await f.watch()
  await f.linkedWatch()
  f.read.mockImplementation(async (path) =>
    path === f.f.directory
      ? detail({ pull: { ...detail().pull, state: 'merged' } })
      : detail({ pull: { ...detail().pull, url: f.linkedUrl }, comments: [] }),
  )
  await f.s.pullRequestWatch.tick()
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true)
  f.s.store.updateTask(f.taskId, (task) => ({
    ...task,
    linkedCheckouts: task.linkedCheckouts?.map((link) => ({ ...link, access: 'read-only' })),
  }))
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBeUndefined()
  expect(await f.status('repo')).toMatchObject({ watches: [{ status: 'closed' }] })
  expect(await f.status('linked')).toMatchObject({
    watches: [{ status: 'stopped', error: expect.stringContaining('editable linked project') }],
  })
  f.read.mockClear()
  await expect(f.linkedWatch()).rejects.toMatchObject({ status: 403 })
  await expect(
    f.s.pullRequestWatch.command({
      taskId: f.taskId,
      action: 'watch',
      repositoryId: 'unrelated',
      url,
    }),
  ).rejects.toMatchObject({ status: 403 })
  expect(f.read).not.toHaveBeenCalled()
})

it('cancels linked registrations on unlink/relink without cancelling unrelated pending registrations', async () => {
  const f = await linkedSetup()
  let releaseLinked!: (value: PullDetail) => void
  let releasePrimary!: (value: PullDetail) => void
  f.read.mockImplementation(
    (path) =>
      new Promise((resolve) => {
        if (path === f.f.directory) releasePrimary = resolve
        else releaseLinked = resolve
      }),
  )
  const linked = f.linkedWatch()
  const primary = f.watch()
  await Promise.resolve()
  await f.s.pullRequestWatch.command({ taskId: f.taskId, action: 'stop', url: f.linkedUrl })
  releaseLinked(detail({ pull: { ...detail().pull, url: f.linkedUrl } }))
  releasePrimary(detail())
  await expect(linked).rejects.toThrow('replaced or stopped')
  await primary
  expect((await f.status()).watches).toMatchObject([
    { url, status: 'watching' },
    { url: f.linkedUrl, status: 'stopped' },
  ])
  const registration = f.linkedWatch()
  await Promise.resolve()
  const links = f.s.store.task(f.taskId).linkedCheckouts
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, linkedCheckouts: [] }))
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, linkedCheckouts: links }))
  releaseLinked(detail({ pull: { ...detail().pull, url: f.linkedUrl } }))
  await expect(registration).rejects.toThrow('replaced or stopped')
})

it('migrates persisted single-project watches and legacy cursors without replaying feedback', async () => {
  const f = await setup()
  const check = { name: 'lint', status: 'failure', url: 'https://ci.example/lint' }
  f.read.mockResolvedValue(detail({ checks: [check] }))
  await f.watch()
  const legacyCheck = JSON.stringify([detail().pull.headSha, check.name, null, check.status])
  f.s.db.exec(`ALTER TABLE task_pull_watches RENAME TO task_pull_watches_new;
    CREATE TABLE task_pull_watches (task_id TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO task_pull_watches SELECT task_id, json_remove(value, '$.commentVersions', '$.primaryRepositoryId') FROM task_pull_watches_new;
    DROP TABLE task_pull_watches_new;`)
  f.s.db
    .prepare(
      "UPDATE task_pull_watches SET value=json_set(value, '$.seenComments', json(?), '$.failedChecks', json(?))",
    )
    .run(JSON.stringify(['comment:old']), JSON.stringify([legacyCheck]))
  const watcher = new PullRequestWatch(f.s.db, f.s)
  await watcher.tick()
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(0)
  f.read.mockResolvedValue(
    detail({ comments: [comment('old', { body: 'Edited after migration' })], checks: [check] }),
  )
  await watcher.tick()
  await watcher.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
  expect(watchQueue(f.s.store, f.taskId)[0]?.text).toContain('Edited after migration')
})

it('rolls back edited feedback delivery with its cursor if persistence fails', async () => {
  const f = await setup()
  await f.watch()
  f.read.mockResolvedValue(detail({ comments: [comment('old', { body: 'Updated body' })] }))
  f.s.db.exec(`CREATE TRIGGER reject_pr_update BEFORE INSERT ON task_pull_watches
    WHEN json_extract(NEW.value, '$.error') IS NULL
    BEGIN SELECT RAISE(ABORT, 'cursor save failed'); END`)
  await f.s.pullRequestWatch.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchChildren(f.s.store, f.taskId)).toHaveLength(0)
  expect(await f.status()).toMatchObject({ watches: [{ error: 'cursor save failed' }] })
  f.s.db.exec('DROP TRIGGER reject_pr_update')
  await f.s.pullRequestWatch.tick()
  await f.s.pullRequestWatch.tick()
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
})

it('shares one fresh feedback read across threads watching the same PR', async () => {
  const f = await setup()
  const other = f.s.tasks.create({
    title: 'Other',
    repositoryId: 'repo',
    agentId: 'agent',
    objective: '',
  })
  f.s.store.updateTask(other.id, (task) => ({ ...task, queuePaused: true }))
  await f.watch()
  await f.s.pullRequestWatch.command({ taskId: other.id, action: 'watch', url })
  f.read.mockClear().mockResolvedValue(detail({ comments: [comment('shared')] }))
  await f.s.pullRequestWatch.tick()
  expect(f.read).toHaveBeenCalledTimes(1)
  expect(f.s.store.task(f.taskId).queue ?? []).toHaveLength(0)
  expect(f.s.store.task(other.id).queue ?? []).toHaveLength(0)
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
  expect(watchQueue(f.s.store, other.id)).toHaveLength(1)
})

it('persists independent PR and pipeline watches for linked projects through a restart', async () => {
  const f = await linkedSetup(true)
  await f.watch()
  await f.linkedWatch()
  f.s.preferences.save({ enablePipelineWatching: true })
  const pipeline = {
    cachedAt: new Date().toISOString(),
    run: {
      id: '7',
      title: 'Build',
      url: 'https://github.com/team/project/actions/runs/7',
      sha: 'a'.repeat(40),
      ref: 'main',
      actor: 'me',
      status: 'running',
      createdAt: '',
      updatedAt: '',
    },
    jobs: [],
  }
  vi.spyOn(f.s.forgeWork, 'request').mockResolvedValue(pipeline)
  await f.s.pipelineWatch.command({ taskId: f.taskId, action: 'watch', runIds: ['7'] })
  await f.s.pipelineWatch.command({
    taskId: f.taskId,
    repositoryId: 'linked',
    action: 'watch',
    runIds: ['7'],
  })
  await f.runtime.close()
  const runtime = await startRuntime({
    databasePath: join(f.f.directory, 'runtime.sqlite'),
    ownerToken: token,
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  expect(s.store.task(f.taskId).waitingForFeedback).toBe(true)
  expect(
    (await s.pullRequestWatch.command({ taskId: f.taskId, action: 'status' })).watches,
  ).toHaveLength(2)
  expect(
    (await s.pipelineWatch.command({ taskId: f.taskId, action: 'status' })).watches,
  ).toHaveLength(2)
  vi.spyOn(s.forgeWork, 'request').mockResolvedValue({
    ...pipeline,
    run: { ...pipeline.run, status: 'failure' },
  })
  await s.pipelineWatch.tick()
  await s.pipelineWatch.tick()
  expect(s.store.task(f.taskId).queue).toHaveLength(0)
  expect(watchQueue(s.store, f.taskId)).toHaveLength(2)
  expect(s.store.task(f.taskId).queuePaused).toBe(true)
})

it('rejects a registration whose agent turn retires during its forge read', async () => {
  const f = await setup()
  let release!: (value: PullDetail) => void
  f.read.mockImplementation(
    () =>
      new Promise((resolve) => {
        release = resolve
      }),
  )
  let registration: ReturnType<typeof f.s.pullRequestWatch.command> | undefined
  vi.spyOn(f.s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async () => {
      registration = f.s.pullRequestWatch.command({
        taskId: f.taskId,
        parentRunId: f.s.store.task(f.taskId).activeRunId,
        action: 'watch',
        url,
      })
    },
  })
  f.s.tasks.queue.add(f.taskId, 'initial', 'Watch the PR')
  await (
    await f.s.tasks.start(f.taskId, true)
  ).done
  if (!registration) throw new Error('Expected an in-flight registration')
  release(detail())
  await expect(registration).rejects.toThrow('parent turn has ended')
  expect(await f.status()).toEqual({ watches: [] })
})

it('shows PR feedback dependencies to paired devices and unlinks without removing the PR link', async () => {
  const f = await setup()
  const phone = 'waiting-panel-pr-phone-token-at-least-32-characters'
  f.s.devices.add('Phone', phone)
  f.s.store.updateTask(f.taskId, (task) => ({
    ...task,
    status: 'review',
    linkedPullRequests: [
      {
        number: 7,
        url,
        title: 'Fix',
        provider: 'github',
        repositoryUrl: 'https://github.com/team/project',
      },
    ],
  }))
  await f.watch()
  f.s.preferences.save({ enablePullRequestWatching: false })
  const request = (unlink?: { kind: 'pull'; repositoryId: string; target: string }) =>
    fetch(`http://127.0.0.1:${f.runtime.port}/api/tasks/waiting`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${phone}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: f.taskId, unlink }),
    })
  const { decode, taskWaitingSchema } = await import('@dovo/protocol')
  const first = await request()
  expect(first.status).toBe(200)
  expect(decode(taskWaitingSchema, await first.json()).dependencies).toMatchObject([
    { kind: 'pull', target: url, label: 'PR #7', status: 'Waiting for PR feedback' },
  ])
  const stopped = await request({ kind: 'pull', repositoryId: 'repo', target: url })
  expect(stopped.status).toBe(200)
  expect(decode(taskWaitingSchema, await stopped.json()).dependencies).toEqual([])
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBeUndefined()
  expect(f.s.store.task(f.taskId).linkedPullRequests).toMatchObject([{ url }])
})

it('shows retained PR watches as paused and restores Waiting immediately on re-enable', async () => {
  const f = await setup()
  const { taskWaiting } = await import('../../http/endpoints/task-waiting.js')
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review' }))
  await f.watch()
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true)
  f.s.preferences.save({ enablePullRequestWatching: false })
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBeUndefined()
  expect(await taskWaiting(f.s, { taskId: f.taskId })).toMatchObject({
    dependencies: [
      { target: url, pausedReason: 'Monitoring paused: watcher disabled in runtime settings' },
    ],
  })
  f.s.preferences.save({ enablePullRequestWatching: true })
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true)
  expect(
    (await taskWaiting(f.s, { taskId: f.taskId })).dependencies[0]?.pausedReason,
  ).toBeUndefined()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'running' }))
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBeUndefined()
  expect((await taskWaiting(f.s, { taskId: f.taskId })).dependencies).toHaveLength(1)
})

it('keeps Waiting for another enabled watcher when pipeline monitoring is disabled', async () => {
  const f = await setup()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review' }))
  await f.watch()
  f.s.preferences.save({ enablePipelineWatching: true })
  vi.spyOn(f.s.forgeWork, 'request').mockResolvedValue({
    run: {
      id: '8',
      title: 'Build',
      url: 'https://github.com/team/project/actions/runs/8',
      ref: 'main',
      sha: 'a'.repeat(40),
      actor: 'author',
      status: 'running',
      createdAt: '2026-10-09T10:00:00Z',
      updatedAt: '2026-10-09T10:00:00Z',
    },
    jobs: [],
    cachedAt: new Date().toISOString(),
  })
  await f.s.pipelineWatch.command({ taskId: f.taskId, action: 'watch', runIds: ['8'] })
  f.s.preferences.save({ enablePipelineWatching: false })
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBe(true)
  const { taskWaiting } = await import('../../http/endpoints/task-waiting.js')
  const dependencies = (await taskWaiting(f.s, { taskId: f.taskId })).dependencies
  expect(dependencies.find((item) => item.kind === 'pull')?.pausedReason).toBeUndefined()
  expect(dependencies.find((item) => item.kind === 'pipeline')?.pausedReason).toContain('disabled')
  f.s.preferences.save({ enablePullRequestWatching: false })
  expect(f.s.store.task(f.taskId).waitingForFeedback).toBeUndefined()
  expect((await taskWaiting(f.s, { taskId: f.taskId })).dependencies).toHaveLength(2)
})

it('lets spawned children own PR feedback and rolls counts up without duplicate parent delivery', async () => {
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
      key: 'review',
    },
  }))
  await f.watch()
  expect(f.s.store.taskSummary(parent.id).watchCounts?.pullRequests).toBe(1)
  expect(f.s.store.taskSummary(parent.id).waitingForFeedback).toBe(true)
  f.read.mockResolvedValue(detail({ comments: [comment('old'), comment('new')] }))
  await f.s.pullRequestWatch.tick()
  expect(f.s.store.taskSummary(f.taskId).queue).toHaveLength(1)
  expect(f.s.store.taskSummary(parent.id).queue ?? []).toHaveLength(0)
})

async function careFixture() {
  const f = await setup()
  await f.s.pullRequestWatch.dispose()
  const watcher = new PullRequestWatch(f.s.db, f.s)
  cleanups.push(() => watcher.dispose())
  f.s.store.update((workspace) => ({
    ...workspace,
    repositories: workspace.repositories.map((repository) => ({
      ...repository,
      gitIdentity: 'github.com/team/project',
    })),
  }))
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, checkoutBranch: 'fix' }))
  f.s.preferences.save({ enablePullRequestBabysitting: true })
  const send = vi.spyOn(f.s.tasks, 'send').mockResolvedValue({ ok: true })
  const act = vi.spyOn(f.s.pulls, 'act').mockResolvedValue({ number: 7, url, status: 'updated' })
  const base = detail()
  // GitHub reports a null review decision when the target branch requires no review.
  let current = detail({
    pull: {
      ...base.pull,
      behindBy: 2,
      reviewDecision: null,
      requiredChecks: ['test'],
      mergeStateStatus: 'CLEAN',
    },
    capabilities: { actions: ['update-branch'], mergeMethods: [], reviewDecisions: [] },
  })
  f.read.mockImplementation(async () => current)
  const setDetail = (next: PullDetail) => {
    current = next
  }
  const watch = () => watcher.command({ taskId: f.taskId, action: 'watch', url })
  const queued = () => watchQueue(f.s.store, f.taskId)
  return { ...f, watcher, watch, send, act, setDetail, queued, current }
}

it('starts babysitting a linked editing PR, uses Update branch once per revision and keeps Stop durable', async () => {
  const f = await careFixture()
  f.s.store.updateTask(f.taskId, (task) => ({
    ...task,
    status: 'review',
    queuePaused: false,
    checkoutBranch: 'fix',
    pullStatus: {
      number: 7,
      url,
      state: 'open',
      draft: false,
      checkedAt: new Date().toISOString(),
    },
  }))
  await f.watcher.tick()
  expect(f.act).toHaveBeenCalledWith(
    f.f.directory,
    expect.objectContaining({ action: 'update-branch', headSha: 'a'.repeat(40) }),
  )
  expect(f.queued()).toHaveLength(1)
  expect(f.queued()[0]?.text).toContain('do not update the branch yourself')
  expect(f.queued()[0]?.text).toContain('merge approval manual')
  await f.watcher.tick()
  expect(f.act).toHaveBeenCalledTimes(1)
  expect(f.queued()).toHaveLength(1)
  f.setDetail({
    ...f.current,
    pull: { ...f.current.pull, headSha: 'c'.repeat(40), baseSha: 'd'.repeat(40) },
  })
  await f.watcher.tick()
  expect(f.act).toHaveBeenCalledTimes(2)
  await f.watcher.command({ taskId: f.taskId, action: 'stop' })
  await f.watcher.tick()
  expect(f.act).toHaveBeenCalledTimes(2)
  expect((await f.watcher.command({ taskId: f.taskId, action: 'status' })).watches[0]?.status).toBe(
    'stopped',
  )
})

it.each(['account discovery', 'feedback baseline'])(
  'remembers Stop during the first automatic registration at %s',
  async (phase) => {
    const f = await careFixture()
    f.s.store.updateTask(f.taskId, (task) => ({
      ...task,
      status: 'review',
      queuePaused: false,
      pullStatus: {
        number: 7,
        url,
        state: 'open',
        draft: false,
        checkedAt: new Date().toISOString(),
      },
    }))
    const deferred = () => {
      let resolve!: () => void
      const promise = new Promise<void>((r) => {
        resolve = r
      })
      return { promise, resolve }
    }
    const started = deferred()
    const proceed = deferred()
    const source = vi.mocked(f.s.pulls.watchSource)
    if (phase === 'account discovery') {
      source.mockImplementationOnce(async () => {
        started.resolve()
        await proceed.promise
        return { repositoryId: 'repo' }
      })
    } else {
      f.read.mockImplementationOnce(async () => {
        started.resolve()
        await proceed.promise
        return f.current
      })
    }
    const tick = f.watcher.tick()
    await started.promise
    const stop = await f.watcher.manage({
      taskId: f.taskId,
      action: 'stop',
      ...(phase === 'feedback baseline' ? { repositoryId: 'repo', url } : {}),
    })
    proceed.resolve()
    await tick
    expect(stop.watches).toMatchObject([{ url, status: 'stopped' }])
    expect(f.act).not.toHaveBeenCalled()
    await f.watcher.dispose()
    const reopened = new PullRequestWatch(f.s.db, f.s)
    cleanups.push(() => reopened.dispose())
    source.mockClear()
    await reopened.tick()
    expect(source).not.toHaveBeenCalled()
    expect(await reopened.manage({ taskId: f.taskId, action: 'status', url })).toMatchObject({
      watches: [{ status: 'stopped' }],
    })
    await reopened.command({ taskId: f.taskId, action: 'watch', url })
    expect(await reopened.manage({ taskId: f.taskId, action: 'status', url })).toMatchObject({
      watches: [{ status: 'watching' }],
    })
  },
)

it('keeps a stopped PR stopped after a different PR replaces it in the same repository', async () => {
  const f = await careFixture()
  const secondUrl = url.replace('/7', '/8')
  await f.watch()
  await f.watcher.manage({ taskId: f.taskId, action: 'stop', url })
  const second = { ...f.current.pull, number: 8, url: secondUrl }
  f.setDetail({ ...f.current, pull: second })
  await f.watcher.command({ taskId: f.taskId, action: 'watch', url: secondUrl })
  await f.watcher.dispose()
  const reopened = new PullRequestWatch(f.s.db, f.s)
  cleanups.push(() => reopened.dispose())
  expect(await reopened.manage({ taskId: f.taskId, action: 'status', url })).toMatchObject({
    watches: [{ status: 'stopped' }],
  })
  f.s.store.updateTask(f.taskId, (task) => ({
    ...task,
    status: 'review',
    queuePaused: false,
    pullStatus: {
      number: 7,
      url,
      state: 'open',
      draft: false,
      checkedAt: new Date().toISOString(),
    },
  }))
  f.setDetail({ ...f.current, pull: { ...second, state: 'merged' } })
  await reopened.tick()
  f.setDetail(f.current)
  const source = vi.mocked(f.s.pulls.watchSource).mockClear()
  await reopened.tick()
  expect(source).not.toHaveBeenCalled()
  await reopened.command({ taskId: f.taskId, action: 'watch', url })
  expect(await reopened.manage({ taskId: f.taskId, action: 'status', url })).toMatchObject({
    watches: [{ status: 'watching' }],
  })
  expect(await reopened.manage({ taskId: f.taskId, action: 'status', url: secondUrl })).toEqual({
    watches: [],
  })
})

it('only enrolls an editable linked checkout after this thread records changes on its PR branch', async () => {
  const f = await careFixture()
  const repositoryUrl = 'https://github.com/team/linked'
  const linkedUrl = `${repositoryUrl}/pull/7`
  const path = join(f.f.directory, 'linked')
  const now = new Date().toISOString()
  f.s.store.update((workspace) => ({
    ...workspace,
    repositories: [
      ...workspace.repositories,
      { id: 'linked', name: 'Linked', path, branch: 'fix', gitIdentity: 'github.com/team/linked' },
    ],
  }))
  f.s.store.updateTask(f.taskId, (task) => ({
    ...task,
    status: 'review',
    queuePaused: false,
    linkedCheckouts: [
      { id: 'edit-link', repositoryId: 'linked', access: 'edit', execution: 'main' },
    ],
    linkedPullRequests: [{ title: 'Fix', number: 7, url: linkedUrl, repositoryUrl }],
  }))
  f.setDetail({
    ...f.current,
    pull: {
      ...f.current.pull,
      url: linkedUrl,
      repositoryUrl,
      headCloneUrl: `${repositoryUrl}.git`,
    },
  })
  await f.watcher.tick()
  expect(f.act).not.toHaveBeenCalled()
  expect((await f.watcher.command({ taskId: f.taskId, action: 'status' })).watches).toHaveLength(0)
  f.s.store.updateTaskHistory(f.taskId, (task) => ({
    ...task,
    turns: [
      {
        id: 'linked-edit-turn',
        assistantId: 'assistant',
        startedAt: now,
        status: 'completed',
        agentId: 'agent',
        provider: 'codex',
        model: 'fixture',
        checkpoint: {
          before: '',
          files: [],
          omitted: [],
          linked: [
            {
              checkoutId: 'edit-link',
              repositoryId: 'linked',
              directory: path,
              branch: 'fix',
              before: 'before',
              after: 'after',
              files: [{ path: 'file.txt', before: 'before', after: 'after', viewed: false }],
              omitted: [],
            },
          ],
        },
      },
    ],
  }))
  await f.watcher.tick()
  expect(f.act).toHaveBeenCalledExactlyOnceWith(
    path,
    expect.objectContaining({ action: 'update-branch', headSha: f.current.pull.headSha }),
  )
  expect(f.queued()[0]?.text).toContain('Use linked checkout edit-link.')
  await f.watcher.tick()
  expect(f.queued()).toHaveLength(1)
  f.s.store.updateTask(f.taskId, (task) => ({
    ...task,
    linkedCheckouts: task.linkedCheckouts?.map((link) => ({ ...link, access: 'read-only' })),
  }))
  await f.watcher.tick()
  expect(f.act).toHaveBeenCalledTimes(1)
  expect(
    (await f.watcher.command({ taskId: f.taskId, action: 'status', url: linkedUrl })).watches[0]
      ?.status,
  ).toBe('stopped')
})

it.each([false, true])(
  'uses an exact push receipt to start care on an unlinked PR (existing feedback watch: %s)',
  async (existing) => {
    const f = await careFixture()
    const repositoryUrl = 'https://github.com/team/external'
    const externalUrl = `${repositoryUrl}/pull/7`
    const source = {
      url: externalUrl,
      repository: 'github.com/team/external',
      accountRepositoryId: 'repo',
      readerIdentity: 'reader',
      destination: 'destination',
    }
    vi.spyOn(f.s.pulls, 'watchSource').mockResolvedValue({
      repositoryId: 'external:external',
      source,
    })
    type Reader = ReturnType<typeof f.s.pulls.watchReader>
    const act = vi.fn<Reader['act']>().mockResolvedValue({
      number: 7,
      url: externalUrl,
      status: 'updated',
    })
    vi.spyOn(f.s.pulls, 'watchReader').mockReturnValue({
      identity: vi.fn<Reader['identity']>(),
      feedback: vi.fn<Reader['feedback']>(),
      context: vi.fn<Reader['context']>(),
      act,
    })
    const pull = {
      ...f.current.pull,
      url: externalUrl,
      repositoryUrl,
      headCloneUrl: `${repositoryUrl}.git`,
      headSha: 'c'.repeat(40),
    }
    f.setDetail({ ...f.current, pull })
    const now = new Date().toISOString()
    const cwd = join(f.f.directory, 'external')
    f.s.store.updateTask(f.taskId, (task) => ({
      ...task,
      status: 'review',
      queuePaused: false,
      linkedPullRequests: [{ title: 'Fix', number: 7, url: externalUrl, repositoryUrl }],
    }))
    if (existing) await f.watcher.command({ taskId: f.taskId, action: 'watch', url: externalUrl })
    f.s.store.saveExternalGitReceipts(f.taskId, [
      {
        repositoryIdentity: 'github.com/team/external',
        branch: 'fix',
        sha: 'a'.repeat(40),
        cwd,
        turnId: 'push-turn',
        recordedAt: now,
      },
    ])
    await f.watcher.tick()
    expect(act).not.toHaveBeenCalled()
    expect(f.queued()).toHaveLength(0)
    f.setDetail({ ...f.current, pull: { ...pull, headSha: 'a'.repeat(40) } })
    await f.watcher.tick()
    expect(act).toHaveBeenCalledTimes(1)
    expect(f.s.pulls.watchSource).toHaveBeenLastCalledWith(
      ...(existing ? [externalUrl, 'repo', undefined] : [externalUrl, undefined, undefined, cwd]),
    )
    expect(f.queued()[0]?.text).toContain('repository github.com/team/external, branch fix')
    expect(f.queued()[0]?.text).toContain(cwd)
    f.setDetail({ ...f.current, pull })
    await f.watcher.tick()
    expect(act).toHaveBeenCalledTimes(2)
    await f.watcher.command({ taskId: f.taskId, action: 'stop', url: externalUrl })
    await f.watcher.tick()
    expect(act).toHaveBeenCalledTimes(2)
    expect(
      (await f.watcher.command({ taskId: f.taskId, action: 'status', url: externalUrl })).watches[0]
        ?.status,
    ).toBe('stopped')
  },
)

it('discards an automatic unlinked PR registration when the user unlinks it during the read', async () => {
  const f = await careFixture()
  const repositoryUrl = 'https://github.com/team/external'
  const externalUrl = `${repositoryUrl}/pull/7`
  const cwd = join(f.f.directory, 'external')
  const source = vi.mocked(f.s.pulls.watchSource).mockResolvedValue({
    repositoryId: 'external:external',
    source: {
      url: externalUrl,
      repository: 'github.com/team/external',
      checkoutDirectory: cwd,
      readerIdentity: 'reader',
      destination: 'destination',
    },
  })
  const act = vi.fn()
  vi.spyOn(f.s.pulls, 'watchReader').mockReturnValue({
    identity: vi.fn(),
    feedback: vi.fn(),
    context: vi.fn(),
    act,
  })
  const pull = {
    ...f.current.pull,
    url: externalUrl,
    repositoryUrl,
    headCloneUrl: `${repositoryUrl}.git`,
    headSha: 'a'.repeat(40),
  }
  const externalDetail = { ...f.current, pull }
  f.setDetail(externalDetail)
  f.s.store.updateTask(f.taskId, (task) => ({
    ...task,
    status: 'review',
    queuePaused: false,
    linkedPullRequests: [{ title: 'Fix', number: 7, url: externalUrl, repositoryUrl }],
  }))
  f.s.store.saveExternalGitReceipts(f.taskId, [
    {
      repositoryIdentity: 'github.com/team/external',
      branch: 'fix',
      sha: pull.headSha,
      cwd,
      turnId: 'push-turn',
      recordedAt: new Date().toISOString(),
    },
  ])
  const deferred = () => {
    let resolve!: () => void
    const promise = new Promise<void>((r) => {
      resolve = r
    })
    return { promise, resolve }
  }
  const started = deferred()
  const proceed = deferred()
  f.read.mockImplementationOnce(async () => {
    started.resolve()
    await proceed.promise
    return externalDetail
  })
  const tick = f.watcher.tick()
  await started.promise
  f.s.store.updateTask(f.taskId, (task) => ({
    ...task,
    linkedPullRequests: [],
    ignoredPullRequestUrls: [externalUrl],
  }))
  proceed.resolve()
  await tick
  await f.watcher.dispose()
  const reopened = new PullRequestWatch(f.s.db, f.s)
  cleanups.push(() => reopened.dispose())
  source.mockClear()
  await reopened.tick()
  expect(await reopened.manage({ taskId: f.taskId, action: 'status', url: externalUrl })).toEqual({
    watches: [],
  })
  expect(source).not.toHaveBeenCalled()
  expect(act).not.toHaveBeenCalled()
  expect(f.queued()).toHaveLength(0)
})

it('preserves paused queues and active turns, and reports an unavailable branch action', async () => {
  const f = await careFixture()
  await f.watch()
  await f.watcher.tick()
  expect(f.act).not.toHaveBeenCalled()
  expect(f.s.store.task(f.taskId).queuePaused).toBe(true)
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, queuePaused: false, status: 'running' }))
  await f.watcher.tick()
  expect(f.act).not.toHaveBeenCalled()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review' }))
  f.setDetail({ ...f.current, capabilities: undefined })
  await f.watcher.tick()
  expect(f.queued().at(-1)?.text).toContain('Update branch action is unavailable')
  expect(f.act).not.toHaveBeenCalled()
})

it('keeps uncertain branch updates from replaying and retains errors for the agent', async () => {
  const f = await careFixture()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review', queuePaused: false }))
  f.act.mockRejectedValue(new Error('Connection lost after request'))
  await f.watch()
  await f.watcher.tick()
  expect(f.queued()[0]?.text).toContain('Connection lost after request')
  await f.watcher.tick()
  expect(f.act).toHaveBeenCalledTimes(1)
  expect(f.queued()).toHaveLength(1)
})

it('reports readiness once, reports target changes, and stops feedback-only loops', async () => {
  const f = await careFixture()
  f.setDetail({
    ...f.current,
    pull: { ...f.current.pull, behindBy: 0 },
    checks: [{ name: 'test', status: 'success' }],
  })
  await f.watch()
  await f.watcher.tick()
  expect(f.queued()[0]?.text).toContain('Required checks passed')
  await f.watcher.tick()
  expect(f.queued()).toHaveLength(1)
  for (let index = 0; index < 12; index++) {
    f.setDetail({
      ...f.current,
      pull: { ...f.current.pull, behindBy: 0 },
      checks: [{ name: 'test', status: 'success' }],
      comments: [comment('bot', { body: `new feedback ${index}` })],
    })
    await f.watcher.tick()
  }
  expect(f.queued()).toHaveLength(11)
  expect(f.queued().at(-1)?.text).toContain('paused after 10')
  expect(f.queued().at(-1)?.text).toContain('call pull_request_watch with action "watch"')
  expect(
    (await f.watcher.command({ taskId: f.taskId, action: 'status' })).watches[0]?.carePaused,
  ).toBe(true)
  expect(f.s.store.task(f.taskId).queuePaused).toBe(true)
  // An explicit restart for the same PR clears the pause.
  expect((await f.watch()).watches[0]).toMatchObject({ status: 'watching', carePaused: undefined })
})

it('counts a known failed check once after the first babysitting poll re-reports it', async () => {
  const f = await careFixture()
  f.setDetail({
    ...f.current,
    pull: { ...f.current.pull, behindBy: 0 },
    checks: [{ id: 'check-lint', name: 'lint', status: 'failure' }],
  })
  await f.watch()
  expect(f.watcher.counts(f.taskId).failures).toBe(1)
  await f.watcher.tick()
  expect(f.queued()[0]?.text).toContain('Failed check: lint')
  expect(f.watcher.counts(f.taskId).failures).toBe(1)
  await f.watcher.tick()
  expect(f.queued()).toHaveLength(1)
  expect(f.watcher.counts(f.taskId).failures).toBe(1)
})

it('keeps an unrelated PR as a feedback watch without automatic checkout work', async () => {
  const f = await careFixture()
  f.s.store.updateTask(f.taskId, (task) => ({
    ...task,
    status: 'review',
    queuePaused: false,
    checkoutBranch: 'another-feature',
  }))
  await f.watch()
  await f.watcher.tick()
  expect(f.act).not.toHaveBeenCalled()
  expect(f.queued()).toHaveLength(0)
  f.setDetail({ ...f.current, comments: [comment('old'), comment('new')] })
  await f.watcher.tick()
  expect(f.queued()).toHaveLength(1)
  expect(f.queued()[0]?.text).toContain('Feedback new')
  expect(f.queued()[0]?.text).not.toContain('Start PR babysitting')
})

it('does not report readiness for unknown checks or unknown branch freshness', async () => {
  const f = await careFixture()
  await f.watch()
  f.setDetail({
    ...f.current,
    pull: { ...f.current.pull, behindBy: 0 },
    checks: [{ name: 'test', status: 'unknown' }],
  })
  await f.watcher.tick()
  expect(f.queued()[0]?.text).not.toContain('Required checks passed')
  f.setDetail({
    ...f.current,
    pull: { ...f.current.pull, behindBy: undefined },
    checks: [{ name: 'test', status: 'success' }],
  })
  await f.watcher.tick()
  expect(f.queued().some((item) => item.text.includes('Required checks passed'))).toBe(false)
  expect(f.act).not.toHaveBeenCalled()
})

it('reports readiness only with known review state, no requested changes and resolved threads', async () => {
  const f = await careFixture()
  const thread = (resolved?: boolean) =>
    comment('inline-1', {
      kind: 'inline',
      path: 'app.ts',
      line: 1,
      threadId: 'THREAD_1',
      ...(resolved === undefined ? {} : { resolved }),
    })
  const passing = (pull: Partial<PullDetail['pull']>, comments: PullComment[] = []) =>
    f.setDetail({
      ...f.current,
      pull: { ...f.current.pull, behindBy: 0, ...pull },
      checks: [{ name: 'test', status: 'success' }],
      comments,
    })
  const status = async () =>
    (await f.watcher.command({ taskId: f.taskId, action: 'status' })).watches[0]?.careStatus
  const readiness = () => f.queued().filter((item) => item.text.includes('Required checks passed'))
  passing({ reviewDecision: 'REVIEW_REQUIRED' })
  await f.watch()
  await f.watcher.tick()
  expect(readiness()).toHaveLength(0)
  for (const pull of [
    { reviewDecision: 'CHANGES_REQUESTED' },
    { reviewDecision: 'APPROVED', requiredChecks: undefined },
    { reviewDecision: 'APPROVED', requiredChecks: ['missing'] },
    { reviewDecision: 'APPROVED', mergeStateStatus: 'BLOCKED' },
  ]) {
    passing(pull)
    await f.watcher.tick()
    expect(readiness()).toHaveLength(0)
  }
  passing({ reviewDecision: 'APPROVED' }, [thread(false)])
  await f.watcher.tick()
  expect(readiness()).toHaveLength(0)
  // Thread state that the forge did not report is not a resolved thread.
  passing({ reviewDecision: 'APPROVED' }, [thread()])
  await f.watcher.tick()
  expect(readiness()).toHaveLength(0)
  passing({ reviewDecision: undefined })
  await f.watcher.tick()
  expect(readiness()).toHaveLength(0)
  expect(await status()).toBe('Babysitting PR · review state unavailable')
  passing({ reviewDecision: 'APPROVED' }, [thread(true)])
  await f.watcher.tick()
  expect(readiness()).toHaveLength(1)
  expect(await status()).toBe('Babysitting PR · ready for review or merge approval')
  expect(f.act).not.toHaveBeenCalled()
})

it.each(['another/unrelated', 'fork/project'])(
  'keeps same-name branches in %s as feedback-only watches',
  async (repository) => {
    const f = await careFixture()
    f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review', queuePaused: false }))
    const externalUrl = `https://github.com/${repository}/pull/7`
    f.setDetail({
      ...f.current,
      pull: {
        ...f.current.pull,
        url: externalUrl,
        repositoryUrl: `https://github.com/${repository}`,
      },
    })
    await f.watcher.command({ taskId: f.taskId, action: 'watch', url: externalUrl })
    await f.watcher.tick()
    expect(f.act).not.toHaveBeenCalled()
    expect(f.queued()).toHaveLength(0)
  },
)

it('does not update a fork head in the target repository with the same branch name', async () => {
  const f = await careFixture()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review', queuePaused: false }))
  f.setDetail({
    ...f.current,
    pull: { ...f.current.pull, headCloneUrl: 'https://github.com/fork/project.git' },
  })
  await f.watch()
  await f.watcher.tick()
  expect(f.act).not.toHaveBeenCalled()
  expect(f.queued()).toHaveLength(0)
})

it('keeps an accepted branch update without queuing fix work after opt-out', async () => {
  const f = await careFixture()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review', queuePaused: false }))
  let release!: () => void
  f.act.mockImplementation(async () => {
    await new Promise<void>((resolve) => (release = resolve))
    return { number: 7, url, status: 'updated' }
  })
  await f.watch()
  const tick = f.watcher.tick()
  await vi.waitFor(() => expect(f.act).toHaveBeenCalledTimes(1))
  f.s.preferences.save({ enablePullRequestBabysitting: false })
  release()
  await tick
  expect(f.queued()).toHaveLength(0)
  expect(f.send).not.toHaveBeenCalled()
  expect(
    (await f.watcher.command({ taskId: f.taskId, action: 'status' })).watches[0]?.careStatus,
  ).toContain('waiting for the updated branch')
  f.s.preferences.save({ enablePullRequestBabysitting: true })
  f.setDetail({
    ...f.current,
    pull: { ...f.current.pull, headSha: 'c'.repeat(40), behindBy: 0 },
  })
  await f.watcher.tick()
  expect(f.act).toHaveBeenCalledTimes(1)
  expect(f.queued()[0]?.text).toContain('Synchronize the local checkout')
})

it('rechecks Update branch capability at the same revision without replaying issued writes', async () => {
  const f = await careFixture()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review', queuePaused: false }))
  await f.watch()
  f.setDetail({ ...f.current, capabilities: undefined })
  await f.watcher.tick()
  const notices = f.queued().length
  await f.watcher.tick()
  expect(f.queued()).toHaveLength(notices)
  f.setDetail(f.current)
  await f.watcher.tick()
  await f.watcher.tick()
  expect(f.act).toHaveBeenCalledTimes(1)
})

it('delivers an Update branch result after queue admission recovers without replaying the mutation', async () => {
  const f = await careFixture()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review', queuePaused: false }))
  await f.watch()
  vi.spyOn(f.s.tasks.queue, 'add').mockImplementationOnce(() => {
    throw new Error('Admission unavailable')
  })
  await f.watcher.tick()
  expect(f.queued()).toHaveLength(0)
  f.setDetail({
    ...f.current,
    pull: { ...f.current.pull, headSha: 'c'.repeat(40), behindBy: 0 },
  })
  await f.watcher.tick()
  expect(f.act).toHaveBeenCalledTimes(1)
  expect(f.queued()[0]?.text).toContain('Synchronize the local checkout')
})

/** Babysitting already runs on a current branch, so later wakes come from the polled changes. */
async function runningCareFixture() {
  const f = await careFixture()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review', queuePaused: false }))
  const poll = async (pull: Partial<PullDetail['pull']>, watcher = f.watcher) => {
    f.setDetail({ ...f.current, pull: { ...f.current.pull, ...pull } })
    await watcher.tick()
  }
  await f.watch()
  await poll({ behindBy: 0 })
  const wakes = () =>
    f
      .queued()
      .map((item) => item.text)
      .filter((text) => !text.includes('Start PR babysitting'))
  return { ...f, poll, wakes }
}
const updatedBranch = { headSha: 'c'.repeat(40), baseSha: 'd'.repeat(40), behindBy: 0 }

it.each([false, true])(
  'wakes once on the new head after GitHub accepts a branch update (runtime restarts meanwhile: %s)',
  async (restarts) => {
    const f = await runningCareFixture()
    await f.poll({ behindBy: 1 })
    await f.poll({ behindBy: 1 })
    expect(f.act).toHaveBeenCalledTimes(1)
    expect(f.wakes()).toEqual([])
    let watcher = f.watcher
    if (restarts) {
      await watcher.dispose()
      watcher = new PullRequestWatch(f.s.db, f.s)
      cleanups.push(() => watcher.dispose())
    }
    await f.poll(updatedBranch, watcher)
    await f.poll(updatedBranch, watcher)
    expect(f.wakes()).toEqual([expect.stringContaining('Synchronize the local checkout')])
    expect(f.act).toHaveBeenCalledTimes(1)
  },
)

it('warns once when an accepted branch update has no new head after 10 minutes', async () => {
  const f = await runningCareFixture()
  vi.useFakeTimers({ toFake: ['Date'] })
  cleanups.push(async () => void vi.useRealTimers())
  await f.poll({ behindBy: 1 })
  vi.setSystemTime(Date.now() + 10 * 60_000 - 1)
  await f.poll({ behindBy: 1 })
  expect(f.wakes()).toEqual([])
  vi.setSystemTime(Date.now() + 1)
  await f.poll({ behindBy: 1 })
  await f.poll({ behindBy: 1 })
  expect(f.wakes()).toEqual([expect.stringContaining('the PR head has not changed')])
  await f.poll(updatedBranch)
  expect(f.wakes()).toHaveLength(2)
  expect(f.wakes()[1]).toContain('PR revision changed')
  expect(f.act).toHaveBeenCalledTimes(1)
})

it('stops waiting without a wake when the branch is current and its head never changes', async () => {
  const f = await runningCareFixture()
  vi.useFakeTimers({ toFake: ['Date'] })
  cleanups.push(async () => void vi.useRealTimers())
  await f.poll({ behindBy: 1 })
  vi.setSystemTime(Date.now() + 10 * 60_000)
  await f.poll({ behindBy: 0 })
  expect(f.wakes()).toEqual([])
  await f.poll({ headSha: 'e'.repeat(40), behindBy: 0 })
  expect(f.wakes()).toEqual([expect.stringContaining('PR revision changed')])
})

it('wakes at once when GitHub rejects a branch update', async () => {
  const f = await runningCareFixture()
  f.act.mockRejectedValue(new Error('merge conflict between base and head'))
  await f.poll({ behindBy: 1 })
  expect(f.wakes()).toEqual([
    expect.stringContaining('Update branch needs attention: merge conflict between base and head'),
  ])
  await f.poll({ behindBy: 1 })
  expect(f.wakes()).toHaveLength(1)
})

it('wakes on a push by someone else when no branch update is pending', async () => {
  const f = await runningCareFixture()
  await f.poll({ headSha: 'e'.repeat(40), behindBy: 0 })
  expect(f.wakes()).toEqual([
    expect.stringContaining(`PR revision changed. Head: ${'e'.repeat(40)}`),
  ])
  expect(f.act).not.toHaveBeenCalled()
})

it('reports late conflicts at the same head and target revision once', async () => {
  const f = await careFixture()
  await f.watch()
  f.setDetail({ ...f.current, pull: { ...f.current.pull, mergeable: null, behindBy: 0 } })
  await f.watcher.tick()
  f.setDetail({ ...f.current, pull: { ...f.current.pull, mergeable: false, behindBy: 0 } })
  await f.watcher.tick()
  await f.watcher.tick()
  expect(
    f.queued().filter((item) => item.text.includes('This PR has merge conflicts')),
  ).toHaveLength(1)
})

it.each([false, true])(
  'does not enroll Bots or promote their existing feedback watch into babysitting (existing=%s)',
  async (existing) => {
    const f = await careFixture()
    if (existing) await f.watch()
    const now = new Date().toISOString()
    f.s.store.updateTask(f.taskId, (task) => ({
      ...task,
      status: 'review',
      queuePaused: false,
      bot: {
        role: 'Watcher',
        responsibilities: 'Watch releases',
        state: 'active',
        revision: randomUUID(),
        createdAt: now,
        updatedAt: now,
      },
      pullStatus: { number: 7, url, state: 'open', draft: false, checkedAt: now },
    }))
    await f.watcher.tick()
    expect(f.act).not.toHaveBeenCalled()
    expect(f.queued()).toHaveLength(0)
    expect((await f.watcher.command({ taskId: f.taskId, action: 'status' })).watches).toHaveLength(
      existing ? 1 : 0,
    )
  },
)

it('backs off a failing PR while healthy watches continue, and explicit refresh retries', async () => {
  const f = await linkedSetup()
  await f.watch()
  await f.linkedWatch()
  f.read.mockClear()
  f.read.mockImplementation(async (path) => {
    if (path === f.f.directory) throw new Error('Temporary forge failure')
    return detail({ pull: { ...detail().pull, url: f.linkedUrl }, comments: [] })
  })
  await f.s.pullRequestWatch.tick()
  const next = (await f.status()).watches.find((w) => w.repositoryId === 'repo')
  expect(next?.nextRetryAt).toBeDefined()
  f.read.mockClear()
  await f.s.pullRequestWatch.tick()
  expect(f.read.mock.calls.map(([path]) => path)).not.toContain(f.f.directory)
  expect(f.read).toHaveBeenCalled()
  f.s.pullRequestWatch.refresh()
  f.read.mockClear()
  await f.s.pullRequestWatch.tick()
  expect(f.read.mock.calls.map(([path]) => path)).toContain(f.f.directory)
})

it('refreshes only the signalled PR, delivers duplicate review events once and returns to polling on opt-out', async () => {
  const f = await linkedSetup()
  await f.watch()
  await f.linkedWatch()
  const subscriptionUrl = 'https://api.github.com/event-subscriptions'
  const body = new TransformStream<Uint8Array, Uint8Array>()
  const writer = body.writable.getWriter()
  let signal: AbortSignal | undefined
  const subscribe = vi.fn<(url: string, authorization: string | null) => void>()
  const fetchOther = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (input === subscriptionUrl && typeof init?.body === 'string') {
      const request = JSON.parse(init.body)
      subscribe(request.resource_url, new Headers(init.headers).get('authorization'))
      if (request.resource_url === f.linkedUrl) return new Response(null, { status: 403 })
      return Response.json({ events_url: subscriptionUrl + '/one/events' })
    }
    if (input === subscriptionUrl + '/one/events') {
      signal = init?.signal ?? undefined
      return new Response(body.readable, { headers: { 'Content-Type': 'text/event-stream' } })
    }
    return fetchOther(input, init)
  })
  vi.spyOn(f.s.pulls, 'sourceContext').mockImplementation(async (cwd) => ({
    provider: 'github',
    repository: cwd === f.f.directory ? 'team/project' : 'team/linked',
    host: 'github.com',
    destination: cwd,
    readerIdentity: 'reader',
    validate: () => {},
    github: { host: 'github.com', token: 'test-credential' },
  }))
  await f.s.pullRequestWatch.tick()
  expect(subscribe).not.toHaveBeenCalled()
  f.read.mockClear()
  f.s.preferences.save({ enableGithubEventStreams: true })
  await vi.waitFor(() => expect(f.read).toHaveBeenCalledTimes(3))
  expect(subscribe.mock.calls).toEqual([
    [url, 'Bearer test-credential'],
    [f.linkedUrl, 'Bearer test-credential'],
  ])
  f.read.mockClear()
  f.read.mockResolvedValue(
    detail({ comments: [comment('old'), comment('review', { kind: 'review' })] }),
  )
  const event = 'event: com.github.pull_request.review.submitted.v1\ndata: {}\n\n'
  await writer.write(new TextEncoder().encode(event + event))
  await vi.waitFor(() => expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1))
  expect(f.s.store.task(f.taskId).queue).toHaveLength(0)
  expect(f.read.mock.calls.map(([cwd]) => cwd)).toEqual([f.f.directory])
  f.s.preferences.save({ enableGithubEventStreams: false })
  expect(signal?.aborted).toBe(true)
  await writer.close()
  f.read.mockClear()
  await f.s.pullRequestWatch.tick()
  expect(f.read).toHaveBeenCalledTimes(2)
  expect(subscribe).toHaveBeenCalledTimes(2)
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
})

it('spawns a subagent for PR feedback and calls home to the parent thread after finishing', async () => {
  const f = await setup()
  const run = vi.fn<AgentAdapter['run']>(async (input) => {
    input.onText(
      input.prompt.includes('Dovo child result')
        ? 'Parent received PR summary'
        : 'Addressed PR feedback',
    )
  })
  vi.spyOn(f.s.agents, 'get').mockResolvedValue({ probe: vi.fn<AgentAdapter['probe']>(), run })
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, status: 'review', queuePaused: false }))
  await f.watch()
  f.read.mockResolvedValue(detail({ comments: [comment('old'), comment('new')] }))
  await f.s.pullRequestWatch.tick()
  const [child] = watchChildren(f.s.store, f.taskId)
  expect(child).toBeDefined()
  expect(child?.delegation).toMatchObject({ parentTaskId: f.taskId })
  expect(child?.title).toBe('PR #7 · Fix')
  await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2))
  await vi.waitFor(() => expect(f.s.store.task(f.taskId).status).toBe('review'))
  expect(f.s.store.task(child!.id).status).toBe('review')
  expect(f.s.store.task(child!.id).delegation?.completion).toBe('read')
  expect(
    f.s.store
      .task(child!.id)
      .messages.some(
        (message) =>
          message.text.includes('Dovo PR feedback') &&
          message.text.includes('reported back to the main thread automatically'),
      ),
  ).toBe(true)
  expect(
    run.mock.calls.some(
      ([input]) =>
        input.prompt.includes('Dovo child result') &&
        input.prompt.includes('Addressed PR feedback'),
    ),
  ).toBe(true)
  expect(
    f.s.store
      .task(f.taskId)
      .messages.some(
        (message) =>
          message.role === 'assistant' && message.text.includes('Parent received PR summary'),
      ),
  ).toBe(true)
})

async function familyFixture() {
  const f = await careFixture()
  f.setDetail({ ...f.current, pull: { ...f.current.pull, behindBy: 0 } })
  const createChild = (isolatedWorktree = false) =>
    f.s.tasks.create({
      title: 'Child',
      agentId: 'agent',
      repositoryId: 'repo',
      objective: '',
      delegation: {
        parentTaskId: f.taskId,
        parentRunId: 'previous-run',
        key: 'child',
        completion: 'read',
        ...(isolatedWorktree ? { isolatedWorktree } : {}),
      },
    }).id
  const finishTurnOnPullBranch = (taskId: string) =>
    f.s.store.updateTask(taskId, (task) => ({
      ...task,
      status: 'review',
      queuePaused: false,
      queue: [],
      checkoutBranch: 'fix',
      pullStatus: {
        number: 7,
        url,
        state: 'open',
        draft: false,
        checkedAt: new Date().toISOString(),
      },
    }))
  const receiveComment = async (id: string) => {
    f.setDetail({
      ...f.current,
      pull: { ...f.current.pull, behindBy: 0 },
      comments: [comment(id)],
    })
    await f.watcher.tick()
  }
  const wokenThreads = (text: string) =>
    f.s.store
      .get()
      .tasks.flatMap((task) =>
        (task.queue ?? []).filter((message) => message.text.includes(text)).map(() => task.id),
      )
  return { ...f, createChild, finishTurnOnPullBranch, receiveComment, wokenThreads }
}

it('wakes one thread once per PR event after a wake child worked in the parent checkout', async () => {
  const f = await familyFixture()
  f.finishTurnOnPullBranch(f.taskId)
  await f.watcher.tick()
  const [wakeChild] = watchChildren(f.s.store, f.taskId)
  f.finishTurnOnPullBranch(wakeChild!.id)
  await f.watcher.tick()
  await f.receiveComment('new')
  expect(f.wokenThreads('Feedback new')).toHaveLength(1)
})

it('babysits the PR of a child in its own worktree while the parent only watches its feedback', async () => {
  const f = await familyFixture()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, checkoutBranch: 'another-feature' }))
  await f.watch()
  const child = f.createChild(true)
  f.finishTurnOnPullBranch(child)
  await f.watcher.tick()
  expect(f.wokenThreads('Start PR babysitting')).toEqual([child])
})

it('babysits the PR of a shared-checkout child whose parent has no watch', async () => {
  const f = await familyFixture()
  const child = f.createChild()
  f.finishTurnOnPullBranch(child)
  await f.watcher.tick()
  expect(f.wokenThreads('Start PR babysitting')).toEqual([child])
})

it.each(['stopped', 'paused'])(
  'keeps a %s parent watch quiet when a shared-checkout child works on the PR',
  async (parentWatch) => {
    const f = await familyFixture()
    f.finishTurnOnPullBranch(f.taskId)
    await f.watcher.tick()
    if (parentWatch === 'stopped')
      await f.watcher.command({ taskId: f.taskId, action: 'stop', url })
    else for (let index = 0; index < 10; index++) await f.receiveComment(`loop-${index}`)
    const { watches } = await f.watcher.command({ taskId: f.taskId, action: 'status' })
    expect(watches).toMatchObject([
      parentWatch === 'stopped' ? { status: 'stopped' } : { carePaused: true },
    ])
    f.finishTurnOnPullBranch(f.createChild())
    await f.watcher.tick()
    await f.receiveComment('new')
    expect(f.wokenThreads('Feedback new')).toEqual([])
  },
)

it('reports active watches only while a PR is watched and watching is enabled', async () => {
  const f = await setup()
  const active = () => f.s.pullRequestWatch.hasActiveWatches()
  expect(active()).toBe(false)
  await f.watch()
  expect(active()).toBe(true)
  f.s.preferences.save({ enablePullRequestWatching: false })
  expect(active()).toBe(false)
  f.s.preferences.save({ enablePullRequestWatching: true })
  await f.s.pullRequestWatch.command({ taskId: f.taskId, action: 'stop' })
  expect(active()).toBe(false)
})

const openPull = () => ({
  status: 'review' as const,
  queuePaused: false,
  pullStatus: {
    number: 7,
    url,
    state: 'open' as const,
    draft: false,
    checkedAt: new Date().toISOString(),
  },
})

it('keeps babysitting stopped after the thread is settled and reopened', async () => {
  const f = await careFixture()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, ...openPull() }))
  await f.watcher.tick()
  await f.watcher.command({ taskId: f.taskId, action: 'stop' })
  const settle = (archived: boolean) => {
    f.s.store.updateTask(f.taskId, (task) => ({ ...task, archived }))
    f.watcher.reconcile(f.s.store.get().tasks)
  }
  settle(true)
  settle(false)
  await f.watcher.tick()
  const { watches } = await f.watcher.command({ taskId: f.taskId, action: 'status' })
  expect(watches.map((watch) => watch.status)).toEqual(['stopped'])
  // Watching again by hand still works.
  await f.watch()
  expect(f.watcher.hasActiveWatches()).toBe(true)
})

it('backs off failed babysitting starts and logs an error once until it changes', async () => {
  const f = await careFixture()
  f.s.store.updateTask(f.taskId, (task) => ({ ...task, ...openPull() }))
  let time = Date.parse('2026-12-01T10:00:00Z')
  vi.spyOn(Date, 'now').mockImplementation(() => time)
  const log = vi.spyOn(f.s.activity, 'add')
  const logged = () =>
    log.mock.calls.map((call) => call[2]).filter((text) => text.startsWith('Could not start'))
  const source = vi.mocked(f.s.pulls.watchSource).mockRejectedValue(new Error('Signed out'))
  source.mockClear()
  await f.watcher.tick()
  time += 30_000
  await f.watcher.tick()
  expect(source).toHaveBeenCalledTimes(1)
  time += 31_000
  await f.watcher.tick()
  expect(source).toHaveBeenCalledTimes(2)
  expect(logged()).toEqual(['Could not start PR babysitting: Signed out'])
  source.mockRejectedValue(new Error('Rate limited'))
  time += 2 * 60_000
  await f.watcher.tick()
  expect(logged()).toHaveLength(2)
  source.mockResolvedValue({ repositoryId: 'repo' })
  time += 30 * 60_000
  await f.watcher.tick()
  expect(f.watcher.hasActiveWatches()).toBe(true)
})

it('keeps waiting optional apps separate from a complete required set', async () => {
  const f = await careFixture()
  f.setDetail({
    ...f.current,
    pull: {
      ...f.current.pull,
      behindBy: 0,
      reviewDecision: 'APPROVED',
      mergeStateStatus: 'UNSTABLE',
    },
    checks: [
      { name: 'test', status: 'success' },
      { name: 'Optional app', status: 'pending' },
    ],
  })
  await f.watch()
  await f.watcher.tick()
  expect(f.queued()[0]?.text).toContain('Optional checks on hold: Optional app')
  expect(f.act).not.toHaveBeenCalled()
})

it('wakes once when the pending workflow disappears', async () => {
  const f = await setup()
  await f.watch()
  f.read.mockResolvedValue(detail({ checks: [{ id: '1', name: 'required', status: 'pending' }] }))
  await f.s.pullRequestWatch.tick()
  f.read.mockResolvedValue(detail())
  await f.s.pullRequestWatch.tick()
  await f.s.pullRequestWatch.tick()
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
})
it('delivers an existing conflict once and ignores timestamp-only bot edits', async () => {
  const f = await setup()
  const initial = detail()
  const bot = comment('bot', { author: 'summary[bot]', body: 'Build ready' })
  f.read.mockResolvedValue({
    ...initial,
    pull: { ...initial.pull, mergeable: false },
    comments: [bot],
  })
  await f.watch()
  await f.s.pullRequestWatch.tick()
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
  f.read.mockResolvedValue({
    ...initial,
    pull: { ...initial.pull, mergeable: false },
    comments: [{ ...bot, body: 'Build ready  \n', date: '2026-10-08T12:00:00Z' }],
  })
  await f.s.pullRequestWatch.tick()
  expect(watchQueue(f.s.store, f.taskId)).toHaveLength(1)
})

it('dispatches feedback for another thread while an unrelated read is suspended', async () => {
  const f = await setup()
  await f.watch()
  const other = f.s.tasks.create({
    title: 'Second',
    agentId: 'agent',
    repositoryId: 'repo',
    objective: '',
  })
  f.s.store.updateTask(other.id, (t) => ({ ...t, queuePaused: true, queue: [] }))
  const second = detail()
  second.pull = { ...second.pull, number: 8, url: url.slice(0, -1) + '8' }
  f.read.mockResolvedValue(second)
  await f.s.pullRequestWatch.command({ taskId: other.id, action: 'watch', url: second.pull.url })
  let release!: (result: PullDetail) => void
  const held = new Promise<PullDetail>((resolve) => {
    release = resolve
  })
  f.read.mockImplementation(async (_, number) =>
    number === 7 ? held : { ...second, comments: [comment('new')] },
  )
  const tick = f.s.pullRequestWatch.tick()
  try {
    await vi.waitFor(() => expect(watchQueue(f.s.store, other.id)).toHaveLength(1))
  } finally {
    release(detail())
    await tick
  }
})

it('wakes once when a reviewer comments on a Bitbucket Data Center PR', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  cleanups.push(async () => {
    vi.useRealTimers()
  })
  const f = await setup()
  vi.mocked(f.s.pulls.watchSource).mockRestore()
  f.read.mockRestore()
  const baseUrl = 'https://git.example/bitbucket'
  const connection = f.s.forges.save({
    name: 'Test',
    provider: 'bitbucket',
    deployment: 'datacenter',
    baseUrl,
    credential: 'token',
    token: 'test-fixture',
  })
  f.s.store.update((s) => ({
    ...s,
    repositories: s.repositories.map((repo) =>
      repo.id === 'repo'
        ? {
            ...repo,
            forge: {
              connectionId: connection.id,
              revision: connection.revision,
              repository: 'ABC/repo',
            },
          }
        : repo,
    ),
  }))
  const repository = { id: 1, slug: 'repo', name: 'repo', project: { key: 'ABC' } }
  const ref = { repository, latestCommit: 'a'.repeat(40), displayId: 'main', id: 'refs/heads/main' }
  const pr = {
    id: 4,
    title: 'Review',
    author: { user: { name: 'author' } },
    state: 'OPEN',
    updatedDate: 1,
    fromRef: ref,
    toRef: ref,
  }
  const path = '/projects/ABC/repos/repo/pull-requests/4'
  const activity = {
    comment: { id: 42, author: { name: 'reviewer' }, text: 'Can we test this?', createdDate: 2 },
  }
  let values: (typeof activity)[] = []
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const href = input instanceof Request ? input.url : input.toString()
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-fixture')
    const api = baseUrl + '/rest/api/1.0'
    if (href.startsWith(api + '/repos?')) return Response.json({ values: [repository] })
    if (href.startsWith(api + path + '/activities?')) return Response.json({ values })
    if (href === api + path) return Response.json(pr)
    throw new Error('Unexpected request ' + href)
  })
  try {
    expect(await f.watch(baseUrl + path + '/overview')).toMatchObject({
      watches: [{ status: 'watching' }],
    })
    expect(watchQueue(f.s.store, f.taskId)).toHaveLength(0)
    values = [activity]
    vi.setSystemTime(Date.now() + 30000)
    await f.s.pullRequestWatch.tick()
    await f.s.pullRequestWatch.tick()
    const queue = watchQueue(f.s.store, f.taskId)
    expect(queue).toHaveLength(1)
    expect(queue[0]?.text).toContain('Can we test this?')
    const stopped = await f.s.pullRequestWatch.command({
      taskId: f.taskId,
      action: 'stop',
      url: baseUrl + path + '/overview',
    })
    expect(stopped.watches).toMatchObject([{ status: 'stopped' }])
  } finally {
    vi.unstubAllGlobals()
  }
})
