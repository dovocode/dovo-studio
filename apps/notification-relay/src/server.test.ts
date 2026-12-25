import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { Agent, request as httpRequest, type IncomingMessage } from 'node:http'
import { once } from 'node:events'
import { ProviderRejectionError } from './delivery'
import { createRelay } from './server'
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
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
  oversized.write('x'.repeat(200_000))
  oversized.end('x'.repeat(200_000))
  refused?.resume()
  expect(refused?.statusCode).toBe(413)
  const next = upload()
  next.end('{')
  const [invalid]: IncomingMessage[] = await once(next, 'response')
  invalid?.resume()
  expect(invalid?.statusCode).toBe(400)
  expect(invalid?.socket).toBe(connection)
})
