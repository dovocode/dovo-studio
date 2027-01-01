import { attachLocalPreviewSocket } from './support/local-preview-socket.js'
import { BinaryTerminalStream } from '../terminal/binary-stream.js'
import { createTerminalViewers } from '../terminal/viewers.js'
import {
  RUNTIME_PROTOCOL_VERSION,
  previewTunnelHostSchema,
  STUDIO_BROWSER_SCOPE,
  isBrowserLoopbackAddress,
  validateLocalHostHeader,
} from '@dovo/protocol'
import { hostname as osHostname } from 'node:os'
import { isRunToken } from '../auth/run-credentials.js'
import { authorizeRunTerminal, authenticateRuntimeOperation } from '../auth/run-authorization.js'
import { serveTaskFile } from './endpoints/task-files.js'
import { handleAgentToolsMcpRequest } from '../agent-tools/http-mcp.js'
import { handleMcpGatewayUpstream } from './endpoints/mcp-gateway-routes.js'
import { browserDownloadPath, serveBrowserDownload } from './endpoints/browser-downloads.js'
import { assertForeignDeviceScope } from '../previews/device-hosts.js'
import { attachDeviceHostForwardServer } from '../previews/device-host-forward.js'
import { attachRuntimeSync } from './support/runtime-sync.js'
import { pairingAddresses, discoverMagicDns } from './support/pairing-addresses.js'
import { ValidationError, safeValidationIssues, safeValidationMessage } from '@dovo/protocol'
import { decode } from '@dovo/protocol'
import { completeRequest } from './support/request-activity.js'
import { randomUUID } from 'node:crypto'
import { createServer, get as httpGet, type IncomingMessage } from 'node:http'
import { isIP } from 'node:net'
import type { Socket } from 'node:net'
import { WebSocketServer, WebSocket } from 'ws'

import { terminalInputSchema } from '@dovo/protocol'
import type { Services } from '../services.js'
import { RuntimeServices } from '../runtime-services.js'
import { Effect, Schema } from 'effect'
import { runClientEffect } from '@dovo/client-runtime'
import { route } from './routes.js'
import { json } from './support/body.js'
import { HttpError, errorMessage } from '../errors.js'
import { attachBrowserSocket } from './support/browser-socket.js'
import { attachDesktopUnlockSocket } from './support/desktop-unlock-socket.js'
import { attachRemoteDesktopSocket } from './support/remote-desktop-socket.js'
import type { PeerOrigin } from './peer-connections.js'
import { expensiveRequestName, memoryAttribution } from '../diagnostics/memory-attribution.js'
/** `tunnel` marks the dedicated internet listener. Its connections arrive over loopback, so
 * their provenance comes only from the tunnel itself, never from the socket address. */
