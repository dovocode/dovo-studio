import { randomUUID } from 'node:crypto'
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { ipcMain } from 'electron'
import { WebSocket } from 'ws'
import {
  createPeerPipe,
  createRuntimeClient,
  previewTunnelTicketResponseSchema,
  previewTunnelHostSchema,
  decode,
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
  abort: AbortController
}

/** Local TCP listener (`127.0.0.1`) that forwards each connection over a paired runtime's
 * `/ws/preview-tunnel` WebSocket bridge. Works over HTTP LAN/VPN as well as HTTPS. */
export class LoopbackPortForwarder {
  private readonly forwards = new Map<string, ActiveForward>()

  private starting = Promise.resolve()

  list(
    pairing?: Pick<StartPortForwardInput, 'runtimeId' | 'address' | 'token'>,
  ): PortForwardEntry[] {
    let origin: string | undefined
    if (pairing) {
      try {
        origin = new URL(pairing.address).origin
      } catch {
        return []
      }
    }
    return [...this.forwards.values()]
      .filter(
        (active) =>
          !pairing ||
          (active.entry.runtimeId === pairing.runtimeId &&
            active.address === origin &&
            active.token === pairing.token),
      )
      .map((item) => ({ ...item.entry }))
  }

  start(input: StartPortForwardInput): Promise<PortForwardEntry> {
    // Binding is asynchronous. Serialize the lookup and bind across renderer windows.
    const result = this.starting.then(() => this.bind(input))
    this.starting = result.then(
      () => {},
      () => {},
    )
    return result
  }

  private async bind(input: StartPortForwardInput): Promise<PortForwardEntry> {
    if (
      typeof input.runtimeId !== 'string' ||
      !input.runtimeId.trim() ||
      typeof input.token !== 'string' ||
      !input.token.trim()
    )
      throw new Error('A paired computer is required.')
    const base = new URL(input.address)
    if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password)
      throw new Error('Runtime address must be a valid HTTP or HTTPS URL without credentials.')

    const remotePort = parsePreviewTunnelPort(input.remotePort)
    if (!remotePort) throw new Error('Expected a remote port between 1 and 65535.')
    const remoteHost = decode(previewTunnelHostSchema, input.remoteHost ?? '127.0.0.1')
    const explicitLocalPort =
      input.localPort === undefined || input.localPort === 0
        ? undefined
        : parsePreviewTunnelPort(input.localPort)
    if (input.localPort !== undefined && input.localPort !== 0 && explicitLocalPort === undefined)
      throw new Error('Expected a local port between 1 and 65535.')
    const requestedLocalPort = explicitLocalPort ?? 0
    const preferredLocalPort =
      explicitLocalPort === undefined && remotePort >= 1024 ? remotePort : undefined

    for (const active of this.forwards.values()) {
      if (active.entry.runtimeId !== input.runtimeId) continue
      if (active.address !== base.origin || active.token !== input.token) {
        await this.stop(active.entry.id)
        continue
      }
      if (
        active.entry.remotePort === remotePort &&
        active.entry.remoteHost === remoteHost &&
        (!requestedLocalPort || requestedLocalPort === active.entry.localPort) &&
        active.entry.status === 'listening'
      )
        return { ...active.entry }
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

    let latestAttempt = 0
    const server = createServer({ allowHalfOpen: true, pauseOnConnect: true }, (clientSocket) => {
      if (active.abort.signal.aborted || sockets.size >= 64) {
        clientSocket.destroy()
        return
      }
      const pending = new AbortController()
      clientSocket.once('error', () => clientSocket.destroy())
      sockets.add(clientSocket)
      entry.activeConnections = sockets.size
      clientSocket.once('close', () => {
        if (entry.lastAttempt?.outcome === 'connecting') record('no-response')
        pending.abort()
        sockets.delete(clientSocket)
        entry.activeConnections = sockets.size
      })
      const attempt = ++latestAttempt
      const record = (outcome: NonNullable<PortForwardEntry['lastAttempt']>['outcome']) => {
        if (attempt === latestAttempt && !pending.signal.aborted && !active.abort.signal.aborted)
          entry.lastAttempt = { outcome, at: new Date().toISOString() }
      }
      record('connecting')
      void this.bridgeConnection(
        active,
        clientSocket,
        AbortSignal.any([pending.signal, active.abort.signal]),
        record,
      ).catch(() => {
        record('ticket-failed')
        clientSocket.destroy()
      })
    })

    const active: ActiveForward = {
      entry,
      server,
      sockets,
      websockets,
      address: base.origin,
      abort: new AbortController(),
      token: input.token,
    }

    const listenOn = (port: number) =>
      new Promise<AddressInfo>((resolve, reject) => {
        const onError = (error: NodeJS.ErrnoException) => {
          server.off('listening', onListening)
          reject(error)
        }
        const onListening = () => {
          server.off('error', onError)
          const addr = server.address() as AddressInfo | null
          if (!addr) {
            server.close()
            reject(new Error('Could not bind local loopback port.'))
            return
          }
          resolve(addr)
        }
        server.once('error', onError)
        server.once('listening', onListening)
        server.listen(port, '127.0.0.1')
      })

    let addr: AddressInfo
    if (preferredLocalPort !== undefined) {
      try {
        addr = await listenOn(preferredLocalPort)
      } catch (cause) {
        const code = (cause as NodeJS.ErrnoException | undefined)?.code
        if (code !== 'EADDRINUSE' && code !== 'EACCES') throw cause
        addr = await listenOn(0)
        entry.preferredLocalPort = preferredLocalPort
        entry.fallbackReason = `Port ${preferredLocalPort} is already in use locally; bound 127.0.0.1:${addr.port} instead.`
      }
    } else {
      addr = await listenOn(requestedLocalPort)
    }
    entry.localPort = addr.port
    entry.status = 'listening'

    server.on('error', (err) => {
      entry.status = 'error'
      entry.error = err.message.slice(0, 400)
    })

    this.forwards.set(id, active)
    return { ...entry }
  }

