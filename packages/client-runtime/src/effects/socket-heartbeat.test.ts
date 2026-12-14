import { afterEach, expect, it, vi } from 'vite-plus/test'
import { startSocketHeartbeat } from './socket-heartbeat.js'
afterEach(() => vi.useRealTimers())
const pong = (nonce: string) =>
  new TextEncoder().encode(JSON.stringify({ type: 'pong', nonce })).buffer
it('keeps an idle but responsive connection alive and detects a silent loss', async () => {
  vi.useFakeTimers()
  const send = vi.fn<(message: string) => void>()
  const expired = vi.fn<() => void>()
  const heartbeat = startSocketHeartbeat(send, expired)
  expect(send).toHaveBeenCalledWith(JSON.stringify({ type: 'ping', nonce: '1' }))
  heartbeat.receive(pong('1'))
  await vi.advanceTimersByTimeAsync(15000)
  heartbeat.receive(pong('2'))
  await vi.advanceTimersByTimeAsync(15000)
  // An old acknowledgement and ordinary output cannot keep a dead socket alive.
  heartbeat.receive(pong('2'))
  heartbeat.receive('terminal output')
  await vi.advanceTimersByTimeAsync(10000)
  expect(expired).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(60000)
  expect(send).toHaveBeenCalledTimes(3)
})
it('removes its watchdog and heartbeat when a connection is replaced', async () => {
  vi.useFakeTimers()
  const send = vi.fn<(message: string) => void>()
  const expired = vi.fn<() => void>()
  const heartbeat = startSocketHeartbeat(send, expired)
  heartbeat.stop()
  await vi.advanceTimersByTimeAsync(60000)
  expect(send).toHaveBeenCalledOnce()
  expect(expired).not.toHaveBeenCalled()
})
it('ignores non-pong binary frames without parsing them as JSON', () => {
  vi.useFakeTimers()
  const parseSpy = vi.spyOn(JSON, 'parse')
  const heartbeat = startSocketHeartbeat(
    () => {},
    () => {},
  )
  const ptyBytes = new Uint8Array(4096).fill(65).buffer
  const oversizedJsonLike = new Uint8Array(512).fill(0x7b).buffer
  heartbeat.receive(ptyBytes)
  heartbeat.receive(oversizedJsonLike)
  expect(parseSpy).not.toHaveBeenCalled()
  heartbeat.receive(pong('1'))
  expect(parseSpy).toHaveBeenCalledOnce()
  parseSpy.mockClear()
  heartbeat.receive(pong('1'))
  expect(parseSpy).not.toHaveBeenCalled()
  parseSpy.mockRestore()
  heartbeat.stop()
})
