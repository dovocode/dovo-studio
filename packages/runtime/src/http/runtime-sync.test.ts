/// <reference lib="es2024" />
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { WebSocket } from 'ws'
import {
  applySnapshotDelta,
  artifactReferences,
  decode,
  filePreviewSchema,
  changedFileFingerprint,
  reviewProgressSchema,
  snapshotSchema,
  syncFrameSchema,
  syncTicketSchema,
  studioExtensionResultSchema,
  workspaceRecoveriesSchema,
  threadWatchSnapshotSchema,
  type SyncFrame,
} from '@dovo/protocol'
import { startRuntime } from '../index.js'
import { threadSnapshot } from '../studio/thread-snapshot.js'
const cleanup: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})
const token = 'runtime-sync-test-owner-with-at-least-32-characters'
async function setup() {
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  cleanup.push(runtime.close)
  runtime.services.store.update((workspace) => ({
    ...workspace,
    tasks: [
      {
        id: 'task',
        title: 'Task',
        agentId: '',
        repositoryId: '',
        status: 'draft',
        createdAt: '2026-10-01',
        messages: [{ id: 'reply', role: 'assistant', text: 'History '.repeat(10000) }],
        files: [],
        draft: '',
        example: false,
      },
    ],
  }))
  const address = `http://127.0.0.1:${runtime.port}`
  const open = async (
    credential = token,
    format = 1,
    taskIds: string[] = [],
    pagedHistory = false,
    checkpointMetadata = false,
  ) => {
    const query = new URLSearchParams({ format: String(format) })
    if (pagedHistory) query.set('history', 'paged')
    if (checkpointMetadata) query.set('checkpoints', 'metadata')
    for (const id of taskIds) query.append('task', id)
    const response = await fetch(`${address}/api/sync/ticket?${query}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${credential}` },
    })
    expect(response.status).toBe(200)
    const { ticket, resumeHeartbeat } = decode(syncTicketSchema, await response.json())
    const socket = new WebSocket(`ws://127.0.0.1:${runtime.port}/ws/sync?ticket=${ticket}`)
    cleanup.push(() => socket.terminate())
    const frames: SyncFrame[] = []
    socket.on('message', (raw) => {
      if (Buffer.isBuffer(raw))
        frames.push(decode(syncFrameSchema, JSON.parse(raw.toString('utf8'))))
    })
    await once(socket, 'open')
    const wait = async <T extends SyncFrame['type']>(type: T) => {
      await expect.poll(() => frames.some((frame) => frame.type === type)).toBe(true)
      return frames.find((frame): frame is Extract<SyncFrame, { type: T }> => frame.type === type)!
    }
    return { socket, frames, wait, ticket, resumeHeartbeat }
  }
  return { runtime, open, address }
}