export function createRuntimeServer(
  services: Services,
  internal = false,
  advertise = true,
  tunnel?: (socket: Socket) => PeerOrigin | undefined,
  verifyingRelease?: () => boolean,
) {
  const requireClientAccess = (request: IncomingMessage, peer?: PeerOrigin) => {
    const address = request.socket.remoteAddress?.toLowerCase()
    const ipv4 = address?.replace(/^::ffff:/, '')
    const remote =
      peer || !(address === '::1' || (ipv4 && isIP(ipv4) === 4 && ipv4.startsWith('127.')))
    if (remote) services.policy.require('remoteClients')
    if (peer) services.policy.require('connect')
    if (
      !remote &&
      request.headers.origin &&
      request.headers.origin !== 'null' &&
      request.headers.origin !== 'file://'
    ) {
      let desktopDevelopmentOrigin: string | undefined
      if (process.env.DOVO_RELEASE_DISTRIBUTION === 'desktop' && process.env.VITE_DEV_SERVER_URL) {
        try {
          const url = new URL(process.env.VITE_DEV_SERVER_URL)
          if (url.protocol === 'http:' || url.protocol === 'https:')
            desktopDevelopmentOrigin = url.origin
        } catch {
          // An invalid development URL does not grant an exemption.
        }
      }
      // Origin is a browser classification signal, not authentication. Packaged Electron's
      // file renderer can send an opaque `null` or file origin; the desktop enforces its own policy.
      if (request.headers.origin !== desktopDevelopmentOrigin)
        services.policy.requireClient('local-browser')
    }
  }
  let stopping = false
  let closing: Promise<void> | undefined
  const configuredHosts = [osHostname(), 'host.docker.internal']
  let dns: Awaited<ReturnType<typeof discoverMagicDns>>
  if (!internal && advertise)
    void discoverMagicDns().then((found) => {
      dns = found
      if (found) configuredHosts.push(found.name)
    })
  const connections = new Set<Socket>()
  const requests = new Map<IncomingMessage, Promise<void>>()
  const closeIncompleteConnections = () => {
    if (!stopping) return
    for (const socket of connections) {
      // Keep fully received requests alive until their handler and response finish.
      // Preconnections and partial headers/bodies have no work to drain.
      if (![...requests.keys()].some((request) => request.socket === socket && request.complete))
        socket.destroy()
    }
  }
  let claim: { path: string; nonce: string } | undefined
  const verifyOwnership = async () => {
    const bound = server.address()
    if (!bound || typeof bound === 'string') throw new Error('Runtime listener unavailable.')
    const hosts =
      bound.address === '::'
        ? ['[::1]', '127.0.0.1']
        : bound.address === '0.0.0.0'
          ? ['127.0.0.1']
          : bound.family === 'IPv6'
            ? ['[' + bound.address + ']']
            : [bound.address]
    const check = { path: '/api/listener/' + randomUUID(), nonce: randomUUID() }
    claim = check
    try {
      for (const host of hosts) {
        await new Promise<void>((resolve, reject) => {
          httpGet(
            'http://' + host + ':' + bound.port + check.path,
            { agent: false, signal: AbortSignal.timeout(3000) },
            (response) => {
              response.destroy()
              if (
                response.statusCode === 204 &&
                response.headers['x-dovo-listener'] === check.nonce
              )
                resolve()
              else reject(new Error('Unexpected listener'))
            },
          ).once('error', reject)
        })
      }
    } catch (cause) {
      throw new Error('EADDRINUSE: Port ' + bound.port + ' is occupied. Choose another --port.', {
        cause,
      })
    } finally {
      claim = undefined
    }
  }
  const server = createServer((request, response) => {
    if (claim && request.url === claim.path) {
      response.writeHead(204, { 'x-dovo-listener': claim.nonce })
      response.end()
      return
    }
    if (stopping) {
      response.writeHead(503, {
        Connection: 'close',
      })
      response.end('Runtime is shutting down')
      return
    }
    response.setHeader('Access-Control-Allow-Origin', '*')
    response.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, X-Idempotency-Key, X-Dovo-Mutation-Id, If-None-Match',
    )
    response.setHeader('Access-Control-Expose-Headers', 'ETag')
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS')
    const peer = tunnel?.(request.socket)
    if (tunnel && !peer) {
      response.writeHead(403, { Connection: 'close' })
      response.end('Internet connection is not authorized')
      request.socket.destroy()
      return
    }
    if (!tunnel && !peer && request.headers.host) {
      if (!validateLocalHostHeader(request.headers.host, configuredHosts)) {
        // Also allow explicit custom hostnames configured in runtimeAddresses/sshAddress.
        const prefHost = services.preferences.get().sshAddress?.split('@').pop()?.split(':')[0]
        if (
          !prefHost ||
          !validateLocalHostHeader(request.headers.host, [...configuredHosts, prefHost])
        ) {
          response.writeHead(403, { Connection: 'close' })
          response.end('Disallowed Host header')
          return
        }
      }
    }
    if (request.method === 'OPTIONS') {
      try {
        requireClientAccess(request, peer)
      } catch (error) {
        return json(request, response, error instanceof HttpError ? error.status : 500, {
          error: errorMessage(error),
        })
      }
      response.writeHead(204)
      response.end()
      return
    }
    const finished = new Promise<void>((resolve) => {
      response.once('finish', resolve)
      response.once('close', resolve)
    })
    // Measured until the response finishes, because serializing a large result also holds memory.
    const expensive = expensiveRequestName(request.method, request.url?.split('?')[0] ?? '/')
    if (expensive) void finished.then(memoryAttribution(services).begin(expensive))
    let streamed = false
    let lastPreview = -Infinity
    const preview = (text: string) => {
      const now = performance.now()
      if (response.destroyed || response.writableNeedDrain || now - lastPreview < 80) return
      lastPreview = now
      if (!streamed) {
        response.writeHead(200, {
          'Content-Type': 'application/x-ndjson',
          'Cache-Control': 'no-store',
        })
        streamed = true
      }
      response.write(JSON.stringify({ preview: text }) + '\n')
    }
    const handled = Promise.resolve()
      .then(() => {
        requireClientAccess(request, peer)
        let url: URL
        try {
          url = new URL(request.url ?? '/', 'http://runtime.local')
        } catch {
          throw new HttpError(400, 'Invalid request URL')
        }
        if (verifyingRelease?.() && !(request.method === 'GET' && url.pathname === '/health')) {
          // Existing launchers authenticate with this overview probe before activating a release.
          const authorization = request.headers.authorization
          if (
            request.method === 'GET' &&
            (url.pathname === '/api/runtime/identity' ||
              (url.pathname === '/api/snapshot' && url.searchParams.get('scope') === 'overview')) &&
            authorization?.startsWith('Bearer ')
          ) {
            const device = services.devices.authenticate(authorization.slice(7))
            if (device.owner) {
              response.setHeader('Cache-Control', 'no-store')
              return {
                owner: true,
                protocolVersion: RUNTIME_PROTOCOL_VERSION,
                releaseVersion: process.env.DOVO_RELEASE_VERSION,
              }
            }
          }
          response.setHeader('Retry-After', '1')
          throw new HttpError(503, 'Server update is being verified. Try again shortly.')
        }
        if (url.pathname === '/api/agent-tools/mcp' && !peer)
          return handleAgentToolsMcpRequest(services, request, response)
        if (url.pathname.startsWith('/api/mcp/up/') && !peer) {
          let serverId: string
          try {
            serverId = decodeURIComponent(url.pathname.slice('/api/mcp/up/'.length))
          } catch {
            throw new HttpError(400, 'Invalid MCP server ID')
          }
          return handleMcpGatewayUpstream(services, request, response, serverId)
        }
        if (request.method === 'GET' && url.pathname.startsWith(browserDownloadPath))
          return serveBrowserDownload(services, response, url, peer)
        if (
          request.method === 'GET' &&
          url.pathname.startsWith('/api/tasks/files/shared/') &&
          (!peer || peer.deviceId) &&
          !isRunToken(request.headers.authorization?.replace(/^Bearer /, '') ?? '')
        )
          return serveTaskFile(services, response, url, request.headers.range)
        return runClientEffect(
          route(
            request,
            url,
            () =>
              pairingAddresses(
                services.network?.pairingAddress() ?? server.address(),
                undefined,
                dns,
              ),
            internal,
            false,
            peer,
            url.pathname === '/api/desktop/quick-ai' && url.searchParams.get('stream') === '1'
              ? preview
              : undefined,
          ).pipe(Effect.provideService(RuntimeServices, services)),
        )
      })
      .then((result) => {
        completeRequest(request, 200)
        if (response.writableEnded) return
        if (streamed) {
          response.end(JSON.stringify(result))
          return
        }
        return json(request, response, 200, result)
      })
      .catch((error: unknown) => {
        if (response.headersSent) {
          response.destroy(error instanceof Error ? error : undefined)
          return
        }
        const status =
          error instanceof HttpError ? error.status : error instanceof ValidationError ? 400 : 500
        // Schema diagnostics can embed entire submitted values, including credentials.
        const message =
          error instanceof ValidationError ? safeValidationMessage(error) : errorMessage(error)
        completeRequest(request, status, message)
        return json(request, response, status, {
          error: message,
          ...(error instanceof HttpError && error.blockingTaskId
            ? { blockingTaskId: error.blockingTaskId }
            : {}),
          ...(error instanceof HttpError && error.mutationRejected
            ? { mutationRejected: true }
            : {}),
          ...(error instanceof HttpError && error.mutationRetired ? { mutationRetired: true } : {}),
          ...(error instanceof HttpError && error.issues ? { issues: error.issues } : {}),
          ...(error instanceof ValidationError ? { issues: safeValidationIssues(error) } : {}),
        })
      })
    const done = Promise.all([handled, finished])
      .then(() => {})
      .finally(() => {
        requests.delete(request)
        closeIncompleteConnections()
      })
    requests.set(request, done)
    void done.catch((error: unknown) => console.error('Runtime request failed', error))
  })
  if (!internal && advertise) {
    let cachedAddresses: { key: string; at: number; value: string[] } | undefined
    services.runtimeAddresses = () => {
      const listener = services.network?.pairingAddress() ?? server.address()
      const key =
        !listener || typeof listener === 'string'
          ? ''
          : `${listener.family}:${listener.address}:${listener.port}`
      const now = Date.now()
      if (cachedAddresses && cachedAddresses.key === key && now - cachedAddresses.at < 5_000) {
        return cachedAddresses.value
      }
      const value = pairingAddresses(listener, undefined, dns).map((entry) => entry.address)
      cachedAddresses = { key, at: now, value }
      return value
    }
  }
  // Mobile clients reuse idle sockets; closing them sooner than the client's pool races new
  // requests into "network connection was lost". TCP keepalive detects peers that left the LAN/VPN.
  server.keepAliveTimeout = 65_000
  // Bound header arrival and count to reduce slowloris and header-flood exposure while
  // disabling Node's 5-minute default requestTimeout so slow 1 GB uploads and long-running
  // push/install endpoints are not killed mid-stream.
  server.headersTimeout = 15_000
  server.requestTimeout = 0
  server.maxHeadersCount = 64
  server.on('error', (error) => {
    if (server.listening) console.error('Runtime listener error', error)
  })
  server.on('connection', (socket) => {
    socket.setKeepAlive(true, 30_000)
    connections.add(socket)
    socket.once('close', () => connections.delete(socket))
    if (stopping) socket.destroy()
  })
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 128 * 1024,
  })
  sockets.on('error', (error) => console.error('Runtime WebSocket server error', error))
  const forwardSockets = new WebSocketServer({
    noServer: true,
    maxPayload: 16 * 1024 * 1024,
  })
  forwardSockets.on('error', (error) =>
    console.error('Runtime forward WebSocket server error', error),
  )
  // One activity row per keystroke would grow the database with every character typed.
  // Compress sync JSON only: terminal/video transports retain their existing behavior.
  // Keeping server context takeover lets repeated JSON keys, epochs, and tags across
  // streaming deltas compress against the sliding LZ77 window; client frames stay small.
  const syncSockets = new WebSocketServer({
    noServer: true,
    maxPayload: 128 * 1024,
    perMessageDeflate: {
      clientNoContextTakeover: true,
      threshold: 64,
      concurrencyLimit: 4,
      zlibDeflateOptions: { level: 3 },
    },
  })
  syncSockets.on('error', (error) => console.error('Runtime sync WebSocket server error', error))
  // Record terminal input as a count per terminal, at most every few seconds.
  const typed = new Map<string, { characters: number; timer: ReturnType<typeof setTimeout> }>()
  // Several sockets can watch one terminal. Only the one that typed last sets its grid.
  const terminalViewers = createTerminalViewers((terminalId, size) =>
    services.terminals.resize(terminalId, size.cols, size.rows),
  )
  const recordInput = (terminalId: string, characters: number) => {
    const pending = typed.get(terminalId)
    if (pending) {
      pending.characters += characters
      return
    }
    const timer = setTimeout(() => {
      const entry = typed.get(terminalId)
      typed.delete(terminalId)
      if (!entry) return
      try {
        services.activity.add('terminal', terminalId, 'Terminal input', {
          characters: entry.characters,
        })
      } catch (error) {
        console.error('Could not record terminal input', error)
      }
    }, 5_000)
    timer.unref()
    typed.set(terminalId, { characters, timer })
  }
  const localPreviews = new Map<string, number>()
  type AuthenticatedSocket = {
    token: string
    isOwner: boolean
    isRun: boolean
    deviceId?: string
    peer?: PeerOrigin
  }
  const authenticated = new Map<WebSocket, AuthenticatedSocket>()
  const responsive = new WeakSet<WebSocket>()
  let revocations: ReturnType<typeof setInterval> | undefined
  let liveness: ReturnType<typeof setInterval> | undefined
  const needsRevocationPoll = (entry: AuthenticatedSocket) =>
    !entry.isOwner || entry.isRun || !!entry.peer
  const checkRevocations = () => {
    for (const [socket, entry] of authenticated) {
      if (!needsRevocationPoll(entry)) continue
      try {
        authenticateRuntimeOperation(services, entry.token)
        if (entry.peer?.active === false) throw new Error('Internet connection closed')
      } catch {
        socket.close(1008, 'Device revoked')
      }
    }
  }
  const syncSocketTimers = () => {
    let pollNeeded = false
    for (const entry of authenticated.values()) {
      if (needsRevocationPoll(entry)) {
        pollNeeded = true
        break
      }
    }
    if (pollNeeded && !revocations) {
      revocations = setInterval(checkRevocations, 1000)
      revocations.unref()
    } else if (!pollNeeded && revocations) {
      clearInterval(revocations)
      revocations = undefined
    }
    if (authenticated.size > 0 && !liveness) {
      // A phone that sleeps or leaves the network leaves a half-open socket that keeps a
      // terminal attached or a browser capture running. Reap sockets that miss a pong.
      liveness = setInterval(() => {
        for (const socket of authenticated.keys()) {
          if (!responsive.delete(socket)) {
            socket.terminate()
            continue
          }
          try {
            socket.ping()
          } catch {
            socket.terminate()
          }
        }
      }, 30_000)
      liveness.unref()
    } else if (authenticated.size === 0 && liveness) {
      clearInterval(liveness)
      liveness = undefined
    }
  }
  const stopDeviceRevoked = services.devices.subscribeRevoked((deviceId) => {
    for (const [socket, entry] of authenticated) {
      if (entry.deviceId === deviceId) socket.close(1008, 'Device revoked')
    }
  })
  const forget = (client: WebSocket) => {
    if (authenticated.delete(client)) syncSocketTimers()
  }
  const remember = (client: WebSocket, token: string, peer?: PeerOrigin) => {
    const isRun = isRunToken(token)
    let isOwner = false
    let deviceId: string | undefined
    if (!isRun) {
      try {
        const device = services.devices.authenticate(token)
        isOwner = device.owner
        deviceId = device.id
      } catch {
        // Defer handling to revocation check if credential vanished mid-upgrade.
      }
    }
    authenticated.set(client, { token, isOwner, isRun, deviceId, peer })
    responsive.add(client)
    syncSocketTimers()
    client.on('pong', () => responsive.add(client))
    client.on('close', () => forget(client))
    client.on('error', () => forget(client))
  }
  server.on('upgrade', (request, socket, head) => {
    // Raw upgrade sockets lose http.Server's default error listener; prevent client resets
    // during async auth/ticket checks or 401/503 replies from crashing the runtime daemon.
    socket.on('error', () => {})
    if (stopping) {
      socket.destroy()
      return
    }
    if (verifyingRelease?.()) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n')
      return
    }
    const peer = tunnel?.(request.socket)
    const track = (client: WebSocket, token: string) => remember(client, token, peer)
    // A tunnel carries one device: tickets minted by another device's credential are refused.
    const bind = (token: string) => {
      if (!isRunToken(token)) {
        const device = services.devices.authenticate(token)
        if (
          services.peers.internet.contains(device.id) &&
          (!peer || !services.peers.internet.authorized(device.id))
        )
          throw new HttpError(403, 'Account access requires an authorized Dovo Connect tunnel')
      }
      if (!tunnel) return
      const device = isRunToken(token) ? undefined : services.devices.authenticate(token)
      if (!peer?.active || !peer.deviceId || device?.id !== peer.deviceId)
        throw new HttpError(403, 'This internet connection belongs to another device')
    }
    try {
      requireClientAccess(request, peer)
      if (tunnel && !peer?.deviceId)
        throw new HttpError(403, 'Internet connection is not authorized')
      const url = new URL(request.url ?? '/', 'http://runtime.local')
      if (url.pathname === '/ws/remote-desktop/unlock') {
        if (process.platform !== 'darwin' || request.headers['x-dovo-agent-access'] === '1')
          throw new HttpError(
            403,
            'Desktop unlock is available only to paired human clients on macOS',
          )
        const ticket = services.tickets.consume(url.searchParams.get('ticket') ?? '')
        if (isRunToken(ticket.token) || !ticket.resourceId.startsWith('remote-desktop-unlock:'))
          throw new HttpError(403, 'Invalid desktop unlock ticket')
        const device = services.devices.authenticate(ticket.token)
        const id = ticket.resourceId.slice('remote-desktop-unlock:'.length)
        const authorize = () => {
          bind(ticket.token)
          services.remoteDesktop.authorizeUnlock(id, device.id, () =>
            services.devices.authenticate(ticket.token),
          )
        }
        authorize()
        sockets.handleUpgrade(request, socket, head, (client) => {
          track(client, ticket.token)
          attachDesktopUnlockSocket(client, authorize, (close) =>
            services.remoteDesktop.attachUnlock(id, device.id, authorize, close),
          )
        })
        return
      }
      if (url.pathname === '/ws/remote-desktop/stream') {
        if (request.headers['x-dovo-agent-access'] === '1')
          throw new HttpError(403, 'Remote desktop is available only to paired human clients')
        const ticket = services.tickets.consume(url.searchParams.get('ticket') ?? '')
        if (isRunToken(ticket.token) || !ticket.resourceId.startsWith('remote-desktop-stream:'))
          throw new HttpError(403, 'Invalid remote desktop stream ticket')
        const device = services.devices.authenticate(ticket.token)
        const id = ticket.resourceId.slice('remote-desktop-stream:'.length)
        const authorize = () => {
          bind(ticket.token)
          services.remoteDesktop.authorizeStream(id, device.id, () =>
            services.devices.authenticate(ticket.token),
          )
        }
        authorize()
        sockets.handleUpgrade(request, socket, head, (client) => {
          track(client, ticket.token)
          attachRemoteDesktopSocket(client, id, device.id, services.remoteDesktop, authorize)
        })
        return
      }
      if (url.pathname === '/ws/sync') {
        const ticket = services.tickets.consume(url.searchParams.get('ticket') ?? '')
        if (
          ![
            'runtime-sync',
            'runtime-sync-2',
            'runtime-sync-3',
            'runtime-sync-4',
            'runtime-sync-5',
            'runtime-sync-6',
            'runtime-sync-7',
            'runtime-sync-8',
          ].includes(ticket.resourceId)
        )
          throw new HttpError(401, 'Invalid sync ticket')
        services.devices.authenticate(ticket.token)
        bind(ticket.token)
        syncSockets.handleUpgrade(request, socket, head, (client) => {
          track(client, ticket.token)
          attachRuntimeSync(
            client,
            ticket.token,
            services,
            ticket.resourceId !== 'runtime-sync',
            [
              'runtime-sync-3',
              'runtime-sync-4',
              'runtime-sync-5',
              'runtime-sync-6',
              'runtime-sync-7',
              'runtime-sync-8',
            ].includes(ticket.resourceId),
            ticket.syncTasks,
            ticket.pagedHistory,
            ['runtime-sync-5', 'runtime-sync-6', 'runtime-sync-7', 'runtime-sync-8'].includes(
              ticket.resourceId,
            ),
            ticket.settledLimit,
            ['runtime-sync-6', 'runtime-sync-7', 'runtime-sync-8'].includes(ticket.resourceId),
            ['runtime-sync-7', 'runtime-sync-8'].includes(ticket.resourceId),
            ticket.checkpointMetadata,
            ticket.resourceId === 'runtime-sync-8',
            ticket.initialSync,
            ticket.progress === true,
            ticket.deflateFrames === true,
            ticket.threadDeltas === true,
          )
        })
        return
      }
      if (url.pathname === '/ws/mcp-app') {
        const ticket = services.tickets.consume(url.searchParams.get('ticket') ?? '')
        if (!ticket.resourceId.startsWith('mcp-app:') || !ticket.taskId)
          throw new HttpError(401, 'Invalid MCP App ticket')
        services.devices.authenticate(ticket.token)
        bind(ticket.token)
        const taskId = ticket.taskId,
          id = ticket.resourceId.slice('mcp-app:'.length)
        sockets.handleUpgrade(request, socket, head, (client) => {
          track(client, ticket.token)
          try {
            const view = services.mcpApps.attachView(
              taskId,
              id,
              (value) => {
                if (client.readyState !== WebSocket.OPEN || client.bufferedAmount > 1024 * 1024)
                  throw new HttpError(409, 'MCP App view is unavailable')
                client.send(JSON.stringify(value))
              },
              () => {
                services.devices.authenticate(ticket.token)
              },
              () => client.close(1000, 'MCP App view closed'),
            )
            client.on('message', (data) => {
              try {
                const bytes = Buffer.isBuffer(data)
                  ? data
                  : Array.isArray(data)
                    ? Buffer.concat(data)
                    : Buffer.from(data)
                view.receive(JSON.parse(bytes.toString('utf8')))
              } catch {
                view.close()
                client.close(1008, 'Invalid MCP App message')
              }
            })
            client.on('close', view.close)
            client.on('error', view.close)
          } catch {
            client.close(1008, 'MCP App view unavailable')
          }
        })
        return
      }
      if (url.pathname === '/ws/device-host/forward') {
        services.deviceHosts.assertEnabled()
        const ticket = services.deviceHostTickets.consume(url.searchParams.get('ticket') ?? '')
        const device = services.devices.authenticate(ticket.token)
        bind(ticket.token)
        let payload: unknown
        try {
          payload = JSON.parse(ticket.resourceId)
        } catch {
          throw new HttpError(403, 'Invalid device host forward ticket')
        }
        if (
          !payload ||
          typeof payload !== 'object' ||
          !('kind' in payload) ||
          payload.kind !== 'forward' ||
          !('scope' in payload) ||
          typeof payload.scope !== 'string' ||
          !('remotePort' in payload) ||
          typeof payload.remotePort !== 'number' ||
          !Number.isInteger(payload.remotePort) ||
          payload.remotePort < 1 ||
          payload.remotePort > 65535
        )
          throw new HttpError(403, 'Invalid device host forward ticket')
        const exposeToNetwork =
          'exposeToNetwork' in payload && typeof payload.exposeToNetwork === 'boolean'
            ? payload.exposeToNetwork
            : false
        assertForeignDeviceScope(payload.scope, device.id)
        const remotePort = payload.remotePort
        const authorize = () => {
          services.devices.authenticate(ticket.token)
          services.deviceHosts.assertEnabled()
          bind(ticket.token)
        }
        authorize()
        forwardSockets.handleUpgrade(request, socket, head, (client) => {
          track(client, ticket.token)
          attachDeviceHostForwardServer(client, {
            remotePort,
            exposeToNetwork,
            authorize,
          })
        })
        return
      }
      if (url.pathname === '/ws/device-host/simulator') {
        services.deviceHosts.assertEnabled()
        const ticket = services.deviceHostTickets.consume(url.searchParams.get('ticket') ?? '')
        const device = services.devices.authenticate(ticket.token)
        bind(ticket.token)
        const scope = services.hostSimulators.taskId(ticket.resourceId, device.id)
        const authorize = () => {
          services.devices.authenticate(ticket.token)
          assertForeignDeviceScope(
            services.hostSimulators.taskId(ticket.resourceId, device.id),
            device.id,
          )
        }
        authorize()
        sockets.handleUpgrade(request, socket, head, (client) => {
          track(client, ticket.token)
          attachBrowserSocket(
            client,
            scope,
            ticket.token,
            services,
            true,
            ticket.resourceId,
            scope,
            authorize,
          )
        })
        return
      }
      if (url.pathname === '/ws/simulator') {
        services.deviceHosts.assertEnabled()
        const ticket = services.simulatorTickets.consume(url.searchParams.get('ticket') ?? '')
        services.devices.authenticate(ticket.token)
        bind(ticket.token)
        const taskId = services.simulators.taskId(ticket.resourceId)
        services.store.taskSummary(taskId)
        sockets.handleUpgrade(request, socket, head, (client) => {
          track(client, ticket.token)
          attachBrowserSocket(
            client,
            taskId,
            ticket.token,
            services,
            true,
            ticket.resourceId,
            taskId,
            undefined,
            false,
            false,
            url.searchParams.get('control') === 'explicit',
          )
        })
        return
      }
      if (url.pathname === '/ws/preview-tunnel') {
        const ticket = services.tickets.consume(url.searchParams.get('ticket') ?? '')
        if (isRunToken(ticket.token)) throw new HttpError(403, 'A paired device is required.')
        let value: unknown
        try {
          value = JSON.parse(ticket.resourceId)
        } catch {
          throw new HttpError(403, 'Invalid preview tunnel ticket.')
        }
        if (
          !Array.isArray(value) ||
          value.length !== 3 ||
          value[0] !== 'preview-tunnel' ||
          !Schema.is(previewTunnelHostSchema)(value[1]) ||
          typeof value[2] !== 'number' ||
          !Number.isInteger(value[2]) ||
          value[2] < 1 ||
          value[2] > 65535
        )
          throw new HttpError(403, 'Invalid preview tunnel ticket.')
        const [host, port] = [value[1], value[2]]
        const device = services.devices.authenticate(ticket.token)
        bind(ticket.token)
        const active = localPreviews.get(device.id) ?? 0
        if (active >= 64) throw new HttpError(429, 'Too many preview tunnel connections.')
        localPreviews.set(device.id, active + 1)
        const release = () => {
          const remaining = (localPreviews.get(device.id) ?? 1) - 1
          if (remaining) localPreviews.set(device.id, remaining)
          else localPreviews.delete(device.id)
        }
        const origin = host === '::1' ? `http://[::1]:${port}` : `http://${host}:${port}`
        if (stopping || socket.destroyed) {
          release()
          socket.destroy()
          return
        }
        sockets.handleUpgrade(request, socket, head, (client) => {
          track(client, ticket.token)
          client.once('close', release)
          attachLocalPreviewSocket(client, origin)
        })
        return
      }
      if (url.pathname === '/ws/local-preview') {
        const ticket = services.tickets.consume(url.searchParams.get('ticket') ?? '')
        if (isRunToken(ticket.token)) throw new HttpError(403, 'A paired device is required.')
        let value: unknown
        try {
          value = JSON.parse(ticket.resourceId)
        } catch {
          throw new HttpError(403, 'Invalid local preview ticket.')
        }
        if (
          !Array.isArray(value) ||
          value.length !== 3 ||
          value[0] !== 'local-preview' ||
          typeof value[1] !== 'string' ||
          typeof value[2] !== 'string' ||
          !isBrowserLoopbackAddress(value[2]) ||
          !value[2].startsWith('http://')
        )
          throw new HttpError(403, 'Invalid local preview ticket.')
        const [resourceId, expected] = [value[1], value[2]]
        const device = services.devices.authenticate(ticket.token)
        bind(ticket.token)
        const active = localPreviews.get(device.id) ?? 0
        if (active >= 32) throw new HttpError(429, 'Too many local preview connections.')
        localPreviews.set(device.id, active + 1)
        const release = () => {
          const remaining = (localPreviews.get(device.id) ?? 1) - 1
          if (remaining) localPreviews.set(device.id, remaining)
          else localPreviews.delete(device.id)
        }
        void services.browsers
          .localPreviewOrigin(resourceId)
          .then((origin) => {
            services.devices.authenticate(ticket.token)
            if (origin !== expected || stopping || socket.destroyed)
              throw new Error('Preview changed')
            sockets.handleUpgrade(request, socket, head, (client) => {
              track(client, ticket.token)
              client.once('close', release)
              attachLocalPreviewSocket(client, origin)
            })
          })
          .catch(() => {
            release()
            socket.destroy()
          })
        return
      }
      if (url.pathname === '/ws/browser') {
        const ticket = services.browserTickets.consume(url.searchParams.get('ticket') ?? '')
        services.devices.authenticate(ticket.token)
        bind(ticket.token)
        if (ticket.taskId !== STUDIO_BROWSER_SCOPE)
          services.store.taskSummary(ticket.taskId ?? ticket.resourceId)
        sockets.handleUpgrade(request, socket, head, (client) => {
          track(client, ticket.token)
          attachBrowserSocket(
            client,
            ticket.taskId ?? ticket.resourceId,
            ticket.token,
            services,
            url.searchParams.get('frames') === 'binary-v1',
            undefined,
            ticket.resourceId,
            undefined,
            url.searchParams.get('metrics') === '1',
            url.searchParams.get('interaction') === '1',
            url.searchParams.get('control') === 'explicit',
          )
        })
        return
      }
      if (url.pathname !== '/ws/terminal') throw new HttpError(404, 'Not found')
      const ticket = services.tickets.consume(url.searchParams.get('ticket') ?? '')
      bind(ticket.token)
      if (isRunToken(ticket.token)) authorizeRunTerminal(services, ticket.token, ticket.resourceId)
      else services.devices.authenticate(ticket.token)
      services.terminals.get(ticket.resourceId)
      sockets.handleUpgrade(request, socket, head, (client) => {
        track(client, ticket.token)
        services.activity.add('terminal', ticket.resourceId, 'Terminal connected')
        const binary = url.searchParams.get('stream') === 'binary-v1'
        // Isolate slow remote/mobile viewers from pausing the shared PTY: BinaryTerminalStream
        // enforces per-viewer queue caps and stale-client disconnect independently without
        // calling `session.process.pause()` on fast subscribers or running commands.
        const stream = binary ? new BinaryTerminalStream(client) : undefined
        const detach = stream
          ? services.terminals.attachScreen(
              ticket.resourceId,
              (data) => stream.replay(data),
              (data) => stream.data(data),
            )
          : services.terminals.attach(ticket.resourceId, (data) => {
              if (client.readyState !== WebSocket.OPEN) return
              if (client.bufferedAmount > 2 * 1024 * 1024)
                client.close(1013, 'Terminal client is too slow')
              else client.send(data)
            })
        const viewer = terminalViewers.join(ticket.resourceId)
        let paste: { chunks: string[]; length: number } | undefined
        const leave = () => {
          try {
            viewer.leave()
          } catch {
            // The terminal is gone, so there is no grid left to hand over.
          }
        }
        client.on('message', (raw) => {
          try {
            if (isRunToken(ticket.token))
              authorizeRunTerminal(services, ticket.token, ticket.resourceId)
            else services.devices.authenticate(ticket.token)
          } catch {
            stream?.stop()
            client.close(1008, 'Device authentication required')
            return
          }
          try {
            const input = decode(
              terminalInputSchema,
              JSON.parse(
                (Array.isArray(raw)
                  ? Buffer.concat(raw)
                  : Buffer.isBuffer(raw)
                    ? raw
                    : Buffer.from(raw)
                ).toString(),
              ),
            )
            if (input.type === 'ping') {
              // Binary control frames cannot be confused with raw terminal text.
              if (stream) stream.pong(input.nonce)
              else
                client.send(JSON.stringify({ type: 'pong', nonce: input.nonce }), { binary: true })
            } else if (input.type === 'ack') {
              if (!stream) throw new Error('Unexpected terminal acknowledgement')
              stream.ack(input.bytes)
            } else if (input.type === 'input') {
              let data = input.data
              if (input.paste) {
                if (input.paste === 'start') paste = { chunks: [], length: 0 }
                if (!paste) throw new Error('Terminal paste did not start')
                paste.length += data.length
                if (paste.length > 4 * 1024 * 1024) {
                  paste = undefined
                  stream?.stop()
                  client.close(1009, 'Terminal paste is too large. Paste it in smaller sections.')
                  return
                }
                paste.chunks.push(data)
                if (input.paste !== 'end') return
                data = paste.chunks.join('')
              }
              // An unfinished paste never writes partial escape sequences to the terminal.
              paste = undefined
              recordInput(ticket.resourceId, data.length)
              viewer.input()
              try {
                services.terminals.input(ticket.resourceId, data)
              } catch (error) {
                // A holder outage refuses input and notes it on the terminal. Keep the viewer.
                if (!(error instanceof HttpError && error.status === 503)) throw error
              }
            } else viewer.resize(input.cols, input.rows)
          } catch {
            stream?.stop()
            client.close(1008, 'Invalid terminal request')
          }
        })
        client.on('error', () => {
          stream?.stop()
          detach()
          leave()
          forget(client)
        })
        client.on('close', () => {
          stream?.stop()
          detach()
          leave()
          forget(client)
        })
      })
    } catch {
      if (!socket.destroyed) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
        socket.destroy()
      }
    }
  })
  const closeSockets = () => {
    stopDeviceRevoked()
    if (revocations) {
      clearInterval(revocations)
      revocations = undefined
    }
    if (liveness) {
      clearInterval(liveness)
      liveness = undefined
    }
    for (const { timer } of typed.values()) clearTimeout(timer)
    typed.clear()
    for (const socket of authenticated.keys()) socket.terminate()
    authenticated.clear()
    sockets.close()
    forwardSockets.close()
    syncSockets.close()
  }
  if (!tunnel) {
    server.on('listening', () => {
      const addr = server.address()
      if (addr && typeof addr !== 'string')
        services.setLocalHttpOrigin(`http://127.0.0.1:${addr.port}`)
    })
  }
  return {
    server,
    verifyOwnership,
    closeSockets,
    close: () => {
      if (closing) return closing
      stopping = true
      const closed = new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      )
      closeSockets()
      closeIncompleteConnections()
      // A client that stopped reading (phone backgrounded mid-download) never lets its
      // response finish. Bound the drain so shutdown cannot wait on that socket forever.
      const grace = setTimeout(() => {
        for (const socket of connections) socket.destroy()
      }, 15_000)
      grace.unref()
      // A disconnected client does not cancel its asynchronous route handler.
      // Keep services and SQLite available until those handlers have settled too.
      closing = Promise.all([closed, ...requests.values()])
        .then(() => {})
        .finally(() => clearTimeout(grace))
      return closing
    },
  }
}
