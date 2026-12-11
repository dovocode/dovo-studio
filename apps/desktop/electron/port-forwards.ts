import { randomUUID } from 'node:crypto'
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { ipcMain } from 'electron'
import { WebSocket } from 'ws'
import {
  createPeerPipe,
  parsePreviewTunnelPort,
  type PortForwardEntry,
  type PreviewTunnelHost,
} from '@dovo/protocol'
import { requireTrustedRenderer } from './renderer-trust.js'

export interface StartPortForwardInput {
  runtimeId: string
  address: string
  token: string
  remotePort: number
  remoteHost?: PreviewTunnelHost
  localPort?: number
  label?: string
}

interface ActiveForward {
  entry: PortForwardEntry
  server: Server
  sockets: Set<Socket>
  websockets: Set<WebSocket>
  address: string
  token: string
}

/** Local TCP listener (`127.0.0.1`) that forwards each connection over a paired runtime's
 * `/ws/preview-tunnel` WebSocket bridge. Works over HTTP LAN/VPN as well as HTTPS. */
export class LoopbackPortForwarder {
  private readonly forwards = new Map<string, ActiveForward>()

  list(): PortForwardEntry[] {
    return [...this.forwards.values()].map((item) => ({ ...item.entry }))
  }

  async start(input: StartPortForwardInput): Promise<PortForwardEntry> {
    const remotePort = parsePreviewTunnelPort(input.remotePort)
    if (!remotePort) throw new Error('Expected a remote port between 1 and 65535.')
    const remoteHost: PreviewTunnelHost = input.remoteHost === '::1' ? '::1' : '127.0.0.1'
    const requestedLocalPort =
      input.localPort === undefined || input.localPort === 0
        ? 0
        : parsePreviewTunnelPort(input.localPort)
    if (requestedLocalPort === undefined)
      throw new Error('Expected a local port between 1 and 65535.')

    // Reuse an existing active forward to the exact same runtime + remote host/port.
    for (const active of this.forwards.values()) {
      if (
        active.entry.runtimeId === input.runtimeId &&
        active.entry.remotePort === remotePort &&
        active.entry.remoteHost === remoteHost &&
        active.entry.status === 'listening'
      ) {
        return { ...active.entry }
      }
    }

    const base = new URL(input.address)
    if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) {
      throw new Error('Runtime address must be a valid HTTP or HTTPS URL without credentials.')
    }

    const id = randomUUID()
    const sockets = new Set<Socket>()
    const websockets = new Set<WebSocket>()
    const entry: PortForwardEntry = {
      id,
      runtimeId: input.runtimeId,
      remotePort,
      remoteHost,
      localPort: requestedLocalPort || remotePort,
      ...(input.label?.trim() ? { label: input.label.trim().slice(0, 160) } : {}),
      status: 'starting',
      activeConnections: 0,
    }

    const server = createServer((clientSocket) => {
      sockets.add(clientSocket)
      entry.activeConnections = sockets.size
      clientSocket.once('close', () => {
        sockets.delete(clientSocket)
        entry.activeConnections = sockets.size
      })
      void this.bridgeConnection(active, clientSocket).catch(() => {
        clientSocket.destroy()
      })
    })

