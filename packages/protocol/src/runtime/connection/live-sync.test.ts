import { afterEach, expect, it, vi } from 'vite-plus/test'
import {
  startRuntimeSync,
  runtimeSyncOnline,
  retryRuntimeSync,
  watchRuntimeTask,
  prepareRuntimeTask,
  watchRuntimeSettled,
  watchRuntimeActivity,
  runtimeSnapshotPath,
  type RuntimeSyncStatus,
} from './live-sync.js'
import type { RuntimeSnapshot } from './runtime.js'
import type { Task } from '../../workspace.js'
import { snapshotDelta } from './sync.js'
import { snapshotSchema } from './runtime.js'
import { decode } from '../../shared/schema.js'
import { runtimeRequest } from '../../shared/client.js'
import { runtimeTransportAddress } from './routes.js'
import * as liveRoutes from './live-sync.js'
import * as routes from './routes.js'
import { Schema } from 'effect'
import { recentClientActions } from '../../shared/client-diagnostics.js'
const stopped: Array<() => void> = []
const requestUrl = (input: RequestInfo | URL) =>
  new URL(input instanceof Request ? input.url : input instanceof URL ? input.href : input)
const at = (seconds: number) => new Date(Date.UTC(2026, 11, 25) + seconds * 1000).toISOString()
const runningThread = (id: string, updatedAt: string) => ({
  id,
  title: id,
  agentId: '',
  repositoryId: '',
  status: 'running',
  createdAt: at(0),
  updatedAt,
  messages: [],
  files: [],
  draft: '',
  example: false,
})
afterEach(() => {
  for (const stop of stopped.splice(0)) stop()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})
async function stalledSocketFixture(
  address: string,
  format?: number,
  resumeHeartbeat?: true,
  threadDeltas?: true,
) {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
  class Socket {
    static instances: Socket[] = []
    readyState = 0
    sent: string[] = []
    onopen?: () => void
    onmessage?: (event: { data: string }) => void
    onerror?: () => void
    onclose?: () => void
    constructor() {
      Socket.instances.push(this)
    }
    send(value: string) {
      this.sent.push(value)
    }
    // Native sockets can fail to deliver onclose after an app is suspended.
    close() {
      this.readyState = 3
    }
  }
  vi.stubGlobal('WebSocket', Socket)
  vi.stubGlobal(
    'fetch',
    vi
      .fn<typeof fetch>()
      .mockImplementation(async () =>
        Response.json({ ticket: 'ticket', format, resumeHeartbeat, threadDeltas }),
      ),
  )
  const receive = vi.fn<(value: RuntimeSnapshot) => void>()
  const wake = vi.fn<() => void>()
  const status = vi.fn<(value: RuntimeSyncStatus) => void>()
  const live = startRuntimeSync(
    { address, token: 'stalled-socket-test-token' },
    { onSnapshot: receive, onWake: wake, onStatus: status },
  )
  stopped.push(live.stop)
  await vi.waitFor(() => expect(Socket.instances).toHaveLength(1))
  const baseline = decode(snapshotSchema, {
    revision: 1,
    workspace: {
      version: 1,
      runtimeAddress: '',
      agents: [],
      repositories: [],
      tasks: [],
      automations: [],
    },
    approvals: [],
    questions: [],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
    owner: false,
  })
  const frame = JSON.stringify({
    type: 'snapshot',
    epoch: 'stalled',
    sequence: 1,
    tag: 'baseline',
    snapshot: baseline,
  })
  return { clock, Socket, receive, wake, status, live, frame }
}

it.each(['atomic', 'interrupted', 'legacy'] as const)(
  'handles reconnect replay with an %s runtime connection',
  async (mode) => {
    const { Socket, receive, live, frame } = await stalledSocketFixture(
      `http://replay-${mode}.local`,
      7,
      mode === 'legacy' ? undefined : true,
    )
    const baseline = decode(snapshotSchema, JSON.parse(frame).snapshot)
    const updates = [2, 3, 4].map((revision) => ({ ...baseline, revision }))
    const delta = (index: number) => {
      const previous = index === 0 ? baseline : updates[index - 1]!
      const next = updates[index]!
      return JSON.stringify({
        type: 'delta',
        epoch: 'stalled',
        base: previous.revision,
        sequence: next.revision,
        tag: `revision-${next.revision}`,
        delta: snapshotDelta(previous, next),
      })
    }
    const open = async (index: number) => {
      await vi.waitFor(() => expect(Socket.instances).toHaveLength(index + 1))
      const socket = Socket.instances[index]!
      socket.readyState = 1
      socket.onopen?.()
      return socket
    }
    const revisions = () => receive.mock.calls.map(([snapshot]) => snapshot.revision)
    const first = await open(0)
    first.onmessage?.({ data: frame })
    live.retry()
    let socket = await open(1)
    expect(JSON.parse(socket.sent[0]!)).toEqual({ type: 'resume', epoch: 'stalled', sequence: 1 })
    socket.onmessage?.({ data: delta(0) })
    expect(revisions()).toEqual(mode === 'legacy' ? [1, 2] : [1])
    if (mode !== 'legacy') live.refresh()
    expect(socket.sent.map((wire) => JSON.parse(wire).type)).toEqual(['resume', 'watch'])
    if (mode === 'interrupted') {
      const interrupted = socket
      live.retry()
      socket = await open(2)
      interrupted.onmessage?.({ data: delta(1) })
      socket.onmessage?.({ data: delta(0) })
    }
    expect(JSON.parse(socket.sent[0]!)).toEqual({ type: 'resume', epoch: 'stalled', sequence: 1 })
    socket.onmessage?.({ data: delta(1) })
    expect(revisions()).toEqual(mode === 'legacy' ? [1, 2, 3] : [1])
    socket.onmessage?.({
      data: JSON.stringify({ type: 'heartbeat', epoch: 'stalled', sequence: 3 }),
    })
    expect(revisions()).toEqual(mode === 'legacy' ? [1, 2, 3] : [1, 3])
    socket.onmessage?.({ data: delta(2) })
    expect(revisions()).toEqual(mode === 'legacy' ? [1, 2, 3, 4] : [1, 3, 4])
  },
)

