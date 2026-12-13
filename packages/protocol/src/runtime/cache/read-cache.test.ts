import { mutableStruct } from '../../shared/schema.js'
import { expect, it } from 'vite-plus/test'
import { Schema } from 'effect'
import {
  createRuntimeReadCache,
  READ_CACHE_MAX_BYTES,
  ReadCacheError,
  readCacheBytes,
  type CacheStorage,
} from './read-cache.js'

it('keeps cache storage errors readable when native code rejects with a plain record', () => {
  const native: unknown = Object.assign(Object.create(null), { message: 'Invalid file encoding' })
  expect(new ReadCacheError({ cause: native }).message).toBe('Invalid file encoding')
  expect(new ReadCacheError({ cause: Object.create(null) }).message).toBe(
    'Offline cache storage failed',
  )
})

function fixture() {
  const values = new Map<string, string>()
  const storage: CacheStorage = {
    async getItem(key) {
      return values.get(key) ?? null
    },
    async setItem(key, value) {
      values.set(key, value)
    },
    async removeItem(key) {
      values.delete(key)
    },
    async removePrefix(prefix) {
      for (const key of values.keys()) if (key.startsWith(prefix)) values.delete(key)
    },
  }
  const cache = (address: string, token = 'private-token') =>
    createRuntimeReadCache(
      {
        address,
        token,
      },
      storage,
      async (text) => {
        const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
        return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join(
          '',
        )
      },
    )
  return {
    values,
    cache,
  }
}
it('persists large offline snapshots without mixing hosts or credentials', async () => {
  const { values, cache } = fixture()
  const history = 'x'.repeat(8 * 1024 * 1024)
  await cache('http://first:51464').write('snapshot', {
    history,
  })
  expect(
    (
      await cache('http://first:51464').read(
        'snapshot',
        mutableStruct({
          history: Schema.String,
        }),
      )
    )?.value.history,
  ).toBe(history)
  expect(await cache('http://second:51464').read('snapshot', Schema.Unknown)).toBeNull()
  expect(
    await cache('http://first:51464', 'different-token').read('snapshot', Schema.Unknown),
  ).toBeNull()
  expect([...values.keys()].join()).not.toContain('private-token')
  expect([...values.values()].join()).not.toContain('private-token')
})
it('discards corrupt and incompatible cached results', async () => {
  const { values, cache } = fixture()
  const client = cache('http://first')
  await client.write('pull', {
    number: 7,
  })
  expect(
    await client.read(
      'pull',
      mutableStruct({
        number: Schema.String,
      }),
    ),
  ).toBeNull()
  await client.write('pull', {
    number: 7,
  })
  const key = [...values.keys()].find((key) => key.endsWith('.pull'))!
  values.set(key, 'not-json')
  expect(await client.read('pull', Schema.Unknown)).toBeNull()
  expect(values.has(key)).toBe(false)
})
it('bounds PR results and keeps the offline workspace', async () => {
  const { cache } = fixture()
  const client = cache('http://first')
  const schema = mutableStruct({
    cacheId: Schema.String,
    lastSeen: Schema.String,
    tasks: Schema.Array(Schema.Unknown),
  })
  await client.write('snapshot', {
    cacheId: 'pinned-1',
    lastSeen: '2026-10-25T10:00:00Z',
    tasks: [],
  })
  await client.write('snapshot-freshness', {
    cacheId: 'pinned-1',
    lastSeen: '2026-10-25T11:30:00Z',
  })
  await Promise.all(
    Array.from(
      {
        length: 105,
      },
      (_, index) =>
        client.write(`pr:${index}`, {
          index,
        }),
    ),
  )
  expect(await client.read('pr:0', Schema.Unknown)).toBeNull()
  expect(
    (
      await client.read(
        'pr:104',
        mutableStruct({
          index: Schema.Number.pipe(Schema.check(Schema.isFinite())),
        }),
      )
    )?.value.index,
  ).toBe(104)
  expect((await client.read('snapshot', schema))?.value.lastSeen).toBe('2026-10-25T11:30:00Z')
})
it('forgetting removes old credentials too and prevents late writes from restoring data', async () => {
  const { cache } = fixture()
  const old = cache('http://first', 'old-token'),
    current = cache('http://first'),
    other = cache('http://second')
  await old.write('pull', 'private old data')
  await current.write('pull', 'private data')
  await other.write('pull', 'other computer')
  const write = current.write('snapshot', 'pending')
  await current.clear()
  await write
  await current.write('late', 'late response')
  await old.write('late', 'old credential response')
  expect(await cache('http://first').read('snapshot', Schema.Unknown)).toBeNull()
  expect(await cache('http://first').read('late', Schema.Unknown)).toBeNull()
  expect(await old.read('pull', Schema.Unknown)).toBeNull()
  expect(await cache('http://first', 'old-token').read('late', Schema.Unknown)).toBeNull()
  expect((await other.read('pull', Schema.String))?.value).toBe('other computer')
})

