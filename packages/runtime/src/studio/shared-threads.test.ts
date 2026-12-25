import { randomBytes, randomUUID } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import {
  decode,
  decryptSharedContent,
  mutableStruct,
  sharePacketSchema,
  sharingSigningKey,
  type SharePacket,
  type SharingWriterConfig,
} from '@dovo/protocol'
import { startRuntime } from '../index.js'
import { SharedThreads } from './shared-threads.js'
import { ManagedPolicy } from '../policy/managed-policy.js'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const key = () => randomBytes(32).toString('hex')
const putSchema = mutableStruct({ packet: sharePacketSchema })

async function setup() {
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'shared-thread-owner-token-at-least-thirty-two-characters',
    port: 0,
  })
  // The service's own interval would race the explicit ticks below.
  await runtime.services.sharedThreads.dispose()
  const { db, store, devices, artifacts, mcpApps } = runtime.services
  const writer = () =>
    new SharedThreads(
      db,
      store,
      devices,
      artifacts,
      () => runtime.services.artifactFeeds,
      mcpApps,
      () => false,
    )
  store.update((workspace) => ({
    ...workspace,
    tasks: [
      {
        id: 'task',
        title: 'Shared',
        repositoryId: 'repo',
        agentId: '',
        status: 'draft',
        createdAt: new Date().toISOString(),
        messages: [{ id: 'one', role: 'user', text: 'Hello' }],
        files: [],
        draft: '',
        example: false,
      },
    ],
  }))
  const config: SharingWriterConfig = {
    taskId: 'task',
    id: randomUUID(),
    origin: 'http://share.test',
    writerSecret: key(),
    contentKey: key(),
    signingSeed: key(),
    generation: randomUUID(),
  }
  const packets: SharePacket[] = []
  let generation = config.generation
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method === 'PUT' && typeof init.body === 'string')
        packets.push(decode(putSchema, JSON.parse(init.body)).packet)
      return Response.json({ generation, version: packets.length })
    }),
  )
  const published = () => {
    const packet = packets.at(-1)
    if (!packet) throw new Error('Nothing was published')
    return decryptSharedContent(config.id, packet, {
      contentKey: config.contentKey,
      signingKey: sharingSigningKey(config.signingSeed),
      suggestionKey: key(),
    })
  }
  // `enable` publishes in the background; wait until that write has recorded its fingerprint.
  const settled = (count: number) =>
    vi.waitFor(() => {
      expect(packets).toHaveLength(count)
      expect(
        db.prepare('SELECT fingerprint FROM shared_thread_writers WHERE id=?').get(config.id),
      ).toMatchObject({ fingerprint: expect.stringMatching(/^(?!$)/) })
    })
  return {
    runtime,
    settled,
    store,
    writer,
    config,
    packets,
    published,
    rotate: (next: string) => (generation = next),
  }
}

it('skips loading and hashing unchanged shared threads while publishing title and history edits', async () => {
  const s = await setup()
  const threads = s.writer()
  try {
    await threads.enable(s.config, 'owner')
    await s.settled(1)
    const load = vi.spyOn(s.store, 'task')
    await threads.tick()
    await threads.tick()
    // Metadata outside the shared allowlist replaces the summary, but not its title or history.
    s.store.updateTask('task', (task) => ({ ...task, draft: 'unsent' }))
    await threads.tick()
    expect(load).not.toHaveBeenCalled()
    expect(s.packets).toHaveLength(1)

    s.store.updateTask('task', (task) => ({ ...task, title: 'Renamed' }))
    await threads.tick()
    expect(load).toHaveBeenCalledTimes(1)
    expect(s.packets).toHaveLength(2)
    expect(s.published()).toMatchObject({ title: 'Renamed' })

    s.store.updateTaskHistory('task', (task) => ({
      ...task,
      messages: [...task.messages, { id: 'two', role: 'assistant', text: 'Hi' }],
    }))
    await threads.tick()
    expect(s.packets).toHaveLength(3)
    expect(s.published()).toMatchObject({
      messages: [{ id: 'one' }, { id: 'two', text: 'Hi' }],
    })

    // Editing a message in place replaces the history facts too, even with the same count.
    s.store.updateTaskHistory('task', (task) => ({
      ...task,
      messages: task.messages.map((message) =>
        message.id === 'two' ? { ...message, text: 'Edited' } : message,
      ),
    }))
    await threads.tick()
    expect(s.packets).toHaveLength(4)
    expect(s.published()).toMatchObject({ messages: [{ id: 'one' }, { text: 'Edited' }] })
    load.mockClear()
    await threads.tick()
    expect(load).not.toHaveBeenCalled()
    expect(s.packets).toHaveLength(4)
  } finally {
    await threads.dispose()
    await s.runtime.close()
  }
})

