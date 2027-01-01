import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vite-plus/test'
import { setupBotRuntime } from '../../testing/bots.js'
import * as desktop from '../../computer-use/bot-desktop.js'
import { computerPaths } from './computer-settings.js'

it('requires authentication and reports snapshot capabilities, self-test and model status', async () => {
  const f = await setupBotRuntime()
  for (const path of computerPaths)
    expect((await f.request(path, {}, 'POST', undefined, 'bad')).status, path).toBe(401)
  const snapshot = await (await f.request('/api/snapshot', undefined, 'GET')).json()
  for (const feature of [
    'botDesktopLifecycle',
    'orchestratorPreflight',
    'threadBarrierSnapshots',
    'lockedUseSelfTest',
    'panicRelockPauseAllAgents',
    'dictationUnload',
    'dictationM4a',
    'storageCleanup',
    'bitbucketDataCenter',
    'threadProjectMove',
    'compressedThreadArchive',
    'sharedLinksManager',
    'usageWrapped',
    'readAloudVoices',
  ])
    expect(snapshot[feature + 'Supported'], feature).toBe(true)
  expect(snapshot.activeBarriers).toEqual([])
  const post = async (path: string, input = {}) => (await f.request('/api/' + path, input)).json()
  expect(await post('locked-use/self-test')).toMatchObject({
    checks: expect.arrayContaining([expect.objectContaining({ id: 'signature', status: 'pass' })]),
  })
  expect(await post('locked-use/panic-relock')).toMatchObject({ ok: true, cancelledRuns: 0 })
  expect(await post('locked-use/audit', { limit: 1 })).toMatchObject({
    events: [{ action: 'panic-relock' }],
  })
  expect(await post('dictation/unload')).toMatchObject({ loaded: false, unloaded: false })
  expect(await post('dictation/status')).toMatchObject({ loaded: false })
  expect(await post('speech/voices/select', { voiceId: 'nl-NL' })).toMatchObject({ ok: true })
  expect(await post('speech/voices')).toMatchObject({
    selectedVoiceId: 'nl-NL',
    soundClipsSupported: true,
  })
})

it('only stops unrelated active runs when panic relock explicitly requests all agents', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const locked = { ...f.draft(), activeRunId: randomUUID() }
  const other = { ...f.draft(), activeRunId: randomUUID() }
  s.store.update((workspace) => ({ ...workspace, tasks: [locked, other, f.draft()] }))
  vi.spyOn(s.computerUseBroker, 'lockedTurns').mockReturnValue([
    { taskId: locked.id, turnId: 'locked', source: 'test' },
  ])
  const cancel = vi.spyOn(s.tasks, 'cancel').mockImplementation(() => {})
  const path = '/api/locked-use/panic-relock'
  expect((await f.request(path, { pauseAllAgents: 'false' })).status).toBe(400)
  expect(cancel).not.toHaveBeenCalled()
  expect(await (await f.request(path, {})).json()).toMatchObject({
    pausedAllAgents: false,
    cancelledRuns: 1,
  })
  expect(cancel.mock.calls).toEqual([[locked.id, locked.activeRunId]])
  cancel.mockClear()
  expect(await (await f.request(path, { pauseAllAgents: true })).json()).toMatchObject({
    ok: true,
    relocked: true,
    pausedAllAgents: true,
    cancelledRuns: 2,
    revokedAt: expect.any(String),
  })
  expect(cancel.mock.calls).toEqual([
    [locked.id, locked.activeRunId],
    [other.id, other.activeRunId],
  ])
})

it('controls a desktop without a model turn, guards transfers and shows paused features', async () => {
  const f = await setupBotRuntime()
  const { task } = await f.create()
  const botId = task.id
  const s = f.runtime.services
  const update = await f.request('/api/bots/update', {
    id: botId,
    expectedRevision: s.store.taskSummary(botId).bot!.revision,
    desktop: true,
  })
  expect(update.status).toBe(200)
  const close = vi.fn(async () => {})
  const start = vi
    .spyOn(desktop, 'startBotDesktop')
    .mockImplementation(async (_owner, _signal, progress, _apps, before, _packages, resolution) => {
      await before()
      progress('building')
      return {
        id: 'container',
        image: 'test',
        built: false,
        resolution: resolution ?? '1920x1080',
        close,
        exited: new Promise<void>(() => {}),
      }
    })
  vi.spyOn(desktop, 'desktopGauges').mockResolvedValue({
    pidCount: 2,
    diskMb: 42,
    memoryMb: 10,
    imageBuiltAt: null,
  })
  const run = async (action: string) =>
    (
      await f.request('/api/bots/desktop/lifecycle', {
        botId,
        action,
        ...(action === 'start' ? { resolution: '1440x900' } : {}),
      })
    ).json()
  expect(
    await (await f.request('/api/bots/orchestrator/preflight', { botId })).json(),
  ).toMatchObject({
    warnings: expect.arrayContaining([expect.objectContaining({ code: 'desktop' })]),
  })
  expect(await run('start')).toMatchObject({ running: true, resolution: '1440x900', pidCount: 2 })
  expect((await run('extend-idle')).idleRemainingMs).toBeGreaterThan(1100000)
  expect(
    (await f.request('/api/bots/desktop/files', { botId, action: 'delete', name: '../unsafe' }))
      .status,
  ).toBe(400)
  expect((await f.request('/api/bots/desktop/clipboard', { botId, action: 'send' })).status).toBe(
    400,
  )
  expect(await run('restart')).toMatchObject({ running: true })
  expect(await run('refresh-image')).toMatchObject({
    ok: true,
    logs: ['building'],
    status: { running: true },
  })
  expect(await run('stop')).toMatchObject({ running: false })
  expect(start).toHaveBeenCalledTimes(3)
  expect(f.inputs).toEqual([])
})