it('defers saved checkpoint text only for opted-in thread snapshots and loads its exact review version', async () => {
  const { runtime, open, address } = await setup()
  const files = Array.from({ length: 12 }, (_, index) => {
    const lines = Array.from(
      { length: 250 },
      (_, line) => createHash('sha256').update(`${index}:${line}`).digest('hex') + '\n',
    )
    return {
      path: `file-${index}.txt`,
      before: lines.join(''),
      after:
        lines
          .slice(0, 50)
          .map((line) => ` ${line}`)
          .join('') + lines.slice(50).join(''),
      viewed: false,
    }
  })
  const primary = files[0]!
  const linked = { ...files[1]!, path: primary.path }
  const small = { path: 'short.txt', before: 'old\n', after: 'new\n', viewed: false }
  runtime.services.store.updateTaskHistory('task', (task) => ({
    ...task,
    turns: [
      {
        id: 'turn',
        assistantId: 'reply',
        agentId: '',
        provider: 'codex',
        model: 'fixture',
        startedAt: '2026-10-01',
        status: 'completed',
        checkpoint: {
          before: 'old-tree',
          after: 'saved-tree',
          files: [...files.slice(0, -1), small],
          omitted: [],
          linked: [
            {
              checkoutId: 'linked',
              repositoryId: 'linked-repo',
              directory: '/fixture/checkout-does-not-exist',
              before: 'linked-old-tree',
              after: 'linked-saved-tree',
              files: [linked],
              omitted: [],
            },
          ],
        },
      },
    ],
  }))
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'Accept-Encoding': 'gzip',
  }
  const post = (path: string, input: object) =>
    fetch(address + path, { method: 'POST', headers, body: JSON.stringify(input) })
  const getSnapshot = async (option: string) => {
    const response = await fetch(
      `${address}/api/snapshot?scope=threads&history=paged&task=task${option}`,
      { headers },
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('content-encoding')).toBe('gzip')
    const json = await response.text()
    return {
      json,
      bytes: Number(response.headers.get('content-length')),
      etag: response.headers.get('etag'),
      snapshot: decode(snapshotSchema, JSON.parse(json)),
    }
  }
  const current = await open(token, 7, ['task'], true, true)
  const legacy = await open(token, 7, ['task'], true)
  for (const client of [current, legacy]) client.socket.send(JSON.stringify({ type: 'resume' }))
  const baseline = await current.wait('snapshot')
  const oldBaseline = await legacy.wait('snapshot')
  const checkpoint = baseline.snapshot.workspace.tasks[0]?.turns?.[0]?.checkpoint
  const legacyCheckpoint = oldBaseline.snapshot.workspace.tasks[0]?.turns?.[0]?.checkpoint
  expect(legacyCheckpoint?.files[0]).toEqual(primary)
  expect(legacyCheckpoint?.linked?.[0]?.files[0]).toEqual(linked)
  expect(checkpoint?.files.at(-1)).toEqual(small)
  expect(checkpoint?.files[0]).toMatchObject({
    before: '',
    after: '',
    preview: {
      kind: 'deferred',
      savedCheckpoint: { additions: 50, deletions: 50, whitespaceOnly: true },
    },
  })
  expect(baseline.epoch).not.toBe(oldBaseline.epoch)

  const eager = await getSnapshot('')
  const deferred = await getSnapshot('&checkpoints=metadata')
  expect(Buffer.byteLength(deferred.json)).toBeLessThan(Buffer.byteLength(eager.json) / 4)
  expect(deferred.bytes).toBeGreaterThan(0)
  expect(deferred.bytes).toBeLessThan(eager.bytes / 10)
  expect(deferred.etag).not.toBe(eager.etag)
  expect(deferred.snapshot.savedCheckpointPreviewSupported).toBe(true)
  expect(deferred.snapshot.workspace.tasks[0]?.turns?.[0]?.checkpoint).toEqual(checkpoint)
  expect(eager.snapshot.workspace.tasks[0]?.turns?.[0]?.checkpoint).toEqual(legacyCheckpoint)

  for (const [file, descriptor, checkoutId] of [
    [primary, checkpoint!.files[0]!, undefined],
    [linked, checkpoint!.linked![0]!.files[0]!, 'linked'],
  ] as const) {
    const fingerprint = descriptor.preview?.savedCheckpoint?.fingerprint
    expect(fingerprint).toBe(changedFileFingerprint(file))
    const input = {
      id: 'task',
      turnId: 'turn',
      checkoutId,
      path: file.path,
      patch: true,
      checkpointFingerprint: fingerprint,
    }
    const response = await post('/api/tasks/file/preview', input)
    expect(response.status).toBe(200)
    const preview = decode(filePreviewSchema, await response.json())
    expect(preview.before).toMatchObject({ kind: 'text', truncated: false, text: file.before })
    expect(preview.after).toMatchObject({ kind: 'text', truncated: false, text: file.after })
    expect(preview.patch).toContain(`+ ${file.before.slice(0, 65)}`)
    expect(
      (
        await post('/api/tasks/file/preview', {
          ...input,
          checkpointFingerprint: '0'.repeat(64),
        })
      ).status,
    ).toBe(409)

    const context = { kind: 'task', taskId: 'task', turnId: 'turn', source: 'turn', checkoutId }
    const read = async () =>
      decode(reviewProgressSchema, await (await post('/api/review/read', { context })).json())
    const mark = (await read()).files.find(({ path }) => path === file.path)
    expect(mark?.fingerprint).toBe(fingerprint)
    expect(
      (
        await post('/api/review/set', {
          context,
          path: file.path,
          fingerprint,
          viewed: true,
          version: mark?.version,
        })
      ).status,
    ).toBe(200)
    expect((await read()).files.find(({ path }) => path === file.path)?.viewed).toBe(true)
  }

  current.frames.length = 0
  runtime.services.store.updateTaskHistory('task', (task) => ({
    ...task,
    turns: task.turns?.map((turn) => ({ ...turn, tokens: 123 })),
  }))
  const updatedSnapshot = () =>
    current.frames.reduce(
      (snapshot, frame) =>
        frame.type === 'delta' ? applySnapshotDelta(snapshot, frame.delta) : snapshot,
      baseline.snapshot,
    )
  await expect.poll(() => updatedSnapshot().workspace.tasks[0]?.turns?.[0]?.tokens).toBe(123)
  expect(updatedSnapshot().workspace.tasks[0]?.turns?.[0]?.checkpoint).toBe(checkpoint)
})
it('syncs extension revisions and rejects installation from before a draft was replaced', async () => {
  const { address, open } = await setup()
  const client = await open(token, 5, ['task'], true)
  client.socket.send(JSON.stringify({ type: 'resume' }))
  const baseline = await client.wait('snapshot')
  client.frames.length = 0
  const command = (input: object) =>
    fetch(`${address}/api/studio-extensions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
  const stage = {
    action: 'stage',
    expectedRevision: 0,
    manifest: { id: 'example', version: 1, name: 'Example', contributions: [] },
  }
  const result = await command(stage)
  expect(result.status).toBe(200)
  const first = decode(studioExtensionResultSchema, await result.json()).extension
  await expect
    .poll(() =>
      client.frames.some(
        (frame) =>
          frame.type === 'delta' &&
          applySnapshotDelta(baseline.snapshot, frame.delta).studioExtensionsRevision === 1,
      ),
    )
    .toBe(true)
  const edit = { id: first.id, expectedRevision: first.revision }
  expect((await command({ action: 'discard', ...edit })).status).toBe(200)
  expect(
    (await command({ ...stage, manifest: { ...stage.manifest, name: 'Replacement' } })).status,
  ).toBe(200)
  expect((await command({ action: 'install', ...edit })).status).toBe(409)
})

it('publishes a new workspace revision while another selection is still projecting it', async () => {
  const { runtime, open } = await setup()
  const slow = await open(token, 5, ['task'], true)
  slow.socket.send(JSON.stringify({ type: 'resume' }))
  const slowBaseline = await slow.wait('snapshot')
  const fast = await open(token, 5, [], true)
  fast.socket.send(JSON.stringify({ type: 'resume' }))
  const fastBaseline = await fast.wait('snapshot')
  let entered = false
  const gate = Promise.withResolvers<undefined>()
  const availability = vi
    .spyOn(runtime.services.scratch, 'available')
    .mockImplementationOnce(() => {
      entered = true
      return gate.promise
    })
  try {
    runtime.services.store.updateTask('task', (task) => ({ ...task, title: 'Independent views' }))
    await expect.poll(() => entered).toBe(true)
    const delivered = await fast.wait('delta')
    expect(
      applySnapshotDelta(fastBaseline.snapshot, delivered.delta).workspace.tasks[0]?.title,
    ).toBe('Independent views')
    expect(slow.frames.some(({ type }) => type === 'delta')).toBe(false)
    gate.resolve(undefined)
    const resumed = await slow.wait('delta')
    expect(applySnapshotDelta(slowBaseline.snapshot, resumed.delta).workspace.tasks[0]?.title).toBe(
      'Independent views',
    )
  } finally {
    gate.resolve(undefined)
    availability.mockRestore()
  }
})

it('pushes secure input metadata and removal to open clients without storing private input', async () => {
  const { runtime, open } = await setup()
  const client = await open(token, 5, ['task'], true)
  client.socket.send(JSON.stringify({ type: 'resume' }))
  const baseline = await client.wait('snapshot')
  client.frames.length = 0
  const controller = new AbortController()
  const result = runtime.services.secureInputs.request(
    'task',
    'run',
    {
      key: 'private-sign-in',
      title: 'Private sign-in',
      prompt: 'Enter a private value',
      destination: { kind: 'command', command: '/trusted/login', args: [], appendNewline: false },
    },
    '/fixture',
    controller.signal,
    async () => {},
  )
  const delta = await client.wait('delta')
  const pending = applySnapshotDelta(baseline.snapshot, delta.delta)
  expect(pending.secureInputs).toEqual([
    expect.objectContaining({ id: result.id, taskId: 'task', status: 'pending' }),
  ])
  const attention = decode(threadWatchSnapshotSchema, threadSnapshot(runtime.services, 'task'))
  expect(attention.phase).toBe('needs-input')
  expect(attention.humanInputs).toContainEqual({
    id: result.id,
    taskId: 'task',
    runtimeId: runtime.services.runtimeId,
    kind: 'question',
    title: 'Secure input requested',
    threadTitle: 'Task',
  })
  expect(attention.questions).toEqual([])
  client.frames.length = 0
  controller.abort()
  const removed = await client.wait('delta')
  expect(applySnapshotDelta(pending, removed.delta).secureInputs).toEqual([])
  expect(runtime.services.store.task('task').messages).toEqual(
    baseline.snapshot.workspace.tasks[0]?.messages,
  )
})
it.each([{ taskIds: [] }, { taskIds: ['task'] }])(
  'keeps scoped paged sync history lazy for selection $taskIds',
  async ({ taskIds }) => {
    const { runtime, open } = await setup()
    const fullWorkspace = vi.spyOn(runtime.services.store, 'publicCompleteTasks')
    const fullTask = vi.spyOn(runtime.services.store, 'publicTask')
    const client = await open(token, 5, taskIds, true)
    client.socket.send(JSON.stringify({ type: 'resume' }))
    const baseline = await client.wait('snapshot')
    expect(baseline.snapshot.detailTaskIds).toEqual(taskIds)
    expect(baseline.snapshot.workspace.tasks[0]?.messages.length).toBe(taskIds.length ? 1 : 0)
    runtime.services.store.updateTask('task', (task) => ({ ...task, title: 'Updated' }))
    const delta = await client.wait('delta')
    expect(applySnapshotDelta(baseline.snapshot, delta.delta).workspace.tasks[0]?.title).toBe(
      'Updated',
    )
    expect(fullWorkspace).not.toHaveBeenCalled()
    expect(fullTask).not.toHaveBeenCalled()
    fullWorkspace.mockRestore()
    fullTask.mockRestore()
  },
)
it('changes thread details on one connection without changing another client or losing later deltas', async () => {
  const { runtime, open } = await setup()
  runtime.services.store.update((workspace) => ({
    ...workspace,
    tasks: [
      ...workspace.tasks,
      {
        ...runtime.services.store.task(workspace.tasks[0]!.id),
        id: 'second',
        title: 'Second',
        messages: [{ id: 'other', role: 'assistant', text: 'Second history' }],
      },
    ],
  }))
  const first = await open(token, 5, ['task'])
  const shared = await open(token, 5, ['task'])
  for (const client of [first, shared]) {
    client.socket.send(JSON.stringify({ type: 'resume' }))
    expect((await client.wait('snapshot')).snapshot.detailTaskIds).toEqual(['task'])
    client.frames.length = 0
  }
  first.socket.send(JSON.stringify({ type: 'watch', tasks: ['second'], scopes: ['second'] }))
  const selected = await first.wait('snapshot')
  expect(selected.snapshot.detailTaskIds).toEqual(['second'])
  expect(selected.snapshot.workspace.tasks.find((task) => task.id === 'task')?.messages).toEqual([])
  expect(
    selected.snapshot.workspace.tasks.find((task) => task.id === 'second')?.messages[0]?.text,
  ).toBe('Second history')
  expect(shared.frames.some((frame) => frame.type === 'snapshot')).toBe(false)
  first.frames.length = 0
  runtime.services.store.updateTaskHistory('second', (task) => ({
    ...task,
    messages: task.messages.map((message) => ({ ...message, text: message.text + ' updated' })),
  }))
  const delta = await first.wait('delta')
  expect(delta.epoch).toBe(selected.epoch)
  expect(
    applySnapshotDelta(selected.snapshot, delta.delta).workspace.tasks.find(
      (task) => task.id === 'second',
    )?.messages[0]?.text,
  ).toBe('Second history updated')
  const other = await shared.wait('delta')
  expect(other.delta.workspace.tasks?.changes.some((change) => change.messages)).toBe(false)
  first.frames.length = 0
  first.socket.send(JSON.stringify({ type: 'watch', tasks: ['task'], scopes: [] }))
  expect((await first.wait('snapshot')).snapshot.detailTaskIds).toEqual(['task'])
  expect(first.socket.readyState).toBe(WebSocket.OPEN)
})
it.each(['burst', 'scope-only', 'resume-barrier'])(
  'replaces pending navigation while a projection is slow (%s)',
  async (mode) => {
    const { runtime, open } = await setup()
    const template = runtime.services.store.task('task')!
    runtime.services.store.update((workspace) => ({
      ...workspace,
      tasks: [
        ...workspace.tasks,
        ...Array.from({ length: 41 }, (_, index) => ({ ...template, id: `thread-${index}` })),
      ],
    }))
    const client = await open(token, 6, ['task'], true)
    client.socket.send(JSON.stringify({ type: 'resume' }))
    const baseline = await client.wait('snapshot')
    await client.wait('heartbeat')
    client.frames.length = 0
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const available = runtime.services.scratch.available.bind(runtime.services.scratch)
    const projection = vi
      .spyOn(runtime.services.scratch, 'available')
      .mockImplementation(async () => {
        entered.resolve()
        await release.promise
        return available()
      })
    cleanup.push(() => projection.mockRestore())
    try {
      client.socket.send(
        JSON.stringify({
          type: 'watch',
          watchId: 0,
          tasks: ['thread-0'],
          scopes: [],
          selectionDelta: true,
        }),
      )
      await entered.promise
      for (let index = 1; index <= 40; index++) {
        client.socket.send(
          JSON.stringify({
            type: 'watch',
            watchId: index,
            tasks: [`thread-${index}`],
            scopes: index === 40 ? ['thread-40'] : [],
            selectionDelta: true,
          }),
        )
        if (mode === 'resume-barrier' && index === 20)
          client.socket.send(JSON.stringify({ type: 'resume' }))
      }
      if (mode === 'scope-only')
        client.socket.send(JSON.stringify({ type: 'watch', watchId: 41, scopes: ['thread-40'] }))
      // Ping is handled after the preceding messages, without waiting for their projections.
      const pong = Promise.race([
        once(client.socket, 'pong').then(() => true),
        once(client.socket, 'close').then(() => false),
      ])
      client.socket.ping()
      expect(await pong).toBe(true)
      expect(client.socket.readyState).toBe(WebSocket.OPEN)
    } finally {
      release.resolve()
    }
    const count = mode === 'resume-barrier' ? 3 : 2
    const expectedWatchIds =
      mode === 'resume-barrier' ? [0, 20, 40] : [0, mode === 'scope-only' ? 41 : 40]
    let snapshot = baseline.snapshot
    await expect
      .poll(() => {
        snapshot = baseline.snapshot
        for (const frame of client.frames)
          if (frame.type === 'selection' || frame.type === 'delta')
            snapshot = applySnapshotDelta(snapshot, frame.delta)
          else if (frame.type === 'snapshot') snapshot = frame.snapshot
        return {
          detailTaskIds: snapshot.detailTaskIds,
          watchAcks: client.frames
            .filter((frame) => frame.type === 'watch-ack')
            .map((frame) => frame.watchId),
        }
      })
      .toEqual({ detailTaskIds: ['thread-40'], watchAcks: expectedWatchIds })
    expect(projection).toHaveBeenCalledTimes(count)
    expect(client.frames.filter((frame) => frame.type === 'selection')).toHaveLength(count)
    expect(
      client.frames
        .filter((frame) => frame.type === 'selection' || frame.type === 'watch-ack')
        .map((frame) => frame.type),
    ).toEqual(Array.from({ length: count }, () => ['selection', 'watch-ack']).flat())
    expect(
      client.frames.filter((frame) => frame.type === 'watch-ack').map((frame) => frame.watchId),
    ).toEqual(expectedWatchIds)
    const resumed = client.frames.find((frame) => frame.type === 'snapshot')
    expect(resumed?.snapshot.detailTaskIds).toEqual(
      mode === 'resume-barrier' ? ['thread-20'] : undefined,
    )
    runtime.services.activity.add('tool', 'thread-40', 'Final scope', {}, 'tool')
    expect((await client.wait('activity')).scope).toBe('thread-40')
    expect(client.socket.readyState).toBe(WebSocket.OPEN)
    client.frames.length = 0
    client.socket.send(
      JSON.stringify({ type: 'watch', watchId: 42, tasks: ['thread-40'], scopes: [] }),
    )
    expect((await client.wait('watch-ack')).watchId).toBe(42)
    expect(
      client.frames.some((frame) => frame.type === 'selection' || frame.type === 'snapshot'),
    ).toBe(false)
  },
)
it.each([false, true])(
  'does not repeat deltas for duplicate or crossing resumes (established=%s)',
  async (established) => {
    const { runtime, open } = await setup()
    const first = await open(token, 6, ['task'], true)
    first.socket.send(JSON.stringify({ type: 'resume' }))
    const baseline = await first.wait('snapshot')
    await first.wait('heartbeat')
    if (!established) {
      first.socket.close()
      await once(first.socket, 'close')
    }
    runtime.services.store.updateTask('task', (task) => ({ ...task, title: 'Crossing update' }))
    const client = established ? first : await open(token, 6, ['task'], true)
    const delivered = established ? await first.wait('delta') : undefined
    client.frames.length = 0
    const resume = JSON.stringify({
      type: 'resume',
      epoch: baseline.epoch,
      sequence: baseline.sequence,
    })
    client.socket.send(resume)
    client.socket.send(resume)
    await expect
      .poll(() => client.frames.filter((frame) => frame.type === 'heartbeat').length)
      .toBe(2)
    const replay = client.frames.filter((frame) => frame.type === 'delta')
    expect(replay).toHaveLength(established ? 0 : 1)
    expect(client.frames.some((frame) => frame.type === 'snapshot')).toBe(false)
    const heartbeat = client.frames.find((frame) => frame.type === 'heartbeat')!
    expect(heartbeat.sequence).toBe(delivered?.sequence ?? replay[0]?.sequence)
    client.frames.length = 0
    runtime.services.store.updateTask('task', (task) => ({ ...task, title: 'Following update' }))
    expect((await client.wait('delta')).base).toBe(heartbeat.sequence)
    expect(client.socket.readyState).toBe(WebSocket.OPEN)
  },
)
it('wakes live sync on a committed thread change instead of waiting for its periodic tick', async () => {
  const { runtime, open } = await setup()
  const client = await open(token, 6, ['task'], true)
  client.socket.send(JSON.stringify({ type: 'resume' }))
  const baseline = await client.wait('snapshot')
  await client.wait('heartbeat')
  // Let the initial wake finish, then observe scheduling without replacing real timers/WS.
  const timer = vi.spyOn(globalThis, 'setTimeout')
  cleanup.push(() => timer.mockRestore())
  runtime.services.store.updateTask('task', (task) => ({ ...task, title: 'Immediate commit' }))
  expect(timer).toHaveBeenCalledWith(expect.any(Function), 0)
  const delta = await client.wait('delta')
  expect(applySnapshotDelta(baseline.snapshot, delta.delta).workspace.tasks[0]?.title).toBe(
    'Immediate commit',
  )
})
it('pushes small deltas and replays updates after reconnect without a second baseline', async () => {
  const { runtime, open } = await setup()
  const first = await open(token, 2)
  expect(first.resumeHeartbeat).toBe(true)
  first.socket.send(JSON.stringify({ type: 'resume' }))
  const baseline = await first.wait('snapshot')
  runtime.services.store.updateTaskHistory('task', (task) => ({
    ...task,
    messages: task.messages.map((m) => ({ ...m, text: m.text + 'Next' })),
  }))
  const delta = await first.wait('delta')
  expect(delta.base).toBe(baseline.sequence)
  expect(JSON.stringify(delta).length).toBeLessThan(JSON.stringify(baseline).length / 10)
  expect(
    applySnapshotDelta(baseline.snapshot, delta.delta).workspace.tasks[0]!.messages[0]!.text,
  ).toMatch(/Next$/)
  runtime.services.store.updateTask('task', (task) => ({ ...task, title: 'Final title' }))
  await expect.poll(() => first.frames.filter((frame) => frame.type === 'delta').length).toBe(2)
  const final = first.frames.find(
    (frame) => frame.type === 'delta' && frame.base === delta.sequence,
  )
  first.socket.close()
  await once(first.socket, 'close')
  const second = await open(token, 2)
  second.socket.send(
    JSON.stringify({ type: 'resume', epoch: baseline.epoch, sequence: baseline.sequence }),
  )
  expect(await second.wait('delta')).toEqual(delta)
  const heartbeat = await second.wait('heartbeat')
  expect(second.frames).toEqual([delta, final, heartbeat])
  expect(heartbeat.sequence).toBe(delta.sequence + 1)
  second.frames.length = 0
  second.socket.send(
    JSON.stringify({ type: 'resume', epoch: 'old-server', sequence: baseline.sequence }),
  )
  expect((await second.wait('snapshot')).sequence).toBe(heartbeat.sequence)
})
it('hands off thread selection using the sent cursor without repeating the workspace', async () => {
  const { runtime, open } = await setup()
  const template = runtime.services.store.task('task')
  runtime.services.store.update((workspace) => ({
    ...workspace,
    tasks: [
      ...workspace.tasks,
      ...Array.from({ length: 300 }, (_, index) => ({
        ...template,
        id: `background-${index}`,
        title: `Background work ${index}`,
        draft: `Context for background work ${index}. `.repeat(40),
        messages: [{ id: `reply-${index}`, role: 'assistant' as const, text: 'Other reply' }],
      })),
    ],
  }))
  const client = await open(token, 5, ['task'], true)
  client.socket.send(JSON.stringify({ type: 'resume' }))
  const baseline = await client.wait('snapshot')
  client.frames.length = 0
  client.socket.send(
    JSON.stringify({ type: 'watch', tasks: ['background-1'], scopes: [], selectionDelta: true }),
  )
  const handoff = await client.wait('selection')
  expect(handoff.previousEpoch).toBe(baseline.epoch)
  expect(handoff.base).toBe(baseline.sequence)
  const selected = applySnapshotDelta(baseline.snapshot, handoff.delta)
  expect(selected.detailTaskIds).toEqual(['background-1'])
  expect(selected.workspace.tasks[0]?.messages).toEqual([])
  expect(selected.workspace.tasks[2]?.messages[0]?.text).toBe('Other reply')
  expect(selected.workspace.tasks[3]).toBe(baseline.snapshot.workspace.tasks[3])
  const legacy = await open(token, 5, ['background-1'], true)
  legacy.socket.send(JSON.stringify({ type: 'resume' }))
  const full = await legacy.wait('snapshot')
  expect(selected).toEqual(full.snapshot)
  expect(Buffer.byteLength(JSON.stringify(handoff))).toBeLessThan(
    Buffer.byteLength(JSON.stringify(full)) / 10,
  )
  runtime.services.store.updateTaskHistory('background-1', (task) => ({
    ...task,
    messages: task.messages.map((message) => ({ ...message, text: message.text + ' updated' })),
  }))
  const delta = await client.wait('delta')
  expect(delta.epoch).toBe(handoff.epoch)
  expect(delta.base).toBe(handoff.sequence)
  expect(applySnapshotDelta(selected, delta.delta).workspace.tasks[2]?.messages[0]?.text).toBe(
    'Other reply updated',
  )
  client.socket.close()
  await once(client.socket, 'close')
  const resumed = await open(token, 5, ['background-1'], true)
  resumed.socket.send(
    JSON.stringify({ type: 'resume', epoch: delta.epoch, sequence: delta.sequence }),
  )
  await resumed.wait('heartbeat')
  expect(resumed.frames.filter((frame) => frame.type !== 'heartbeat')).toEqual([])
})
it('rebases a lagging client instead of patching from a snapshot it was never sent', async () => {
  const { runtime, open } = await setup()
  const serverSockets = new Set<WebSocket>()
  let blocked: WebSocket | undefined
  const buffered = vi
    .spyOn(WebSocket.prototype, 'bufferedAmount', 'get')
    .mockImplementation(function (this: WebSocket) {
      serverSockets.add(this)
      return this === blocked ? 128 * 1024 : 0
    })
  cleanup.push(() => buffered.mockRestore())
  const slow = await open(token, 5, ['task'], true)
  slow.socket.send(JSON.stringify({ type: 'resume' }))
  await slow.wait('snapshot')
  await slow.wait('heartbeat')
  expect(serverSockets.size).toBe(1)
  blocked = [...serverSockets][0]!
  const fast = await open(token, 5, ['task'], true)
  fast.socket.send(JSON.stringify({ type: 'resume' }))
  await fast.wait('snapshot')
  runtime.services.store.updateTask('task', (task) => ({ ...task, title: 'Latest title' }))
  await fast.wait('delta')
  slow.frames.length = 0
  slow.socket.send(JSON.stringify({ type: 'watch', tasks: [], scopes: [], selectionDelta: true }))
  const selected = await slow.wait('snapshot')
  expect(slow.frames.some((frame) => frame.type === 'selection')).toBe(false)
  expect(selected.snapshot.detailTaskIds).toEqual([])
  expect(selected.snapshot.workspace.tasks[0]?.title).toBe('Latest title')
  expect(selected.snapshot.workspace.tasks[0]?.messages).toEqual([])
  blocked = undefined
  runtime.services.store.updateTask('task', (task) => ({ ...task, title: 'Later title' }))
  const delta = await slow.wait('delta')
  expect(delta.base).toBe(selected.sequence)
  expect(applySnapshotDelta(selected.snapshot, delta.delta).workspace.tasks[0]?.title).toBe(
    'Later title',
  )
})
it.each([
  { shared: false, evict: false },
  { shared: true, evict: false },
  { shared: true, evict: true },
])('paces a backed-up socket while a healthy client continues (%o)', async ({ shared, evict }) => {
  const { runtime, open } = await setup()
  const buffers = new Map<WebSocket, number>()
  const serverSockets = new Set<WebSocket>()
  const buffered = vi
    .spyOn(WebSocket.prototype, 'bufferedAmount', 'get')
    .mockImplementation(function (this: WebSocket) {
      serverSockets.add(this)
      return buffers.get(this) ?? 0
    })
  cleanup.push(() => buffered.mockRestore())
  const slow = await open(token, 5, ['task'], true)
  slow.socket.send(JSON.stringify({ type: 'resume' }))
  const baseline = await slow.wait('snapshot')
  await slow.wait('heartbeat')
  slow.socket.send(JSON.stringify({ type: 'watch', scopes: ['task'] }))
  await slow.wait('activity')
  expect(serverSockets.size).toBe(1)
  const socket = [...serverSockets][0]!
  const otherToken = shared ? token : 'healthy-sync-device-token-with-at-least-32-characters'
  if (!shared) runtime.services.devices.add('Healthy phone', otherToken)
  const fast = await open(otherToken, 5, ['task'], true)
  fast.socket.send(JSON.stringify({ type: 'resume' }))
  await fast.wait('snapshot')
  await fast.wait('heartbeat')
  // Drain the device-list update caused by adding the healthy client before blocking.
  slow.socket.send(
    JSON.stringify({ type: 'resume', epoch: baseline.epoch, sequence: baseline.sequence }),
  )
  await expect.poll(() => slow.frames.filter((frame) => frame.type === 'heartbeat').length).toBe(2)
  const last = slow.frames.filter((frame) => frame.type === 'delta').at(-1)
  let snapshot = baseline.snapshot
  for (const frame of slow.frames)
    if (frame.type === 'delta') snapshot = applySnapshotDelta(snapshot, frame.delta)
  const sequence = last?.sequence ?? baseline.sequence
  slow.frames.length = 0
  buffers.set(socket, 128 * 1024)
  for (let index = 0; index < 12; index++) {
    fast.frames.length = 0
    runtime.services.store.updateTaskHistory('task', (task) => ({
      ...task,
      title: `Version ${index}`,
      messages: task.messages.map((message) => ({
        ...message,
        text: message.text + (evict ? 'x'.repeat(210000) : '') + ` token${index}`,
      })),
    }))
    runtime.services.activity.add(
      'tool',
      'task',
      `Step ${index}`,
      { status: 'running', index },
      'tool',
    )
    await fast.wait('delta')
  }
  expect(slow.frames.filter((frame) => frame.type === 'delta')).toHaveLength(0)
  expect(slow.frames.filter((frame) => frame.type === 'activity-delta')).toHaveLength(0)
  expect(slow.socket.readyState).toBe(WebSocket.OPEN)
  buffers.set(socket, 0)
  const received = () => {
    let current = snapshot,
      cursor = sequence
    const chain: Array<{ base: number; sequence: number; expected: number }> = []
    for (const frame of slow.frames) {
      if (frame.type === 'snapshot') {
        current = frame.snapshot
        cursor = frame.sequence
      } else if (frame.type === 'delta') {
        chain.push({ base: frame.base, sequence: frame.sequence, expected: cursor })
        current = applySnapshotDelta(current, frame.delta)
        cursor = frame.sequence
      }
    }
    return { snapshot: current, cursor, chain }
  }
  await expect.poll(() => received().snapshot.workspace.tasks[0]?.title).toBe('Version 11')
  const recovery = received()
  expect(
    recovery.chain.every(
      (frame) => frame.base === frame.expected && frame.sequence === frame.expected + 1,
    ),
  ).toBe(true)
  expect(slow.frames.filter((frame) => frame.type === 'delta')).toHaveLength(
    evict ? 0 : shared ? 12 : 1,
  )
  expect(slow.frames.filter((frame) => frame.type === 'snapshot')).toHaveLength(evict ? 1 : 0)
  expect(fast.frames.some((frame) => frame.type === 'snapshot')).toBe(false)
  expect(recovery.snapshot.workspace.tasks[0]?.messages[0]?.text).toMatch(/token0.*token11$/)
  await slow.wait('activity-delta')
  expect(JSON.stringify(slow.frames.filter((frame) => frame.type === 'activity-delta'))).toContain(
    'Step 11',
  )
  slow.socket.close()
  await once(slow.socket, 'close')
  const resumed = await open(token, 5, ['task'], true)
  resumed.socket.send(
    JSON.stringify({ type: 'resume', epoch: baseline.epoch, sequence: recovery.cursor }),
  )
  await resumed.wait('heartbeat')
  expect(resumed.frames.some((frame) => frame.type === 'snapshot')).toBe(false)
  expect(resumed.frames.some((frame) => frame.type === 'delta')).toBe(false)
})
it('still revokes a device while its socket is backed up', async () => {
  const { runtime, open } = await setup()
  const credential = 'backed-up-device-token-with-at-least-32-characters'
  const device = runtime.services.devices.add('Slow phone', credential)
  const client = await open(credential, 5)
  client.socket.send(JSON.stringify({ type: 'resume' }))
  await client.wait('heartbeat')
  const buffered = vi
    .spyOn(WebSocket.prototype, 'bufferedAmount', 'get')
    .mockReturnValue(128 * 1024)
  cleanup.push(() => buffered.mockRestore())
  const closed = once(client.socket, 'close')
  runtime.services.devices.revoke(device)
  expect((await closed)[0]).toBe(1008)
})
it('sends a large current delta directly even when it exceeds the retained replay budget', async () => {
  const { runtime, open } = await setup()
  const client = await open(token, 5, ['task'], true)
  client.socket.send(JSON.stringify({ type: 'resume' }))
  const baseline = await client.wait('snapshot')
  await client.wait('heartbeat')
  client.frames.length = 0
  const text = baseline.snapshot.workspace.tasks[0]!.messages[0]!.text + 'chunk'.repeat(450000)
  runtime.services.store.updateTaskHistory('task', (task) => ({
    ...task,
    messages: task.messages.map((message) => ({ ...message, text })),
  }))
  const delta = await client.wait('delta')
  expect(delta.base).toBe(baseline.sequence)
  expect(
    applySnapshotDelta(baseline.snapshot, delta.delta).workspace.tasks[0]?.messages[0]?.text,
  ).toBe(text)
  expect(client.frames.some((frame) => frame.type === 'snapshot')).toBe(false)
})
it('negotiates field deltas while keeping legacy clients on complete task metadata', async () => {
  const { runtime, open } = await setup()
  runtime.services.store.updateTask('task', (task) => ({
    ...task,
    error: 'Previous failure',
    files: [
      {
        path: 'large.txt',
        before: 'Before '.repeat(10000),
        after: 'After '.repeat(10000),
        viewed: false,
      },
    ],
  }))
  const legacy = await open(token, 2)
  const current = await open(token, 3)
  legacy.socket.send(JSON.stringify({ type: 'resume' }))
  current.socket.send(JSON.stringify({ type: 'resume' }))
  const baseline = await current.wait('snapshot')
  await legacy.wait('snapshot')
  runtime.services.store.updateTask('task', (task) => ({
    ...task,
    draft: 'Next input',
    error: undefined,
  }))
  const next = await current.wait('delta')
  const old = await legacy.wait('delta')
  expect(next.delta.workspace.tasks?.changes[0]?.fields).toBeUndefined()
  expect(next.delta.workspace.tasks?.changes[0]?.fieldDelta?.values.draft).toBe('Next input')
  expect(next.delta.workspace.tasks?.changes[0]?.fieldDelta?.removed).toContain('error')
  expect(old.delta.workspace.tasks?.changes[0]?.fields?.draft).toBe('Next input')
  expect(old.delta.workspace.tasks?.changes[0]?.fieldDelta).toBeUndefined()
  expect(JSON.stringify(next).length).toBeLessThan(JSON.stringify(old).length / 100)
  const restored = applySnapshotDelta(baseline.snapshot, next.delta)
  expect(restored.workspace.tasks[0]?.draft).toBe('Next input')
  expect(restored.workspace.tasks[0]?.error).toBeUndefined()
  expect(restored.workspace.tasks[0]?.files).toBe(baseline.snapshot.workspace.tasks[0]?.files)
})
it('negotiates file patches and keeps format-6 views and replay separate', async () => {
  const { runtime, open, address } = await setup()
  const negotiation = await fetch(
    `${address}/api/sync/ticket?format=4&subscriptions=live&incremental=1&files=1&task=task&history=paged`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    },
  )
  expect(await negotiation.json()).toMatchObject({ format: 7 })
  runtime.services.store.updateTaskHistory('task', (task) => ({
    ...task,
    files: ['a.ts', 'b.ts'].map((path) => ({
      path,
      before: '',
      after: 'source\n'.repeat(10000),
      viewed: false,
    })),
  }))
  const old = await open(token, 6, ['task'], true)
  const current = await open(token, 7, ['task'], true)
  for (const client of [old, current]) client.socket.send(JSON.stringify({ type: 'resume' }))
  const baseline = await current.wait('snapshot')
  const oldBaseline = await old.wait('snapshot')
  expect(oldBaseline.epoch).not.toBe(baseline.epoch)
  runtime.services.store.updateTaskHistory('task', (task) => ({
    ...task,
    files: task.files.map((file, index) => (index === 0 ? { ...file, viewed: true } : file)),
  }))
  const next = await current.wait('delta')
  const legacy = await old.wait('delta')
  expect(next.delta.workspace.tasks?.changes[0]?.files).toEqual({
    changes: [{ path: 'a.ts', fieldDelta: { values: { viewed: true }, removed: [] } }],
  })
  expect(legacy.delta.workspace.tasks?.changes[0]?.files).toBeUndefined()
  expect(legacy.delta.workspace.tasks?.changes[0]?.fieldDelta?.values.files).toHaveLength(2)
  expect(JSON.stringify(next).length).toBeLessThan(JSON.stringify(legacy).length / 100)
  const updated = applySnapshotDelta(baseline.snapshot, next.delta)
  expect(updated.workspace.tasks[0]?.files[0]?.viewed).toBe(true)
  expect(updated.workspace.tasks[0]?.files[1]).toBe(baseline.snapshot.workspace.tasks[0]?.files[1])
  const reconnect = await open(token, 7, ['task'], true)
  reconnect.socket.send(
    JSON.stringify({ type: 'resume', epoch: baseline.epoch, sequence: baseline.sequence }),
  )
  const replay = await reconnect.wait('delta')
  expect(replay).toEqual(next)
  current.frames.length = 0
  current.socket.send(
    JSON.stringify({ type: 'watch', tasks: [], scopes: [], selectionDelta: true }),
  )
  const selection = await current.wait('selection')
  const selected = applySnapshotDelta(updated, selection.delta)
  expect(selected.detailTaskIds).toEqual([])
  expect(selected.workspace.tasks[0]?.files.map((file) => file.after)).toEqual(['', ''])
})
it('sends incremental remote turn updates and selection metadata only to opted-in clients', async () => {
  const { runtime, open, address } = await setup()
  const negotiation = await fetch(
    `${address}/api/sync/ticket?format=4&subscriptions=live&incremental=1&task=task&history=paged`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    },
  )
  expect(await negotiation.json()).toMatchObject({ format: 6 })
  runtime.services.defaults.save({
    ...runtime.services.defaults.get(),
    setupCommand: 'setup\n'.repeat(3000),
  })
  runtime.services.store.updateTaskHistory('task', (task) => ({
    ...task,
    turns: [
      {
        id: 'active',
        assistantId: 'reply',
        agentId: '',
        provider: 'codex',
        model: 'fixture',
        startedAt: '2026-10-01',
        status: 'running',
        checkpoint: {
          before: 'commit',
          files: [
            { path: 'source.ts', before: '', after: 'source\n'.repeat(10000), viewed: false },
          ],
          omitted: [],
        },
      },
    ],
  }))
  const legacy = await open(token, 5, ['task'], true)
  const current = await open(token, 6, ['task'], true)
  legacy.socket.send(JSON.stringify({ type: 'resume' }))
  current.socket.send(JSON.stringify({ type: 'resume' }))
  const baseline = await current.wait('snapshot')
  await legacy.wait('snapshot')
  runtime.services.store.updateTaskHistory('task', (task) => ({
    ...task,
    turns: task.turns?.map((turn) => ({ ...turn, tokens: 123 })),
  }))
  const next = await current.wait('delta')
  const old = await legacy.wait('delta')
  expect(next.delta.workspace.tasks?.changes[0]?.turns?.changes).toEqual([
    { id: 'active', fieldDelta: { values: { tokens: 123 }, removed: [] } },
  ])
  expect(old.delta.workspace.tasks?.changes[0]?.turns).toBeUndefined()
  expect(
    old.delta.workspace.tasks?.changes[0]?.fieldDelta?.values.turns?.[0]?.checkpoint,
  ).toBeDefined()
  expect(JSON.stringify(next).length).toBeLessThan(JSON.stringify(old).length / 100)
  const updated = applySnapshotDelta(baseline.snapshot, next.delta)
  expect(updated.workspace.tasks[0]?.turns?.[0]?.tokens).toBe(123)
  expect(updated.workspace.tasks[0]?.turns?.[0]?.checkpoint).toBe(
    baseline.snapshot.workspace.tasks[0]?.turns?.[0]?.checkpoint,
  )
  for (const client of [legacy, current])
    client.socket.send(
      JSON.stringify({ type: 'watch', tasks: [], scopes: [], selectionDelta: true }),
    )
  const handoff = await current.wait('selection')
  const oldHandoff = await legacy.wait('selection')
  expect(handoff.delta.state).toBeUndefined()
  expect(handoff.delta.stateDelta?.values.detailTaskIds).toEqual([])
  expect(handoff.delta.stateDelta?.values.defaults).toBeUndefined()
  expect(oldHandoff.delta.state?.defaults?.setupCommand).toBeDefined()
  const selected = applySnapshotDelta(updated, handoff.delta)
  expect(selected.detailTaskIds).toEqual([])
  expect(selected.workspace.tasks[0]?.messages).toEqual([])
  expect(selected.defaults).toBe(baseline.snapshot.defaults)
})
it('resumes a revisited remote thread from its cached cursor and rebases an unknown cursor', async () => {
  const { runtime, open } = await setup()
  const current = await open(token, 6, ['task'], true)
  current.socket.send(JSON.stringify({ type: 'resume' }))
  const baseline = await current.wait('snapshot')
  current.socket.send(
    JSON.stringify({ type: 'watch', tasks: [], scopes: [], selectionDelta: true }),
  )
  await current.wait('selection')
  runtime.services.store.updateTaskHistory('task', (task) => ({
    ...task,
    messages: task.messages.map((message) => ({
      ...message,
      text: message.text + 'Updated remotely',
    })),
  }))
  current.frames.length = 0
  current.socket.send(
    JSON.stringify({
      type: 'watch',
      tasks: ['task'],
      scopes: [],
      selectionDelta: true,
      resume: { epoch: baseline.epoch, sequence: baseline.sequence },
    }),
  )
  const resumed = await current.wait('selection-resume')
  const delta = await current.wait('delta')
  expect(resumed).toEqual({
    type: 'selection-resume',
    epoch: baseline.epoch,
    sequence: baseline.sequence,
    through: delta.sequence,
  })
  expect(
    current.frames.some((frame) => frame.type === 'snapshot' || frame.type === 'selection'),
  ).toBe(false)
  const restored = applySnapshotDelta(baseline.snapshot, delta.delta)
  expect(restored.workspace.tasks[0]?.messages[0]?.text).toBe(
    'History '.repeat(10000) + 'Updated remotely',
  )
  expect(JSON.stringify(resumed).length + JSON.stringify(delta).length).toBeLessThan(
    JSON.stringify(baseline).length / 50,
  )
  current.frames.length = 0
  current.socket.send(
    JSON.stringify({ type: 'watch', tasks: [], scopes: [], selectionDelta: true }),
  )
  const empty = await current.wait('selection')
  current.frames.length = 0
  // A cursor for another selection can never be used as this thread's baseline.
  current.socket.send(
    JSON.stringify({
      type: 'watch',
      tasks: ['task'],
      scopes: [],
      selectionDelta: true,
      resume: { epoch: empty.epoch, sequence: empty.sequence },
    }),
  )
  const rebased = await current.wait('selection')
  expect(current.frames.some((frame) => frame.type === 'selection-resume')).toBe(false)
  const withoutDetails = applySnapshotDelta(restored, empty.delta)
  expect(applySnapshotDelta(withoutDetails, rebased.delta).workspace.tasks[0]?.messages).toEqual(
    restored.workspace.tasks[0]?.messages,
  )
})
it('streams scoped activity and rejects reused tickets and revoked devices', async () => {
  const { runtime, open, address } = await setup()
  const credential = 'runtime-sync-phone-with-at-least-32-characters'
  const device = runtime.services.devices.add('Phone', credential)
  const client = await open(credential)
  client.socket.send(JSON.stringify({ type: 'resume' }))
  const baseline = await client.wait('snapshot')
  expect(baseline.snapshot.owner).toBe(false)
  expect(baseline.snapshot.devices).toHaveLength(1)
  client.socket.send(JSON.stringify({ type: 'watch', scopes: ['task'] }))
  expect((await client.wait('activity')).events).toEqual([])
  client.frames.length = 0
  runtime.services.activity.add('tool', 'task', 'Command', { status: 'running' }, 'command')
  const activity = await client.wait('activity')
  expect(activity.order).toEqual(['command'])
  expect(activity.events[0]!.summary).toBe('Command')
  const reused = new WebSocket(`${address.replace('http:', 'ws:')}/ws/sync?ticket=${client.ticket}`)
  await expect(once(reused, 'open')).rejects.toThrow('401')
  const closed = once(client.socket, 'close')
  runtime.services.devices.revoke(device)
  expect((await closed)[0]).toBe(1008)
})

it('shares client activity watches and resumes its cursor after background teardown', async () => {
  const { startRuntimeSync, watchRuntimeActivity, runtimeSyncOnline } =
    await import('@dovo/protocol')
  const { runtime, address } = await setup()
  vi.stubGlobal('WebSocket', WebSocket)
  cleanup.push(() => {
    vi.unstubAllGlobals()
  })
  const connection = { address, token }
  const snapshots: Array<import('@dovo/protocol').RuntimeSnapshot> = []
  let activity = ''
  const unwatch = watchRuntimeActivity(connection, 'task', (events) => {
    activity = events[0]?.summary ?? ''
  })
  cleanup.push(unwatch)
  const first = startRuntimeSync(connection, { onSnapshot: (value) => snapshots.push(value) })
  cleanup.push(first.stop)
  await expect.poll(() => first.online()).toBe(true)
  expect(runtimeSyncOnline(connection, 'task')).toBe(true)
  runtime.services.activity.add('tool', 'task', 'First tool', {}, 'tool')
  await expect.poll(() => activity).toBe('First tool')
  first.stop()
  expect(runtimeSyncOnline(connection)).toBe(false)
  runtime.services.store.updateTask('task', (task) => ({ ...task, title: 'While backgrounded' }))
  const second = startRuntimeSync(connection, { onSnapshot: (value) => snapshots.push(value) })
  cleanup.push(second.stop)
  await expect.poll(() => second.online()).toBe(true)
  expect(snapshots.at(-1)!.workspace.tasks[0]!.title).toBe('While backgrounded')
  runtime.services.activity.add('tool', 'task', 'Tool updated', {}, 'tool')
  await expect.poll(() => activity).toBe('Tool updated')
})

it('streams internet consent requests only to the owner and updates after a decision', async () => {
  const { startRuntimeSync } = await import('@dovo/protocol')
  const { runtime, address, open } = await setup()
  const credential = 'internet-upgrade-phone-token-at-least-32-characters'
  const deviceId = runtime.services.devices.add('Upgrade phone', credential)
  vi.stubGlobal('WebSocket', WebSocket)
  cleanup.push(() => {
    vi.unstubAllGlobals()
  })
  const snapshots: Array<import('@dovo/protocol').RuntimeSnapshot> = []
  const owner = startRuntimeSync(
    { address, token },
    { onSnapshot: (snapshot) => snapshots.push(snapshot) },
  )
  cleanup.push(owner.stop)
  await expect.poll(() => owner.online()).toBe(true)
  const request = runtime.services.peers.upgrades.request(deviceId, 'dovo')
  await expect.poll(() => snapshots.at(-1)?.pendingPeerUpgrades?.[0]?.id).toBe(request.id)
  const phone = await open(credential)
  phone.socket.send(JSON.stringify({ type: 'resume' }))
  expect((await phone.wait('snapshot')).snapshot.pendingPeerUpgrades).toEqual([])
  runtime.services.peers.upgrades.approve(request.id, false)
  await expect.poll(() => snapshots.at(-1)?.pendingPeerUpgrades).toEqual([])
})

it('shares snapshot preparation without sharing device trust views or replay epochs', async () => {
  const { runtime, open } = await setup()
  const credential = 'second-sync-phone-with-at-least-32-characters'
  runtime.services.devices.add('Phone', credential)
  runtime.services.devices.add('Other phone', 'other-sync-device-with-at-least-32-characters')
  const available = vi.spyOn(runtime.services.scratch, 'available')
  cleanup.push(() => {
    available.mockRestore()
  })
  const owner = await open()
  owner.socket.send(JSON.stringify({ type: 'resume' }))
  const first = await owner.wait('snapshot')
  const phone = await open(credential)
  phone.socket.send(
    JSON.stringify({ type: 'resume', epoch: first.epoch, sequence: first.sequence }),
  )
  const second = await phone.wait('snapshot')
  expect(second.epoch).not.toBe(first.epoch)
  expect(first.snapshot.devices).toHaveLength(2)
  expect(second.snapshot.owner).toBe(false)
  expect(second.snapshot.devices).toHaveLength(1)
  expect(second.snapshot.pendingDevices).toEqual([])
  expect(available).toHaveBeenCalledOnce()
})

it.each([false, true])(
  'streams Connect and relay status with account-derived device=%s setup permissions',
  async (accountDerived) => {
    const { runtime, open } = await setup()
    const credential = 'connect-status-phone-with-at-least-32-characters'
    const device = runtime.services.devices.add('Phone', credential)
    runtime.services.devices.add('Other phone', 'connect-status-other-device-token')
    const status = vi.spyOn(runtime.services.peers.internet, 'status').mockReturnValue({
      enabled: false,
      connected: false,
      error: '',
      origin: 'https://connect.dovo.studio',
    })
    const contains = vi.spyOn(runtime.services.peers.internet, 'contains').mockReturnValue(false)
    cleanup.push(() => {
      status.mockRestore()
      contains.mockRestore()
    })
    const owner = await open()
    owner.socket.send(JSON.stringify({ type: 'resume' }))
    await owner.wait('snapshot')
    const phone = await open(credential)
    // Account credentials normally enter through their own WebRTC tunnel. Keep that
    // transport guard intact while checking the authenticated sync projection here.
    contains.mockImplementation((id) => accountDerived && id === device)
    phone.socket.send(JSON.stringify({ type: 'resume' }))
    const baseline = (await phone.wait('snapshot')).snapshot
    expect(baseline.internet).toEqual({
      enabled: false,
      connected: false,
      error: '',
      origin: 'https://connect.dovo.studio',
    })
    expect(baseline.internetSetupSupported).toBe(!accountDerived)
    expect(baseline.relaySetupSupported).toBe(!accountDerived)
    expect(baseline.devices).toHaveLength(1)
    expect(baseline.pendingDevices).toEqual([])
    expect(baseline.pendingPeerUpgrades).toEqual([])

    status.mockReturnValue({
      enabled: true,
      connected: true,
      error: '',
      origin: 'https://connect.dovo.studio',
    })
    const connected = applySnapshotDelta(baseline, (await phone.wait('delta')).delta)
    expect(connected.internet).toEqual({
      enabled: true,
      connected: true,
      error: '',
      origin: 'https://connect.dovo.studio',
    })
    phone.frames.length = 0
    runtime.services.peers.relay.set({
      urls: ['turns:relay.example.com:5349?transport=tcp'],
      username: 'private-username',
      credential: 'private-password',
    })
    const relayDelta = await phone.wait('delta')
    const configured = applySnapshotDelta(connected, relayDelta.delta)
    expect(configured.relaySettings).toEqual({
      mode: 'custom',
      connectionMode: 'automatic',
      configured: true,
      urls: ['turns:relay.example.com:5349?transport=tcp'],
    })
    expect(JSON.stringify(relayDelta)).not.toContain('private-password')
    expect(JSON.stringify(relayDelta)).not.toContain('private-username')
    expect(configured.internetSetupSupported).toBe(!accountDerived)
    expect(configured.relaySetupSupported).toBe(!accountDerived)
  },
)

it('keeps a snapshot revision paired with the workspace captured before asynchronous preparation', async () => {
  const { Effect } = await import('effect')
  const { runtimeSnapshot } = await import('./support/runtime-snapshot.js')
  const { runtime } = await setup()
  let release: (value: undefined) => void = () => {}
  const waiting = new Promise<undefined>((resolve) => {
    release = resolve
  })
  const available = vi.spyOn(runtime.services.scratch, 'available').mockReturnValue(waiting)
  cleanup.push(() => {
    available.mockRestore()
  })
  const revision = runtime.services.store.version()
  const pending = Effect.runPromise(runtimeSnapshot(runtime.services, { id: 'owner', owner: true }))
  await expect.poll(() => available.mock.calls.length).toBeGreaterThan(0)
  runtime.services.store.updateTask('task', (task) => ({ ...task, title: 'Newer workspace' }))
  release(undefined)
  const snapshot = await pending
  expect(snapshot.revision).toBe(revision)
  expect(snapshot.workspace.tasks[0]!.title).toBe('Task')
})

it('delivers project-copy progress without writing a workspace revision', async () => {
  const { runtime, open } = await setup()
  const client = await open(token, 5)
  client.socket.send(JSON.stringify({ type: 'resume' }))
  const baseline = await client.wait('snapshot')
  const list = vi.spyOn(runtime.services.projectTransfers, 'list').mockReturnValue([
    {
      id: 'copy',
      repositoryId: 'project',
      targetId: 'other',
      targetName: 'Other computer',
      transport: 'p2p',
      state: 'copying',
      bytes: 250,
      totalBytes: 1000,
      updatedAt: Date.now(),
    },
  ])
  cleanup.push(() => {
    list.mockRestore()
  })
  runtime.services.projectTransfers.revision++
  const delta = await client.wait('delta')
  const next = applySnapshotDelta(baseline.snapshot, delta.delta)
  expect(next.revision).toBe(baseline.snapshot.revision)
  expect(next.projectTransfers?.[0]).toMatchObject({ state: 'copying', bytes: 250 })
})

it('sends lightweight shells and only subscribed history, with safe replay per subscription', async () => {
  const { runtime, open } = await setup()
  runtime.services.store.update((workspace) => ({
    ...workspace,
    tasks: [
      workspace.tasks[0]!,
      {
        ...runtime.services.store.task(workspace.tasks[0]!.id),
        id: 'other',
        draft: 'Unsent draft',
        messages: [
          { id: 'other-reply', role: 'assistant', text: 'Other secret history '.repeat(10000) },
        ],
      },
    ],
  }))
  const shell = await open(token, 4)
  shell.socket.send(JSON.stringify({ type: 'resume' }))
  const lightweight = await shell.wait('snapshot')
  expect(lightweight.snapshot.detailTaskIds).toEqual([])
  expect(lightweight.snapshot.workspace.tasks.every((task) => !task.messages.length)).toBe(true)
  expect(lightweight.snapshot.workspace.tasks[1]?.draft).toBe('Unsent draft')
  const detail = await open(token, 4, ['task'])
  detail.socket.send(
    JSON.stringify({ type: 'resume', epoch: lightweight.epoch, sequence: lightweight.sequence }),
  )
  const baseline = await detail.wait('snapshot')
  expect(baseline.epoch).not.toBe(lightweight.epoch)
  expect(baseline.snapshot.workspace.tasks[0]?.messages).toHaveLength(1)
  expect(baseline.snapshot.workspace.tasks[1]?.messages).toEqual([])
  runtime.services.store.updateTaskHistory('task', (task) => ({
    ...task,
    messages: task.messages.map((message) => ({ ...message, text: message.text + 'New output' })),
  }))
  const delta = await detail.wait('delta')
  expect(JSON.stringify(delta)).not.toContain('Other secret history')
  expect(
    applySnapshotDelta(baseline.snapshot, delta.delta).workspace.tasks[0]?.messages[0]?.text,
  ).toMatch(/New output$/)
  detail.socket.close()
  await once(detail.socket, 'close')
  const resumed = await open(token, 4, ['task'])
  resumed.socket.send(
    JSON.stringify({ type: 'resume', epoch: baseline.epoch, sequence: baseline.sequence }),
  )
  await resumed.wait('delta')
  await resumed.wait('heartbeat')
  expect(resumed.frames.some((frame) => frame.type === 'snapshot')).toBe(false)
})
it('deduplicates authenticated HTTP mutations after lost acknowledgements without overwriting newer edits', async () => {
  const { runtime } = await setup()
  const address = `http://127.0.0.1:${runtime.port}`
  const patch = {
    collection: 'tasks',
    id: 'task',
    changes: { title: { before: 'Task', after: 'Edited from phone' } },
  }
  const request = () =>
    fetch(`${address}/api/workspace`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Dovo-Mutation-Id': 'action',
      },
      body: JSON.stringify(patch),
    })
  const first = await request()
  expect(first.status).toBe(200)
  const response = await first.json()
  runtime.services.store.updateTask('task', (task) => ({ ...task, title: 'Newer desktop edit' }))
  const retried = await request()
  expect(retried.status).toBe(200)
  expect(await retried.json()).toEqual({ ...response, revision: runtime.services.store.version() })
  expect(runtime.services.store.task('task').title).toBe('Newer desktop edit')
})

