import type { IncomingMessage } from 'node:http'

const MAX_BYTES = 256 * 1024
const MAX_MS = 2000

/** Discards the rest of an upload after a 413, so the client can finish sending and read the reply.
 * Node applies no request timeout once a reply is sent, so a client that passes either limit loses
 * its connection. Resolves when the upload or its connection ends. Node also stops tracking the
 * request once a reply is sent, so only the socket reports a lost connection. */
export function drainUpload(request: IncomingMessage) {
  const { socket } = request
  return new Promise<void>((resolve) => {
    let bytes = 0
    const settle = () => {
      clearTimeout(deadline)
      request.off('data', count)
      for (const event of ['end', 'close', 'error']) request.off(event, settle)
      for (const event of ['close', 'error']) socket.off(event, settle)
      resolve()
    }
    const disconnect = () => {
      socket.destroy()
      settle()
    }
    const count = (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > MAX_BYTES) disconnect()
    }
    const deadline = setTimeout(disconnect, MAX_MS)
    deadline.unref()
    request.on('data', count)
    for (const event of ['end', 'close', 'error']) request.once(event, settle)
    for (const event of ['close', 'error']) socket.once(event, settle)
    request.resume()
    if (request.complete || request.destroyed || socket.destroyed) settle()
  })
}
