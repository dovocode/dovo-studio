import { connect, createServer, type Socket } from 'node:net'
import { networkInterfaces } from 'node:os'
import { WebSocket } from 'ws'
import { HttpError } from '../errors.js'

const MAX_CONCURRENT_CONNECTIONS = 128

type ControlMessage =
  | { type: 'ready'; host: string; port: number }
  | { type: 'open'; connId: number }
  | { type: 'close'; connId: number }
  | { type: 'error'; message: string }

function packFrame(connId: number, payload: Buffer): Buffer {
  const frame = Buffer.allocUnsafe(4 + payload.length)
  frame.writeUInt32BE(connId, 0)
  payload.copy(frame, 4)
  return frame
}

function unpackFrame(raw: Buffer): { connId: number; payload: Buffer } | null {
  if (raw.length < 4) return null
  return { connId: raw.readUInt32BE(0), payload: raw.subarray(4) }
}

function primaryLanIpv4(): string {
  for (const entries of Object.values(networkInterfaces())) {
    const found = entries?.find((entry) => !entry.internal && entry.family === 'IPv4')
    if (found) return found.address
  }
  return '127.0.0.1'
}

/**
 * Destination side of a direct WebSocket reverse TCP forward.
 * Opens a temporary TCP listener on the device host (Mac) and tunnels incoming simulator/phone
 * connections back over the authenticated WebSocket to the coding computer.
 */
export function attachDeviceHostForwardServer(
  ws: WebSocket,
  options: { remotePort: number; exposeToNetwork: boolean; authorize?: () => void },
) {
  const sockets = new Map<number, Socket>()
  let nextConnId = 1
  let closed = false

  const sendControl = (message: ControlMessage) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message))
  }

  const cleanup = () => {
    if (closed) return
    closed = true
    server.close()
    for (const socket of sockets.values()) socket.destroy()
    sockets.clear()
  }

  const server = createServer((socket) => {
    if (closed || ws.readyState !== WebSocket.OPEN || sockets.size >= MAX_CONCURRENT_CONNECTIONS) {
      socket.destroy()
      return
    }
    try {
      options.authorize?.()
    } catch {
      socket.destroy()
      ws.close(1008, 'Authorization expired')
      cleanup()
      return
    }
    const connId = nextConnId++
    sockets.set(connId, socket)
    sendControl({ type: 'open', connId })
    socket.on('data', (chunk: Buffer) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(packFrame(connId, chunk), { binary: true })
    })
    const finish = () => {
      if (!sockets.delete(connId)) return
      sendControl({ type: 'close', connId })
    }
    socket.once('close', finish)
    socket.on('error', finish)
  })

  server.on('error', (error: NodeJS.ErrnoException) => {
    const message =
      error.code === 'EADDRINUSE'
        ? `Port ${options.remotePort} is already in use on the device host.`
        : `Could not bind port ${options.remotePort} on the device host: ${error.message}`
    sendControl({ type: 'error', message })
    if (ws.readyState === WebSocket.OPEN) ws.close(1011, message.slice(0, 120))
    else if (ws.readyState === WebSocket.CONNECTING) ws.terminate()
    cleanup()
  })

  const bindHost = options.exposeToNetwork ? '0.0.0.0' : '127.0.0.1'
  server.listen(options.remotePort, bindHost, () => {
    if (closed) return
    const address = server.address()
    const boundPort = address && typeof address !== 'string' ? address.port : options.remotePort
    sendControl({
      type: 'ready',
      host: options.exposeToNetwork ? primaryLanIpv4() : '127.0.0.1',
      port: boundPort,
    })
  })

  ws.on('message', (raw, isBinary) => {
    if (closed) return
    const buffer = Array.isArray(raw)
      ? Buffer.concat(raw)
      : Buffer.isBuffer(raw)
        ? raw
        : Buffer.from(raw)
    if (isBinary) {
      const frame = unpackFrame(buffer)
      if (!frame) return
      const socket = sockets.get(frame.connId)
      if (socket && !socket.destroyed) socket.write(frame.payload)
      return
    }
    try {
      const msg = JSON.parse(buffer.toString()) as ControlMessage
      if (msg.type === 'close' && typeof msg.connId === 'number') {
        const socket = sockets.get(msg.connId)
        sockets.delete(msg.connId)
        socket?.end()
      }
    } catch {
      // Ignore malformed control payloads.
    }
  })

  ws.once('close', cleanup)
  ws.on('error', cleanup)
}

export type ActiveDirectForward = {
  url: string
  stop: () => Promise<void>
  onExit: (listener: () => void) => void
}

/**
 * Source side of a direct WebSocket reverse TCP forward.
 * Connects to `/ws/device-host/forward?ticket=...` on the paired device host and bridges each
 * incoming connection to `127.0.0.1:<localPort>` on this coding computer.
 */
