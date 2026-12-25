import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { Agent, request as httpRequest, type IncomingMessage } from 'node:http'
import { once } from 'node:events'
import { connect } from 'node:net'
import { ProviderRejectionError } from './delivery'
import { createRelay } from './server'
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.useRealTimers()
  for (const cleanup of cleanups.splice(0)) await cleanup()
})
async function setup(receiptPath?: string) {
  const token = 'test-relay-secret-at-least-thirty-two-characters'
  const send = vi
    .fn<NonNullable<Parameters<typeof createRelay>[0]['send']>>()
    .mockResolvedValue({ delivered: true, invalidToken: false })
  const relay = createRelay({ receiptPath, token, platforms: { ios: true, android: true }, send })
  await new Promise<void>((resolve) => relay.listen(0, '127.0.0.1', resolve))
  cleanups.push(
    () =>
      new Promise((resolve, reject) => {
        relay.close((error) => (error ? reject(error) : resolve()))
        relay.closeAllConnections()
      }),
  )
  const address = relay.address()
  if (!address || typeof address === 'string') throw new Error('Missing listener')
  const url = `http://127.0.0.1:${address.port}`
  const value = {
    platform: 'ios',
    token: 'a'.repeat(64),
    environment: 'sandbox',
    id: 'b'.repeat(64),
    title: 'Task needs input',
    body: 'Choose a worktree',
    data: { runtimeId: 'runtime', taskId: 'task', kind: 'input' },
  }
  const post = (body: object, credential = token) =>
    fetch(`${url}/v1/notifications`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  return { token, url, value, send, post }
}
it('requires relay authentication and validates payloads before delivery', async () => {
  const f = await setup()
  expect((await f.post(f.value, 'invalid')).status).toBe(401)
  expect((await f.post({ ...f.value, token: 'invalid' })).status).toBe(400)
  expect((await f.post({ ...f.value, body: 'x'.repeat(20_000) })).status).toBe(413)
  expect(f.send).not.toHaveBeenCalled()
  expect((await fetch(`${f.url}/health`)).status).toBe(200)
})
it('delivers iOS and Android notifications and coalesces concurrent retries', async () => {
  const f = await setup()
  const responses = await Promise.all([f.post(f.value), f.post(f.value)])
  expect(responses.every((response) => response.status === 200)).toBe(true)
  expect(f.send).toHaveBeenCalledTimes(1)
  expect(await (await f.post(f.value)).json()).toEqual({ delivered: true, invalidToken: false })
  expect(f.send).toHaveBeenCalledTimes(1)
  expect(
    (await f.post({ ...f.value, platform: 'android', token: 'firebase-device-token' })).status,
  ).toBe(200)
  expect(f.send).toHaveBeenCalledTimes(2)
})
it('never caches provider failures or exposes tokens and provider errors in responses', async () => {
  const f = await setup()
  f.send.mockRejectedValueOnce(new Error(`Private token ${f.value.token}`))
  const failed = await f.post(f.value)
  expect(failed.status).toBe(502)
  expect(await failed.text()).not.toContain(f.value.token)
  expect((await f.post(f.value)).status).toBe(200)
  expect(f.send).toHaveBeenCalledTimes(2)
})

it('validates and deduplicates typed activity messages while allowing changed states', async () => {
  const f = await setup()
  const value = {
    kind: 'liveactivity',
    platform: 'ios',
    token: f.value.token,
    environment: 'sandbox',
    id: f.value.id,
    runtimeId: 'runtime',
    activityId: 'activity',
    taskId: 'task',
    turnId: 'turn',
    event: 'update',
    timestamp: 100,
    props: { title: 'Build', project: 'Studio', device: 'PC', status: 'Working', startedAt: 0 },
  }
  for (const bad of [
    { ...value, token: 'invalid' },
    { ...value, event: 'start' },
    { ...value, platform: 'android' },
    { ...value, props: { ...value.props, title: 'x'.repeat(101) } },
  ])
    expect((await f.post(bad)).status).toBe(400)
  expect(f.send).not.toHaveBeenCalled()
  expect((await f.post(value)).status).toBe(200)
  expect((await f.post(value)).status).toBe(200)
  expect(f.send).toHaveBeenCalledOnce()
  expect((await f.post({ ...value, event: 'end' })).status).toBe(200)
  expect(f.send).toHaveBeenCalledTimes(2)
})

it('remembers confirmed and ambiguous deliveries when a new relay opens the same file', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-relay-'))
  cleanups.unshift(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'receipts.sqlite')
  const first = await setup(path)
  expect((await first.post(first.value)).status).toBe(200)
  const other = { ...first.value, body: 'Other' }
  first.send.mockRejectedValueOnce(new Error('Lost provider reply'))
  expect((await first.post(other)).status).toBe(502)
  const second = await setup(path)
  expect(await (await second.post(first.value)).json()).toEqual({
    delivered: true,
    invalidToken: false,
  })
  expect((await second.post(other)).status).toBe(409)
  expect(second.send).not.toHaveBeenCalled()
})