async function routedSocketFixture(
  id: string,
  options: {
    constructorFailure?: boolean
    proxyFirstTicketStatus?: number
    vpnMismatch?: boolean
    runtimeInstanceId?: string
  } = {},
) {
  vi.useFakeTimers()
  vi.setSystemTime(100000)
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  const connection = {
    address: `http://${id}-proxy.local`,
    token: `${id}-paired-device-token`,
    runtimeId: `paired-${id}`,
    alternateAddresses: [`http://${id}-wrong.local`, `http://${id}-vpn.local`],
  }
  class Socket {
    static instances: Socket[] = []
    readyState = 0
    sent: string[] = []
    onopen?: () => void
    onmessage?: (event: { data: string }) => void
    onerror?: () => void
    onclose?: () => void
    constructor(readonly url: string) {
      Socket.instances.push(this)
      if (options.constructorFailure && Socket.instances.length === 1)
        throw new Error('Upgrade refused')
    }
    send(value: string) {
      this.sent.push(value)
    }
    close() {
      this.readyState = 3
    }
  }
  const tickets: { origin: string; ticket: string }[] = []
  const ticketOrigins: string[] = []
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
    const url = requestUrl(input)
    expect(new Headers(init?.headers).get('Authorization')).toBe(
      url.pathname === '/health' ? null : `Bearer ${connection.token}`,
    )
    const identityMismatch =
      url.hostname === `${id}-wrong.local` ||
      (options.vpnMismatch && url.hostname === `${id}-vpn.local`)
    if (url.pathname === '/health') {
      return Response.json({
        service: 'dovo-runtime',
        runtimeId: identityMismatch ? 'unpaired-runtime' : connection.runtimeId,
      })
    }
    expect(identityMismatch).toBeFalsy()
    if (url.pathname === '/api/sync/ticket') {
      ticketOrigins.push(url.origin)
      if (
        options.proxyFirstTicketStatus &&
        url.origin === connection.address &&
        ticketOrigins.length === 1
      )
        return new Response('Gateway error', { status: options.proxyFirstTicketStatus })
      const ticket = `fresh-${tickets.length + 1}`
      tickets.push({ origin: url.origin, ticket })
      return Response.json({ ticket, format: 5, runtimeInstanceId: options.runtimeInstanceId })
    }
    return Response.json({ ok: true })
  })
  vi.stubGlobal('fetch', fetcher)
  vi.stubGlobal('WebSocket', Socket)
  const receive = vi.fn<(value: RuntimeSnapshot) => void>()
  const onStatus = vi.fn<(value: RuntimeSyncStatus) => void>()
  const live = startRuntimeSync(connection, { onSnapshot: receive, onStatus })
  stopped.push(live.stop)
  await vi.waitFor(() =>
    expect({ sockets: Socket.instances.length, status: onStatus.mock.lastCall?.[0] }).toMatchObject(
      options.proxyFirstTicketStatus ? { sockets: 0, status: 'reconnecting' } : { sockets: 1 },
    ),
  )
  const baseline = decode(snapshotSchema, {
    revision: 1,
    runtimeId: connection.runtimeId,
    runtimeInstanceId: options.runtimeInstanceId,
    workspace: {
      version: 1,
      runtimeAddress: '',
      agents: [],
      repositories: [],
      tasks: [],
      automations: [],
    },
    approvals: [],
    questions: [],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
    owner: false,
  })
  const frame = JSON.stringify({
    type: 'snapshot',
    epoch: id,
    sequence: 7,
    tag: 'baseline',
    snapshot: baseline,
  })
  return { connection, Socket, tickets, ticketOrigins, fetcher, receive, live, frame }
}
it.each([6, 7])(
  'reopens a remote thread from its retained selection cursor (format %s)',
  async (format) => {
    const address = 'http://warm-thread.local'
    const connection = { address, token: 'stalled-socket-test-token' }
    const stopA = watchRuntimeTask(connection, 'a')
    stopped.push(stopA)
    const { Socket, frame, receive, live } = await stalledSocketFixture(address, format)
    const socket = Socket.instances[0]!
    socket.readyState = 1
    socket.onopen?.()
    const a = { ...JSON.parse(frame).snapshot, detailTaskIds: ['a'] }
    socket.onmessage?.({
      data: JSON.stringify({ type: 'snapshot', snapshot: a, epoch: 'a', sequence: 1, tag: 'a1' }),
    })
    stopA()
    const stopB = watchRuntimeTask(connection, 'b')
    stopped.push(stopB)
    await vi.waitFor(() => expect(JSON.parse(socket.sent.at(-1)!).tasks).toEqual(['b']))
    const b = { ...a, revision: 2, detailTaskIds: ['b'] }
    socket.onmessage?.({
      data: JSON.stringify({
        type: 'selection',
        previousEpoch: 'a',
        base: 1,
        epoch: 'b',
        sequence: 1,
        tag: 'b1',
        delta: snapshotDelta(a, b, true, true, true),
      }),
    })
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      frames.push(callback),
    )
    socket.onmessage?.({
      data: JSON.stringify({
        type: 'delta',
        epoch: 'b',
        base: 1,
        sequence: 2,
        tag: 'b2',
        delta: snapshotDelta(
          b,
          { ...b, revision: 3, runtimeHost: 'Other computer' },
          true,
          true,
          true,
        ),
      }),
    })
    expect(frames).toHaveLength(1)
    stopB()
    stopped.push(watchRuntimeTask(connection, 'a'))
    await vi.waitFor(() =>
      expect(JSON.parse(socket.sent.at(-1)!).resume).toEqual({ epoch: 'a', sequence: 1 }),
    )
    const beforeReplay = receive.mock.calls.length
    socket.onmessage?.({
      data: JSON.stringify({ type: 'selection-resume', epoch: 'a', sequence: 1, through: 2 }),
    })
    frames.shift()!(0)
    expect(receive).toHaveBeenCalledTimes(beforeReplay)
    const updatedA = { ...a, revision: 3, runtimeHost: 'Updated remote computer' }
    socket.onmessage?.({
      data: JSON.stringify({
        type: 'delta',
        epoch: 'a',
        base: 1,
        sequence: 2,
        tag: 'a2',
        delta: snapshotDelta(a, updatedA, true, true, true),
      }),
    })
    frames.shift()!(1)
    expect(receive.mock.lastCall?.[0]).toEqual(updatedA)
    expect(live.online()).toBe(true)
    expect(Socket.instances).toHaveLength(1)
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1)
    expect(requestUrl(vi.mocked(fetch).mock.calls[0]![0]).searchParams.get('incremental')).toBe('1')
    expect(requestUrl(vi.mocked(fetch).mock.calls[0]![0]).searchParams.get('files')).toBe('1')
  },
)
it('shows a reopened thread at once when only activity times changed while it was closed', async () => {
  const address = 'http://reopened-thread.local'
  const connection = { address, token: 'stalled-socket-test-token' }
  let release = watchRuntimeTask(connection, 'a')
  stopped.push(release)
  const { Socket, frame, receive } = await stalledSocketFixture(address, 6)
  const socket = Socket.instances[0]!
  const send = (value: object) => socket.onmessage?.({ data: JSON.stringify(value) })
  socket.readyState = 1
  socket.onopen?.()
  const initial = JSON.parse(frame).snapshot
  const viewOf = (id: string, revision: number, updatedAt: string) =>
    decode(snapshotSchema, {
      ...initial,
      revision,
      detailTaskIds: [id],
      workspace: { ...initial.workspace, tasks: [runningThread('busy', updatedAt)] },
    })
  const a = viewOf('a', 1, at(1))
  send({ type: 'snapshot', snapshot: a, epoch: 'a', sequence: 1, tag: 'a1' })
  release()
  release = watchRuntimeTask(connection, 'b')
  stopped.push(release)
  await Promise.resolve()
  send({ type: 'snapshot', snapshot: viewOf('b', 2, at(2)), epoch: 'b', sequence: 1, tag: 'b1' })
  release()
  stopped.push(watchRuntimeTask(connection, 'a'))
  await Promise.resolve()
  send({ type: 'selection-resume', epoch: 'a', sequence: 1, through: 2 })
  const before = receive.mock.calls.length
  const reopened = viewOf('a', 3, at(3))
  send({
    type: 'delta',
    epoch: 'a',
    base: 1,
    sequence: 2,
    delta: snapshotDelta(a, reopened, true, true, true, true, true),
  })
  expect(receive).toHaveBeenCalledTimes(before + 1)
  expect(receive.mock.lastCall?.[0]).toEqual(reopened)
})
it('pins a requested cursor until its ordered watch acknowledgment, then expires it', async () => {
  const address = 'http://pinned-selection.local'
  const connection = { address, token: 'stalled-socket-test-token' }
  let release = watchRuntimeTask(connection, 'a')
  stopped.push(release)
  const { Socket, frame, clock, receive } = await stalledSocketFixture(address, 6)
  const socket = Socket.instances[0]!
  socket.readyState = 1
  socket.onopen?.()
  const a = { ...JSON.parse(frame).snapshot, detailTaskIds: ['a'] }
  socket.onmessage?.({
    data: JSON.stringify({ type: 'snapshot', snapshot: a, epoch: 'a', sequence: 1, tag: 'a' }),
  })
  release()
  release = watchRuntimeTask(connection, 'b')
  stopped.push(release)
  await Promise.resolve()
  const b = { ...a, detailTaskIds: ['b'] }
  socket.onmessage?.({
    data: JSON.stringify({ type: 'snapshot', snapshot: b, epoch: 'b', sequence: 1, tag: 'b' }),
  })
  release()
  release = watchRuntimeTask(connection, 'a')
  stopped.push(release)
  await Promise.resolve()
  const requested = JSON.parse(socket.sent.at(-1)!)
  expect(requested.resume).toEqual({ epoch: 'a', sequence: 1 })
  clock.mockReturnValue(6 * 60 * 1000)
  release()
  release = watchRuntimeTask(connection, 'c')
  stopped.push(release)
  await Promise.resolve()
  const before = receive.mock.calls.length
  socket.onmessage?.({
    data: JSON.stringify({ type: 'selection-resume', epoch: 'a', sequence: 1, through: 1 }),
  })
  socket.onmessage?.({ data: JSON.stringify({ type: 'watch-ack', watchId: requested.watchId }) })
  expect(receive).toHaveBeenCalledTimes(before)
  const c = { ...a, detailTaskIds: ['c'] }
  socket.onmessage?.({
    data: JSON.stringify({
      type: 'selection',
      previousEpoch: 'a',
      base: 1,
      epoch: 'c',
      sequence: 1,
      tag: 'c',
      delta: snapshotDelta(a, c, true, true, true),
    }),
  })
  expect(receive.mock.lastCall?.[0]).toEqual(c)
  release()
  stopped.push(watchRuntimeTask(connection, 'a'))
  await Promise.resolve()
  expect(JSON.parse(socket.sent.at(-1)!).resume).toBeUndefined()
  expect(Socket.instances).toHaveLength(1)
})
it.each(['expired', 'oversized', 'evicted', 'budget'] as const)(
  'does not resume a remote selection whose cache is %s',
  async (reason) => {
    const address = `http://selection-${reason}.local`
    const connection = { address, token: 'stalled-socket-test-token' }
    let release = watchRuntimeTask(connection, 'a')
    stopped.push(release)
    const { Socket, frame, clock } = await stalledSocketFixture(address, 6)
    const socket = Socket.instances[0]!
    socket.readyState = 1
    socket.onopen?.()
    const initial = JSON.parse(frame).snapshot
    if (reason === 'oversized') initial.runtimeHost = 'x'.repeat(2 * 1024 * 1024)
    if (reason === 'budget') initial.runtimeHost = 'x'.repeat(500 * 1024)
    socket.onmessage?.({
      data: JSON.stringify({
        type: 'snapshot',
        snapshot: { ...initial, detailTaskIds: ['a'] },
        epoch: 'a',
        sequence: 1,
        tag: 'a',
      }),
    })
    for (let index = 0; index < (reason === 'evicted' ? 9 : reason === 'budget' ? 5 : 1); index++) {
      release()
      const id = `other-${index}`
      release = watchRuntimeTask(connection, id)
      stopped.push(release)
      await vi.waitFor(() => expect(JSON.parse(socket.sent.at(-1)!).tasks).toEqual([id]))
      socket.onmessage?.({
        data: JSON.stringify({
          type: 'snapshot',
          snapshot: {
            ...initial,
            runtimeHost: reason === 'budget' ? initial.runtimeHost : undefined,
            detailTaskIds: [id],
          },
          epoch: id,
          sequence: 1,
          tag: id,
        }),
      })
    }
    if (reason === 'expired') clock.mockReturnValue(6 * 60 * 1000)
    release()
    stopped.push(watchRuntimeTask(connection, 'a'))
    await vi.waitFor(() => expect(JSON.parse(socket.sent.at(-1)!).tasks).toEqual(['a']))
    expect(JSON.parse(socket.sent.at(-1)!).resume).toBeUndefined()
  },
)

it.each(['error', 'close', 'timeout', 'silent-open', 'constructor'])(
  'advances a failed %s handshake to a verified VPN stream with a fresh ticket while HTTP stays on the proxy',
  async (failure) => {
    const { connection, Socket, tickets, fetcher, live, frame } = await routedSocketFixture(
      `route-${failure}`,
      { constructorFailure: failure === 'constructor' },
    )
    const first = Socket.instances[0]!
    if (failure === 'error') first.onerror?.()
    else if (failure === 'close') first.onclose?.()
    else if (failure === 'timeout' || failure === 'silent-open') {
      if (failure === 'silent-open') {
        first.readyState = 1
        first.onopen?.()
      }
      // The watchdog samples once a second; allow its first tick after the 10s deadline.
      await vi.advanceTimersByTimeAsync(11000)
    }
    await vi.advanceTimersByTimeAsync(500)
    expect(Socket.instances).toHaveLength(2)
    const second = Socket.instances[1]!
    expect(new URL(first.url).origin).toBe(connection.address.replace('http:', 'ws:'))
    expect(new URL(second.url).origin).toBe(
      connection.alternateAddresses[1]!.replace('http:', 'ws:'),
    )
    expect(tickets).toEqual([
      { origin: connection.address, ticket: 'fresh-1' },
      { origin: connection.alternateAddresses[1], ticket: 'fresh-2' },
    ])
    expect(new URL(second.url).searchParams.get('ticket')).toBe('fresh-2')
    second.readyState = 1
    second.onopen?.()
    second.onmessage?.({ data: frame })
    expect(live.online()).toBe(true)
    await runtimeRequest(
      connection,
      connection.address,
      '/api/scm/pulls/action',
      {},
      Schema.Unknown,
    )
    const writes = fetcher.mock.calls.filter(
      ([url]) => requestUrl(url).pathname === '/api/scm/pulls/action',
    )
    expect(writes).toHaveLength(1)
    expect(requestUrl(writes[0]![0]).origin).toBe(connection.address)
    expect(runtimeTransportAddress(connection)).toBe(connection.address)
    expect(runtimeTransportAddress(connection, 'stream')).toBe(connection.alternateAddresses[1])
    expect(connection.address).toBe(`http://route-${failure}-proxy.local`)
    expect(routes.selectedRuntimeRoute(connection)).toEqual({
      kind: 'saved',
      address: connection.address,
    })
    expect(liveRoutes.activeRuntimeStreamRoute(connection)).toEqual({
      kind: 'alternate',
      address: connection.alternateAddresses[1],
      reason: 'saved-address-stream-failed',
    })
    expect(recentClientActions()).toContainEqual(
      expect.objectContaining({
        category: 'connection',
        routeFailover: { purpose: 'stream', reason: 'saved-address-stream-failed' },
      }),
    )
  },
)

