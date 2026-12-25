import { constants, createDeflateRaw } from 'node:zlib'

/**
 * Deflates the frames of one socket with a shared window, for clients whose WebSocket has no
 * permessage-deflate. iOS is the main case: SocketRocket offers no extension. The format equals
 * the payload of permessage-deflate with context takeover.
 */
export function createSyncFrameDeflater(options: {
  send: (frame: Buffer) => void
  fail: (error: Error) => void
}) {
  const stream = createDeflateRaw({ level: 3 })
  const queue: Buffer[] = []
  let chunks: Buffer[] = []
  let pendingBytes = 0
  let busy = false
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    queue.length = 0
    pendingBytes = 0
    stream.close()
  }
  stream.on('data', (chunk: Buffer) => chunks.push(chunk))
  stream.on('error', (error) => {
    if (closed) return
    close()
    options.fail(error)
  })
  const next = () => {
    const wire = queue.shift()
    if (!wire || closed) return
    busy = true
    stream.write(wire)
    stream.flush(constants.Z_SYNC_FLUSH, () => {
      if (closed) return
      busy = false
      pendingBytes -= wire.length
      const frame = Buffer.concat(chunks)
      chunks = []
      options.send(frame.subarray(0, -4))
      next()
    })
  }
  return {
    /** Text which waits for compression. Socket backpressure does not include it. */
    pendingBytes: () => pendingBytes,
    write(wire: string) {
      if (closed) return
      const bytes = Buffer.from(wire)
      pendingBytes += bytes.length
      queue.push(bytes)
      if (!busy) next()
    },
    close,
  }
}