it('retries a notification the provider refused, but not one with a lost reply', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dovo-relay-'))
  cleanups.unshift(() => rm(directory, { recursive: true, force: true }))
  const f = await setup(join(directory, 'receipts.sqlite'))
  f.send.mockRejectedValueOnce(new ProviderRejectionError('Apple rejected the notification'))
  expect((await f.post(f.value)).status).toBe(502)
  const retried = await f.post(f.value)
  expect(retried.status).toBe(200)
  expect(await retried.json()).toEqual({ delivered: true, invalidToken: false })
  expect((await f.post(f.value)).status).toBe(200)
  expect(f.send).toHaveBeenCalledTimes(2)

  const ambiguous = { ...f.value, body: 'Another question' }
  f.send.mockRejectedValueOnce(new Error('Lost provider reply'))
  expect((await f.post(ambiguous)).status).toBe(502)
  expect((await f.post(ambiguous)).status).toBe(409)
  expect(f.send).toHaveBeenCalledTimes(3)
})

it('delivers the 413 for an oversized notification and keeps the connection usable', async () => {
  const f = await setup()
  const agent = new Agent({ keepAlive: true, maxSockets: 1 })
  cleanups.unshift(async () => agent.destroy())
  const upload = () =>
    httpRequest(`${f.url}/v1/notifications`, {
      agent,
      method: 'POST',
      headers: { Authorization: `Bearer ${f.token}` },
    })
  const oversized = upload()
  oversized.write('x'.repeat(20_000))
  const [refused]: IncomingMessage[] = await once(oversized, 'response')
  const connection = refused?.socket
  // The client is still sending when the relay refuses the notification.
  oversized.write('x'.repeat(50_000))
  oversized.end('x'.repeat(50_000))
  refused?.resume()
  expect(refused?.statusCode).toBe(413)
  const next = upload()
  next.end('{')
  const [invalid]: IncomingMessage[] = await once(next, 'response')
  invalid?.resume()
  expect(invalid?.statusCode).toBe(400)
  expect(invalid?.socket).toBe(connection)
})

/** Opens an upload that the server refuses with a 413 before it ends. */
async function oversizedUploads() {
  const f = await setup()
  const refused = async () => {
    const socket = connect(Number(new URL(f.url).port), '127.0.0.1')
    cleanups.unshift(async () => void socket.destroy())
    // A disconnect can reach the client as a reset, so wait for the close event alone.
    socket.on('error', () => {})
    const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()))
    socket.write(
      `POST /v1/notifications HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer ${f.token}\r\nContent-Length: 50000000\r\n\r\n${'x'.repeat(20_000)}`,
    )
    const [reply] = await once(socket, 'data')
    expect(String(reply)).toMatch(/^HTTP\/1\.1 413 /)
    return { socket, closed }
  }
  return { ...f, refused }
}

it('disconnects clients that keep sending after a 413', async () => {
  const { refused } = await oversizedUploads()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const slow = await refused()
  slow.socket.write('x')
  vi.advanceTimersByTime(1999)
  slow.socket.write('x')
  expect(slow.socket.destroyed).toBe(false)
  vi.advanceTimersByTime(1)
  await slow.closed

  // The clock does not move here, so only the byte limit can end this connection.
  const large = await refused()
  large.socket.write(Buffer.alloc(5_000_000))
  await large.closed
})

it.each(['byte limit', 'deadline', 'client disconnect'] as const)(
  'frees every request slot when oversized uploads end by %s',
  async (ending) => {
    const f = await oversizedUploads()
    if (ending === 'deadline') vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const uploads = await Promise.all(Array.from({ length: 16 }, f.refused))
    if (ending === 'deadline') vi.advanceTimersByTime(2000)
    for (const { socket } of uploads) {
      if (ending === 'byte limit') socket.write(Buffer.alloc(1_000_000))
      if (ending === 'client disconnect') socket.resetAndDestroy()
    }
    await Promise.all(uploads.map((upload) => upload.closed))
    vi.useRealTimers()
    await expect.poll(async () => (await f.post(f.value)).status).toBe(200)
  },
)