it('archives redacted chat, revokes just one share, and previews aged tool pruning', async () => {
  const f = await setupBotRuntime()
  const { task } = await f.create()
  const s = f.runtime.services
  const taskId = task.id
  const a = s.guestShares.createShare({ taskId }),
    b = s.guestShares.createShare({ taskId })
  const post = async (path: string, input = {}) => (await f.request('/api/' + path, input)).json()
  expect((await post('share/links/list')).links).toHaveLength(2)
  expect(await post('share/links/revoke', { token: a.token })).toEqual({ ok: true, revoked: true })
  expect((await post('share/links/list')).links.map((l: { id: string }) => l.id)).toEqual([b.id])
  s.telemetryDb
    .prepare('INSERT INTO activity VALUES(?,?,?,?,?,?)')
    .run(
      randomUUID(),
      '2020-01-01T00:00:00.000Z',
      'tool',
      taskId,
      'Tool',
      JSON.stringify({ output: 'x'.repeat(100), deviceToken: 'private-value' }),
    )
  const archive = await post('tasks/archive-export', { taskId })
  expect(archive.encoding).toBe('gzip-base64')
  const inspected = await post('tasks/archive-inspect', { dataBase64: archive.dataBase64 })
  expect(inspected.archive.task.id).toBe(taskId)
  expect(JSON.stringify(inspected)).not.toContain('private-value')
  expect(await post('storage/breakdown')).toMatchObject({ prunableToolPayloadRows: 1 })
  const options = { pruneToolPayloadsOlderThanDays: 1 }
  expect(await post('storage/cleanup', options)).toMatchObject({ prunedRows: 1, dryRun: true })
  expect(await post('storage/cleanup', { ...options, dryRun: false, vacuum: true })).toMatchObject({
    prunedRows: 1,
    dryRun: false,
  })
  expect(await post('storage/cleanup', options)).toMatchObject({ prunedRows: 0 })
  expect(s.store.task(taskId).messages).toEqual(task.messages)
})

it('moves idle threads, keeps the draft, rejects active or dirty moves and relinks a moved directory', async () => {
  const { fixture } = await import('../../testing/fixture')
  const { rename, writeFile } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const f = await setupBotRuntime()
  const repo = await fixture()
  const s = f.runtime.services
  const task = { ...f.draft(), draft: 'keep this' }
  const project = repo.workspace.repositories[0]
  try {
    s.store.update((w) => ({
      ...w,
      repositories: [...w.repositories, project],
      tasks: [...w.tasks, task],
    }))
    const move = (targetRepositoryId: string) =>
      f.request('/api/tasks/move-project', { taskId: task.id, targetRepositoryId })
    const result = await move(project.id)
    expect(await result.json()).toMatchObject({
      ok: true,
      task: { draft: 'keep this', repositoryId: project.id },
    })
    expect(await s.checkouts.reviewDirectory(task.id)).toBe(repo.directory)
    s.store.updateTask(task.id, (t) => ({ ...t, status: 'running' }))
    expect((await move(task.repositoryId)).status).toBe(409)
    s.store.updateTask(task.id, (t) => ({ ...t, status: 'draft' }))
    await writeFile(join(repo.directory, 'hello.txt'), 'dirty')
    expect((await move(task.repositoryId)).status).toBe(409)
    const old = repo.directory + '-old'
    await rename(repo.directory, old)
    try {
      const relink = await f.request('/api/scm/repositories/relink', {
        repositoryId: project.id,
        path: old,
      })
      expect(await relink.json()).toMatchObject({
        ok: true,
        repository: { id: project.id, path: old },
      })
      expect(await s.checkouts.reviewDirectory(task.id)).toBe(old)
    } finally {
      await rename(old, repo.directory)
    }
  } finally {
    await repo.cleanup()
  }
})

