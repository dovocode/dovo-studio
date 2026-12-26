import { afterEach, expect, it, vi } from 'vite-plus/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startRuntime } from './index.js'
import { Round34RuntimeStore } from './runtime-round3-4.js'
import { openDatabase } from './storage/database.js'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})
const configure = (store: Round34RuntimeStore) => {
  vi.stubEnv('TEST_LARK_OUTBOX_SECRET', 'secret')
  store.saveLarkConnector({
    enabled: true,
    appId: 'cli_test',
    appSecretEnv: 'TEST_LARK_OUTBOX_SECRET',
    domain: 'lark',
    whoCanAsk: 'owner-only',
    allowedOpenIds: [],
  })
}
const address = (url: Parameters<typeof fetch>[0]) =>
  url instanceof Request ? url.url : url.toString()
const isAuth = (url: Parameters<typeof fetch>[0]) => address(url).includes('tenant_access_token')
const token = () => new Response(JSON.stringify({ tenant_access_token: 'token' }))

it('keeps undelivered replies in order across a store restart', async () => {
  const db = openDatabase(':memory:')
  try {
    const first = new Round34RuntimeStore(db)
    configure(first)
    const failing = first.enqueueLarkReply('chat', 'one')
    first.enqueueLarkReply('chat', 'two')
    const reopened = new Round34RuntimeStore(db)
    expect(reopened.hasLarkOutboxPending()).toBe(true)
    const uuids: string[] = []
    const result = await reopened.deliverLarkOutbox(async (url, init) => {
      if (isAuth(url)) return token()
      const { uuid } = JSON.parse(init?.body as string) as { uuid: string }
      uuids.push(uuid)
      return new Response('{}', { status: uuid === failing.id ? 500 : 200 })
    })
    expect(uuids[0]).toBe(failing.id)
    expect(result).toEqual({ sent: 1, failed: 1, pending: 1 })
    expect(new Round34RuntimeStore(db).drainLarkOutbox()).toEqual([failing])
    expect(reopened.hasLarkOutboxPending()).toBe(false)
  } finally {
    db.close()
  }
})

it('sends each reply once when deliveries overlap', async () => {
  const db = openDatabase(':memory:')
  try {
    const store = new Round34RuntimeStore(db)
    configure(store)
    store.enqueueLarkReply('chat', 'one')
    let release!: () => void
    const sending = new Promise<void>((resolve) => (release = resolve))
    const send = vi.fn<() => void>()
    const fetchImpl: typeof fetch = async (url) => {
      if (isAuth(url)) return token()
      send()
      await sending
      return new Response('{}')
    }
    const deliveries = [store.deliverLarkOutbox(fetchImpl), store.deliverLarkOutbox(fetchImpl)]
    await vi.waitFor(() => expect(send).toHaveBeenCalled())
    expect(store.drainLarkOutbox()).toEqual([])
    release()
    await Promise.all(deliveries)
    expect(send).toHaveBeenCalledTimes(1)
    expect(store.hasLarkOutboxPending()).toBe(false)
  } finally {
    db.close()
  }
})

it('stops waiting at the shutdown deadline and keeps the reply', async () => {
  const db = openDatabase(':memory:')
  try {
    const store = new Round34RuntimeStore(db)
    configure(store)
    store.enqueueLarkReply('chat', 'slow')
    await store.flushLarkOutboxForShutdown(20, (_url, init) => {
      return new Promise((_resolve, reject) => {
        init!.signal!.addEventListener('abort', () => reject(new Error('aborted')))
      })
    })
    expect(store.hasLarkOutboxPending()).toBe(true)
  } finally {
    db.close()
  }
})

it('rejects an invalid enqueue without draining, and waits for the flush at shutdown', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dovo-lark-'))
  const databasePath = join(root, 'runtime.sqlite')
  const ownerToken = 'lark-owner-token-at-least-32-characters-long'
  const realFetch = globalThis.fetch
  try {
    const runtime = await startRuntime({ databasePath, ownerToken, port: 0 })
    const outbox = (input: unknown) =>
      realFetch(`http://127.0.0.1:${runtime.port}/api/connectors/lark/outbox`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      })
    try {
      configure(runtime.services.round34)
      const queued = await outbox({ action: 'enqueue', chatId: 'chat', text: 'Build finished' })
      expect(queued.status).toBe(200)
      for (const invalid of [
        { action: 'enqueue', chatId: 'chat' },
        { action: 'enqueue', text: 'No chat' },
        { action: 'enqueue', chatId: 'chat', text: '  ' },
        {},
      ])
        expect((await outbox(invalid)).status).toBe(400)
      expect(runtime.services.round34.hasLarkOutboxPending()).toBe(true)
      vi.stubGlobal('fetch', (async (url, init) => {
        if (!address(url).includes('open.larksuite.com')) return realFetch(url, init)
        await new Promise((resolve) => setTimeout(resolve, 100))
        return isAuth(url) ? token() : new Response('{}')
      }) as typeof fetch)
    } finally {
      await runtime.close()
    }
    const db = openDatabase(databasePath)
    try {
      expect(new Round34RuntimeStore(db).hasLarkOutboxPending()).toBe(false)
    } finally {
      db.close()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
