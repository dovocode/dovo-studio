import { createConnection, createServer as createTcpServer } from 'node:net'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { expect, it, vi } from 'vite-plus/test'
import { startRuntime } from '@dovo/runtime'

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn<() => void>(),
    removeHandler: vi.fn<() => void>(),
  },
}))

import { LoopbackPortForwarder } from './port-forwards.js'

it('forwards a remote loopback port to a local 127.0.0.1 listener over HTTP and stops cleanly', async () => {
  const remoteServer = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ ok: true, path: req.url }))
  })
  const listening = once(remoteServer, 'listening')
  remoteServer.listen(0, '127.0.0.1')
  await listening
  const remoteAddr = remoteServer.address()
  if (!remoteAddr || typeof remoteAddr === 'string') throw new Error('Missing remote address')

  const token = 'desktop-port-forward-test-token-with-at-least-32-chars'
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: `${token}-owner`,
    port: 0,
  })
  const forwarder = new LoopbackPortForwarder()
  try {
    runtime.services.devices.add('Desktop app', token)
    const entry = await forwarder.start({
      runtimeId: 'rt-1',
      address: `http://127.0.0.1:${runtime.port}`,
      token,
      remotePort: remoteAddr.port,
      label: 'Vite dev server',
    })
    expect(entry.status).toBe('listening')
    expect(entry.localPort).toBeGreaterThan(0)
    expect(forwarder.list()).toHaveLength(1)

    // Reuse existing forward for same runtime + remotePort
    const same = await forwarder.start({
      runtimeId: 'rt-1',
      address: `http://127.0.0.1:${runtime.port}`,
      token,
      remotePort: remoteAddr.port,
    })
    expect(same.id).toBe(entry.id)

    expect(forwarder.list()[0]?.lastAttempt).toBeUndefined()
    const authFailure = await forwarder.start({
      runtimeId: 'expired',
      address: `http://127.0.0.1:${runtime.port}`,
      token: 'unpaired-fixture',
      remotePort: remoteAddr.port,
    })
    await expect(fetch(`http://127.0.0.1:${authFailure.localPort}/`)).rejects.toThrow(
      /fetch failed/i,
    )
    expect(forwarder.list().find((item) => item.id === authFailure.id)?.lastAttempt?.outcome).toBe(
      'ticket-failed',
    )
    await forwarder.stop(authFailure.id)
    // Real HTTP request through the local 127.0.0.1 forwarded port
    const res = await fetch(`http://127.0.0.1:${entry.localPort}/hello-forward`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, path: '/hello-forward' })

    expect(forwarder.list()[0]?.lastAttempt?.outcome).toBe('responded')
    remoteServer.closeAllConnections()
    await new Promise<void>((resolve) => remoteServer.close(() => resolve()))
    await expect(fetch(`http://127.0.0.1:${entry.localPort}/offline`)).rejects.toThrow(
      /fetch failed/i,
    )
    expect(forwarder.list()[0]?.lastAttempt?.outcome).toBe('no-response')
    remoteServer.listen(remoteAddr.port, '127.0.0.1')
    await once(remoteServer, 'listening')
    expect((await fetch(`http://127.0.0.1:${entry.localPort}/recovered`)).ok).toBe(true)
    expect(forwarder.list()[0]?.lastAttempt?.outcome).toBe('responded')
    // Stop cleanly
    expect(await forwarder.stop(entry.id)).toBe(true)
    expect(forwarder.list()).toHaveLength(0)
  } finally {
    await forwarder.dispose()
    await runtime.close()
    remoteServer.close()
  }
})

it.for(['127.0.0.1', '::1'])(
  'keeps the return channel open after a client finishes sending to localhost on %s',
  async (host, { skip }) => {
    const reply = Buffer.alloc(512 * 1024, 97)
    const upstream = createTcpServer({ allowHalfOpen: true }, (socket) => {
      socket.on('error', () => socket.destroy())
      socket.resume()
      socket.once('end', () => socket.end(reply))
    })
    upstream.listen(0, host)
    try {
      await once(upstream, 'listening')
    } catch (error) {
      if (
        host === '::1' &&
        error instanceof Error &&
        'code' in error &&
        ['EAFNOSUPPORT', 'EADDRNOTAVAIL'].includes(String(error.code))
      )
        return skip()
      throw error
    }
    const target = upstream.address()
    if (!target || typeof target === 'string') throw new Error('Missing TCP address')
    const token = 'desktop-port-forward-test-token-with-at-least-32-chars'
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken: token + '-owner',
      port: 0,
    })
    const forwarder = new LoopbackPortForwarder()
    try {
      runtime.services.devices.add('Desktop app', token)
      const entry = await forwarder.start({
        runtimeId: 'paired',
        address: 'http://127.0.0.1:' + runtime.port,
        remotePort: target.port,
        remoteHost: 'localhost',
        token,
      })
      const socket = createConnection(entry.localPort, '127.0.0.1')
      const chunks: Buffer[] = []
      socket.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
      const finished = once(socket, 'end')
      socket.end('request')
      await finished
      expect(Buffer.concat(chunks).equals(reply)).toBe(true)
    } finally {
      await forwarder.dispose()
      await runtime.close()
      upstream.close()
    }
  },
)