it.each([false, true])(
  'retries Docker cleanup after deleting a Bot and preserves keepDesktopData=%s',
  async (keepDesktopData) => {
    const f = await setupBotRuntime()
    const { task } = await f.create()
    const s = f.runtime.services
    await f.request('/api/bots/update', {
      id: task.id,
      expectedRevision: s.store.taskSummary(task.id).bot!.revision,
      desktop: true,
    })
    const remove = vi
      .spyOn(desktop, 'removeBotDesktop')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined)
    const path = '/api/tasks/lifecycle',
      request = { id: task.id, action: 'delete' }
    expect((await f.request(path, { ...request, keepDesktopData })).ok).toBe(false)
    expect((await f.request(path, request)).status).toBe(200)
    expect((await f.request(path, request)).status).toBe(200)
    expect(remove.mock.calls.map((args) => args[1])).toEqual([keepDesktopData, keepDesktopData])
  },
)
it('publishes live barrier summaries in overview snapshots and computes Wrapped without refreshing prices', async () => {
  const f = await setupBotRuntime(),
    s = f.runtime.services
  const targets = [f.draft(), f.draft()]
  s.store.update((w) => ({ ...w, tasks: targets }))
  const barrier = s.threadBarriers.create({
    mode: 'all',
    targets: targets.map((t) => ({ taskId: t.id, desiredStates: ['done'] })),
    action: { kind: 'new-thread', title: 'Review', prompt: 'Review' },
  })
  const read = async () =>
    (await (await f.request('/api/snapshot?scope=overview', undefined, 'GET')).json())
      .activeBarriers
  expect(await read()).toMatchObject([
    { id: barrier.id, targets: targets.map((t) => ({ taskId: t.id, title: t.title })) },
  ])
  s.threadBarriers.cancel(barrier.id)
  expect(await read()).toEqual([])
  const refresh = vi.spyOn(s.store.usagePricing, 'refresh')
  vi.spyOn(s.store.usageTranscripts, 'read').mockResolvedValue({
    records: [],
    notices: [],
    provisional: [],
    transcriptNoticeSources: {},
  })
  const response = await f.request('/api/usage/wrapped', { days: 7 })
  expect(await response.json()).toMatchObject({
    periodDays: 7,
    totalTurns: 0,
    totalCostUsd: 0,
    topProjects: [],
  })
  expect(refresh).not.toHaveBeenCalled()
})

it('fails startup on an occupied loopback port', async () => {
  const { startRuntime } = await import('../../index')
  const { createServer } = await import('node:net')
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('No listener')
    await expect(
      startRuntime({
        databasePath: ':memory:',
        ownerToken: randomUUID(),
        port: address.port,
        host: '127.0.0.1',
      }),
    ).rejects.toThrow('EADDRINUSE')
  } finally {
    server.close()
  }
})

it('rejects workspace edits to the live data directory directly and through an alias', async () => {
  const { fixture } = await import('../../testing/fixture')
  const { startRuntime } = await import('../../index')
  const { readFile, symlink, writeFile } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const repo = await fixture()
  const directory = join(repo.directory, 'data')
  const token = randomUUID()
  const runtime = await startRuntime({
    ownerToken: token,
    port: 0,
    databasePath: join(directory, 'studio.db'),
  })
  try {
    runtime.services.store.update(() => repo.workspace)
    const task = runtime.services.tasks.create({
      title: 'Workspace edit',
      agentId: 'agent',
      repositoryId: 'repo',
      objective: '',
      execution: 'main',
    })
    await symlink(directory, join(repo.directory, 'alias'), 'junction')
    await writeFile(join(directory, 'settings.txt'), 'before')
    await writeFile(join(repo.directory, 'notes.txt'), 'before')
    const write = (path: string) =>
      fetch('http://127.0.0.1:' + runtime.port + '/api/tasks/files/write', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ id: task.id, path, expectedContents: 'before', contents: 'after' }),
      })
    for (const name of [
      'data/settings.txt',
      'alias/settings.txt',
      'data/studio.db',
      'alias/studio.db',
    ])
      expect((await write(name)).status, name).toBe(403)
    expect(await readFile(join(directory, 'settings.txt'), 'utf8')).toBe('before')
    expect((await write('notes.txt')).status).toBe(200)
    expect(await readFile(join(repo.directory, 'notes.txt'), 'utf8')).toBe('after')
  } finally {
    await runtime.close()
    await repo.cleanup()
  }
})

it.runIf(process.platform === 'linux')(
  'self-tests a separate display and stops the live private desktop only on panic',
  async () => {
    const f = await setupBotRuntime()
    const desktop = f.runtime.services.privateDesktop
    const post = async (action: string) => (await f.request('/api/locked-use/' + action, {})).json()
    if (!desktop.detect().available) {
      expect(await post('self-test')).toMatchObject({
        ok: false,
        checks: expect.arrayContaining([expect.objectContaining({ id: 'xvfb', status: 'fail' })]),
      })
      return
    }
    const live = await desktop.ensureStarted()
    expect(await post('self-test')).toMatchObject({ ok: true })
    expect(desktop.status()).toMatchObject({ running: true, display: live.display })
    expect(await post('panic-relock')).toMatchObject({ ok: true, relocked: true })
    expect(desktop.status().running).toBe(false)
    expect(await post('audit')).toMatchObject({
      events: [
        { action: 'panic-relock' },
        { action: 'private-desktop-stop' },
        { action: 'private-desktop-start' },
      ],
    })
  },
  30000,
)
