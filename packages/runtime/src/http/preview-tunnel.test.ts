import { once } from 'node:events'
import { createServer } from 'node:http'
import { WebSocket } from 'ws'
import { expect, it } from 'vite-plus/test'
import { startRuntime } from '../index.js'

it('tunnels loopback ports over /ws/preview-tunnel and enforces device auth and one-use tickets', async () => {
  const payload = 'hello-from-remote-dev-server '.repeat(1000)
  const dev = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/plain')
    res.end(`${req.url}:${payload}`)
  })
  const listening = once(dev, 'listening')
  dev.listen(0, '127.0.0.1')
  await listening
  const devAddr = dev.address()
  if (!devAddr || typeof devAddr === 'string') throw new Error('Missing dev address')

  const token = 'preview-tunnel-test-device-with-at-least-32-characters'
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: `${token}-owner`,
    port: 0,
  })
  try {
    runtime.services.devices.add('Test desktop', token)
    const requestTicket = (body: unknown, auth = token) =>
      fetch(`http://127.0.0.1:${runtime.port}/api/preview-tunnel/ticket`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

    // Unauthorized device rejected
    expect((await requestTicket({ port: devAddr.port }, 'bad-token')).status).toBe(401)
    // Invalid port rejected
    expect((await requestTicket({ port: 0 })).status).toBe(400)
    expect((await requestTicket({ port: 70000 })).status).toBe(400)

    expect((await requestTicket({ port: runtime.port })).status).toBe(403)
    expect((await requestTicket({ port: devAddr.port, host: 'example.com' })).status).toBe(400)
    const dual = await requestTicket({ port: devAddr.port, host: 'localhost' })
    expect(dual.status).toBe(200)
    expect(await dual.json()).toMatchObject({ host: 'localhost', port: devAddr.port })

    const grant = await requestTicket({ port: devAddr.port })
    expect(grant.status).toBe(200)
    const { ticket, port, host } = (await grant.json()) as {
      ticket: string
      port: number
      host: string
    }
    expect(port).toBe(devAddr.port)
    expect(host).toBe('127.0.0.1')

    const wsUrl = `ws://127.0.0.1:${runtime.port}/ws/preview-tunnel?ticket=${encodeURIComponent(ticket)}`
    const socket = new WebSocket(wsUrl)
    try {
      const chunks: Buffer[] = []
      const responseText = new Promise<string>((resolve, reject) => {
        socket.on('message', (data, binary) => {
          const bytes = Buffer.isBuffer(data)
            ? data
            : Array.isArray(data)
              ? Buffer.concat(data)
              : Buffer.from(data)
          if (binary) {
            chunks.push(bytes)
            socket.send('ack')
            return
          }
          if (bytes.toString() === 'end') {
            resolve(Buffer.concat(chunks).toString('utf8'))
          }
        })
        socket.once('error', reject)
      })
      await once(socket, 'open')
      socket.send(Buffer.from('GET /ping HTTP/1.0\r\nHost: localhost\r\n\r\n'))
      socket.send('end')
      const full = await responseText
      expect(full).toContain('200 OK')
      expect(full).toContain(`/ping:${payload}`)
    } finally {
      socket.terminate()
    }

    // Ticket cannot be reused
    await expect(once(new WebSocket(wsUrl), 'open')).rejects.toThrow('401')
  } finally {
    await runtime.close()
    dev.closeAllConnections()
    await new Promise<void>((resolve) => dev.close(() => resolve()))
  }
})