    const active: ActiveForward = {
      entry,
      server,
      sockets,
      websockets,
      address: base.toString().replace(/\/$/, ''),
      token: input.token,
    }

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(requestedLocalPort, '127.0.0.1', () => {
        server.off('error', reject)
        const addr = server.address() as AddressInfo | null
        if (!addr) {
          reject(new Error('Could not bind local loopback port.'))
          return
        }
        entry.localPort = addr.port
        entry.status = 'listening'
        resolve()
      })
    })

    server.on('error', (err) => {
      entry.status = 'error'
      entry.error = err.message.slice(0, 400)
    })

    this.forwards.set(id, active)
    return { ...entry }
  }

  private async bridgeConnection(active: ActiveForward, clientSocket: Socket): Promise<void> {
    const ticketResponse = await fetch(`${active.address}/api/preview-tunnel/ticket`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${active.token}`,
      },
      body: JSON.stringify({
        port: active.entry.remotePort,
        host: active.entry.remoteHost,
        label: active.entry.label,
      }),
    })
    if (!ticketResponse.ok) {
      throw new Error(`Tunnel ticket failed with HTTP ${ticketResponse.status}`)
    }
    const { ticket } = (await ticketResponse.json()) as { ticket?: string }
    if (!ticket) throw new Error('Runtime returned an empty preview tunnel ticket.')

    const wsUrl = new URL('/ws/preview-tunnel', active.address)
    wsUrl.protocol = wsUrl.protocol === 'https:' ? 'wss:' : 'ws:'
    wsUrl.searchParams.set('ticket', ticket)

    const ws = new WebSocket(wsUrl.toString())
    active.websockets.add(ws)

    const pipe = createPeerPipe({
      stream: {
        onData: (cb) => {
          clientSocket.on('data', cb)
        },
        onEnd: (cb) => {
          clientSocket.on('end', cb)
        },
        onClose: (cb) => {
          clientSocket.on('close', cb)
        },
        onError: (cb) => {
          clientSocket.on('error', cb)
        },
        write: (data, cb) => {
          clientSocket.write(data, cb)
        },
        pause: () => {
          clientSocket.pause()
        },
        resume: () => {
          clientSocket.resume()
        },
        end: () => {
          clientSocket.end()
        },
        destroy: () => {
          clientSocket.destroy()
        },
      },
      send: (data) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(data)
      },
      close: () => {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close()
      },
    })

    ws.once('open', () => {
      pipe.ready()
    })
    ws.on('message', (message, binary) => {
      const bytes = Buffer.isBuffer(message)
        ? message
        : Array.isArray(message)
          ? Buffer.concat(message)
          : Buffer.from(message)
      pipe.receive(binary ? bytes : bytes.toString())
    })
    ws.once('close', () => {
      active.websockets.delete(ws)
      pipe.stop()
    })
    ws.on('error', () => {
      active.websockets.delete(ws)
      pipe.stop()
    })
    clientSocket.once('close', () => {
      pipe.stop()
    })
  }

  async stop(id: string): Promise<boolean> {
    const active = this.forwards.get(id)
    if (!active) return false
    this.forwards.delete(id)
    active.entry.status = 'stopped'
    for (const ws of active.websockets) {
      try {
        ws.close()
      } catch {
        // Ignore teardown errors.
      }
    }
    active.websockets.clear()
    for (const sock of active.sockets) {
      try {
        sock.destroy()
      } catch {
        // Ignore teardown errors.
      }
    }
    active.sockets.clear()
    await new Promise<void>((resolve) => {
      active.server.close(() => resolve())
    })
    return true
  }

  async dispose(): Promise<void> {
    const ids = [...this.forwards.keys()]
    await Promise.all(ids.map((id) => this.stop(id)))
  }
}

export function registerPortForwards(rendererPath: string) {
  const forwarder = new LoopbackPortForwarder()
  ipcMain.handle('port-forwards:list', (event) => {
    requireTrustedRenderer(event, rendererPath)
    return forwarder.list()
  })
  ipcMain.handle('port-forwards:start', (event, input: StartPortForwardInput) => {
    requireTrustedRenderer(event, rendererPath)
    return forwarder.start(input)
  })
  ipcMain.handle('port-forwards:stop', (event, id: unknown) => {
    requireTrustedRenderer(event, rendererPath)
    if (typeof id !== 'string' || !id) return false
    return forwarder.stop(id)
  })
  return {
    forwarder,
    dispose: () => {
      ipcMain.removeHandler('port-forwards:list')
      ipcMain.removeHandler('port-forwards:start')
      ipcMain.removeHandler('port-forwards:stop')
      void forwarder.dispose()
    },
  }
}