export async function connectDeviceHostForwardClient(options: {
  socketUrl: string
  localPort: number
  exposeToNetwork: boolean
  fallbackHost: string
  signal?: AbortSignal
}): Promise<ActiveDirectForward> {
  options.signal?.throwIfAborted()
  const ws = new WebSocket(options.socketUrl, {
    handshakeTimeout: 10000,
    maxPayload: 16 * 1024 * 1024,
  })
  const sockets = new Map<number, Socket>()
  const exitListeners = new Set<() => void>()
  let stopped = false

  const closeAll = () => {
    if (stopped) return
    stopped = true
    for (const socket of sockets.values()) socket.destroy()
    sockets.clear()
    if (ws.readyState === WebSocket.OPEN) {
      ws.close()
    } else if (ws.readyState === WebSocket.CONNECTING) {
      // Calling ws.close() while CONNECTING emits an error event in ws; terminate aborts cleanly.
      ws.terminate()
    }
    for (const listener of exitListeners) listener()
    exitListeners.clear()
  }

  let onSocketError: (error: Error) => void = () => closeAll()
  // Keep one persistent error listener for the full socket lifetime so secondary errors never crash.
  ws.on('error', (error) => {
    onSocketError(error)
  })

  const sendControl = (message: ControlMessage) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message))
  }

  const onAbort = () => closeAll()
  options.signal?.addEventListener('abort', onAbort, { once: true })

  try {
    const ready = await new Promise<{ host: string; port: number }>((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        reject(new HttpError(504, 'Direct dev-server forwarding timed out during startup'))
      }, 12000)

      const finishError = (error: Error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(error)
      }

      onSocketError = (error) => {
        finishError(
          new HttpError(
            502,
            `Could not open direct forward tunnel: ${error instanceof Error ? error.message : String(error)}`,
          ),
        )
      }
      const onInitialClose = (_code: number, reason: Buffer) => {
        finishError(
          new HttpError(
            502,
            reason.toString() || 'Direct dev-server forward closed before becoming ready',
          ),
        )
      }
      ws.once('close', onInitialClose)

      const onInitialMessage = (raw: WebSocket.RawData, isBinary: boolean) => {
        if (isBinary) return
        try {
          const text = Array.isArray(raw)
            ? Buffer.concat(raw).toString()
            : Buffer.isBuffer(raw)
              ? raw.toString()
              : Buffer.from(raw).toString()
          const msg = JSON.parse(text) as ControlMessage
          if (msg.type === 'ready') {
            if (settled) return
            settled = true
            clearTimeout(timer)
            ws.off('message', onInitialMessage)
            ws.off('close', onInitialClose)
            onSocketError = () => closeAll()
            resolve({ host: msg.host, port: msg.port })
          } else if (msg.type === 'error') {
            ws.off('message', onInitialMessage)
            ws.off('close', onInitialClose)
            finishError(new HttpError(409, msg.message))
          }
        } catch {
          // Wait for valid control message.
        }
      }
      ws.on('message', onInitialMessage)
    })

    ws.on('message', (raw, isBinary) => {
      if (stopped) return
      const buffer = Array.isArray(raw)
        ? Buffer.concat(raw)
        : Buffer.isBuffer(raw)
          ? raw
          : Buffer.from(raw)
      if (isBinary) {
        const frame = unpackFrame(buffer)
        if (!frame) return
        const socket = sockets.get(frame.connId)
        if (socket && !socket.destroyed) socket.write(frame.payload)
        return
      }
      try {
        const msg = JSON.parse(buffer.toString()) as ControlMessage
        if (msg.type === 'open' && typeof msg.connId === 'number') {
          if (sockets.size >= MAX_CONCURRENT_CONNECTIONS) {
            sendControl({ type: 'close', connId: msg.connId })
            return
          }
          const connId = msg.connId
          const local = connect({ host: '127.0.0.1', port: options.localPort })
          sockets.set(connId, local)
          local.on('data', (chunk: Buffer) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(packFrame(connId, chunk), { binary: true })
            }
          })
          const finish = () => {
            if (!sockets.delete(connId)) return
            sendControl({ type: 'close', connId })
          }
          local.once('close', finish)
          local.on('error', finish)
        } else if (msg.type === 'close' && typeof msg.connId === 'number') {
          const local = sockets.get(msg.connId)
          sockets.delete(msg.connId)
          local?.end()
        }
      } catch {
        // Ignore invalid control frames.
      }
    })

    ws.once('close', closeAll)

    const hostForUrl = options.exposeToNetwork
      ? ready.host && ready.host !== '127.0.0.1'
        ? ready.host
        : options.fallbackHost
      : '127.0.0.1'
    const formattedHost = hostForUrl.includes(':') ? `[${hostForUrl}]` : hostForUrl

    return {
      url: `http://${formattedHost}:${ready.port}`,
      stop: async () => {
        options.signal?.removeEventListener('abort', onAbort)
        closeAll()
      },
      onExit: (listener) => {
        if (stopped) listener()
        else exitListeners.add(listener)
      },
    }
  } catch (error) {
    options.signal?.removeEventListener('abort', onAbort)
    closeAll()
    throw error
  }
}
