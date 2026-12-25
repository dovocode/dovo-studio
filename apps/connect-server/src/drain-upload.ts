import type { IncomingMessage } from 'node:http'

const MAX_BYTES = 256 * 1024
const MAX_MS = 2000

/** Discards the rest of an upload after a 413, so the client can finish sending and read the reply.
 * Node applies no request timeout once a reply is sent, so a client that passes either limit loses
 * its connection. Resolves when the upload or its connection ends. */
export function drainUpload(request: IncomingMessage) {
  return new Promise<void>((resolve) => {
    if (request.readableEnded || request.destroyed) {
      resolve()
      return
    }
    const { socket } = request
    let bytes = 0
    const count = (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > MAX_BYTES) socket.destroy()
    }
    const deadline = setTimeout(() => socket.destroy(), MAX_MS)
    deadline.unref()
    const finish = () => {
      clearTimeout(deadline)
      request.off('data', count)
      request.off('end', finish)
      request.off('close', finish)
      resolve()
    }
    request.once('end', finish)
    request.once('close', finish)
    request.on('data', count)
    request.resume()
  })
}