it('still authorizes unchanged shared threads on every tick', async () => {
  const s = await setup()
  const threads = s.writer()
  try {
    await threads.enable(s.config, 'owner')
    await s.settled(1)
    await threads.tick()
    // Archiving touches neither title nor history, so only authorization can stop this writer.
    s.store.updateTask('task', (task) => ({ ...task, archived: true }))
    await threads.tick()
    expect(threads.status('task', s.config.id)).toEqual({
      enabled: true,
      error: 'Restore this thread before enabling updates',
    })
    expect(s.packets).toHaveLength(1)
  } finally {
    await threads.dispose()
    await s.runtime.close()
  }
})

it('pauses a persisted writer under policy and resumes it after policy removal', async () => {
  const s = await setup()
  const writer = s.writer()
  const { db, store, devices, artifacts, artifactFeeds, mcpApps } = s.runtime.services
  const blocked = new SharedThreads(
    db,
    store,
    devices,
    artifacts,
    () => artifactFeeds,
    mcpApps,
    () => false,
    new ManagedPolicy({ schemaVersion: 1, organization: 'Test', limits: { sharing: false } }),
  )
  try {
    await writer.enable(s.config, 'owner')
    await s.settled(1)
    await writer.dispose()
    s.store.updateTask('task', (task) => ({ ...task, title: 'After policy' }))
    await blocked.tick()
    expect(s.packets).toHaveLength(1)
    expect(blocked.status('task', s.config.id).enabled).toBe(true)
    const resumed = s.writer()
    try {
      await resumed.tick()
      expect(s.published()).toMatchObject({ title: 'After policy' })
    } finally {
      await resumed.dispose()
    }
  } finally {
    await writer.dispose()
    await blocked.dispose()
    await s.runtime.close()
  }
})

it('hashes once after a restart, publishing only offline changes, and republishes new settings', async () => {
  const s = await setup()
  const first = s.writer()
  try {
    await first.enable(s.config, 'owner')
    await s.settled(1)
  } finally {
    await first.dispose()
  }
  const restarted = s.writer()
  const load = vi.spyOn(s.store, 'task')
  try {
    await restarted.tick()
    expect(load).toHaveBeenCalledTimes(1)
    expect(s.packets).toHaveLength(1)
    await restarted.tick()
    expect(load).toHaveBeenCalledTimes(1)
  } finally {
    await restarted.dispose()
  }
  s.store.updateTask('task', (task) => ({ ...task, title: 'Renamed while closed' }))
  const again = s.writer()
  try {
    await again.tick()
    expect(s.packets).toHaveLength(2)
    expect(s.published()).toMatchObject({ title: 'Renamed while closed' })

    const generation = s.rotate(randomUUID())
    await again.enable({ ...s.config, generation }, 'owner')
    await s.settled(3)
    expect(s.packets.at(-1)).toMatchObject({ generation })

    again.stop('task', s.config.id)
    s.store.updateTask('task', (task) => ({ ...task, title: 'Paused' }))
    await again.tick()
    expect(s.packets).toHaveLength(3)
  } finally {
    await again.dispose()
    await s.runtime.close()
  }
})

