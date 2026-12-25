// Counts real TCP bytes between the production client and a real runtime over loopback HTTP.
// Includes HTTP headers, WebSocket framing and compression. Excludes TCP/IP and WebRTC headers.
// A peer tunnel carries these same bytes, so each row is also its data-channel payload.
//
//   pnpm --filter @dovo/runtime... -r build
//   node scripts/benchmark-wire-bytes.mjs
//   node scripts/benchmark-wire-bytes.mjs --runtime-root ../baseline --client-root ../baseline
//
// Different roots for the runtime and the client measure a mixed-version pairing.
import { createConnection, createServer } from 'node:net'
import { createRequire } from 'node:module'
import { once } from 'node:events'
import { join, resolve } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const root = fileURLToPath(new URL('../', import.meta.url))
const option = (name) => {
  const index = process.argv.indexOf(name)
  return index < 0 ? root : resolve(process.argv[index + 1])
}
const runtimeRoot = option('--runtime-root')
const clientRoot = option('--client-root')
const load = (base, path) => import(pathToFileURL(join(base, path)).href)
const { startRuntime } = await load(runtimeRoot, 'packages/runtime/dist/index.js')
const client = await load(clientRoot, 'packages/protocol/dist/index.js')
const { WebSocket } = createRequire(join(clientRoot, 'packages/runtime/package.json'))('ws')
const token = 'wire-bytes-benchmark-owner-token-with-32-characters'
const nativeFetch = globalThis.fetch
// iOS sends these encodings for every request.
globalThis.fetch = (input, init = {}) => {
  const headers = new Headers(init.headers)
  headers.set('accept-encoding', 'gzip, deflate, br')
  return nativeFetch(input, { ...init, headers })
}
/** SocketRocket on iOS offers no WebSocket extension. Browsers, Electron and OkHttp do. */
const transports = {
  ios: class extends WebSocket {
    constructor(url) {
      super(url, { perMessageDeflate: false })
    }
  },
  'browser-android': class extends WebSocket {},
}