it('shares simultaneous starts only for the same pairing, address and local binding', async () => {
  const forwarder = new LoopbackPortForwarder()
  const input = {
    runtimeId: 'computer',
    address: 'http://computer.local:8790',
    token: 'first',
    remotePort: 5173,
  }
  try {
    const [one, two] = await Promise.all([forwarder.start(input), forwarder.start(input)])
    expect(two.id).toBe(one.id)
    await expect(forwarder.start({ ...input, address: 'file:///tmp' })).rejects.toThrow(
      'HTTP or HTTPS',
    )
    await expect(forwarder.start({ ...input, remoteHost: '127.0.0.2' as never })).rejects.toThrow(
      /127.0.0.1|Invalid|Expected/i,
    )
    const paired = await forwarder.start({ ...input, token: 'second' })
    expect(paired.id).not.toBe(one.id)
    const moved = await forwarder.start({
      ...input,
      token: 'second',
      address: 'http://other.local',
    })
    expect(moved.id).not.toBe(paired.id)
    expect(forwarder.list()).toEqual([moved])
  } finally {
    await forwarder.dispose()
  }
})

it('cancels the request for a ticket when stopped while the runtime is still responding', async () => {
  const started = Promise.withResolvers<void>()
  const disconnected = Promise.withResolvers<void>()
  const runtime = createServer((_req, res) => {
    res.once('close', () => disconnected.resolve())
    started.resolve()
  })
  runtime.listen(0, '127.0.0.1')
  await once(runtime, 'listening')
  const address = runtime.address()
  if (!address || typeof address === 'string') throw new Error('Missing runtime address')
  const forwarder = new LoopbackPortForwarder()
  try {
    const input = {
      runtimeId: 'computer',
      address: 'http://127.0.0.1:' + address.port,
      token: 'paired',
      remotePort: 5173,
    }
    const entry = await forwarder.start(input)
    await expect(forwarder.start({ ...input, localPort: address.port })).rejects.toMatchObject({
      code: 'EADDRINUSE',
    })
    expect(forwarder.list({ ...input, token: 'other' })).toEqual([])
    expect(forwarder.list({ ...input, address: 'not a url' })).toEqual([])
    expect(forwarder.list(input)).toEqual([entry])
    const socket = createConnection(entry.localPort, '127.0.0.1')
    const closed = once(socket, 'close')
    await started.promise
    await forwarder.stop(entry.id)
    await Promise.all([closed, disconnected.promise])
    expect(forwarder.list()).toEqual([])
  } finally {
    await forwarder.dispose()
    runtime.closeAllConnections()
    runtime.close()
  }
})

it('prefers the matching local port and records a fallback note when occupied (#74)', async () => {
  const occupied = createServer()
  occupied.listen(0, '127.0.0.1')
  await once(occupied, 'listening')
  const occupiedAddr = occupied.address()
  if (!occupiedAddr || typeof occupiedAddr === 'string') throw new Error('Missing occupied port')

  const freeProbe = createServer()
  freeProbe.listen(0, '127.0.0.1')
  await once(freeProbe, 'listening')
  const freeAddr = freeProbe.address()
  if (!freeAddr || typeof freeAddr === 'string') throw new Error('Missing free port')
  const freePort = freeAddr.port
  await new Promise<void>((resolve) => freeProbe.close(() => resolve()))

  const forwarder = new LoopbackPortForwarder()
  try {
    const matched = await forwarder.start({
      runtimeId: 'mac',
      address: 'http://mac.local:8790',
      token: 'tok',
      remotePort: freePort,
    })
    expect(matched.localPort).toBe(freePort)
    expect(matched.fallbackReason).toBeUndefined()

    const fallback = await forwarder.start({
      runtimeId: 'mac',
      address: 'http://mac.local:8790',
      token: 'tok',
      remotePort: occupiedAddr.port,
    })
    expect(fallback.localPort).not.toBe(occupiedAddr.port)
    expect(fallback.preferredLocalPort).toBe(occupiedAddr.port)
    expect(fallback.fallbackReason).toContain(String(occupiedAddr.port))
  } finally {
    await forwarder.dispose()
    occupied.close()
  }
})
