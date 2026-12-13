import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vite-plus/test'
import { openLocalBrowserTunnel } from './local-browser-tunnel.native'

class Socket extends EventEmitter {
  pause = vi.fn<() => void>()
  destroy = vi.fn<() => void>()
}
const tcp = vi.hoisted(() => ({
  bound: undefined as unknown,
  accept: undefined as undefined | ((socket: Socket) => void),
}))
vi.mock('react-native-tcp-socket', () => ({
  default: {
    createServer: (_options: unknown, accept: (socket: Socket) => void) => {
      tcp.accept = accept
      return Object.assign(new EventEmitter(), {
        listen: (options: unknown, ready: () => void) => {
          tcp.bound = options
          ready()
        },
        address: () => ({ port: 45123 }),
        close: vi.fn<() => void>(),
      })
    },
  },
}))

it('ignores a stale ticket failure after a WebView socket closes and reports a live failure', async () => {
  const first = Promise.withResolvers<string>()
  const failure = new Error('Current connection failed')
  const ticket = vi
    .fn<() => Promise<string>>()
    .mockReturnValueOnce(first.promise)
    .mockRejectedValue(failure)
  const report = vi.fn<(error: Error) => void>()
  const abort = new AbortController()
  const preview = await openLocalBrowserTunnel(
    'http://[::1]:5173/demo?q=1#test',
    ticket,
    abort.signal,
    report,
  )
  try {
    expect(tcp.bound).toEqual({ host: '127.0.0.1', port: 0 })
    expect(preview.url).toBe('http://127.0.0.1:45123/demo?q=1#test')
    const stale = new Socket()
    tcp.accept!(stale)
    stale.emit('close')
    first.reject(new Error('Stale connection failed'))
    const current = new Socket()
    tcp.accept!(current)
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(report.mock.calls).toEqual([[failure]])
    expect(current.destroy).toHaveBeenCalledOnce()
  } finally {
    abort.abort()
  }
})
