import { expect, it, vi } from 'vite-plus/test'
import { once } from 'node:events'
import { PassThrough } from 'node:stream'
import { createMessageConnection } from 'vscode-jsonrpc/node'
import { JsonLineReader, JsonLineWriter } from './codex-transport'
it('cancels a pending input request when Codex clears it server-side', async () => {
  const input = new PassThrough(),
    output = new PassThrough()
  const rpc = createMessageConnection(new JsonLineReader(input), new JsonLineWriter(output))
  let waiting = false,
    cancelled = false
  rpc.onRequest('item/tool/requestUserInput', async (_params, token) => {
    waiting = true
    await new Promise<void>((resolve) => token.onCancellationRequested(() => resolve()))
    cancelled = true
    return { answers: {} }
  })
  rpc.listen()
  try {
    input.write(
      JSON.stringify({ id: 'request', method: 'item/tool/requestUserInput', params: {} }) + '\n',
    )
    await vi.waitFor(() => expect(waiting).toBe(true))
    input.write(
      JSON.stringify({
        method: 'serverRequest/resolved',
        params: { threadId: 'thread', requestId: 'request' },
      }) + '\n',
    )
    await vi.waitFor(() => expect(cancelled).toBe(true))
  } finally {
    rpc.dispose()
    input.destroy()
    output.destroy()
  }
})

it('preserves Unicode line separators inside large thread replies across UTF-8 chunks', async () => {
  const input = new PassThrough()
  const reader = new JsonLineReader(input)
  const messages: unknown[] = []
  const errors: Error[] = []
  reader.onError((error) => errors.push(error))
  const closed = once(input, 'close')
  const close = vi.fn<() => void>()
  reader.onClose(close)
  const listener = reader.listen((message) => messages.push(message))
  const output = 'a'.repeat(2_844_680) + '\u2028one\u2029two'
  const reply = { id: 1, result: { output } }
  const bytes = Buffer.from(JSON.stringify(reply) + '\r\n')
  const split = bytes.indexOf('\u2028') + 1
  input.write(bytes.subarray(0, split))
  input.write(bytes.subarray(split))
  input.end('malformed\n{"id":2,"result":"last"}')
  await closed
  listener.dispose()
  expect(errors).toHaveLength(1)
  expect(messages).toEqual([
    { jsonrpc: '2.0', ...reply },
    { jsonrpc: '2.0', id: 2, result: 'last' },
  ])
  expect(close).toHaveBeenCalledTimes(1)
})

it('reports synchronous pipe write errors through onError without rejecting', async () => {
  const output = new PassThrough()
  const writer = new JsonLineWriter(output)
  const errors: Error[] = []
  writer.onError(([error]) => errors.push(error))
  vi.spyOn(output, 'write').mockImplementation(() => {
    throw new Error('EPIPE sync')
  })
  await expect(writer.write({ jsonrpc: '2.0' })).resolves.toBeUndefined()
  expect(errors.map((error) => error.message)).toEqual(['EPIPE sync'])
  output.destroy()
})