it.each(['replaced', 'same'] as const)(
  'checks the paired process after a refused ticket: %s',
  async (processState) => {
    const { connection, Socket, tickets, fetcher, live, frame } = await routedSocketFixture(
      `ticket-process-${processState}`,
      { vpnMismatch: true, runtimeInstanceId: 'original' },
    )
    const first = Socket.instances[0]!
    first.readyState = 1
    first.onopen?.()
    first.onmessage?.({ data: frame })
    expect(live.online()).toBe(true)
    live.retry()
    await vi.waitFor(() => expect(Socket.instances).toHaveLength(2))
    const originalFetch = fetcher.getMockImplementation()!
    const replaced = processState === 'replaced'
    const restarted = {
      ...JSON.parse(frame).snapshot,
      runtimeInstanceId: replaced ? 'replacement' : 'original',
    }
    const probe = vi.fn<(authorization: string | null) => Response>(() => Response.json(restarted))
    fetcher.mockImplementation((input, init) => {
      if (requestUrl(input).pathname === '/api/snapshot') {
        return Promise.resolve(probe(new Headers(init?.headers).get('Authorization')))
      }
      if (replaced && requestUrl(input).pathname === '/api/sync/ticket') {
        tickets.push({ origin: connection.address, ticket: 'replacement-ticket' })
        return Promise.resolve(
          Response.json({
            ticket: 'replacement-ticket',
            format: 5,
            runtimeInstanceId: 'replacement',
          }),
        )
      }
      return originalFetch(input, init)
    })
    Socket.instances[1]!.onclose?.()
    await vi.waitFor(() => expect(probe).toHaveBeenCalledOnce())
    expect(probe).toHaveBeenCalledWith(`Bearer ${connection.token}`)
    await vi.advanceTimersByTimeAsync(600)
    expect(Socket.instances).toHaveLength(replaced ? 3 : 2)
    const next = Socket.instances[2]
    if (next) {
      next.readyState = 1
      next.onopen?.()
    }
    expect(next?.sent[0]).toBe(replaced ? JSON.stringify({ type: 'resume' }) : undefined)
    expect(tickets.at(-1)?.ticket).toBe(replaced ? 'replacement-ticket' : 'fresh-2')
  },
)

it('uses a verified VPN ticket after the stream ticket proxy returns 502 and keeps HTTP on the proxy', async () => {
  const { connection, Socket, ticketOrigins, fetcher, live, frame } = await routedSocketFixture(
    'route-ticket-502',
    { proxyFirstTicketStatus: 502 },
  )
  expect(Socket.instances).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(500)
  expect(ticketOrigins).toEqual([connection.address, connection.alternateAddresses[1]])
  expect(Socket.instances).toHaveLength(1)
  const socket = Socket.instances[0]!
  expect(new URL(socket.url).origin).toBe(connection.alternateAddresses[1]!.replace('http:', 'ws:'))
  expect(new URL(socket.url).searchParams.get('ticket')).toBe('fresh-1')
  socket.readyState = 1
  socket.onopen?.()
  socket.onmessage?.({ data: frame })
  expect(live.online()).toBe(true)

  await runtimeRequest(connection, connection.address, '/api/scm/pulls/action', {}, Schema.Unknown)
  const writes = fetcher.mock.calls.filter(
    ([url]) => requestUrl(url).pathname === '/api/scm/pulls/action',
  )
  expect(writes.map(([url]) => requestUrl(url).origin)).toEqual([connection.address])
  expect(runtimeTransportAddress(connection)).toBe(connection.address)
})

it('waits for the ticket route cooldown to expire when no alternate has the paired identity', async () => {
  const { connection, Socket, ticketOrigins } = await routedSocketFixture('route-ticket-recovery', {
    proxyFirstTicketStatus: 502,
    vpnMismatch: true,
  })
  await vi.advanceTimersByTimeAsync(29900)
  expect(ticketOrigins).toEqual([connection.address])
  expect(Socket.instances).toHaveLength(0)

  await vi.advanceTimersByTimeAsync(2000)
  expect(ticketOrigins).toEqual([connection.address, connection.address])
  expect(Socket.instances).toHaveLength(1)
  expect(new URL(Socket.instances[0]!.url).origin).toBe(connection.address.replace('http:', 'ws:'))
})

it.each([403, 503, 504])(
  'retries a stream ticket %s on the same route without a cooldown',
  async (status) => {
    const { connection, Socket, ticketOrigins } = await routedSocketFixture(
      `route-ticket-${status}`,
      {
        proxyFirstTicketStatus: status,
      },
    )
    await vi.advanceTimersByTimeAsync(500)
    expect(ticketOrigins).toEqual([connection.address, connection.address])
    expect(Socket.instances).toHaveLength(1)
  },
)

it('retains the epoch/cursor across a failed replacement upgrade and rejects stale callbacks on both old routes', async () => {
  const { connection, Socket, tickets, receive, live, frame } =
    await routedSocketFixture('route-resume')
  const first = Socket.instances[0]!
  first.readyState = 1
  first.onopen?.()
  first.onmessage?.({ data: frame })
  first.onerror?.()
  await vi.advanceTimersByTimeAsync(500)
  const failed = Socket.instances[1]!
  expect(new URL(failed.url).origin).toBe(connection.address.replace('http:', 'ws:'))
  failed.onerror?.()
  await vi.advanceTimersByTimeAsync(1000)
  const vpn = Socket.instances[2]!
  vpn.readyState = 1
  vpn.onopen?.()
  expect(JSON.parse(vpn.sent[0]!)).toEqual({ type: 'resume', epoch: 'route-resume', sequence: 7 })
  vpn.onmessage?.({
    data: JSON.stringify({ type: 'heartbeat', epoch: 'route-resume', sequence: 7 }),
  })
  expect(receive).toHaveBeenCalledTimes(2)
  for (const old of [first, failed]) {
    old.onmessage?.({ data: '{obsolete frame' })
    old.onopen?.()
    old.onerror?.()
    old.onclose?.()
  }
  expect(live.online()).toBe(true)
  expect(receive).toHaveBeenCalledTimes(2)
  expect(vpn.readyState).toBe(1)
  expect(tickets.map((ticket) => ticket.ticket)).toEqual(['fresh-1', 'fresh-2', 'fresh-3'])
})