it('omits tool output and raw events over HTTP and sync by default, and refreshes details on opt-in', async () => {
  const { runtime, open, address } = await setup()
  const payload = {
    turnId: 'turn',
    toolId: 'command',
    status: 'completed',
    event: {
      item: {
        command: 'pnpm test',
        aggregatedOutput: 'secret-output'.repeat(1000),
        raw: 'raw-provider-data',
      },
    },
  }
  runtime.services.activity.add('tool', 'task', 'Command', payload, 'command')
  const call = async (includeDetails?: boolean) => {
    const response = await fetch(`${address}/api/activity`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'task', kind: 'task-activity', includeDetails }),
    })
    expect(response.status).toBe(200)
    return decode((await import('@dovo/protocol')).activitySchema, await response.json())
  }
  const compact = await call()
  const full = await call(true)
  expect(compact.events[0]!.payload).toContain('pnpm test')
  expect(compact.events[0]!.payload).not.toContain('secret-output')
  expect(compact.events[0]!.payload).not.toContain('raw-provider-data')
  expect(full.events[0]!.payload).toContain('secret-output')
  expect(JSON.stringify(compact).length).toBeLessThan(JSON.stringify(full).length / 10)
  const client = await open()
  client.socket.send(JSON.stringify({ type: 'resume' }))
  await client.wait('snapshot')
  client.socket.send(JSON.stringify({ type: 'watch', scopes: ['task'] }))
  expect((await client.wait('activity')).events[0]!.payload).not.toContain('secret-output')
  client.frames.length = 0
  client.socket.send(JSON.stringify({ type: 'watch', scopes: ['task'], detailScopes: ['task'] }))
  expect((await client.wait('activity')).events[0]!.payload).toContain('secret-output')
  client.frames.length = 0
  client.socket.send(JSON.stringify({ type: 'watch', scopes: ['task'] }))
  expect((await client.wait('activity')).events[0]!.payload).not.toContain('secret-output')
  expect(
    runtime.services.activity.list('', 'task-activity', 0, 'task').events[0]!.payload,
  ).toContain('raw-provider-data')
})
it('pushes created artifacts through compact activity, retains them past later calls and removes expired tiles', async () => {
  const { startRuntimeSync, watchRuntimeActivity } = await import('@dovo/protocol')
  const { runtime, address } = await setup()
  runtime.services.preferences.save({ enableArtifacts: true, settledArtifactRetention: '7-days' })
  vi.stubGlobal('WebSocket', WebSocket)
  cleanup.push(() => {
    vi.unstubAllGlobals()
  })
  const connection = { address, token }
  let references: ReturnType<typeof artifactReferences> = []
  let count = 0
  let wire = ''
  cleanup.push(
    watchRuntimeActivity(connection, 'task', (events) => {
      references = events.flatMap((event) => artifactReferences(event.payload))
      count = events.length
      wire = JSON.stringify(events)
    }),
  )
  const sync = startRuntimeSync(connection, { onSnapshot: () => {} })
  cleanup.push(sync.stop)
  await expect.poll(() => sync.online()).toBe(true)
  const artifact = await runtime.services.artifacts.write({
    taskId: 'task',
    title: 'Live preview',
    format: 'html',
    content: '<p>Private artifact body</p>',
  })
  await expect.poll(() => references.map((reference) => reference.id)).toEqual([artifact.id])
  runtime.services.db
    .prepare('UPDATE activity SET time=? WHERE id=?')
    .run('2026-01-01T00:00:00Z', `artifact:${artifact.id}:1`)
  for (let index = 0; index < 120; index++)
    runtime.services.activity.add('tool', 'task', 'Later command', {}, `later-${index}`)
  await expect.poll(() => count).toBe(101)
  expect(references).toHaveLength(1)
  expect(wire).not.toContain('Private artifact body')
  runtime.services.store.updateTask('task', (task) => ({ ...task, archived: true }))
  expect(runtime.services.artifacts.prune(Date.now() + 8 * 86_400_000)).toBe(1)
  await expect.poll(() => references).toEqual([])
})

