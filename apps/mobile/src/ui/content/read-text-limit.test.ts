import { expect, it, vi } from 'vite-plus/test'
import { readTextWithLimit } from './read-text-limit'

const limit = 256 * 1024
function response(chunks: Iterable<Uint8Array>, contentLength?: number) {
  const source = chunks[Symbol.iterator]()
  const cancel = vi.fn()
  let sent = 0
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>(
    {
      pull(controller) {
        const next = source.next()
        if (next.done) return controller.close()
        sent += next.value.byteLength
        controller.enqueue(new Uint8Array(next.value))
      },
      cancel,
    },
    { highWaterMark: 0 },
  )
  const headers = new Headers(
    contentLength === undefined ? {} : { 'content-length': String(contentLength) },
  )
  return { value: { headers, body }, cancel, sent: () => sent }
}
function* megabytes(count: number) {
  for (let index = 0; index < count * 16; index++) yield new Uint8Array(64 * 1024).fill(97)
}

it('stops a 20 MB chunked response without a Content-Length at the limit', async () => {
  const stream = response(megabytes(20))
  const result = await readTextWithLimit(stream.value, limit)
  expect(result).toMatchObject({ truncated: true })
  expect(result?.text).toHaveLength(limit)
  expect(stream.sent()).toBeLessThanOrEqual(limit + 64 * 1024)
  expect(stream.cancel).toHaveBeenCalledOnce()
})

it('reads a small response completely, with characters split over chunks', async () => {
  const bytes = new TextEncoder().encode('café 😀')
  const stream = response(Array.from(bytes, (byte) => Uint8Array.of(byte)))
  expect(await readTextWithLimit(stream.value, limit)).toEqual({
    text: 'café 😀',
    truncated: false,
  })
  expect(stream.cancel).not.toHaveBeenCalled()
})

it('accepts exactly the limit and drops a character that the limit cuts', async () => {
  const exact = response([new Uint8Array(limit).fill(97)])
  expect(await readTextWithLimit(exact.value, limit)).toMatchObject({ truncated: false })
  const cut = response([new TextEncoder().encode('ab😀')])
  expect(await readTextWithLimit(cut.value, 4)).toEqual({ text: 'ab', truncated: true })
})

it('reads nothing when the announced size is over the limit', async () => {
  const stream = response(megabytes(1), 1024 * 1024)
  expect(await readTextWithLimit(stream.value, limit)).toBeUndefined()
  expect(stream.sent()).toBe(0)
  expect(stream.cancel).toHaveBeenCalledOnce()
})