it('cancels pending fallback tickets and never opens a socket after the owner is stopped', async () => {
  const { connection, Socket, fetcher, live } = await routedSocketFixture('route-cancel')
  const first = Socket.instances[0]!
  first.onerror?.()
  let ticketSignal: AbortSignal | null | undefined
  let finish: ((response: Response) => void) | undefined
  fetcher.mockImplementation(async (input, options) => {
    const url = requestUrl(input)
    if (url.pathname === '/health')
      return Response.json({ service: 'dovo-runtime', runtimeId: connection.runtimeId })
    ticketSignal = options?.signal
    return new Promise<Response>((resolve) => {
      finish = resolve
    })
  })
  await vi.advanceTimersByTimeAsync(500)
  expect(ticketSignal).toBeDefined()
  live.stop()
  await vi.advanceTimersByTimeAsync(1)
  expect(ticketSignal?.aborted).toBe(true)
  finish?.(Response.json({ ticket: 'cancelled-ticket', format: 5 }))
  await vi.advanceTimersByTimeAsync(10000)
  expect(Socket.instances).toHaveLength(1)
})
it('does not retain late activity frames after the final listener leaves a scope', async () => {
  const address = 'http://late-activity.local'
  const { Socket } = await stalledSocketFixture(address, 5)
  const socket = Socket.instances[0]!
  socket.readyState = 1
  socket.onopen?.()
  const connection = { address, token: 'stalled-socket-test-token' }
  const listen = vi.fn<(events: unknown[]) => void>()
  const stop = watchRuntimeActivity(connection, 'old', listen)
  stop()
  socket.onmessage?.({
    data: JSON.stringify({
      type: 'activity',
      scope: 'old',
      order: ['late'],
      events: [
        {
          id: 'late',
          scope: 'old',
          time: '2026-10-10',
          kind: 'tool',
          summary: 'Obsolete',
          payload: '{}',
        },
      ],
    }),
  })
  stopped.push(watchRuntimeActivity(connection, 'old', listen))
  expect(listen).not.toHaveBeenCalled()
})
it('hands activity to a replacement listener without dropping its baseline or sending duplicate watches', async () => {
  const address = 'http://activity-handoff.local'
  const connection = { address, token: 'stalled-socket-test-token' }
  const { Socket, frame, live } = await stalledSocketFixture(address, 5)
  const socket = Socket.instances[0]!
  socket.readyState = 1
  socket.onopen?.()
  socket.onmessage?.({ data: frame })
  let stop = watchRuntimeActivity(connection, 'task', () => {}, true)
  await Promise.resolve()
  const event = {
    id: 'tool',
    scope: 'task',
    time: '2026-11-01',
    kind: 'tool',
    summary: 'Working',
    payload: '{}',
  }
  socket.onmessage?.({
    data: JSON.stringify({ type: 'activity', scope: 'task', order: ['tool'], events: [event] }),
  })
  const sent = socket.sent.length
  const receive = vi.fn<(events: unknown[]) => void>()
  for (let index = 0; index < 10; index++) {
    const previous = stop
    previous()
    stop = watchRuntimeActivity(connection, 'task', receive, true)
    previous()
    await Promise.resolve()
  }
  expect(receive).toHaveBeenCalledTimes(10)
  expect(receive.mock.lastCall?.[0]).toEqual([event])
  expect(socket.sent).toHaveLength(sent)
  socket.onmessage?.({
    data: JSON.stringify({ type: 'activity', scope: 'task', order: ['tool'], events: [] }),
  })
  expect(live.online()).toBe(true)
  expect(Socket.instances).toHaveLength(1)
  stop()
  await Promise.resolve()
  expect(JSON.parse(socket.sent.at(-1)!)).toMatchObject({ scopes: [] })
  receive.mockClear()
  stopped.push(watchRuntimeActivity(connection, 'task', receive, true))
  await Promise.resolve()
  expect(receive).not.toHaveBeenCalled()
  expect(JSON.parse(socket.sent.at(-1)!)).toMatchObject({ scopes: ['task'] })
})
it('resumes a reopened activity list when a late frame crosses the request', async () => {
  const address = 'http://activity-resume.local'
  const connection = { address, token: 'stalled-socket-test-token' }
  const { Socket, frame, live } = await stalledSocketFixture(address, 8, undefined, true)
  const socket = Socket.instances[0]!
  socket.readyState = 1
  socket.onopen?.()
  socket.onmessage?.({ data: frame })
  const event = (id: string) => ({
    id,
    scope: 'task',
    time: '2026-12-25',
    kind: 'tool',
    summary: 'Working',
    payload: '{}',
  })
  const added = (id: string, base: string, cursor: string, count: number) =>
    socket.onmessage?.({
      data: JSON.stringify({
        type: 'activity-delta',
        scope: 'task',
        base,
        cursor,
        delta: {
          order: [id, [0, count]],
          changes: [{ fields: { ...event(id), payload: undefined }, payload: '{}' }],
        },
      }),
    })
  const close = watchRuntimeActivity(connection, 'task', () => {})
  await Promise.resolve()
  expect(JSON.parse(socket.sent.at(-1)!)).not.toHaveProperty('activityCursors')
  socket.onmessage?.({
    data: JSON.stringify({
      type: 'activity',
      scope: 'task',
      cursor: 'v.1',
      order: ['one'],
      events: [event('one')],
    }),
  })
  close()
  await Promise.resolve()
  // Arrives while no view shows the thread.
  added('two', 'v.1', 'v.2', 1)
  const receive = vi.fn<(events: unknown[]) => void>()
  stopped.push(watchRuntimeActivity(connection, 'task', receive, true))
  await Promise.resolve()
  expect(JSON.parse(socket.sent.at(-1)!)).toMatchObject({
    scopes: ['task'],
    activityCursors: ['v.2'],
  })
  expect(receive).not.toHaveBeenCalled()
  // The runtime sent this before it read the request, so its answer still builds on v.2.
  added('three', 'v.2', 'v.3', 2)
  added('four', 'v.2', 'v.4', 2)
  expect(receive.mock.lastCall?.[0]).toEqual([event('four'), event('two'), event('one')])
  expect(live.online()).toBe(true)
  expect(Socket.instances).toHaveLength(1)
  expect(socket.readyState).toBe(1)
})
it('coalesces thread selection changes on a negotiated stream and ignores obsolete baselines', async () => {
  const address = 'http://live-subscriptions.local'
  const connection = { address, token: 'stalled-socket-test-token' }
  const { Socket, frame, receive, live } = await stalledSocketFixture(address, 5)
  const socket = Socket.instances[0]!
  socket.readyState = 1
  socket.onopen?.()
  socket.onmessage?.({ data: frame })
  const a = watchRuntimeTask(connection, 'a')
  const shared = watchRuntimeTask(connection, 'a')
  stopped.push(a, shared)
  await Promise.resolve()
  expect(JSON.parse(socket.sent.at(-1)!)).toMatchObject({ type: 'watch', tasks: ['a'] })
  a()
  shared()
  const b = watchRuntimeTask(connection, 'b')
  stopped.push(b)
  await Promise.resolve()
  expect(Socket.instances).toHaveLength(1)
  expect(live.online()).toBe(true)
  expect(JSON.parse(socket.sent.at(-1)!)).toMatchObject({ type: 'watch', tasks: ['b'] })
  const baseline = JSON.parse(frame)
  baseline.snapshot.detailTaskIds = ['a']
  socket.onmessage?.({ data: JSON.stringify(baseline) })
  expect(receive).toHaveBeenCalledTimes(1)
  baseline.snapshot.detailTaskIds = ['b']
  baseline.epoch = 'selected-b'
  socket.onmessage?.({ data: JSON.stringify(baseline) })
  expect(receive).toHaveBeenCalledTimes(2)
  expect(receive.mock.lastCall?.[0].detailTaskIds).toEqual(['b'])
})
it('applies selection handoffs in order while publishing only the current selection', async () => {
  const address = 'http://selection-deltas.local'
  const connection = { address, token: 'stalled-socket-test-token' }
  const { Socket, frame, receive } = await stalledSocketFixture(address, 5)
  const socket = Socket.instances[0]!
  socket.readyState = 1
  socket.onopen?.()
  socket.onmessage?.({ data: frame })
  const before = receive.mock.calls[0]![0]
  const stopA = watchRuntimeTask(connection, 'a')
  stopped.push(stopA)
  await Promise.resolve()
  expect(JSON.parse(socket.sent.at(-1)!)).toMatchObject({
    type: 'watch',
    tasks: ['a'],
    selectionDelta: true,
  })
  stopA()
  stopped.push(watchRuntimeTask(connection, 'b'))
  await Promise.resolve()
  const selectedA = { ...before, detailTaskIds: ['a'] }
  const selectedB = { ...before, detailTaskIds: ['b'] }
  socket.onmessage?.({
    data: JSON.stringify({
      type: 'selection',
      previousEpoch: 'stalled',
      base: 1,
      epoch: 'a-view',
      sequence: 7,
      tag: 'a',
      delta: snapshotDelta(before, selectedA, true, true),
    }),
  })
  expect(receive).toHaveBeenCalledTimes(1)
  socket.onmessage?.({
    data: JSON.stringify({
      type: 'selection',
      previousEpoch: 'a-view',
      base: 7,
      epoch: 'b-view',
      sequence: 3,
      tag: 'b',
      delta: snapshotDelta(selectedA, selectedB, true, true),
    }),
  })
  expect(receive).toHaveBeenCalledTimes(2)
  expect(receive.mock.lastCall?.[0]).toEqual(selectedB)
  const next = { ...selectedB, revision: 2 }
  socket.onmessage?.({
    data: JSON.stringify({
      type: 'delta',
      epoch: 'b-view',
      base: 3,
      sequence: 4,
      tag: 'next',
      delta: snapshotDelta(selectedB, next, true, true),
    }),
  })
  expect(receive.mock.lastCall?.[0]).toEqual(next)
  expect(Socket.instances).toHaveLength(1)
})
it.each(['epoch', 'sequence'])(
  'requests a baseline when a selection handoff has the wrong predecessor %s',
  async (mismatch) => {
    vi.useFakeTimers()
    const { Socket, frame, receive, live } = await stalledSocketFixture(
      `http://selection-${mismatch}.local`,
      5,
    )
    const socket = Socket.instances[0]!
    socket.readyState = 1
    socket.onopen?.()
    socket.onmessage?.({ data: frame })
    socket.onmessage?.({
      data: JSON.stringify({
        type: 'selection',
        previousEpoch: mismatch === 'epoch' ? 'unknown' : 'stalled',
        base: mismatch === 'sequence' ? 9 : 1,
        epoch: 'new-view',
        sequence: 5,
        tag: 'new',
        delta: { workspace: {} },
      }),
    })
    expect(live.online()).toBe(false)
    expect(receive).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(Socket.instances).toHaveLength(2)
    const replacement = Socket.instances[1]!
    replacement.readyState = 1
    replacement.onopen?.()
    expect(JSON.parse(replacement.sent[0]!)).toEqual({ type: 'resume' })
  },
)
it('replaces a stale socket immediately on refresh and ignores its late callbacks', async () => {
  const { clock, Socket, receive, live, frame } = await stalledSocketFixture(
    'http://stale-runtime.local',
  )
  const first = Socket.instances[0]!
  first.readyState = 1
  first.onopen?.()
  first.onmessage?.({ data: frame })
  expect(live.online()).toBe(true)
  clock.mockReturnValue(20000)
  live.refresh()
  await vi.waitFor(() => expect(Socket.instances).toHaveLength(2))
  const second = Socket.instances[1]!
  second.readyState = 1
  second.onopen?.()
  second.onmessage?.({ data: frame })
  first.onmessage?.({ data: frame })
  first.onerror?.()
  first.onclose?.()
  expect(receive).toHaveBeenCalledTimes(2)
  expect(live.online()).toBe(true)
  expect(second.readyState).toBe(1)
})
it('recovers a stalled handshake even when the native socket never emits close', async () => {
  const { clock, Socket, wake, status } = await stalledSocketFixture(
    'http://handshake-runtime.local',
  )
  clock.mockReturnValue(12000)
  await vi.waitFor(() => expect(Socket.instances).toHaveLength(2), { timeout: 4000 })
  expect(wake).toHaveBeenCalledOnce()
  expect(status).toHaveBeenCalledWith('reconnecting')
})
it('does not create duplicate sockets when refreshed during a handshake', async () => {
  const { Socket, live } = await stalledSocketFixture('http://opening-runtime.local')
  live.refresh()
  live.refresh()
  live.refresh()
  await new Promise<void>((resolve) => setTimeout(resolve, 20))
  expect(Socket.instances).toHaveLength(1)
})
it('replaces an open socket that never acknowledges a foreground resume', async () => {
  vi.useFakeTimers()
  const { clock, Socket, live, frame, wake } = await stalledSocketFixture(
    'http://vpn-runtime.local',
  )
  const first = Socket.instances[0]!
  first.readyState = 1
  first.onopen?.()
  first.onmessage?.({ data: frame })
  live.refresh()
  clock.mockReturnValue(4000)
  live.refresh()
  clock.mockReturnValue(6500)
  await vi.advanceTimersByTimeAsync(2000)
  expect(first.readyState).toBe(3)
  expect(Socket.instances).toHaveLength(2)
  expect(wake).toHaveBeenCalledOnce()
  expect(live.online()).toBe(false)
})
it('re-sends an unanswered resume once and stretches the deadline to the measured round trip', async () => {
  vi.useFakeTimers()
  const { clock, Socket, live, frame } = await stalledSocketFixture('http://slow-runtime.local')
  const first = Socket.instances[0]!
  first.readyState = 1
  first.onopen?.()
  first.onmessage?.({ data: frame })
  const sent = vi.spyOn(first, 'send')
  live.refresh()
  clock.mockReturnValue(4000)
  await vi.advanceTimersByTimeAsync(1000)
  expect(sent).toHaveBeenCalledTimes(2)
  clock.mockReturnValue(4500)
  first.onmessage?.({ data: JSON.stringify({ type: 'heartbeat', epoch: 'stalled', sequence: 1 }) })
  // The link answered after 3.5 s; the next resume may take up to 8.75 s before replacement.
  live.refresh()
  clock.mockReturnValue(4500 + 8000)
  await vi.advanceTimersByTimeAsync(1000)
  expect(Socket.instances).toHaveLength(1)
  clock.mockReturnValue(4500 + 9500)
  await vi.advanceTimersByTimeAsync(2000)
  expect(Socket.instances).toHaveLength(2)
})
it('keeps an acknowledged resume online without replacing the healthy socket', async () => {
  vi.useFakeTimers()
  const { clock, Socket, live, frame } = await stalledSocketFixture('http://healthy-runtime.local')
  const first = Socket.instances[0]!
  first.readyState = 1
  first.onopen?.()
  first.onmessage?.({ data: frame })
  live.refresh()
  first.onmessage?.({ data: JSON.stringify({ type: 'heartbeat', epoch: 'stalled', sequence: 1 }) })
  clock.mockReturnValue(8000)
  await vi.advanceTimersByTimeAsync(7000)
  expect(Socket.instances).toHaveLength(1)
  expect(live.online()).toBe(true)
})
it('coalesces foreground wakeups while waiting for a resume acknowledgment', async () => {
  const { Socket, live, frame } = await stalledSocketFixture('http://focus-burst.local', 6)
  const socket = Socket.instances[0]!
  socket.readyState = 1
  socket.onopen?.()
  socket.onmessage?.({ data: frame })
  socket.sent.length = 0
  for (let index = 0; index < 40; index++) live.refresh()
  expect(socket.sent.map((wire) => JSON.parse(wire).type)).toEqual(['resume'])
  socket.onmessage?.({ data: JSON.stringify({ type: 'heartbeat', epoch: 'stalled', sequence: 1 }) })
  live.refresh()
  expect(socket.sent.map((wire) => JSON.parse(wire).type)).toEqual(['resume', 'resume'])
})
it('does not carry a foreground resume deadline into a replacement socket handshake', async () => {
  vi.useFakeTimers()
  const { clock, Socket, live, frame } = await stalledSocketFixture('http://replaced-runtime.local')
  const first = Socket.instances[0]!
  first.readyState = 1
  first.onopen?.()
  first.onmessage?.({ data: frame })
  live.refresh()
  first.readyState = 3
  first.onclose?.()
  clock.mockReturnValue(2000)
  await vi.advanceTimersByTimeAsync(1000)
  expect(Socket.instances).toHaveLength(2)
  clock.mockReturnValue(6500)
  await vi.advanceTimersByTimeAsync(1000)
  expect(Socket.instances).toHaveLength(2)
  expect(Socket.instances[1]!.readyState).toBe(0)
})
it.each([401, 404])(
  'uses HTTP fallback without repeated sync attempts after HTTP %s',
  async (status) => {
    vi.useFakeTimers()
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation(async () => Response.json({ error: 'Unavailable' }, { status }))
    vi.stubGlobal('fetch', fetch)
    const wake = vi.fn<() => void>(),
      snapshot = vi.fn<(value: RuntimeSnapshot) => void>(),
      socket = vi.fn<() => WebSocket>()
    vi.stubGlobal('WebSocket', socket)
    const connection = { address: 'http://older-runtime.local', token: 'older-runtime-test-token' }
    const live = startRuntimeSync(connection, { onSnapshot: snapshot, onWake: wake })
    stopped.push(live.stop)
    await vi.advanceTimersByTimeAsync(10)
    expect(wake).toHaveBeenCalledOnce()
    live.refresh()
    await vi.advanceTimersByTimeAsync(65000)
    expect(live.online()).toBe(false)
    expect(runtimeSyncOnline(connection)).toBe(false)
    expect(fetch).toHaveBeenCalledOnce()
    expect(socket).not.toHaveBeenCalled()
    expect(snapshot).not.toHaveBeenCalled()
  },
)
it('replaces a cancelled selection ticket immediately without reconnect backoff', async () => {
  const connection = {
    address: 'http://selection-ticket.local',
    token: 'selection-ticket-test-token',
  }
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementationOnce(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          )
        }),
    )
    .mockImplementation(async () => Response.json({ ticket: 'new-selection', format: 6 }))
  vi.stubGlobal('fetch', fetcher)
  vi.stubGlobal(
    'WebSocket',
    class {
      readyState = 0
      close() {}
    },
  )
  const status = vi.fn<(value: RuntimeSyncStatus) => void>()
  const release = watchRuntimeTask(connection, 'a')
  stopped.push(release)
  const live = startRuntimeSync(connection, { onSnapshot() {}, onStatus: status })
  stopped.push(live.stop)
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
  release()
  stopped.push(watchRuntimeTask(connection, 'b'))
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  expect(requestUrl(fetcher.mock.calls[1]![0]).searchParams.getAll('task')).toEqual(['b'])
  expect(status).not.toHaveBeenCalledWith('reconnecting')
})
it('cancels an unfinished ticket request when the app backgrounds or switches servers', async () => {
  let signal: AbortSignal | null | undefined
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockImplementation((_url, init) => {
      signal = init?.signal
      return new Promise((_resolve, reject) =>
        signal?.addEventListener('abort', () => reject(new Error('Aborted'))),
      )
    }),
  )
  const wake = vi.fn<() => void>(),
    snapshot = vi.fn<(value: RuntimeSnapshot) => void>()
  const live = startRuntimeSync(
    { address: 'http://pending-runtime.local', token: 'pending-runtime-test-token' },
    { onSnapshot: snapshot, onWake: wake },
  )
  stopped.push(live.stop)
  await vi.waitFor(() => expect(signal).toBeDefined())
  live.stop()
  await vi.waitFor(() => expect(signal?.aborted).toBe(true))
  expect(wake).not.toHaveBeenCalled()
  expect(snapshot).not.toHaveBeenCalled()
})

