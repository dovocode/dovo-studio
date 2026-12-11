import { once } from 'node:events'
import { createServer } from 'node:http'
import { expect, it, vi } from 'vite-plus/test'
import { startRuntime } from '@dovo/runtime'

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn(),
    removeHandler: vi.fn(),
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

    // Real HTTP request through the local 127.0.0.1 forwarded port
    const res = await fetch(`http://127.0.0.1:${entry.localPort}/hello-forward`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, path: '/hello-forward' })

    // Stop cleanly
    expect(await forwarder.stop(entry.id)).toBe(true)
    expect(forwarder.list()).toHaveLength(0)
  } finally {
    await forwarder.dispose()
    await runtime.close()
    remoteServer.close()
  }
})