it('updates a shared client activity subscription when detail visibility changes', async () => {
  const { startRuntimeSync, watchRuntimeActivity } = await import('@dovo/protocol')
  const { runtime, address } = await setup()
  vi.stubGlobal('WebSocket', WebSocket)
  cleanup.push(() => {
    vi.unstubAllGlobals()
  })
  runtime.services.activity.add(
    'tool',
    'task',
    'Command',
    {
      turnId: 'turn',
      toolId: 'cmd',
      status: 'completed',
      event: { item: { command: 'pwd', aggregatedOutput: 'full-client-output' } },
    },
    'command',
  )
  const connection = { address, token }
  let latest = ''
  const sync = startRuntimeSync(connection, { onSnapshot: () => {} })
  cleanup.push(sync.stop)
  let stop = watchRuntimeActivity(connection, 'task', (events) => {
    latest = events[0]?.payload ?? ''
  })
  await expect.poll(() => latest.includes('pwd')).toBe(true)
  expect(latest).not.toContain('full-client-output')
  stop()
  stop = watchRuntimeActivity(
    connection,
    'task',
    (events) => {
      latest = events[0]?.payload ?? ''
    },
    true,
  )
  await expect.poll(() => latest.includes('full-client-output')).toBe(true)
  stop()
  stop = watchRuntimeActivity(connection, 'task', (events) => {
    latest = events[0]?.payload ?? ''
  })
  cleanup.push(() => stop())
  await expect
    .poll(() => latest.includes('pwd') && !latest.includes('full-client-output'))
    .toBe(true)
})