it('discards a mismatched delta and requests a new baseline instead of guessing', async () => {
  const { decode } = await import('../../shared/schema.js')
  const { snapshotSchema } = await import('./runtime.js')
  const { snapshotDelta } = await import('./sync.js')
  const baseline = decode(snapshotSchema, {
    revision: 1,
    owner: false,
    workspace: {
      version: 1,
      runtimeAddress: '',
      agents: [],
      repositories: [],
      tasks: [],
      automations: [],
    },
    approvals: [],
    questions: [],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
  })
  class Socket {
    static instances: Socket[] = []
    readyState = 1
    sent: string[] = []
    onopen?: () => void
    onmessage?: (event: { data: string }) => void
    onerror?: () => void
    onclose?: () => void
    constructor() {
      Socket.instances.push(this)
    }
    send(value: string) {
      this.sent.push(value)
    }
    close() {
      this.readyState = 3
      this.onclose?.()
    }
  }
  vi.stubGlobal('WebSocket', Socket)
  vi.stubGlobal(
    'fetch',
    vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.json({ ticket: 'one-use-ticket' })),
  )
  const receive = vi.fn<(value: RuntimeSnapshot) => void>()
  const live = startRuntimeSync(
    { address: 'http://gap-runtime.local', token: 'gap-runtime-test-token' },
    { onSnapshot: receive },
  )
  stopped.push(live.stop)
  await vi.waitFor(() => expect(Socket.instances).toHaveLength(1))
  const first = Socket.instances[0]!
  first.onopen?.()
  first.onmessage?.({
    data: JSON.stringify({
      type: 'snapshot',
      epoch: 'first',
      sequence: 1,
      tag: 'baseline',
      snapshot: baseline,
    }),
  })
  expect(live.online()).toBe(true)
  first.onmessage?.({ data: JSON.stringify({ type: 'heartbeat', epoch: 'first', sequence: 1 }) })
  expect(receive).toHaveBeenCalledOnce()
  first.onmessage?.({
    data: JSON.stringify({
      type: 'delta',
      epoch: 'first',
      sequence: 3,
      base: 2,
      tag: 'next',
      delta: snapshotDelta(baseline, baseline),
    }),
  })
  expect(live.online()).toBe(false)
  expect(receive).toHaveBeenCalledOnce()
  live.refresh()
  await vi.waitFor(() => expect(Socket.instances).toHaveLength(2))
  const second = Socket.instances[1]!
  second.onopen?.()
  expect(JSON.parse(second.sent[0]!)).toEqual({ type: 'resume' })
})

type SnapshotChange = (snapshot: RuntimeSnapshot) => RuntimeSnapshot
const editTask =
  (id: string, fields: Partial<Task>): SnapshotChange =>
  (snapshot) => ({
    ...snapshot,
    workspace: {
      ...snapshot.workspace,
      tasks: snapshot.workspace.tasks.map((task) =>
        task.id === id ? { ...task, ...fields } : task,
      ),
    },
  })
/** A live connection on which only the thread `open` is open. `busy` streams in the background. */
async function backgroundStreamFixture(id: string) {
  const { connection, Socket, receive, live, frame } = await routedSocketFixture(id)
  stopped.push(watchRuntimeTask(connection, 'open'))
  const connect = () => {
    const socket = Socket.instances.at(-1)!
    socket.readyState = 1
    socket.onopen?.()
    return socket
  }
  await vi.waitFor(() => expect(Socket.instances).toHaveLength(2))
  const socket = connect()
  const baseline = JSON.parse(frame)
  let current = decode(snapshotSchema, {
    ...baseline.snapshot,
    detailTaskIds: ['open'],
    workspace: {
      ...baseline.snapshot.workspace,
      tasks: [runningThread('open', at(0)), runningThread('busy', at(1))],
    },
  })
  let sequence = 1
  socket.onmessage?.({
    data: JSON.stringify({ ...baseline, epoch: 'stream', sequence, snapshot: current }),
  })
  expect(receive).toHaveBeenCalledTimes(1)
  const change = (edit: SnapshotChange) => {
    const next = { ...edit(current), revision: current.revision + 1 }
    socket.onmessage?.({
      data: JSON.stringify({
        type: 'delta',
        epoch: 'stream',
        base: sequence,
        sequence: ++sequence,
        delta: snapshotDelta(current, next, true, true, true, true, true),
      }),
    })
    current = next
  }
  const streamText = (seconds: number) => change(editTask('busy', { updatedAt: at(seconds) }))
  const cursor = () => ({ epoch: 'stream', sequence })
  const latest = () => current
  return { connection, Socket, socket, connect, receive, live, change, streamText, cursor, latest }
}
it('publishes the activity times of background threads once per second and the last one in time', async () => {
  const { receive, streamText, latest } = await backgroundStreamFixture('background-stream')
  for (let index = 1; index <= 40; index++) {
    streamText(10 + index)
    await vi.advanceTimersByTimeAsync(50)
  }
  expect(receive).toHaveBeenCalledTimes(3)

  streamText(100)
  await vi.advanceTimersByTimeAsync(1000)
  expect(receive).toHaveBeenCalledTimes(4)
  expect(receive.mock.lastCall?.[0]).toEqual(latest())
  await vi.advanceTimersByTimeAsync(5000)
  expect(receive).toHaveBeenCalledTimes(4)
})
it.each<[string, SnapshotChange]>([
  ['the activity time of the open thread', editTask('open', { updatedAt: at(60) })],
  ['a title', editTask('busy', { title: 'Renamed', updatedAt: at(60) })],
  ['a status', editTask('busy', { status: 'review' })],
  ['a pin', editTask('busy', { pinned: true })],
  [
    'a message',
    editTask('open', { messages: [{ id: 'reply', role: 'assistant', text: 'Hello' }] }),
  ],
  [
    'the thread order',
    (snapshot) => ({
      ...snapshot,
      workspace: { ...snapshot.workspace, tasks: [...snapshot.workspace.tasks].reverse() },
    }),
  ],
  [
    'an approval',
    (snapshot) => ({
      ...snapshot,
      approvals: [
        { id: 'approval', taskId: 'busy', title: 'Run tests', detail: '', createdAt: at(60) },
      ],
    }),
  ],
  ['a setting', (snapshot) => ({ ...snapshot, runtimeHost: 'Renamed computer' })],
  [
    'a project',
    (snapshot) => ({
      ...snapshot,
      workspace: {
        ...snapshot.workspace,
        repositories: [{ id: 'project', name: 'Project', path: '/project', branch: 'main' }],
      },
    }),
  ],
])('publishes %s at once together with a waiting activity time', async (name, edit) => {
  const { receive, change, streamText, latest } = await backgroundStreamFixture(
    `immediate-${name.replaceAll(' ', '-')}`,
  )
  streamText(50)
  expect(receive).toHaveBeenCalledTimes(1)
  change(edit)
  expect(receive).toHaveBeenCalledTimes(2)
  expect(receive.mock.lastCall?.[0]).toEqual(latest())
})
it.each(['closed', 'out of step'])(
  'delivers a waiting activity time when the connection is %s, before it reconnects',
  async (reason) => {
    const { Socket, socket, receive, live, streamText, cursor, latest, connect } =
      await backgroundStreamFixture(`background-${reason.replaceAll(' ', '-')}`)
    streamText(50)
    expect(receive).toHaveBeenCalledTimes(1)
    if (reason === 'closed') socket.onclose?.()
    else
      socket.onmessage?.({
        data: JSON.stringify({ type: 'heartbeat', epoch: 'stream', sequence: 99 }),
      })
    expect(live.online()).toBe(false)
    expect(receive).toHaveBeenCalledTimes(2)
    expect(receive.mock.lastCall?.[0]).toEqual(latest())

    await vi.waitFor(() => expect(Socket.instances).toHaveLength(3))
    await vi.advanceTimersByTimeAsync(2000)
    expect(receive).toHaveBeenCalledTimes(2)
    expect(JSON.parse(connect().sent[0]!)).toEqual({
      type: 'resume',
      ...(reason === 'closed' ? cursor() : {}),
    })
  },
)
it('keeps a waiting activity time for the next start when the client stops', async () => {
  const { connection, Socket, receive, live, streamText, cursor, latest, connect } =
    await backgroundStreamFixture('background-stop')
  streamText(50)
  live.stop()
  await vi.advanceTimersByTimeAsync(5000)
  expect(receive).toHaveBeenCalledTimes(1)

  const receiveAgain = vi.fn<(value: RuntimeSnapshot) => void>()
  stopped.push(startRuntimeSync(connection, { onSnapshot: receiveAgain }).stop)
  await vi.waitFor(() => expect(Socket.instances).toHaveLength(3))
  const socket = connect()
  expect(JSON.parse(socket.sent[0]!)).toEqual({ type: 'resume', ...cursor() })
  socket.onmessage?.({ data: JSON.stringify({ type: 'heartbeat', ...cursor() }) })
  expect(receiveAgain.mock.lastCall?.[0]).toEqual(latest())
})
it('reference counts thread subscriptions and drops the old cursor when the scope changes', async () => {
  const address = 'http://scoped-runtime.local'
  const connection = { address, token: 'stalled-socket-test-token' }
  const { Socket, live, frame } = await stalledSocketFixture(address)
  const first = Socket.instances[0]!
  first.readyState = 1
  first.onopen?.()
  first.onmessage?.({ data: frame })
  const a = watchRuntimeTask(connection, 'thread-a')
  const shared = watchRuntimeTask(connection, 'thread-a')
  stopped.push(a, shared)
  await vi.waitFor(() => expect(Socket.instances).toHaveLength(2))
  const second = Socket.instances[1]!
  second.readyState = 1
  second.onopen?.()
  expect(JSON.parse(second.sent[0]!)).toEqual({ type: 'resume' })
  expect(runtimeSnapshotPath(connection)).toBe(
    '/api/snapshot?scope=threads&history=paged&checkpoints=metadata&task=thread-a',
  )
  a()
  expect(second.readyState).toBe(1)
  expect(runtimeSnapshotPath(connection)).toContain('task=thread-a')
  // Stopping a stream must preserve subscriptions owned by its mounted views.
  live.stop()
  expect(runtimeSnapshotPath(connection)).toContain('task=thread-a')
  shared()
  expect(runtimeSnapshotPath(connection)).toBe(
    '/api/snapshot?scope=threads&history=paged&checkpoints=metadata',
  )
})