it('waits for interrupted native writes before forgetting a computer', async () => {
  const { Effect, Fiber } = await import('effect')
  const values = new Map<string, string>()
  let release = () => {}
  let started = () => {}
  const entered = new Promise<void>((resolve) => {
    started = resolve
  })
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const storage: CacheStorage = {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => {
      started()
      await gate
      values.set(key, value)
    },
    removeItem: async (key) => {
      values.delete(key)
    },
    removePrefix: async (prefix) => {
      for (const key of values.keys()) if (key.startsWith(prefix)) values.delete(key)
    },
  }
  const client = createRuntimeReadCache(
    { address: 'http://first', token: 'secret' },
    storage,
    async () => 'digest',
  )
  const write = Effect.runFork(client.writeEffect('snapshot', 'data'))
  await entered
  const interrupted = Effect.runPromise(Fiber.interrupt(write))
  let forgotten = false
  const clear = client.clear().then(() => {
    forgotten = true
  })
  await Promise.resolve()
  expect(forgotten).toBe(false)
  release()
  await Promise.all([interrupted, clear])
  expect(values.size).toBe(0)
  await client.write('late', 'data')
  expect(values.size).toBe(0)
})

it('ignores late removal and forget requests from an earlier pairing with the same credential', async () => {
  const { cache } = fixture()
  const old = cache('http://first')
  await old.write('snapshot', 'before forgetting')
  await old.clear()
  const pairedAgain = cache('http://first')
  await pairedAgain.write('snapshot', 'after pairing again')
  await old.remove('snapshot')
  expect((await pairedAgain.read('snapshot', Schema.String))?.value).toBe('after pairing again')
  await old.clear()
  expect((await pairedAgain.read('snapshot', Schema.String))?.value).toBe('after pairing again')
})

it('publishes a new pairing after the old asynchronous cache removal finishes', async () => {
  const values = new Map<string, string>()
  let start = () => {}
  let finish = () => {}
  const clearing = new Promise<void>((resolve) => {
    start = resolve
  })
  const release = new Promise<void>((resolve) => {
    finish = resolve
  })
  const storage: CacheStorage = {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => {
      values.set(key, value)
    },
    removeItem: async (key) => {
      values.delete(key)
    },
    removePrefix: async () => {
      start()
      await release
      values.clear()
    },
  }
  const create = () =>
    createRuntimeReadCache(
      { address: 'http://first', token: 'same-token' },
      storage,
      async (value) => value,
    )
  const old = create()
  await old.write('snapshot', 'old')
  const forgetting = old.clear()
  await clearing
  const pairedAgain = create()
  const writing = pairedAgain.write('snapshot', 'new')
  // Give the waiting writer a chance to run before the native delete resolves.
  try {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect([...values.values()].join()).not.toContain('"new"')
  } finally {
    finish()
    await Promise.all([forgetting, writing])
  }
  expect((await pairedAgain.read('snapshot', Schema.String))?.value).toBe('new')
})

it('recovers after the first namespace initialization is interrupted', async () => {
  const { Effect, Fiber } = await import('effect')
  const values = new Map<string, string>()
  let release = () => {}
  let started = () => {}
  const entered = new Promise<void>((resolve) => {
    started = resolve
  })
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const client = createRuntimeReadCache(
    { address: 'http://first', token: 'secret' },
    {
      getItem: async (key) => values.get(key) ?? null,
      setItem: async (key, value) => {
        values.set(key, value)
      },
      removeItem: async (key) => {
        values.delete(key)
      },
      removePrefix: async (prefix) => {
        for (const key of values.keys()) if (key.startsWith(prefix)) values.delete(key)
      },
    },
    async (text) => {
      started()
      await gate
      return text
    },
  )
  const first = Effect.runFork(client.readEffect('snapshot', Schema.String))
  await entered
  await Effect.runPromise(Fiber.interrupt(first))
  release()
  await client.write('snapshot', 'recovered')
  expect((await client.read('snapshot', Schema.String))?.value).toBe('recovered')
  await client.close()
})

it('shares eviction ownership across independent cache instances', async () => {
  const { values, cache } = fixture()
  const clients = Array.from({ length: 105 }, () => cache('http://first'))
  await Promise.all(clients.map((client, index) => client.write(`pr:${index}`, { index })))
  const index = [...values.entries()].find(([key]) => key.endsWith('._index'))!
  const tracked: Array<{ key: string; bytes: number }> = JSON.parse(index[1])
  const entries = [...values.keys()].filter((key) => !key.endsWith('._index'))
  expect(tracked).toHaveLength(100)
  expect(entries).toHaveLength(100)
  expect(entries.every((key) => tracked.some((item) => key.endsWith('.' + item.key)))).toBe(true)
  await clients[0]!.clear()
  await Promise.all(clients.map((client) => client.write('late', 'late')))
  expect(values.size).toBe(0)
})