it('avoids repeated idle defaults, devices and job projections and observes service invalidation', async () => {
  const { runtime, open } = await setup()
  const client = await open()
  client.socket.send(JSON.stringify({ type: 'resume' }))
  await client.wait('snapshot')
  const s = runtime.services
  const listJobs = vi.spyOn(s.jobs, 'list')
  const listDevices = vi.spyOn(s.devices, 'list')
  const prepare = vi.spyOn(s.db, 'prepare')
  try {
    await new Promise((resolve) => setTimeout(resolve, 650))
    expect(listJobs).not.toHaveBeenCalled()
    expect(listDevices).not.toHaveBeenCalled()
    expect(
      prepare.mock.calls.filter(([sql]) =>
        /provisional_devices|FROM documents WHERE id =/.test(sql),
      ),
    ).toHaveLength(0)
    s.defaults.save({
      ...s.defaults.get(),
      harness: { ...s.defaults.get().harness, model: 'sync-invalidated' },
    })
    s.devices.add('New device', 'new-device-token')
    const delta = await client.wait('delta')
    expect(JSON.stringify(delta)).toContain('sync-invalidated')
    expect(JSON.stringify(delta)).toContain('New device')
  } finally {
    listJobs.mockRestore()
    listDevices.mockRestore()
    prepare.mockRestore()
  }
})