it.each([401, 403, 404])(
  'explicit recovery rechecks a previously rejected ticket (%s)',
  async (status) => {
    const connection = {
      address: `http://rejected-${status}.local`,
      token: 'rejected-runtime-test-token',
    }
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ error: 'Rejected' }, { status }))
    vi.stubGlobal('fetch', fetcher)
    class Socket {
      static instances: Socket[] = []
      readyState = 0
      constructor() {
        Socket.instances.push(this)
      }
      close() {}
      send() {}
    }
    vi.stubGlobal('WebSocket', Socket)
    const onStatus = vi.fn<(status: import('./live-sync.js').RuntimeSyncStatus) => void>()
    const live = startRuntimeSync(connection, { onSnapshot: () => {}, onStatus })
    stopped.push(live.stop)
    await vi.waitFor(() =>
      expect(onStatus).toHaveBeenCalledWith(
        status === 401 ? 'unauthorized' : status === 403 ? 'reconnecting' : 'unsupported',
      ),
    )
    fetcher.mockResolvedValue(Response.json({ ticket: 'recovered' }))
    live.retry()
    await vi.waitFor(() => expect(Socket.instances).toHaveLength(1))
    expect(fetcher).toHaveBeenCalledTimes(2)
  },
)

it('increases backoff across briefly healthy sessions and resets after sustained health', async () => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  const { Socket, live, frame, clock } = await stalledSocketFixture('http://flapping-backoff.local')
  const receive = (socket: InstanceType<typeof Socket>) => {
    socket.readyState = 1
    socket.onmessage?.({ data: frame })
    socket.onerror?.()
  }
  receive(Socket.instances[0]!)
  await vi.advanceTimersByTimeAsync(500)
  expect(Socket.instances).toHaveLength(2)
  receive(Socket.instances[1]!)
  await vi.advanceTimersByTimeAsync(500)
  expect(Socket.instances).toHaveLength(2)
  await vi.advanceTimersByTimeAsync(500)
  expect(Socket.instances).toHaveLength(3)
  const third = Socket.instances[2]!
  third.readyState = 1
  third.onmessage?.({ data: frame })
  clock.mockReturnValue(32000)
  third.onmessage?.({ data: frame })
  third.onerror?.()
  await vi.advanceTimersByTimeAsync(500)
  expect(Socket.instances).toHaveLength(4)
  expect(live.online()).toBe(false)
})

it('uses the desktop connection owner for snapshots, activity, watches and retry without opening a renderer socket', async () => {
  const connection = {
    address: 'http://desktop-shared.lan:8787',
    token: 'desktop-shared-runtime-token',
  }
  let receive: ((event: import('./desktop-sync.js').DesktopSyncEvent) => void) | undefined
  const stop = vi.fn<() => void>()
  const subscribe = vi.fn<import('./desktop-sync.js').DesktopRuntimeSyncBridge['subscribe']>(
    (_input, listener) => {
      receive = listener
      return stop
    },
  )
  const update = vi.fn<import('./desktop-sync.js').DesktopRuntimeSyncBridge['update']>()
  const refresh = vi.fn<import('./desktop-sync.js').DesktopRuntimeSyncBridge['refresh']>()
  vi.stubGlobal('window', { dovo: { runtimeSync: { subscribe, update, refresh } } })
  vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
  const fetcher = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetcher)
  const task = watchRuntimeTask(connection, 'author')
  const activity =
    vi.fn<
      (
        events: (typeof import('../../automation/activity.js').activitySchema.Type)['events'],
      ) => void
    >()
  const unwatch = watchRuntimeActivity(connection, 'author', activity, true)
  const snapshot = vi.fn<(value: RuntimeSnapshot) => void>()
  const error = vi.fn<(value: string) => void>()
  const live = startRuntimeSync(connection, { onSnapshot: snapshot, onError: error })
  stopped.push(() => {
    live.stop()
    task()
    unwatch()
  })
  expect(live.shared).toBe(true)
  expect(subscribe.mock.calls[0][0].id).toMatch(
    /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/,
  )
  expect(subscribe.mock.calls[0][0]).toMatchObject({
    tasks: ['author'],
    scopes: ['author'],
    detailScopes: ['author'],
  })
  const reviewer = watchRuntimeTask(connection, 'reviewer')
  stopped.push(reviewer)
  await Promise.resolve()
  expect(update.mock.calls.at(-1)?.[0].tasks).toEqual(['author', 'reviewer'])
  receive?.({ type: 'status', status: 'live', online: true })
  expect(recentClientActions().at(-1)).toMatchObject({
    action: 'connected',
    category: 'connection',
  })
  expect(runtimeSyncOnline(connection, 'author')).toBe(true)
  const streamRoute = {
    kind: 'alternate',
    address: 'http://desktop-vpn.local',
    reason: 'saved-address-stream-failed',
  } as const
  receive?.({ type: 'stream-route', route: streamRoute })
  expect(liveRoutes.activeRuntimeStreamRoute(connection)).toEqual(streamRoute)
  expect(recentClientActions().at(-1)).toMatchObject({
    category: 'connection',
    routeFailover: { purpose: 'stream', reason: streamRoute.reason },
  })
  expect(JSON.stringify(recentClientActions().at(-1))).not.toContain(streamRoute.address)
  receive?.({ type: 'stream-route' })
  expect(liveRoutes.activeRuntimeStreamRoute(connection)).toBeUndefined()
  receive?.({ type: 'activity', scope: 'author', events: [] })
  expect(activity).toHaveBeenCalledWith([])
  const baseline = decode(snapshotSchema, {
    revision: 1,
    owner: false,
    workspace: {
      version: 1,
      runtimeAddress: '',
      agents: [],
      repositories: [],
      automations: [],
      tasks: [],
    },
    approvals: [],
    questions: [],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
  })
  receive?.({ type: 'snapshot', snapshot: baseline, epoch: 'epoch', sequence: 1 })
  const next = { ...baseline, revision: 2 }
  receive?.({
    type: 'delta',
    delta: snapshotDelta(baseline, next, true, true),
    epoch: 'epoch',
    base: 1,
    sequence: 2,
  })
  expect(snapshot.mock.calls.at(-1)?.[0].revision).toBe(2)
  expect(snapshot.mock.calls.at(-1)?.[0].workspace.agents).toBe(baseline.workspace.agents)
  receive?.({
    type: 'delta',
    delta: snapshotDelta(baseline, next, true, true),
    epoch: 'epoch',
    base: 7,
    sequence: 8,
  })
  expect(refresh).toHaveBeenLastCalledWith(expect.any(String), false)
  expect(snapshot).toHaveBeenCalledTimes(2)
  refresh.mockClear()
  receive?.({ type: 'error', message: 'Runtime offline' })
  expect(live.online()).toBe(false)
  expect(error).toHaveBeenCalledWith('Runtime offline')
  live.refresh()
  live.retry()
  expect(refresh.mock.calls.map((call) => call[1])).toEqual([false, true])
  expect(fetcher).not.toHaveBeenCalled()
  live.stop()
  expect(stop).toHaveBeenCalledOnce()
  receive?.({ type: 'activity', scope: 'author', events: [] })
  expect(activity).toHaveBeenCalledTimes(1)
})

it('coalesces desktop subscription handoffs, flushes refresh immediately and cancels stopped updates', async () => {
  const connection = { address: 'http://desktop-handoff.local', token: 'desktop-handoff-token' }
  let receive: ((event: import('./desktop-sync.js').DesktopSyncEvent) => void) | undefined
  const calls: string[] = []
  const subscribe = vi.fn<import('./desktop-sync.js').DesktopRuntimeSyncBridge['subscribe']>(
    (_input, listener) => {
      receive = listener
      return () => {}
    },
  )
  const update = vi.fn<import('./desktop-sync.js').DesktopRuntimeSyncBridge['update']>(() =>
    calls.push('update'),
  )
  const refresh = vi.fn<import('./desktop-sync.js').DesktopRuntimeSyncBridge['refresh']>(() =>
    calls.push('refresh'),
  )
  vi.stubGlobal('window', { dovo: { runtimeSync: { subscribe, update, refresh } } })
  const a = watchRuntimeTask(connection, 'a')
  stopped.push(a)
  const live = startRuntimeSync(connection, { onSnapshot() {} })
  stopped.push(live.stop)
  expect(subscribe).toHaveBeenCalledOnce()
  const b = watchRuntimeTask(connection, 'b'),
    c = watchRuntimeTask(connection, 'c')
  stopped.push(b, c)
  a()
  b()
  expect(update).not.toHaveBeenCalled()
  await Promise.resolve()
  expect(update).toHaveBeenCalledOnce()
  expect(update.mock.lastCall?.[0].tasks).toEqual(['c'])
  const duplicate = watchRuntimeTask(connection, 'c')
  duplicate()
  await Promise.resolve()
  expect(update).toHaveBeenCalledOnce()
  receive?.({
    type: 'snapshot',
    snapshot: decode(snapshotSchema, {
      revision: 1,
      owner: false,
      workspace: {
        version: 1,
        runtimeAddress: '',
        agents: [],
        repositories: [],
        tasks: [],
        automations: [],
      },
      approvals: [],
      questions: [],
      terminals: [],
      runs: [],
      devices: [],
      pendingDevices: [],
    }),
    epoch: 'window',
    sequence: 7,
  })
  stopped.push(watchRuntimeTask(connection, 'd'))
  calls.length = 0
  live.refresh()
  expect(calls).toEqual(['update', 'refresh'])
  expect(refresh).toHaveBeenLastCalledWith(expect.any(String), false, {
    epoch: 'window',
    sequence: 7,
  })
  await Promise.resolve()
  expect(update).toHaveBeenCalledTimes(2)
  stopped.push(watchRuntimeTask(connection, 'e'))
  live.stop()
  await Promise.resolve()
  expect(update).toHaveBeenCalledTimes(2)
  live.refresh()
  live.retry()
  expect(refresh).toHaveBeenCalledOnce()
})
it('automatically retries a transient forbidden ticket with the same credential', async () => {
  vi.useFakeTimers()
  const connection = { address: 'http://transient-ticket.local', token: 'unchanged-pairing-token' }
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ error: 'Lease renewing' }, { status: 403 }))
  vi.stubGlobal('fetch', request)
  const socket = vi.fn<() => { readyState: number; close: () => void; send: () => void }>(
    function () {
      return { readyState: 0, close() {}, send() {} }
    },
  )
  vi.stubGlobal('WebSocket', socket)
  const live = startRuntimeSync(connection, { onSnapshot: () => {} })
  stopped.push(live.stop)
  await vi.advanceTimersByTimeAsync(10)
  expect(request).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(5000)
  expect(request.mock.calls.length).toBeGreaterThan(1)
  expect(request.mock.calls.length).toBeLessThan(15)
  request.mockResolvedValue(Response.json({ ticket: 'renewed' }))
  await vi.advanceTimersByTimeAsync(15000)
  expect(socket).toHaveBeenCalled()
  for (const [, init] of request.mock.calls)
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer ' + connection.token)
})

