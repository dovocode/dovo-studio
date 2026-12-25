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
let compressed = true
// iOS sends these encodings for every request.
globalThis.fetch = (input, init = {}) => {
  const headers = new Headers(init.headers)
  headers.set('accept-encoding', compressed ? 'gzip, deflate, br' : 'identity')
  const url = new URL(input)
  if (!compressed) url.searchParams.delete('deflateFrames')
  return nativeFetch(url, { ...init, headers })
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
/** No client does this. It shows the size of the JSON before any compression. */
const uncompressed = transports.ios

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

const turns = 44
const code = (name) =>
  [
    '```ts',
    `export async function ${name}(id: string) {`,
    `  const saved = await store.read(id, { limit: ${name.length * 7} })`,
    `  if (!saved) throw new Error('${prose(6)}')`,
    `  return saved.items.map((item) => ({ ...item, label: '${prose(4)}' }))`,
    '}',
    '```',
  ].join('\n')
const toolPayload = (turn, tool, status) => ({
  turnId: `turn-${turn}`,
  messageId: `answer-${turn}`,
  toolId: `call-${turn}-${tool}`,
  status,
  textOffset: tool * 120,
  event: {
    type: status === 'running' ? 'item.started' : 'item.completed',
    item: {
      id: `call-${turn}-${tool}`,
      type: 'command_execution',
      command: `rg -n "${word()}" packages/${word()}/src | head -${tool + 20}`,
      aggregated_output: status === 'running' ? '' : prose(220),
      status: status === 'running' ? 'in_progress' : 'completed',
    },
  },
})
const changedFile = (path) => ({ path, before: prose(500), after: prose(520), viewed: false })
/** A long coding thread: code in replies, saved checkpoints, tool calls and changed files. */
const codingThread = (id, title) => {
  const time = (turn, second) => new Date(Date.UTC(2026, 11, 1, 8, turn, second)).toISOString()
  return {
    id,
    title,
    agentId: '',
    repositoryId: '',
    status: 'review',
    createdAt: time(0, 0),
    updatedAt: time(turns, 0),
    messages: Array.from({ length: turns }, (_, turn) => [
      { id: `question-${turn}`, role: 'user', text: prose(40), createdAt: time(turn, 0) },
      {
        id: `answer-${turn}`,
        role: 'assistant',
        turnId: `turn-${turn}`,
        text: `${prose(110)}\n\n${code(`load${turn}`)}\n\n${prose(70)}`,
        createdAt: time(turn, 2),
      },
    ]).flat(),
    turns: Array.from({ length: turns }, (_, turn) => ({
      id: `turn-${turn}`,
      assistantId: `answer-${turn}`,
      agentId: 'preset-0',
      provider: 'codex',
      model: 'gpt-5.5',
      startedAt: time(turn, 1),
      finishedAt: time(turn, 50),
      status: 'completed',
      tokens: 12000 + turn,
      checkpoint: {
        before: `before-${turn}`,
        after: `after-${turn}`,
        files: turn % 4 ? [] : [changedFile(`src/${word()}-${turn}.ts`)],
        omitted: [],
      },
    })),
    files: Array.from({ length: 5 }, (_, index) => changedFile(`src/file-${index}.ts`)),
    draft: '',
    example: false,
  }
}

async function threads(name) {
  compressed = name !== 'uncompressed'
  globalThis.WebSocket = compressed ? transports[name] : uncompressed
  seed = 7
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: token, port: 0 })
  const { store, activity } = runtime.services
  const proxy = await countingProxy(runtime.port)
  const connection = { address: proxy.address, token }
  const [first, second] = [identifier(200), identifier(201)]
  store.update((current) => {
    const base = workspace(current)
    return {
      ...base,
      tasks: [
        codingThread(first, 'First coding thread'),
        codingThread(second, 'Second coding thread'),
        ...base.tasks.slice(1),
      ],
    }
  })
  for (const id of [first, second])
    for (let turn = 0; turn < turns; turn++)
      for (let tool = 0; tool < 5; tool++)
        activity.add('tool', id, 'command', toolPayload(turn, tool, 'completed'))
  let snapshot
  let stream
  let events = []
  const start = () => {
    stream = client.startRuntimeSync(connection, { onSnapshot: (value) => (snapshot = value) })
  }
  const pages = new Map()
  const current = (id) => snapshot.workspace.tasks.find((task) => task.id === id)
  const compact = client.createActivityCompactor()
  /** Exact decoded state: messages, turns, files and activity equal the runtime's own. */
  const delivered = (id) => {
    const live = current(id)
    const saved = store.historyPage(id, undefined, true, true)
    return (
      snapshot.revision === store.version() &&
      isDeepStrictEqual(live?.messages, saved.messages) &&
      live.turns?.at(-1)?.status === saved.turns.at(-1)?.status &&
      isDeepStrictEqual(events, compact(activity.list('', 'task-activity', 0, id).events))
    )
  }
  const open = async (id) => {
    const releaseTask = client.watchRuntimeTask(connection, id)
    const releaseActivity = client.watchRuntimeActivity(connection, id, (next) => (events = next))
    await until(() => stream.online() && delivered(id), 'the open thread')
    const live = current(id)
    // Both apps keep loaded pages, so only the first visit reads older history.
    if (live.historyBefore && !pages.has(id))
      pages.set(
        id,
        await client.createRuntimeClient(connection).request(
          '/api/tasks/history',
          {
            id,
            before: live.historyBefore,
            recent: {
              targetMessages: 500 - live.messages.length,
              historyRevision: live.historyRevision ?? 0,
            },
            checkpoints: 'metadata',
          },
          client.conversationPageSchema,
        ),
      )
    return () => {
      releaseActivity()
      releaseTask()
    }
  }
  const edit = (id, change) => store.updateTaskHistory(id, change)
  const exchange = (id, key) =>
    edit(id, (task) => ({
      ...task,
      messages: [
        ...task.messages,
        { id: `question-${key}`, role: 'user', text: prose(30) },
        { id: `answer-${key}`, role: 'assistant', text: prose(120) },
      ],
    }))
  const measure = async (label, work) => {
    rows[`threads ${name}: ${label}`] = await proxy.measure(work)
  }
  try {
    start()
    await until(() => stream.online() && snapshot, 'the thread list')
    let close
    await measure('cold open, 44 turns', async () => {
      close = await open(first)
    })
    await measure('revisit, unchanged', async () => {
      close()
      await until(() => !snapshot.detailTaskIds?.includes(first), 'the thread list')
      close = await open(first)
    })
    await measure('revisit, one new exchange', async () => {
      close()
      await until(() => !snapshot.detailTaskIds?.includes(first), 'the thread list')
      exchange(first, 'away')
      close = await open(first)
    })
    await measure('stream one turn, 200 text updates and 20 tools', async () => {
      const running = {
        id: 'turn-live',
        assistantId: 'answer-live',
        agentId: 'preset-0',
        provider: 'codex',
        model: 'gpt-5.5',
        startedAt: '2026-12-02T09:00:00.000Z',
        status: 'running',
      }
      edit(first, (task) => ({
        ...task,
        status: 'running',
        messages: [
          ...task.messages,
          { id: 'question-live', role: 'user', text: prose(30) },
          { id: 'answer-live', role: 'assistant', text: '', turnId: 'turn-live' },
        ],
        turns: [...task.turns, running],
      }))
      let text = ''
      for (let index = 0; index < 200; index++) {
        text += `${prose(4)} `
        edit(first, (task) => ({
          ...task,
          messages: task.messages.map((message) =>
            message.id === 'answer-live' ? { ...message, text } : message,
          ),
        }))
        const tool = Math.floor(index / 10)
        const add = (status) =>
          activity.add(
            'tool',
            first,
            'command',
            toolPayload('live', tool, status),
            `live-${tool}-${status}`,
          )
        if (index % 10 === 3) add('running')
        if (index % 10 === 8) add('completed')
        await new Promise((done) => setTimeout(done, 25))
      }
      edit(first, (task) => ({
        ...task,
        status: 'review',
        turns: task.turns.map((turn) =>
          turn.id === 'turn-live'
            ? { ...turn, status: 'completed', finishedAt: '2026-12-02T09:01:00.000Z' }
            : turn,
        ),
      }))
      await until(() => delivered(first), 'the finished turn')
    })
    // The second visit fills its caches. Later switches are the repeated case.
    close()
    close = await open(second)
    let shown = second
    await measure('switch 10 times between two active threads', async () => {
      for (let index = 0; index < 10; index++) {
        const hidden = shown
        shown = shown === first ? second : first
        close()
        close = await open(shown)
        exchange(hidden, `hidden-${index}`)
        activity.add('tool', hidden, 'command', toolPayload(100 + index, 0, 'completed'))
      }
    })
    await until(() => delivered(shown), 'the last thread')
    await measure('warm reconnect, unchanged', async () => {
      events = []
      stream.stop()
      start()
      await until(() => stream.online() && delivered(shown), 'the reconnected thread')
    })
    await measure('warm reconnect, one new exchange', async () => {
      stream.stop()
      exchange(shown, 'offline')
      activity.add('tool', shown, 'command', toolPayload(200, 0, 'completed'))
      start()
      await until(() => stream.online() && delivered(shown), 'the reconnected thread')
    })
    await measure('foreground resume on an open socket', async () => stream.refresh())
    close()
  } finally {
    stream?.stop()
    await proxy.close()
    await runtime.close()
    compressed = true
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

// Separate processes can run one section each, for example --section threads-ios.
const sections = {
  ios: () => liveSync('ios'),
  'browser-android': () => liveSync('browser-android'),
  'threads-ios': () => threads('ios'),
  'threads-browser-android': () => threads('browser-android'),
  'threads-uncompressed': () => threads('uncompressed'),
  settings: settingsSync,
}
const section = process.argv.indexOf('--section')
const selected = section < 0 ? Object.keys(sections) : [process.argv[section + 1]]
for (const name of selected) {
  if (!sections[name]) throw new Error(`Use --section ${Object.keys(sections).join(', ')}`)
  await sections[name]()
}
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