it('shares activity preparation across clients, skips unrelated updates and releases the last subscriber', async () => {
  const { runtime, open } = await setup()
  const clients = await Promise.all([open(), open(), open()])
  const list = vi.spyOn(runtime.services.activity, 'list')
  for (const client of clients) {
    client.socket.send(JSON.stringify({ type: 'resume' }))
    await client.wait('snapshot')
    client.socket.send(JSON.stringify({ type: 'watch', scopes: ['task'] }))
    await client.wait('activity')
  }
  expect(list).toHaveBeenCalledTimes(1)
  list.mockClear()
  for (let index = 0; index < 5; index++)
    runtime.services.activity.add('tool', 'child', 'Child output')
  await new Promise((resolve) => setTimeout(resolve, 650))
  expect(list).not.toHaveBeenCalled()
  for (const client of clients) client.frames.length = 0
  runtime.services.activity.add('tool', 'task', 'Updated command', {}, 'command')
  for (const client of clients) expect((await client.wait('activity')).order).toEqual(['command'])
  expect(list).toHaveBeenCalledTimes(1)
  await Promise.all(
    clients.map(async (client) => {
      const closed = once(client.socket, 'close')
      client.socket.terminate()
      await closed
    }),
  )
  const next = await open()
  next.socket.send(JSON.stringify({ type: 'resume' }))
  await next.wait('snapshot')
  next.socket.send(JSON.stringify({ type: 'watch', scopes: ['task'] }))
  expect((await next.wait('activity')).order).toEqual(['command'])
  expect(list).toHaveBeenCalledTimes(2)
})
it('automatically reconciles stale patches and protects the durable recovery endpoint', async () => {
  const { runtime, address } = await setup()
  const response = await fetch(`${address}/api/workspace`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      collection: 'tasks',
      id: 'task',
      changes: {
        title: { before: 'Outdated', after: 'Local title' },
        draft: { before: '', after: 'Independent draft' },
      },
    }),
  })
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ reconciled: true })
  expect(runtime.services.store.task('task')).toMatchObject({
    title: 'Task',
    draft: 'Independent draft',
  })
  expect((await fetch(`${address}/api/workspace/recovered-edits`)).status).toBe(401)
  const recovered = await fetch(`${address}/api/workspace/recovered-edits`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  expect(recovered.status).toBe(200)
  expect(await recovered.json()).toMatchObject({
    edits: [{ patch: { changes: { title: { after: 'Local title' } } } }],
  })
})
it('settles rejected edits durably and lets the next independent HTTP edit proceed', async () => {
  const { runtime, address } = await setup()
  runtime.services.store.updateTask('task', (task) => ({ ...task, status: 'running' }))
  const patch = {
    collection: 'tasks',
    id: 'task',
    changes: {
      title: { before: 'Task', after: 'Local title' },
      agentId: { before: '', after: 'local-agent' },
    },
  }
  const request = (input: unknown, id: string) =>
    fetch(`${address}/api/workspace`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Dovo-Mutation-Id': id,
      },
      body: JSON.stringify(input),
    })
  const rejected = await request(patch, 'rejected')
  expect(rejected.status).toBe(200)
  expect(await rejected.json()).toMatchObject({
    outcome: 'rejected',
    reason: 'Stop the active turn before changing task settings',
    recoveryId: expect.any(String),
  })
  expect(runtime.services.store.task('task').title).toBe('Task')
  expect(runtime.services.store.recoveredEdits()).toHaveLength(1)
  expect(runtime.services.store.recoveredEdits()[0].patch).toEqual(patch)
  const next = await request(
    {
      collection: 'tasks',
      id: 'task',
      changes: { title: { before: 'Task', after: 'Independent title' } },
    },
    'next',
  )
  expect(next.status).toBe(200)
  expect(runtime.services.store.task('task').title).toBe('Independent title')
  const again = await request(patch, 'rejected')
  expect(await again.json()).toMatchObject({ outcome: 'rejected' })
  expect(runtime.services.store.recoveredEdits()).toHaveLength(1)
})
it('acknowledges retries after value reversal and deletion without repeating the operation', async () => {
  const { runtime, address } = await setup()
  const input = {
    collection: 'tasks',
    id: 'task',
    changes: { title: { before: 'Task', after: 'B' } },
  }
  const request = () =>
    fetch(`${address}/api/workspace`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'X-Dovo-Mutation-Id': 'aba',
      },
      body: JSON.stringify(input),
    })
  expect((await request()).status).toBe(200)
  runtime.services.store.updateTask('task', (task) => ({ ...task, title: 'Task' }))
  expect((await request()).status).toBe(200)
  expect(runtime.services.store.task('task').title).toBe('Task')
  runtime.services.store.update((workspace) => ({ ...workspace, tasks: [] }))
  expect((await request()).status).toBe(200)
  expect(runtime.services.store.get().tasks).toEqual([])
})
it('archives conflicts even when another field makes the complete edit invalid', async () => {
  const { runtime, address } = await setup()
  const input = {
    collection: 'tasks',
    id: 'task',
    changes: {
      title: { before: 'Outdated', after: 'Local' },
      pinned: { before: null, after: 'not-a-boolean' },
    },
  }
  const response = await fetch(`${address}/api/workspace`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Dovo-Mutation-Id': 'invalid-compound',
    },
    body: JSON.stringify(input),
  })
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ outcome: 'rejected' })
  expect(runtime.services.store.recoveredEdits()[0].patch).toEqual(input)
  expect(runtime.services.store.task('task').title).toBe('Task')
})

it('exposes older recovery pages and rejects invalid cursors', async () => {
  const { runtime, address } = await setup()
  for (let index = 0; index < 102; index++)
    runtime.services.store.preserveEdit(
      {
        collection: 'tasks',
        id: 'task',
        changes: { title: { before: 'Before', after: String(index) } },
      },
      null,
    )
  const headers = { Authorization: `Bearer ${token}` }
  const first = decode(
    workspaceRecoveriesSchema,
    await (await fetch(`${address}/api/workspace/recovered-edits`, { headers })).json(),
  )
  expect(first.edits).toHaveLength(100)
  expect(first.nextCursor).toBeDefined()
  const second = decode(
    workspaceRecoveriesSchema,
    await (
      await fetch(`${address}/api/workspace/recovered-edits?cursor=${first.nextCursor}`, {
        headers,
      })
    ).json(),
  )
  expect(second.edits).toHaveLength(2)
  expect(second.nextCursor).toBeUndefined()
  expect(new Set([...first.edits, ...second.edits].map((edit) => edit.id)).size).toBe(102)
  expect(
    (await fetch(`${address}/api/workspace/recovered-edits?cursor=NaN`, { headers })).status,
  ).toBe(400)
})

it('streams local changes without exposing stored foreign history', async () => {
  const { runtime, open } = await setup()
  const { ThreadReplicationJournal } = await import('../storage/thread-replication-journal.js')
  const journal = new ThreadReplicationJournal(runtime.services.db, runtime.services.runtimeId)
  const identity = { ownerRuntimeId: 'foreign', threadId: 'task' }
  journal.record({
    ...identity,
    kind: 'thread',
    ownerName: 'Other computer',
    projectName: 'Project',
    createdAt: '2026-01-01',
    status: 'running',
    historyRevision: 0,
    removed: false,
  })
  journal.record({ ...identity, kind: 'title', value: 'Foreign conversation' })
  const client = await open(token, 5, [], true)
  client.socket.send(JSON.stringify({ type: 'resume' }))
  const baseline = await client.wait('snapshot')
  expect(baseline.snapshot.workspace.tasks.every((task) => !task.replica)).toBe(true)
  expect(baseline.snapshot.threadReplicationVersion).toBeUndefined()
  runtime.services.store.updateTask('task', (task) => ({ ...task, title: 'Local change' }))
  const delta = await client.wait('delta')
  const next = applySnapshotDelta(baseline.snapshot, delta.delta)
  expect(next.workspace.tasks.map((task) => task.title)).toEqual(['Local change'])
  expect(runtime.services.threadArchive.read('foreign', 'task').task.title).toBe(
    'Foreign conversation',
  )
})

it('streams format 8 keyed collection deltas, minimal message appends, and 0-RTT autoResume over WebSocket', async () => {
  const { runtime, address } = await setup()
  runtime.services.store.update((ws) => ({
    ...ws,
    repositories: Array.from({ length: 4 }, (_, index) => ({
      id: `repo-${index}`,
      name: `Repo ${index}`,
      path: `/tmp/repo-${index}`,
      branch: 'main',
      kind: 'folder' as const,
    })),
  }))

  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const firstTicketRes = await fetch(
    `${address}/api/sync/ticket?format=4&subscriptions=live&incremental=1&files=1&collections=1&autoResume=1&task=task`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ scopes: ['task'] }),
    },
  )
  const firstTicket = await firstTicketRes.json()
  expect(firstTicket.format).toBe(8)
  expect(firstTicket.autoResume).toBe(true)
  expect(firstTicket.identityProbe).toBe(true)

  const connect = (ticket: string) => {
    const socket = new WebSocket(`${address.replace(/^http/, 'ws')}/ws/sync?ticket=${ticket}`)
    const frames: Array<Record<string, unknown>> = []
    socket.on('message', (data) => {
      const text = (
        Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data)
      ).toString('utf8')
      frames.push(JSON.parse(text))
    })
    const waitFor = async (predicate: (frame: Record<string, unknown>) => boolean) => {
      const deadline = Date.now() + 3000
      while (Date.now() < deadline) {
        const hit = frames.find(predicate)
        if (hit) return hit
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      throw new Error(
        `Timed out waiting for frame; got ${JSON.stringify(frames.map((f) => f.type))}`,
      )
    }
    return { socket, frames, waitFor }
  }

  // Client sends ZERO frames on open — server immediately pushes baseline snapshot + heartbeat.
  const first = connect(firstTicket.ticket)
  const baselineFrame = await first.waitFor((f) => f.type === 'snapshot')
  const baseline = baselineFrame.snapshot as ReturnType<typeof applySnapshotDelta>
  const epoch = String(baselineFrame.epoch)
  const seq1 = Number(baselineFrame.sequence)

  // Mutate 1 of 4 repositories and verify keyed delta omits the 3 unchanged repos.
  runtime.services.store.update((ws) => ({
    ...ws,
    repositories: ws.repositories.map((repo) =>
      repo.id === 'repo-0' ? { ...repo, branch: 'perf/format-8' } : repo,
    ),
  }))
  const deltaFrame = await first.waitFor((f) => f.type === 'delta')
  const delta = deltaFrame.delta as {
    workspace?: { repositories?: unknown; repositoriesDelta?: { changes: Array<{ id: string }> } }
  }
  expect(delta.workspace?.repositories).toBeUndefined()
  expect(delta.workspace?.repositoriesDelta?.changes.map((r) => r.id)).toEqual(['repo-0'])
  const afterDelta = applySnapshotDelta(baseline, delta as Parameters<typeof applySnapshotDelta>[1])
  expect(afterDelta.workspace.repositories.find((r) => r.id === 'repo-0')?.branch).toBe(
    'perf/format-8',
  )
  first.socket.close()

  // Reconnect with 0-RTT autoResume passing the baseline cursor (seq1): server immediately replays
  // only the delta without waiting for a client resume frame or resending the full snapshot.
  const secondTicketRes = await fetch(
    `${address}/api/sync/ticket?format=4&subscriptions=live&incremental=1&files=1&collections=1&autoResume=1&task=task`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ resume: { epoch, sequence: seq1 } }),
    },
  )
  const secondTicket = await secondTicketRes.json()
  const second = connect(secondTicket.ticket)
  const replay = await second.waitFor((f) => f.type === 'delta')
  expect(second.frames.some((f) => f.type === 'snapshot')).toBe(false)
  expect(
    applySnapshotDelta(baseline, replay.delta as Parameters<typeof applySnapshotDelta>[1]).workspace
      .repositories[0]?.branch,
  ).toBe('perf/format-8')
  second.socket.close()
})