it('aborts an old network ticket during explicit recovery and ignores its late response', async () => {
  const address = 'http://handover-during-ticket.local'
  const { Socket, live } = await stalledSocketFixture(address)
  let firstSignal: AbortSignal | null | undefined
  let finish: ((response: Response) => void) | undefined
  const fetcher = vi.fn<typeof fetch>((_url, options) => {
    if (fetcher.mock.calls.length > 1)
      return Promise.resolve(Response.json({ ticket: 'fresh-network' }))
    firstSignal = options?.signal
    return new Promise<Response>((resolve, reject) => {
      finish = resolve
      firstSignal?.addEventListener('abort', () => reject(firstSignal?.reason), { once: true })
    })
  })
  vi.stubGlobal('fetch', fetcher)
  live.retry()
  await vi.waitFor(() => expect(firstSignal).toBeDefined())
  retryRuntimeSync({ address, token: 'stalled-socket-test-token' })
  await vi.waitFor(() => expect(Socket.instances).toHaveLength(2))
  expect(firstSignal?.aborted).toBe(true)
  expect(fetcher).toHaveBeenCalledTimes(2)
  finish?.(Response.json({ ticket: 'late-old-network' }))
  await Promise.resolve()
  expect(Socket.instances).toHaveLength(2)
  expect(Socket.instances[0]?.readyState).toBe(3)
})

it('leaves a ticket younger than 1.5 seconds alone on refresh and replaces an older one', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
  const tickets: AbortSignal[] = []
  vi.stubGlobal(
    'WebSocket',
    class {
      close() {}
    },
  )
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>((_url, options) => {
      if (options?.signal) tickets.push(options.signal)
      return new Promise(() => {})
    }),
  )
  const live = startRuntimeSync(
    { address: 'http://resume-ticket.local', token: 'resume-ticket-device-token' },
    { onSnapshot: () => {} },
  )
  stopped.push(live.stop)
  await vi.waitFor(() => expect(tickets).toHaveLength(1))

  clock.mockReturnValue(2499)
  live.refresh()
  expect(tickets[0]?.aborted).toBe(false)

  clock.mockReturnValue(2500)
  live.refresh()
  expect(tickets[0]?.aborted).toBe(true)
  await vi.waitFor(() => expect(tickets).toHaveLength(2))
})

it('loads selected threads early, hands off leases and releases abandoned or superseded selections', () => {
  vi.useFakeTimers()
  const connection = { address: 'http://prepare.local', token: 'device' }
  expect(prepareRuntimeTask(connection, 'a')).toBe(true)
  expect(runtimeSnapshotPath(connection)).toContain('task=a')
  prepareRuntimeTask(connection, 'a')
  const screen = watchRuntimeTask(connection, 'a')
  vi.advanceTimersByTime(3000)
  expect(runtimeSnapshotPath(connection)).toContain('task=a')
  screen()
  expect(runtimeSnapshotPath(connection)).not.toContain('task=')
  prepareRuntimeTask(connection, 'b')
  prepareRuntimeTask(connection, 'c')
  expect(runtimeSnapshotPath(connection)).not.toContain('task=b')
  expect(runtimeSnapshotPath(connection)).toContain('task=c')
  vi.advanceTimersByTime(3000)
  expect(runtimeSnapshotPath(connection)).not.toContain('task=')
  const close = Array.from({ length: 8 }, (_, i) => watchRuntimeTask(connection, String(i)))
  expect(prepareRuntimeTask(connection, 'overflow')).toBe(false)
  expect(runtimeSnapshotPath({ ...connection, token: 'other' })).not.toContain('task=')
  close.forEach((stop) => stop())
})

it('negotiates settled list limits and keeps a simultaneous complete-list consumer authoritative', () => {
  const connection = { address: 'http://settled.local', token: 'device' }
  const first = watchRuntimeSettled(connection, 25)
  expect(runtimeSnapshotPath(connection)).toContain('settled=25')
  const more = watchRuntimeSettled(connection, 50)
  expect(runtimeSnapshotPath(connection)).toContain('settled=50')
  const all = watchRuntimeSettled(connection)
  expect(runtimeSnapshotPath(connection)).not.toContain('settled=')
  all()
  more()
  expect(runtimeSnapshotPath(connection)).toContain('settled=25')
  first()
  expect(runtimeSnapshotPath(connection)).not.toContain('settled=')
})

it('reconnects when the watchdog cannot resend a resume', async () => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  const { clock, Socket, live, frame } = await stalledSocketFixture(
    'http://resume-send-failure.local',
  )
  const first = Socket.instances[0]!
  first.readyState = 1
  first.onopen?.()
  first.onmessage?.({ data: frame })
  live.refresh()
  vi.spyOn(first, 'send').mockImplementation(() => {
    throw new Error('Socket send failed')
  })
  clock.mockReturnValue(4000)
  await vi.advanceTimersByTimeAsync(1000)
  expect(first.readyState).toBe(3)
  expect(live.online()).toBe(false)
  await vi.advanceTimersByTimeAsync(500)
  expect(Socket.instances).toHaveLength(2)
  const second = Socket.instances[1]!
  second.readyState = 1
  second.onopen?.()
  second.onmessage?.({ data: JSON.stringify({ type: 'heartbeat', epoch: 'stalled', sequence: 1 }) })
  expect(live.online()).toBe(true)
})

it('replaces a healthy stream for a new list limit without waking HTTP fallback, and still falls back on outage', async () => {
  const address = 'http://settled-replacement.local'
  const connection = { address, token: 'stalled-socket-test-token' }
  const stopLimited = watchRuntimeSettled(connection, 40)
  stopped.push(stopLimited)
  const { Socket, frame, receive, wake, live, clock } = await stalledSocketFixture(address, 5)
  const tickets = () =>
    vi
      .mocked(fetch)
      .mock.calls.map(([url]) => requestUrl(url))
      .filter((url) => url.pathname === '/api/sync/ticket')
  expect(tickets().map((url) => url.searchParams.get('settled'))).toEqual(['40'])
  const first = Socket.instances[0]!
  first.readyState = 1
  first.onopen?.()
  first.onmessage?.({ data: frame })
  expect(receive).toHaveBeenCalledTimes(1)
  wake.mockClear()

  const stopAll = watchRuntimeSettled(connection)
  stopped.push(stopAll)
  await vi.waitFor(() => expect(Socket.instances).toHaveLength(2))
  // One new ticket for the complete list; no fallback wake while it downloads.
  expect(tickets().map((url) => url.searchParams.get('settled'))).toEqual(['40', null])
  expect(wake).not.toHaveBeenCalled()
  expect(live.online()).toBe(true)
  expect(runtimeSyncOnline(connection)).toBe(true)
  expect(first.readyState).toBe(3)

  const second = Socket.instances[1]!
  second.readyState = 1
  second.onopen?.()
  second.onmessage?.({ data: frame })
  expect(receive).toHaveBeenCalledTimes(2)
  expect(live.online()).toBe(true)
  expect(wake).not.toHaveBeenCalled()

  // A replacement that fails before its baseline is an outage: fallback wakes at once.
  stopAll()
  await vi.waitFor(() => expect(Socket.instances).toHaveLength(3))
  expect(live.online()).toBe(true)
  Socket.instances[2]!.onerror?.()
  expect(live.online()).toBe(false)
  expect(wake).toHaveBeenCalledOnce()

  // A replacement that never delivers a baseline stops reporting online after the deadline.
  live.retry()
  await vi.waitFor(() => expect(Socket.instances).toHaveLength(4))
  const fourth = Socket.instances[3]!
  fourth.readyState = 1
  fourth.onopen?.()
  fourth.onmessage?.({ data: frame })
  expect(live.online()).toBe(true)
  const again = watchRuntimeSettled(connection)
  stopped.push(again)
  await vi.waitFor(() => expect(Socket.instances).toHaveLength(5))
  expect(live.online()).toBe(true)
  clock.mockReturnValue(1000 + 10000)
  expect(live.online()).toBe(false)
})