it('evicts by UTF-8 bytes, refreshes rewritten entries and migrates legacy indexes', async () => {
  const { values, cache } = fixture()
  const client = cache('http://byte-budget')
  const text = '€'.repeat(4 * 1024 * 1024)
  await client.write('conversation:one', text)
  await client.write('conversation:two', text)
  const indexKey = [...values.keys()].find((key) => key.endsWith('._index'))!
  values.set(indexKey, JSON.stringify(['conversation:one', 'conversation:two']))
  await client.write('conversation:one', text)
  await client.write('conversation:three', text)
  expect(await client.read('conversation:two', Schema.Unknown)).toBeNull()
  expect((await client.read('conversation:one', Schema.String))?.value.length).toBe(text.length)
  const index: Array<{ key: string; bytes: number }> = JSON.parse(values.get(indexKey)!)
  expect(index.map((entry) => entry.key)).toEqual(['conversation:one', 'conversation:three'])
  expect(index.reduce((bytes, entry) => bytes + entry.bytes, 0)).toBeLessThanOrEqual(
    32 * 1024 * 1024,
  )
  await client.close()
})

it('bounds pinned snapshots without deleting pending mutation or recovery data', async () => {
  const { cache, values } = fixture()
  const client = cache('http://first')
  values.set('dovo.workspace-outbox.v1.pending', 'user edit')
  await client.write('snapshot', { cacheId: 'small', text: 'small' })
  await client.write('snapshot-freshness', { cacheId: 'small', lastSeen: '2026-10-25T11:00:00Z' })
  await client.write('snapshot', { text: 'x'.repeat(READ_CACHE_MAX_BYTES) })
  expect(await client.read('snapshot', Schema.Unknown)).toBeNull()
  expect([...values.keys()].some((key) => key.endsWith('.snapshot-freshness'))).toBe(false)
  expect(values.get('dovo.workspace-outbox.v1.pending')).toBe('user edit')
})
it.each(['', 'ASCII', 'é€😀', 'x'.repeat(4095) + '😀suffix', '\ud800', '\udfff'])(
  'counts UTF-8 bytes with bounded scratch memory (%#)',
  (value) => {
    expect(readCacheBytes(value)).toBe(new TextEncoder().encode(value).byteLength)
  },
)

it('applies only matching snapshot freshness and ignores malformed or stale stamps', async () => {
  const { cache, values } = fixture()
  const client = cache('http://snapshot-stamps.local')
  const schema = mutableStruct({
    cacheId: Schema.String,
    lastSeen: Schema.String,
    title: Schema.String,
  })
  const original = { cacheId: 'first', lastSeen: '2026-10-25T10:00:00Z', title: 'First' }
  await client.write('snapshot', original)
  await client.write('snapshot-freshness', { cacheId: 'first', lastSeen: '2026-10-25T11:00:00Z' })
  expect((await client.read('snapshot', schema))?.value.lastSeen).toBe('2026-10-25T11:00:00Z')
  const newer = { ...original, cacheId: 'second', title: 'Second' }
  await client.write('snapshot', newer)
  expect((await client.read('snapshot', schema))?.value).toEqual(newer)
  const stamp = [...values.keys()].find((key) => key.endsWith('.snapshot-freshness'))
  expect(stamp).toBeDefined()
  if (stamp) values.set(stamp, '{invalid')
  expect((await client.read('snapshot', schema))?.value).toEqual(newer)
  await client.close()
})

it('retains the captured invalidation fence while retrying a transient first storage read', async () => {
  const values = new Map<string, string>()
  let current = 'original',
    fail = true
  const generation = {
    key: 'host-generation',
    generation: current,
    credential: 'digest',
    valid: true,
  }
  const storage: CacheStorage = {
    captureGeneration: () => generation,
    generationCurrent: (guard) => guard.generation === current,
    async getItem(key, guard) {
      if (fail) {
        fail = false
        throw new Error('Database was closed')
      }
      return guard?.generation === current ? (values.get(key) ?? null) : null
    },
    async setItem(key, value, guard) {
      if (guard?.generation === current) values.set(key, value)
    },
    async removeItem(key, guard) {
      if (guard?.generation === current) values.delete(key)
    },
    async removePrefix() {
      values.clear()
    },
  }
  const cache = createRuntimeReadCache(
    { address: 'http://host.lan', token: 'device' },
    storage,
    async (value) => value,
  )
  await expect(cache.read('snapshot', Schema.String)).rejects.toThrow('Database was closed')
  await cache.write('snapshot', 'after reopen')
  expect((await cache.read('snapshot', Schema.String))?.value).toBe('after reopen')
  current = 'forgotten'
  expect(cache.closed).toBe(true)
  expect(await cache.read('snapshot', Schema.String)).toBeNull()
  await cache.write('late', 'ignored')
  expect([...values.values()].join()).not.toContain('ignored')
})
