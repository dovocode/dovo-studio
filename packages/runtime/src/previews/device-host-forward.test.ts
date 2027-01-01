import { createServer } from 'node:http'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { connectDeviceHostForwardClient } from './device-host-forward.js'

const cleanups: Array<() => Promise<void> | void> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

describe('device-host-forward crash hardening', () => {
  it('aborts while CONNECTING without emitting an uncaught WebSocket error', async () => {
    // Accept TCP connections but never finish the HTTP upgrade so the client stays CONNECTING.
    const server = createServer((_req, _res) => {})
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing test port')

    const uncaught: unknown[] = []
    const onUncaught = (error: unknown) => uncaught.push(error)
    process.on('uncaughtException', onUncaught)
    cleanups.push(() => {
      process.off('uncaughtException', onUncaught)
    })

    const controller = new AbortController()
    const connecting = connectDeviceHostForwardClient({
      socketUrl: `ws://127.0.0.1:${address.port}/ws/device-host/forward`,
      localPort: 9999,
      exposeToNetwork: false,
      fallbackHost: '127.0.0.1',
      signal: controller.signal,
    })

    // Abort while the handshake is still pending.
    setTimeout(() => controller.abort(), 30)
    await expect(connecting).rejects.toThrow()
    // Allow any trailing socket teardown ticks to settle.
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(uncaught).toEqual([])
  })
})