it('does not resurrect a stopped writer or overwrite a newer generation when an older enable resolves late', async () => {
  const s = await setup()
  const threads = s.writer()
  const gen1 = s.config.generation
  const gen2 = randomUUID()
  let releaseFirst!: () => void
  let releaseStopped!: () => void
  let getCount = 0
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (_url, init) => {
      if (init?.method === 'GET') {
        getCount++
        if (getCount === 1) {
          await new Promise<void>((resolve) => {
            releaseStopped = resolve
          })
          return Response.json({ generation: gen1, version: 0 })
        }
        if (getCount === 2) {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve
          })
          return Response.json({ generation: gen1, version: 0 })
        }
        return Response.json({ generation: gen2, version: 0 })
      }
      if (init?.method === 'PUT' && typeof init.body === 'string')
        s.packets.push(decode(putSchema, JSON.parse(init.body)).packet)
      return Response.json({ generation: gen2, version: s.packets.length })
    }),
  )
  try {
    // Stop while enable() is awaiting remote GET: enable must fail and stay disabled.
    const enablingStopped = threads.enable(s.config, 'owner')
    await vi.waitFor(() => expect(getCount).toBe(1))
    threads.stop('task', s.config.id)
    releaseStopped()
    await expect(enablingStopped).rejects.toThrow('Sharing state changed')
    expect(threads.status('task', s.config.id).enabled).toBe(false)

    // Older generation enable resolving after a newer generation enable must not overwrite it.
    const slowOld = threads.enable({ ...s.config, generation: gen1 }, 'owner')
    await vi.waitFor(() => expect(getCount).toBe(2))
    await threads.enable({ ...s.config, generation: gen2 }, 'owner')
    await s.settled(1)
    releaseFirst()
    await expect(slowOld).rejects.toThrow('Sharing state changed')
    expect(s.packets.at(-1)?.generation).toBe(gen2)
  } finally {
    await threads.dispose()
    await s.runtime.close()
  }
})

it('retries an unavailable service less often, then publishes the latest thread when it returns', async () => {
  const s = await setup()
  const threads = s.writer()
  try {
    await threads.enable(s.config, 'owner')
    await s.settled(1)
    const online = globalThis.fetch
    const offline = vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }))
    vi.stubGlobal('fetch', offline)
    vi.useFakeTimers({ toFake: ['Date'] })
    const load = vi.spyOn(s.store, 'task')
    s.store.updateTask('task', (task) => ({ ...task, title: 'During outage' }))
    const tickFor = async (seconds: number) => {
      for (let elapsed = 0; elapsed < seconds; elapsed += 5) {
        await threads.tick()
        vi.setSystemTime(Date.now() + 5000)
      }
    }
    // Attempts at 0, 5, 10, 25, 60 and 120 seconds.
    await tickFor(125)
    expect(offline).toHaveBeenCalledTimes(6)
    expect(load).toHaveBeenCalledTimes(6)
    expect(threads.status('task', s.config.id)).toEqual({
      enabled: true,
      error: 'Thread sync is unavailable; it will resume when the service returns',
    })

    s.store.updateTask('task', (task) => ({ ...task, title: 'After outage' }))
    vi.stubGlobal('fetch', online)
    await tickFor(65)
    expect(s.packets).toHaveLength(2)
    expect(s.published()).toMatchObject({ title: 'After outage' })
    expect(threads.status('task', s.config.id)).toEqual({ enabled: true, error: '' })

    // Recovery clears the delay, so the next edit publishes on the next tick.
    s.store.updateTask('task', (task) => ({ ...task, title: 'Next edit' }))
    await threads.tick()
    expect(s.published()).toMatchObject({ title: 'Next edit' })
  } finally {
    await threads.dispose()
    await s.runtime.close()
  }
})

it('resumes at once when a person enables updates again after an outage', async () => {
  const s = await setup()
  const threads = s.writer()
  try {
    await threads.enable(s.config, 'owner')
    await s.settled(1)
    const online = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed')))
    s.store.updateTask('task', (task) => ({ ...task, title: 'During outage' }))
    for (let attempt = 0; attempt < 3; attempt++) await threads.tick()
    vi.stubGlobal('fetch', online)
    await threads.tick()
    expect(s.packets).toHaveLength(1)
    await threads.enable(s.config, 'owner')
    await s.settled(2)
    expect(s.published()).toMatchObject({ title: 'During outage' })
  } finally {
    await threads.dispose()
    await s.runtime.close()
  }
})

it('forgets the retry delay when the service permanently refuses a writer', async () => {
  const s = await setup()
  const threads = s.writer()
  // A disabled writer has no public retry state, so this checks that no entry stays in memory.
  const outages: unknown = Reflect.get(threads, 'outages')
  try {
    await threads.enable(s.config, 'owner')
    await s.settled(1)
    s.store.updateTask('task', (task) => ({ ...task, title: 'Edited' }))
    vi.stubGlobal('fetch', async () => new Response(null, { status: 503 }))
    await threads.tick()
    expect(outages).toHaveProperty('size', 1)
    vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }))
    await threads.tick()
    expect(threads.status('task', s.config.id)).toEqual({
      enabled: false,
      error: 'Hosted sharing was paused, revoked or deleted',
    })
    expect(outages).toHaveProperty('size', 0)
  } finally {
    await threads.dispose()
    await s.runtime.close()
  }
})