it('uses 0-RTT autoResume without sending redundant resume/watch frames, seeds HTTP ETag cache, and probes lightweight identity on upgrade failure', async () => {
  const { decode } = await import('../../shared/schema.js')
  const { snapshotSchema } = await import('./runtime.js')
  const { snapshotResponseCache } = await import('../cache/snapshot-memory-cache.js')
  const baseline = decode(snapshotSchema, {
    revision: 7,
    owner: false,
    runtimeId: 'rt-auto-1',
    runtimeInstanceId: 'inst-1',
    workspace: {
      version: 1,
      runtimeAddress: '',
      agents: [],
      repositories: [],
      tasks: [],
      automations: [],
    },
    approvals: [],
    questions: [],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
  })
  const address = 'http://auto-resume-runtime.local'
  const token = 'auto-resume-test-token'
  const connection = { address, token }
  const seenRequests: Array<{ url: string; method?: string; body?: unknown }> = []

  class Socket {
    static instances: Socket[] = []
    readyState = 1
    sent: string[] = []
    onopen?: () => void
    onmessage?: (event: { data: string }) => void
    onerror?: () => void
    onclose?: () => void
    constructor() {
      Socket.instances.push(this)
    }
    send(value: string) {
      this.sent.push(value)
    }
    close() {
      this.readyState = 3
      this.onclose?.()
    }
  }
  vi.stubGlobal('WebSocket', Socket)
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = requestUrl(input)
      const parsedBody =
        typeof init?.body === 'string' && init.body.length > 0 ? JSON.parse(init.body) : undefined
      seenRequests.push({ url: url.pathname + url.search, method: init?.method, body: parsedBody })
      if (url.pathname === '/api/sync/ticket') {
        return Response.json({
          ticket: `ticket-${seenRequests.length}`,
          runtimeInstanceId: 'inst-1',
          format: 8,
          subscriptions: true,
          incremental: true,
          autoResume: true,
          identityProbe: true,
        })
      }
      if (url.pathname === '/api/runtime/identity') {
        return Response.json({ runtimeId: 'rt-auto-1', runtimeInstanceId: 'inst-2' })
      }
      return Response.json({ error: 'unexpected route' }, { status: 500 })
    }),
  )

  const received: RuntimeSnapshot[] = []
  const live = startRuntimeSync(connection, {
    onSnapshot: (value) => received.push(value),
  })
  stopped.push(live.stop)

  await vi.waitFor(() => expect(Socket.instances).toHaveLength(1))
  const firstTicket = seenRequests.find((entry) => entry.url.startsWith('/api/sync/ticket'))
  expect(firstTicket?.url).toContain('collections=1')
  expect(firstTicket?.url).toContain('autoResume=1')
  expect(firstTicket?.body).toEqual({})

  const first = Socket.instances[0]!
  first.onopen?.()
  // Server accepted autoResume=true, so client sends 0 startup frames on open.
  expect(first.sent).toEqual([])
  first.onmessage?.({
    data: JSON.stringify({
      type: 'snapshot',
      epoch: 'auto-1',
      sequence: 1,
      tag: 'W/"r7-etag"',
      snapshot: baseline,
    }),
  })
  expect(received).toHaveLength(1)
  // Live WS snapshot immediately seeded the HTTP ETag cache for 0-byte 304 fallback.
  const seeded = snapshotResponseCache(address, token, runtimeSnapshotPath(connection))
  expect(seeded.tag).toBe('W/"r7-etag"')
  expect(seeded.value()).toBe(received[0])

  // Drop socket before next handshake fails: next ticket sends cursor in POST body,
  // and upgrade error probes lightweight /api/runtime/identity instead of /api/snapshot.
  first.onclose?.()
  live.retry()
  await vi.waitFor(() => expect(Socket.instances).toHaveLength(2))
  const secondTicket = seenRequests.filter((entry) => entry.url.startsWith('/api/sync/ticket'))[1]
  expect(secondTicket?.body).toEqual({
    resume: { epoch: 'auto-1', sequence: 1 },
  })
  Socket.instances[1]!.onerror?.()
  await vi.waitFor(() =>
    expect(seenRequests.some((entry) => entry.url === '/api/runtime/identity')).toBe(true),
  )
  expect(seenRequests.some((entry) => entry.url.startsWith('/api/snapshot'))).toBe(false)
})

it('keeps a slow initial snapshot handshake alive when the server sends progress frames', async () => {
  vi.useFakeTimers()
  const { decode } = await import('../../shared/schema.js')
  const { snapshotSchema } = await import('./runtime.js')
  const address = 'http://progress-sync.local'
  const token = 'progress-token'
  const connection = { address, token, runtimeId: 'progress-rt' }
  const baseline = decode(snapshotSchema, {
    revision: 1,
    owner: false,
    runtimeId: 'progress-rt',
    runtimeInstanceId: 'inst-p',
    workspace: {
      version: 1,
      runtimeAddress: '',
      agents: [],
      repositories: [],
      tasks: [],
      automations: [],
    },
    approvals: [],
    questions: [],
    terminals: [],
    runs: [],
    devices: [],
    pendingDevices: [],
  })
  const received: RuntimeSnapshot[] = []
  let requestedProgress: string | null = null
  class Socket {
    static instances: Socket[] = []
    readyState = 1
    closed = false
    onopen?: () => void
    onmessage?: (event: { data: string }) => void
    onerror?: () => void
    onclose?: () => void
    constructor() {
      Socket.instances.push(this)
    }
    send() {}
    close() {
      this.closed = true
      this.readyState = 3
      this.onclose?.()
    }
  }
  vi.stubGlobal('WebSocket', Socket)
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input)
      if (url.pathname === '/health')
        return Response.json({ service: 'dovo-runtime', runtimeId: 'progress-rt' })
      if (url.pathname === '/api/sync/ticket') {
        requestedProgress = url.searchParams.get('progress')
        return Response.json({
          ticket: 'prog-ticket',
          format: 8,
          runtimeInstanceId: 'inst-p',
          autoResume: true,
          progress: true,
          resumeHeartbeat: true,
          identityProbe: true,
        })
      }
      throw new Error(`Unexpected request ${url.href}`)
    }),
  )
  const live = startRuntimeSync(connection, { onSnapshot: (value) => received.push(value) })
  try {
    await vi.waitFor(() => expect(Socket.instances).toHaveLength(1))
    expect(requestedProgress).toBe('1')
    const socket = Socket.instances[0]!
    socket.onopen?.()
    // Advance 14s while the server pulses progress frames every 4s — socket must NOT be killed at 10s,
    // and must NOT falsely report online before a valid snapshot arrives.
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(4000)
      socket.onmessage?.({ data: JSON.stringify({ type: 'progress', phase: 'building' }) })
      expect(live.online()).toBe(false)
      expect(socket.closed).toBe(false)
    }
    await vi.advanceTimersByTimeAsync(2000)
    expect(Socket.instances).toHaveLength(1)
    expect(socket.closed).toBe(false)
    socket.onmessage?.({
      data: JSON.stringify({
        type: 'snapshot',
        epoch: 'p-1',
        sequence: 1,
        tag: 'W/"p1"',
        snapshot: baseline,
      }),
    })
    expect(live.online()).toBe(true)
    expect(received).toHaveLength(1)
  } finally {
    live.stop()
    vi.useRealTimers()
  }
})

it('retries once with a fresh ticket when a delayed ticket fails upgrade instead of banning the healthy route', async () => {
  vi.useFakeTimers()
  const address = 'http://delayed-ticket.local'
  const alternate = 'http://alternate-ticket.local'
  const token = 'delayed-token'
  const connection = {
    address,
    token,
    runtimeId: 'delayed-rt',
    alternateAddresses: [alternate],
  }
  const ticketOrigins: string[] = []
  class Socket {
    static instances: Socket[] = []
    readyState = 1
    onopen?: () => void
    onmessage?: (event: { data: string }) => void
    onerror?: () => void
    onclose?: () => void
    constructor() {
      Socket.instances.push(this)
    }
    send() {}
    close() {
      this.readyState = 3
    }
  }
  vi.stubGlobal('WebSocket', Socket)
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input) => {
      const url = requestUrl(input)
      if (url.pathname === '/health')
        return Response.json({ service: 'dovo-runtime', runtimeId: 'delayed-rt' })
      if (url.pathname === '/api/sync/ticket') {
        ticketOrigins.push(url.origin)
        return Response.json({
          ticket: `t-${ticketOrigins.length}`,
          format: 8,
          runtimeInstanceId: 'inst-d',
          autoResume: true,
          progress: true,
          resumeHeartbeat: true,
          identityProbe: true,
        })
      }
      throw new Error(`Unexpected request ${url.href}`)
    }),
  )
  const live = startRuntimeSync(connection, { onSnapshot: () => {} })
  try {
    await vi.waitFor(() => expect(Socket.instances).toHaveLength(1))
    // Simulate 21s elapsed (e.g. phone suspended/delayed) before upgrade rejects due to ticket expiry.
    await vi.advanceTimersByTimeAsync(5000)
    Socket.instances[0]!.onmessage?.({
      data: JSON.stringify({ type: 'progress', phase: 'building' }),
    })
    await vi.advanceTimersByTimeAsync(16000)
    Socket.instances[0]!.onerror?.()
    await vi.advanceTimersByTimeAsync(2000)
    await vi.waitFor(() => expect(Socket.instances).toHaveLength(2))
    // Must stay on the same healthy primary route without tripping a 30s stream cooldown to alternate.
    expect(ticketOrigins).toEqual([address, address])
  } finally {
    live.stop()
    vi.useRealTimers()
  }
})

it('publishes an in-flight superset prefetch frame immediately after click narrows to the prepared thread', async () => {
  const address = 'http://superset-prefetch.local'
  const connection = { address, token: 'stalled-socket-test-token' }
  const stopA = watchRuntimeTask(connection, 'a')
  stopped.push(stopA)
  const { Socket, receive } = await stalledSocketFixture(address, 6)
  const socket = Socket.instances[0]!
  socket.readyState = 1
  socket.onopen?.()
  const makeSnap = (
    detailTaskIds: string[],
    tasks: Array<{
      id: string
      title: string
      messages: Array<{ id: string; role: 'assistant'; text: string }>
    }>,
  ) =>
    decode(snapshotSchema, {
      revision: 1,
      detailTaskIds,
      workspace: {
        version: 1,
        runtimeAddress: '',
        agents: [],
        repositories: [],
        automations: [],
        tasks: tasks.map((task) => ({
          ...task,
          agentId: '',
          repositoryId: '',
          status: 'review' as const,
          createdAt: '2026-10-01T00:00:00.000Z',
          files: [],
          draft: '',
          example: false,
        })),
      },
      approvals: [],
      questions: [],
      terminals: [],
      runs: [],
      devices: [],
      pendingDevices: [],
      owner: false,
    })
  const baseA = makeSnap(
    ['a'],
    [
      { id: 'a', title: 'A', messages: [{ id: 'm-a', role: 'assistant', text: 'Reply A' }] },
      { id: 'b', title: 'B', messages: [] },
    ],
  )
  const supersetAB = makeSnap(
    ['a', 'b'],
    [
      { id: 'a', title: 'A', messages: [{ id: 'm-a', role: 'assistant', text: 'Reply A' }] },
      { id: 'b', title: 'B', messages: [{ id: 'm-b', role: 'assistant', text: 'Reply B' }] },
    ],
  )
  const staleAC = makeSnap(
    ['a', 'c'],
    [
      { id: 'a', title: 'A', messages: [{ id: 'm-a', role: 'assistant', text: 'Reply A' }] },
      { id: 'b', title: 'B', messages: [] },
    ],
  )
  socket.onmessage?.({
    data: JSON.stringify({
      type: 'snapshot',
      epoch: 'epoch-a',
      sequence: 1,
      tag: 'tag-a',
      snapshot: baseA,
    }),
  })
  expect(receive).toHaveBeenCalledTimes(1)
  receive.mockClear()

  // Mousedown prepares B ([a, b]), then click selects B and drops A ([b]) before [a, b] arrives.
  prepareRuntimeTask(connection, 'b')
  await Promise.resolve()
  const stopB = watchRuntimeTask(connection, 'b')
  stopped.push(stopB)
  stopA()
  await Promise.resolve()

  // Unrelated selection [a, c] does not cover B and stays suppressed.
  socket.onmessage?.({
    data: JSON.stringify({
      type: 'selection',
      previousEpoch: 'epoch-a',
      base: 1,
      epoch: 'epoch-ac',
      sequence: 1,
      tag: 'tag-ac',
      delta: snapshotDelta(baseA, staleAC, true, true, true),
    }),
  })
  expect(receive).not.toHaveBeenCalled()

  // Superset frame [a, b] already carries B's detail and publishes immediately without waiting for [b].
  socket.onmessage?.({
    data: JSON.stringify({
      type: 'selection',
      previousEpoch: 'epoch-ac',
      base: 1,
      epoch: 'epoch-ab',
      sequence: 1,
      tag: 'tag-ab',
      delta: snapshotDelta(staleAC, supersetAB, true, true, true),
    }),
  })
  expect(receive).toHaveBeenCalledTimes(1)
  const published = receive.mock.calls[0]![0]
  expect(published.detailTaskIds).toEqual(['a', 'b'])
  expect(published.workspace.tasks.find((t) => t.id === 'b')?.messages).toHaveLength(1)
})