it('pushes live deltas promptly for thread groups, session grants, access requests, and preferences', async () => {
  const { runtime, address } = await setup()
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const ticketRes = await fetch(
    `${address}/api/sync/ticket?format=4&subscriptions=live&incremental=1&files=1&collections=1&autoResume=1&task=task`,
    { method: 'POST', headers, body: '{}' },
  )
  const { ticket } = (await ticketRes.json()) as { ticket: string }
  const socket = new WebSocket(`${address.replace(/^http/, 'ws')}/ws/sync?ticket=${ticket}`)
  cleanup.push(() => socket.close())
  const frames: Array<Record<string, unknown>> = []
  socket.on('message', (raw) => {
    const text = (
      Buffer.isBuffer(raw) ? raw : Array.isArray(raw) ? Buffer.concat(raw) : Buffer.from(raw)
    ).toString('utf8')
    frames.push(JSON.parse(text) as Record<string, unknown>)
  })
  const waitForDelta = async (afterCount: number) => {
    const deadline = Date.now() + 2500
    while (Date.now() < deadline) {
      const deltas = frames.filter((f) => f.type === 'delta')
      if (deltas.length > afterCount) return deltas[deltas.length - 1]!
      await new Promise((resolve) => setTimeout(resolve, 15))
    }
    throw new Error(`Timed out waiting for delta > ${afterCount}`)
  }
  const waitForBaseline = async () => {
    const deadline = Date.now() + 2500
    while (Date.now() < deadline) {
      const base = frames.find((f) => f.type === 'snapshot')
      if (base) return base.snapshot as ReturnType<typeof applySnapshotDelta>
      await new Promise((resolve) => setTimeout(resolve, 15))
    }
    throw new Error('Timed out waiting for baseline')
  }
  let current = await waitForBaseline()

  // 1. Thread group mutation triggers sync immediately (not waiting 15s)
  runtime.services.threadGroups.create({ name: 'Release Ops', pinned: true, members: [] })
  const d1 = await waitForDelta(0)
  current = applySnapshotDelta(current, d1.delta as Parameters<typeof applySnapshotDelta>[1])
  expect(current.threadGroups?.some((g) => g.name === 'Release Ops')).toBe(true)

  // 2. Session grant mutation triggers sync immediately
  const granted = runtime.services.sessionGrants.grantForSession({
    taskId: 'task',
    toolPattern: 'read_file',
    actionKind: 'ordinary',
  })
  expect(granted.granted).toBe(true)
  const d2 = await waitForDelta(1)
  current = applySnapshotDelta(current, d2.delta as Parameters<typeof applySnapshotDelta>[1])
  expect(current.activeSessionGrants?.some((g) => g.toolPattern === 'read_file')).toBe(true)

  // 3. Preferences mutation triggers sync immediately
  runtime.services.preferences.save({ suggestNextPrompt: !current.promptSuggestionsEnabled })
  const d3 = await waitForDelta(2)
  current = applySnapshotDelta(current, d3.delta as Parameters<typeof applySnapshotDelta>[1])
  expect(current.promptSuggestionsEnabled).toBe(
    runtime.services.preferences.get().suggestNextPrompt,
  )

  // 4. Session lifecycle handoff triggers sync immediately (not waiting 15s)
  runtime.services.sessionLifecycle.handoffToTerminal({
    taskId: 'task',
    threadIdle: true,
    queueEmptyOrPaused: true,
    providerSupportsResume: true,
    terminalId: 'term-1',
    providerSessionId: 'sess-1',
    transcriptWatermark: 10,
  })
  const d4 = await waitForDelta(3)
  current = applySnapshotDelta(current, d4.delta as Parameters<typeof applySnapshotDelta>[1])
  expect(current.threadExecutionOwners?.task?.kind).toBe('interactive-pty')

  runtime.services.sessionLifecycle.returnFromTerminal({
    taskId: 'task',
    ptyProcessExited: true,
    watermarkCommitted: true,
  })
  const d5 = await waitForDelta(4)
  current = applySnapshotDelta(current, d5.delta as Parameters<typeof applySnapshotDelta>[1])
  expect(current.threadExecutionOwners?.task).toBeUndefined()

  // 5. Completion watch cache stays accurate across register / claim / cancel
  expect(runtime.services.dailyErgonomics.hasActiveCompletionWatches()).toBe(false)
  const watch = runtime.services.dailyErgonomics.registerCompletionWatch({
    callerTaskId: 'task',
    targetTaskId: 'other-task',
  })
  expect(runtime.services.dailyErgonomics.hasActiveCompletionWatches()).toBe(true)
  expect(runtime.services.dailyErgonomics.hasActiveCompletionWatchFor('other-task')).toBe(true)
  expect(runtime.services.dailyErgonomics.cancelCompletionWatch(watch.id)).toBe(true)
  expect(runtime.services.dailyErgonomics.hasActiveCompletionWatches()).toBe(false)

  socket.close()
})

it('deduplicates concurrent full runtimeSnapshot builds across views with distinct taskIds', async () => {
  const { runtime, open } = await setup()
  runtime.services.store.update((workspace) => ({
    ...workspace,
    tasks: [
      ...workspace.tasks,
      {
        id: 'task-b',
        title: 'Task B',
        agentId: '',
        repositoryId: '',
        status: 'draft',
        createdAt: '2026-10-01',
        messages: [{ id: 'mb', role: 'assistant', text: 'Body B' }],
        files: [],
        draft: '',
        example: false,
      },
      {
        id: 'task-c',
        title: 'Task C',
        agentId: '',
        repositoryId: '',
        status: 'draft',
        createdAt: '2026-10-01',
        messages: [{ id: 'mc', role: 'assistant', text: 'Body C' }],
        files: [],
        draft: '',
        example: false,
      },
    ],
  }))
  const tokenB = 'runtime-sync-view-b-token-with-at-least-32-characters'
  const tokenC = 'runtime-sync-view-c-token-with-at-least-32-characters'
  runtime.services.devices.add('Device B', tokenB)
  runtime.services.devices.add('Device C', tokenC)

  const a = await open(token, 4, ['task'], true, true)
  const b = await open(tokenB, 4, ['task-b'], true, true)
  const c = await open(tokenC, 4, ['task-c'], true, true)
  for (const client of [a, b, c]) client.socket.send(JSON.stringify({ type: 'resume' }))
  await Promise.all([a.wait('heartbeat'), b.wait('heartbeat'), c.wait('heartbeat')])
  a.frames.length = 0
  b.frames.length = 0
  c.frames.length = 0

  let releaseFirst!: () => void
  const firstHold = new Promise<void>((resolve) => {
    releaseFirst = resolve
  })
  const origAvailable = runtime.services.scratch.available.bind(runtime.services.scratch)
  let holdFirst = false
  let availableCalls = 0
  const availableSpy = vi
    .spyOn(runtime.services.scratch, 'available')
    .mockImplementation(async () => {
      availableCalls++
      if (holdFirst) {
        holdFirst = false
        await firstHold
      }
      return origAvailable()
    })
  const devicesSpy = vi.spyOn(runtime.services.devices, 'list')
  cleanup.push(() => {
    releaseFirst()
    availableSpy.mockRestore()
    devicesSpy.mockRestore()
  })

  // Task-only updates reuse lastOwnerSnapshot across all 3 views (0 full runtimeSnapshot builds).
  runtime.services.store.updateTask('task', (t) => ({ ...t, title: 'Reproject Check' }))
  await Promise.all([a.wait('delta'), b.wait('delta'), c.wait('delta')])
  expect(devicesSpy).toHaveBeenCalledTimes(0)
  a.frames.length = 0
  b.frames.length = 0
  c.frames.length = 0
  availableCalls = 0
  holdFirst = true

  // A non-task state change visible to all devices invalidates stateSignature; inflightBase
  // deduplicates the 3 views into a single full runtimeSnapshot() build while the other 2 reproject.
  const currentPrefs = runtime.services.preferences.get()
  runtime.services.preferences.save({
    ...currentPrefs,
    enableCodeReviews: !currentPrefs.enableCodeReviews,
  })
  await expect.poll(() => availableCalls).toBeGreaterThanOrEqual(1)
  // Give the tick loop time to dispatch all 3 views for the same revision while the base build is in flight.
  await new Promise((resolve) => setTimeout(resolve, 60))
  releaseFirst()

  await Promise.all([a.wait('delta'), b.wait('delta'), c.wait('delta')])
  // Only one full runtimeSnapshot() base build should execute; the other 2 views reproject from it.
  expect(devicesSpy).toHaveBeenCalledTimes(1)
})

it('delivers heartbeats independently while a client is backed up or a slow refresh is in flight', async () => {
  const { runtime, open } = await setup()
  const buffers = new Map<WebSocket, number>()
  const serverSockets = new Set<WebSocket>()
  const bufferedSpy = vi
    .spyOn(WebSocket.prototype, 'bufferedAmount', 'get')
    .mockImplementation(function (this: WebSocket) {
      serverSockets.add(this)
      return buffers.get(this) ?? 0
    })
  const realNow = Date.now.bind(Date)
  let offsetMs = 0
  const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + offsetMs)
  cleanup.push(() => {
    bufferedSpy.mockRestore()
    nowSpy.mockRestore()
  })

  const client = await open(token, 5, ['task'], true, true)
  client.socket.send(JSON.stringify({ type: 'resume' }))
  const baseline = await client.wait('snapshot')
  await client.wait('heartbeat')
  const serverSocket = [...serverSockets][0]!
  client.frames.length = 0

  // Back up the socket past the 64 KB writable() gate (well below 16 MB bufferLimit).
  buffers.set(serverSocket, 128 * 1024)
  runtime.services.store.updateTask('task', (t) => ({ ...t, title: 'Blocked Delta' }))
  offsetMs += 16_000
  const hb = await client.wait('heartbeat')
  expect(hb.epoch).toBe(baseline.epoch)
  expect(hb.sequence).toBe(baseline.sequence)
  expect(client.frames.filter((f) => f.type === 'delta')).toHaveLength(0)

  // Now drain the socket and stall refresh() in flight; heartbeats must still arrive on schedule.
  buffers.set(serverSocket, 0)
  await client.wait('delta')
  const latestSeq = client.frames.filter((f) => f.type === 'delta').at(-1)!.sequence
  client.frames.length = 0

  let releaseRefresh!: () => void
  const refreshHold = new Promise<void>((resolve) => {
    releaseRefresh = resolve
  })
  const origAvailable = runtime.services.scratch.available.bind(runtime.services.scratch)
  let holdNext = true
  const availableSpy = vi
    .spyOn(runtime.services.scratch, 'available')
    .mockImplementation(async () => {
      if (holdNext) {
        holdNext = false
        await refreshHold
      }
      return origAvailable()
    })
  cleanup.push(() => {
    releaseRefresh()
    availableSpy.mockRestore()
  })

  runtime.services.store.updateTask('task', (t) => ({ ...t, title: 'Slow Refresh' }))
  await expect.poll(() => !holdNext).toBe(true)
  offsetMs += 16_000
  const stalledHb = await client.wait('heartbeat')
  expect(stalledHb.epoch).toBe(baseline.epoch)
  expect(stalledHb.sequence).toBe(latestSeq)
  releaseRefresh()
  await client.wait('delta')
})