  private async bridgeConnection(
    active: ActiveForward,
    clientSocket: Socket,
    signal: AbortSignal,
    record: (outcome: NonNullable<PortForwardEntry['lastAttempt']>['outcome']) => void,
  ): Promise<void> {
    const client = createRuntimeClient({ address: active.address, token: active.token })
    const grant = await client.request(
      '/api/preview-tunnel/ticket',
      {
        port: active.entry.remotePort,
        host: active.entry.remoteHost,
        label: active.entry.label,
      },
      previewTunnelTicketResponseSchema,
      { signal, timeoutMs: 10000 },
    )
    if (signal.aborted || clientSocket.destroyed) return
    if (
      !grant.ticket ||
      grant.host !== active.entry.remoteHost ||
      grant.port !== active.entry.remotePort
    )
      throw new Error('Unexpected preview tunnel ticket.')

    const ws = new WebSocket(client.socketUrl('/ws/preview-tunnel', grant), {
      handshakeTimeout: 10000,
    })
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
    let responded = false
    let ended = false
    ws.on('message', (message, binary) => {
      const bytes = Buffer.isBuffer(message)
        ? message
        : Array.isArray(message)
          ? Buffer.concat(message)
          : Buffer.from(message)
      // An upgraded socket and write credits do not prove the remote app sent data.
      if (binary && !responded) {
        responded = true
        record('responded')
      }
      if (!binary && bytes.toString() === 'end') ended = true
      pipe.receive(binary ? bytes : bytes.toString())
    })
    ws.once('close', () => {
      if (!ended) record(responded ? 'interrupted' : 'no-response')
      else if (!responded) record('no-response')
      active.websockets.delete(ws)
      pipe.stop()
    })
    ws.on('error', () => {
      record(responded ? 'interrupted' : 'no-response')
      active.websockets.delete(ws)
      pipe.stop()
    })
  }

  async stop(id: string): Promise<boolean> {
    const active = this.forwards.get(id)
    if (!active) return false
    this.forwards.delete(id)
    active.entry.status = 'stopped'
    active.abort.abort()
    for (const ws of active.websockets) {
      try {
        ws.terminate()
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
    await this.starting
    const ids = [...this.forwards.keys()]
    await Promise.all(ids.map((id) => this.stop(id)))
  }
}

export function registerPortForwards(rendererPath: string) {
  const forwarder = new LoopbackPortForwarder()
  ipcMain.handle('port-forwards:list', (event, pairing?: unknown) => {
    requireTrustedRenderer(event, rendererPath)
    if (pairing === undefined || pairing === null) return forwarder.list()
    if (typeof pairing !== 'object' || Array.isArray(pairing)) {
      throw new Error('Invalid port-forward pairing filter.')
    }
    const record = pairing as Record<string, unknown>
    if (
      typeof record.runtimeId !== 'string' ||
      typeof record.address !== 'string' ||
      typeof record.token !== 'string'
    ) {
      throw new Error('Invalid port-forward pairing filter.')
    }
    return forwarder.list({
      runtimeId: record.runtimeId,
      address: record.address,
      token: record.token,
    })
  })
  ipcMain.handle('port-forwards:start', (event, input: unknown) => {
    requireTrustedRenderer(event, rendererPath)
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new Error('Invalid port-forward request.')
    }
    const record = input as Record<string, unknown>
    if (
      typeof record.runtimeId !== 'string' ||
      typeof record.address !== 'string' ||
      typeof record.token !== 'string' ||
      typeof record.remotePort !== 'number'
    ) {
      throw new Error('Invalid port-forward request.')
    }
    if (record.localPort !== undefined && typeof record.localPort !== 'number') {
      throw new Error('Local port must be a number.')
    }
    if (record.label !== undefined && typeof record.label !== 'string') {
      throw new Error('Label must be a string.')
    }
    return forwarder.start(record as unknown as StartPortForwardInput)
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