async function until(check, label) {
  const deadline = Date.now() + 20000
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`Timed out: ${label}`)
    await new Promise((done) => setTimeout(done, 5))
  }
}
async function countingProxy(port) {
  const bytes = { up: 0, down: 0 }
  let changedAt = Date.now()
  const sockets = new Set()
  const server = createServer((inbound) => {
    const outbound = createConnection(port, '127.0.0.1')
    for (const socket of [inbound, outbound]) {
      sockets.add(socket)
      socket.on('error', () => {})
      socket.on('close', () => {
        sockets.delete(socket)
        inbound.destroy()
        outbound.destroy()
      })
    }
    inbound.on('data', (chunk) => {
      bytes.up += chunk.length
      changedAt = Date.now()
      outbound.write(chunk)
    })
    outbound.on('data', (chunk) => {
      bytes.down += chunk.length
      changedAt = Date.now()
      inbound.write(chunk)
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    address: `http://127.0.0.1:${server.address().port}`,
    async measure(work) {
      const start = { ...bytes }
      changedAt = Date.now()
      await work()
      // A retry can start its request after work() returns.
      changedAt = Math.max(changedAt, Date.now())
      await until(() => Date.now() - changedAt > 600, 'the wire to become idle')
      return { up: bytes.up - start.up, down: bytes.down - start.down }
    },
    async close() {
      for (const socket of sockets) socket.destroy()
      server.close()
      await once(server, 'close')
    },
  }
}

const words =
  'the runtime keeps each thread on its own computer and the client reads a bounded page before it renders the answer with code links and review notes'.split(
    ' ',
  )
// Deterministic varied prose. Repeating one sentence would flatter every compressor.
let seed = 7
const word = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648
  return words[seed % words.length] + (seed % 5 ? '' : (seed % 9973).toString(36))
}
const prose = (count) => Array.from({ length: count }, word).join(' ')
const identifier = (index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
const preset = (index, note = '') => ({
  id: `preset-${index}`,
  name: `Preset ${index}`,
  provider: 'codex',
  model: 'gpt-5.5',
  endpoint: '',
  permission: 'workspace-write',
  instructions: `${prose(60)} ${note}`,
})
function workspace(current) {
  const task = (index) => ({
    id: identifier(index),
    title: prose(6),
    agentId: '',
    repositoryId: '',
    status: 'draft',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:00.000Z',
    messages: [],
    files: [],
    draft: '',
    example: false,
  })
  return {
    ...current,
    tasks: [
      {
        ...task(0),
        messages: Array.from({ length: 40 }, (_, index) => ({
          id: `message-${index}`,
          role: index % 2 ? 'assistant' : 'user',
          text: prose(index % 2 ? 180 : 25),
        })),
      },
      ...Array.from({ length: 149 }, (_, index) => task(index + 1)),
    ],
  }
}

const rows = {}
async function liveSync(name) {
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  const proxy = await countingProxy(runtime.port)
  globalThis.WebSocket = transports[name]
  const connection = { address: proxy.address, token }
  runtime.services.store.update(workspace)
  const release = client.watchRuntimeTask(connection, identifier(0))
  let snapshot
  let stream
  const start = () => {
    stream = client.startRuntimeSync(connection, { onSnapshot: (value) => (snapshot = value) })
  }
  const settled = () =>
    until(
      () => stream.online() && snapshot?.revision === runtime.services.store.version(),
      'live sync',
    )
  const updateReply = (text) =>
    runtime.services.store.updateTaskHistory(identifier(0), (task) => ({
      ...task,
      messages: [...task.messages.slice(0, 40), { id: 'reply', role: 'assistant', text }],
    }))
  try {
    rows[`${name}: cold connect`] = await proxy.measure(async () => {
      start()
      await settled()
    })
    let reply = ''
    rows[`${name}: stream 200 updates`] = await proxy.measure(async () => {
      for (let index = 0; index < 200; index++) {
        reply += `${prose(4)} `
        updateReply(reply)
        await new Promise((done) => setTimeout(done, 25))
      }
      await until(
        () => snapshot.workspace.tasks[0].messages.at(-1)?.text === reply,
        'the streamed reply',
      )
    })
    rows[`${name}: warm reconnect`] = await proxy.measure(async () => {
      stream.stop()
      start()
      await settled()
    })
    rows[`${name}: open another thread`] = await proxy.measure(async () => {
      const other = client.watchRuntimeTask(connection, identifier(1))
      release()
      await until(
        () => isDeepStrictEqual(snapshot.detailTaskIds, [identifier(1)]),
        'the other thread',
      )
      other()
    })
  } finally {
    stream?.stop()
    await proxy.close()
    await runtime.close()
  }
}

async function settingsSync() {
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  const proxy = await countingProxy(runtime.port)
  const post = async (address, path, input, signal) => {
    const response = await fetch(address + path, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(input),
      signal,
    })
    if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
    return response.json()
  }
  const direct = `http://127.0.0.1:${runtime.port}`
  let agents = Array.from({ length: 12 }, (_, index) => preset(index))
  const edit = async (index, note) => {
    agents = agents.map((agent, position) => (position === index ? preset(index, note) : agent))
    const { value: before } = await post(direct, '/api/agents/settings/read', {
      scope: 'global',
      includeAgents: true,
    })
    await post(direct, '/api/agents/settings/save', {
      scope: 'global',
      includeAgents: true,
      before,
      after: { ...before, agents },
    })
  }
  const snapshot = async () =>
    client.decode(
      client.snapshotSchema,
      await (
        await nativeFetch(`${direct}/api/snapshot`, {
          headers: { authorization: `Bearer ${token}` },
        })
      ).json(),
    )
  let shared = []
  let stored
  const errors = new Set()
  const connection = { address: proxy.address, token, runtimeId: runtime.services.runtimeId }
  const profile = client.runtimeProfile(connection, 'Bench')
  const open = () =>
    new client.SharedStateSynchronization({
      storage: {
        load: () => stored,
        save: (value) => {
          stored = structuredClone(value)
        },
      },
      createReplicaId: () => 'app:benchmark',
      readShared: () => shared,
      publish: (next) => {
        shared = next
      },
      request: (target, path, input, signal) =>
        post(target.connection.address, path, input, signal),
      error: (message) => {
        if (message) errors.add(message)
      },
      intervalMs: null,
    })
  let sync = open()
  const connect = async () => {
    const value = await snapshot()
    const expected = value.defaults.scopedSettings.shared
    sync.update([{ profile, connected: true, snapshot: value }], true)
    await until(() => isDeepStrictEqual(shared, expected), 'shared settings')
  }
  try {
    for (let index = 0; index < 60; index++) await edit(index % 12, `revision ${index}`)
    rows['settings: first pairing, 60 saved edits'] = await proxy.measure(connect)
    rows['settings: window focus or retry, no change'] = await proxy.measure(async () =>
      sync.retry(),
    )
    rows['settings: background, then foreground'] = await proxy.measure(async () => {
      sync.update([], false)
      await connect()
    })
    await edit(3, 'remote edit')
    rows['settings: receive one remote edit'] = await proxy.measure(connect)
    await sync.stop()
    sync = open()
    rows['settings: app restart, no change'] = await proxy.measure(connect)
    if (errors.size) throw new Error([...errors].join('\n'))
  } finally {
    await sync.stop()
    await proxy.close()
    await runtime.close()
  }
}

// Separate processes can run one section each: --section ios, browser-android or settings.
const section = process.argv.indexOf('--section')
const selected = section < 0 ? undefined : process.argv[section + 1]
for (const name of Object.keys(transports)) if (!selected || selected === name) await liveSync(name)
if (!selected || selected === 'settings') await settingsSync()
console.log(
  JSON.stringify(
    {
      runtimeRoot,
      clientRoot,
      bytes: Object.fromEntries(
        Object.entries(rows).map(([name, { up, down }]) => [name, { up, down, total: up + down }]),
      ),
    },
    null,
    2,
  ),
)
process.exit(0)