it('catches up a slightly lagging client via replay before sending a selection delta on thread switch', async () => {
  const { runtime, open } = await setup()
  runtime.services.store.update((workspace) => ({
    ...workspace,
    tasks: [
      ...workspace.tasks,
      {
        id: 'other',
        title: 'Other thread',
        repositoryId: workspace.tasks[0]!.repositoryId,
        agentId: '',
        status: 'done',
        createdAt: '2026-12-10T10:00:00.000Z',
        draft: '',
        example: false,
        files: [],
        messages: [{ id: 'other-msg', role: 'assistant', text: 'Hello from other thread' }],
      },
    ],
  }))
  const buffers = new Map<WebSocket, number>()
  const serverSockets = new Set<WebSocket>()
  const bufferedSpy = vi
    .spyOn(WebSocket.prototype, 'bufferedAmount', 'get')
    .mockImplementation(function (this: WebSocket) {
      serverSockets.add(this)
      return buffers.get(this) ?? 0
    })
  cleanup.push(() => bufferedSpy.mockRestore())

  // Two clients share the initial view so client A can advance view.sequence while client B lags.
  const fast = await open(token, 5, ['task'], true, true)
  fast.socket.send(JSON.stringify({ type: 'resume' }))
  await fast.wait('snapshot')
  await fast.wait('heartbeat')
  const fastSocket = [...serverSockets][0]!

  const lagging = await open(token, 5, ['task'], true, true)
  lagging.socket.send(JSON.stringify({ type: 'resume' }))
  await lagging.wait('snapshot')
  await lagging.wait('heartbeat')
  const laggingSocket = [...serverSockets].find((s) => s !== fastSocket)!
  lagging.frames.length = 0

  // Backpressure laggingSocket while fast advances the shared view by 1 delta.
  buffers.set(laggingSocket, 128 * 1024)
  runtime.services.store.updateTask('task', (t) => ({ ...t, title: 'Updated while lagging' }))
  await fast.wait('delta')
  expect(lagging.frames.filter((f) => f.type === 'delta')).toHaveLength(0)

  // Drain laggingSocket and switch to 'other': server should replay the 1 missed delta and send
  // a compact `selection` frame instead of falling back to a full `snapshot` baseline.
  buffers.set(laggingSocket, 0)
  lagging.socket.send(
    JSON.stringify({
      type: 'watch',
      tasks: ['other'],
      selectionDelta: true,
      scopes: ['other'],
      watchId: 1,
    }),
  )
  const selection = await lagging.wait('selection')
  expect(selection.type).toBe('selection')
  expect(lagging.frames.filter((f) => f.type === 'snapshot')).toHaveLength(0)
  expect(lagging.frames.some((f) => f.type === 'delta')).toBe(true)
})

it('reuses fast snapshot reprojection on thread switch even after 15s idle', async () => {
  const { runtime, open } = await setup()
  runtime.services.store.update((workspace) => ({
    ...workspace,
    tasks: [
      ...workspace.tasks,
      {
        id: 'other',
        title: 'Other thread',
        repositoryId: workspace.tasks[0]!.repositoryId,
        agentId: '',
        status: 'done',
        createdAt: '2026-12-10T10:00:00.000Z',
        draft: '',
        example: false,
        files: [],
        messages: [{ id: 'other-msg', role: 'assistant', text: 'Idle switch reply' }],
      },
    ],
  }))
  const client = await open(token, 6, ['task'], true, true)
  client.socket.send(JSON.stringify({ type: 'resume' }))
  await client.wait('snapshot')
  await client.wait('heartbeat')

  const sampleSpy = vi.spyOn(runtime.services.hostResources, 'sample')
  const baseNow = Date.now()
  const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(baseNow + 20_000)
  cleanup.push(() => {
    nowSpy.mockRestore()
    sampleSpy.mockRestore()
  })

  client.socket.send(
    JSON.stringify({
      type: 'watch',
      tasks: ['other'],
      selectionDelta: true,
      scopes: ['other'],
      watchId: 1,
    }),
  )
  const selection = await client.wait('selection')
  expect(selection.type).toBe('selection')
  // Thread selection must reproject instead of blocking on a full runtimeSnapshot().
  expect(sampleSpy).not.toHaveBeenCalled()
})

it.each([
  { client: 'iOS', socket: { perMessageDeflate: false }, binary: true },
  { client: 'browser', socket: {}, binary: false },
])('sends compressed live sync to a $client client with the same result', async (options) => {
  const { startRuntimeSync, watchRuntimeTask } = await import('@dovo/protocol')
  const { runtime, address } = await setup()
  const history = Array.from({ length: 30 }, (_, index) => ({
    id: `m${index}`,
    role: 'assistant' as const,
    text: `Réponse ${index} 🚀 ${'the runtime keeps each thread on its own computer '.repeat(20)}`,
  }))
  runtime.services.store.updateTaskHistory('task', (task) => ({ ...task, messages: history }))
  let received = 0
  const kinds = new Set<string>()
  vi.stubGlobal(
    'WebSocket',
    class extends WebSocket {
      constructor(url: string) {
        super(url, options.socket)
        this.on('upgrade', (response) =>
          response.socket.on('data', (chunk: Buffer) => (received += chunk.length)),
        )
        this.on('message', (_data, isBinary) => kinds.add(isBinary ? 'binary' : 'text'))
      }
    },
  )
  cleanup.push(() => {
    vi.unstubAllGlobals()
  })
  const connection = { address, token }
  cleanup.push(watchRuntimeTask(connection, 'task'))
  let snapshot: import('@dovo/protocol').RuntimeSnapshot | undefined
  const sync = startRuntimeSync(connection, { onSnapshot: (value) => (snapshot = value) })
  cleanup.push(sync.stop)
  await expect.poll(() => sync.online()).toBe(true)
  let text = ''
  for (let index = 0; index < 40; index++) {
    text += `Zeile ${index} für token 🧪\n`
    runtime.services.store.updateTaskHistory('task', (task) => ({
      ...task,
      messages: [...history, { id: 'live', role: 'assistant', text }],
    }))
    await new Promise((done) => setTimeout(done, 5))
  }
  await expect.poll(() => snapshot?.workspace.tasks[0]?.messages.at(-1)?.text).toBe(text)
  expect(snapshot!.workspace.tasks[0]!.messages.map((message) => message.text)).toEqual([
    ...history.map((message) => message.text),
    text,
  ])
  expect([...kinds]).toEqual([options.binary ? 'binary' : 'text'])
  // The plain snapshot alone has more than 30 KB of message text.
  expect(received).toBeLessThan(16 * 1024)
})

async function threadTraffic() {
  const { startRuntimeSync, watchRuntimeTask, watchRuntimeActivity, createActivityCompactor } =
    await import('@dovo/protocol')
  const { runtime, address } = await setup()
  runtime.services.store.update((workspace) => ({
    ...workspace,
    tasks: ['task', 'other'].map((id) => ({
      id,
      title: id,
      agentId: '',
      repositoryId: '',
      status: 'draft' as const,
      createdAt: '2026-12-25',
      files: [],
      draft: '',
      example: false,
      messages: [{ id: `${id}-reply`, role: 'assistant' as const, text: 'Ready' }],
    })),
  }))
  const tool = (scope: string, id: string, status: string) =>
    runtime.services.activity.add(
      'tool',
      scope,
      'Command',
      { turnId: 'turn', toolId: id, status, command: `check ${id}` },
      `${scope}-${id}`,
    )
  for (const scope of ['task', 'other'])
    for (let index = 0; index < 100; index++) tool(scope, `call-${index}`, 'completed')
  const frames: SyncFrame[] = []
  let characters = 0
  vi.stubGlobal(
    'WebSocket',
    class extends WebSocket {
      constructor(url: string) {
        super(url)
        this.on('message', (raw) => {
          if (!Buffer.isBuffer(raw)) return
          characters += raw.length
          frames.push(decode(syncFrameSchema, JSON.parse(raw.toString('utf8'))))
        })
      }
    },
  )
  cleanup.push(() => {
    vi.unstubAllGlobals()
  })
  const connection = { address, token }
  let snapshot: import('@dovo/protocol').RuntimeSnapshot | undefined
  let events: Array<{ id: string }> = []
  const start = () => {
    const sync = startRuntimeSync(connection, { onSnapshot: (value) => (snapshot = value) })
    cleanup.push(sync.stop)
    return sync
  }
  const open = (scope: string) => {
    const task = watchRuntimeTask(connection, scope)
    const activity = watchRuntimeActivity(connection, scope, (next) => (events = next))
    const close = () => {
      activity()
      task()
    }
    cleanup.push(close)
    return close
  }
  const saved = (scope: string) =>
    createActivityCompactor()(runtime.services.activity.list('', 'task-activity', 0, scope).events)
  const shows = (scope: string) => expect.poll(() => events).toEqual(saved(scope))
  const measure = async (work: () => Promise<void>) => {
    frames.length = 0
    characters = 0
    await work()
    return characters
  }
  return { runtime, start, open, shows, tool, frames, measure, thread: () => snapshot }
}

it('resumes the activity of a revisited thread and of a new connection with only its changes', async () => {
  const { start, open, shows, tool, frames, measure } = await threadTraffic()
  const first = start()
  let close = open('task')
  await shows('task')
  const leave = async () => {
    close()
    close = open('other')
    await shows('other')
  }
  await leave()
  const unchanged = await measure(async () => {
    close()
    close = open('task')
    await shows('task')
  })
  expect(frames.filter((frame) => frame.type === 'activity')).toEqual([])
  expect(unchanged).toBeLessThan(1500)

  await leave()
  tool('task', 'call-3', 'failed')
  tool('task', 'call-new', 'running')
  const changed = await measure(async () => {
    close()
    close = open('task')
    await shows('task')
  })
  expect(frames.filter((frame) => frame.type === 'activity')).toEqual([])
  expect(changed).toBeLessThan(3000)

  first.stop()
  tool('task', 'call-offline', 'completed')
  const reconnected = await measure(async () => {
    start()
    await shows('task')
  })
  expect(frames.filter((frame) => frame.type === 'activity')).toEqual([])
  expect(reconnected).toBeLessThan(3000)
})

it('streams a reply and its tools within a wire budget and with exact decoded state', async () => {
  const { runtime, start, open, shows, tool, frames, measure, thread } = await threadTraffic()
  start()
  open('task')
  await shows('task')
  let text = 'Ready'
  const size = await measure(async () => {
    for (let index = 0; index < 20; index++) {
      text += ` token ${index}`
      runtime.services.store.updateTaskHistory('task', (task) => ({
        ...task,
        messages: [{ ...task.messages[0]!, text }],
      }))
      tool('task', `live-${index}`, 'running')
      await shows('task')
    }
    await expect.poll(() => thread()?.workspace.tasks[0]?.messages[0]?.text).toBe(text)
  })
  const deltas = frames.filter((frame) => frame.type === 'delta')
  expect(deltas.length).toBeGreaterThan(0)
  for (const frame of deltas) expect(frame.tag).toBeUndefined()
  // One repeated list of 100 event IDs alone has more than 1,200 characters.
  expect(size / 20).toBeLessThan(1200)
})

it('keeps snapshot tags and complete activity lists for clients without thread deltas', async () => {
  const { runtime, open } = await setup()
  const client = await open(token, 8, ['task'], true)
  client.socket.send(JSON.stringify({ type: 'resume' }))
  await client.wait('heartbeat')
  const watch = (scopes: string[]) =>
    client.socket.send(JSON.stringify({ type: 'watch', scopes, activityCursors: ['unknown.1'] }))
  for (const id of ['one', 'two']) runtime.services.activity.add('tool', 'task', 'Command', {}, id)
  watch(['task'])
  expect(await client.wait('activity')).not.toHaveProperty('cursor')
  runtime.services.activity.add('tool', 'task', 'Command', {}, 'three')
  const delta = await client.wait('activity-delta')
  expect(delta).not.toHaveProperty('cursor')
  expect([...(delta.delta.order ?? [])].sort()).toEqual(['one', 'three', 'two'])
  runtime.services.store.updateTask('task', (task) => ({ ...task, title: 'Renamed' }))
  expect((await client.wait('delta')).tag).toMatch(/^W\/"snapshot-/)
})

it('keeps text frames for a client which does not ask for compression', async () => {
  const { address } = await setup()
  const response = await fetch(`${address}/api/sync/ticket?format=4&task=task`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  })
  const ticket = decode(syncTicketSchema, await response.json())
  expect(ticket.deflateFrames).toBeUndefined()
  const socket = new WebSocket(
    `${address.replace('http:', 'ws:')}/ws/sync?ticket=${ticket.ticket}`,
    { perMessageDeflate: false },
  )
  cleanup.push(() => socket.terminate())
  const message = once(socket, 'message')
  await once(socket, 'open')
  socket.send(JSON.stringify({ type: 'resume' }))
  const [raw, isBinary] = await message
  expect(isBinary).toBe(false)
  expect(decode(syncFrameSchema, JSON.parse(String(raw))).type).toBe('snapshot')
})

it('does not emit an unhandledRejection when a shared base snapshot build fails or cancels', async () => {
  const { runtime, open } = await setup()
  const unhandled: unknown[] = []
  const onUnhandled = (reason: unknown) => {
    unhandled.push(reason)
  }
  process.on('unhandledRejection', onUnhandled)
  try {
    const spy = vi.spyOn(runtime.services.store, 'historyPage').mockImplementationOnce(() => {
      throw new Error('simulated history read failure')
    })
    const client = await open(token, 8, ['task'], true)
    client.socket.send(JSON.stringify({ type: 'resume' }))
    await new Promise((resolve) => setTimeout(resolve, 150))
    spy.mockRestore()
    expect(unhandled).toEqual([])
  } finally {
    process.off('unhandledRejection', onUnhandled)
  }
})
