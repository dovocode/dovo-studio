import { createReadStream } from 'node:fs'
import { spawn } from 'node:child_process'
import { basename, dirname } from 'node:path'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { WebSocket } from 'ws'
import { Schema } from 'effect'
import {
  decode,
  decodeBrowserFrame,
  deviceHostTransport,
  remoteBrowserMessageSchema,
  mutableStruct,
  type DeviceHost,
  type PreviewDevice,
} from '@dovo/protocol'
import type { NativeSimulator } from './simulator-native.js'
import { openTunnel, stopSsh } from './device-host-ssh.js'
import { HttpError } from '../errors.js'
import { sameDeviceHostConnection } from './device-host-settings.js'

type Tunnel = Awaited<ReturnType<typeof openTunnel>>
type HostEndpoint = {
  hostname: string
  port: number
  address: string
  direct: boolean
}

const remoteOpenSchema = mutableStruct({
  id: Schema.String,
  ticket: Schema.String,
  screenPoints: Schema.optional(mutableStruct({ width: Schema.Number, height: Schema.Number })),
})

function directEndpoint(host: DeviceHost): HostEndpoint {
  const runtime = new URL(host.runtimeAddress)
  const port = Number(runtime.port) || (runtime.protocol === 'https:' ? 443 : 80)
  return {
    hostname: runtime.hostname.replace(/^\[|\]$/g, ''),
    port,
    address: runtime.origin,
    direct: true,
  }
}

export class DeviceHostClient {
  private tunnels = new Map<
    string,
    {
      host: DeviceHost
      pending: Promise<Tunnel>
      users: number
      idle?: ReturnType<typeof setTimeout>
    }
  >()
  private disposed = false

  async acquire(host: DeviceHost): Promise<{ endpoint: HostEndpoint; release: () => void }> {
    if (this.disposed) throw new HttpError(503, 'Runtime is shutting down')
    if (deviceHostTransport(host) === 'direct') {
      return { endpoint: directEndpoint(host), release: () => {} }
    }
    let entry = this.tunnels.get(host.id)
    if (
      entry &&
      (!sameDeviceHostConnection(entry.host, host) ||
        entry.host.identityFile !== host.identityFile ||
        entry.host.token !== host.token)
    ) {
      if (entry.users)
        throw new HttpError(
          409,
          'Device host connection changed; wait for its previous connection to close',
        )
      // Remove synchronously so concurrent acquisitions cannot reuse stale credentials.
      void this.closeHost(host.id).catch((error) =>
        console.warn('SSH tunnel cleanup failed', error),
      )
      entry = undefined
    }
    if (!entry) {
      entry = { host: { ...host }, pending: openTunnel(host), users: 0 }
      this.tunnels.set(host.id, entry)
      const current = entry
      void entry.pending
        .then((tunnel) => {
          tunnel.child.once('exit', () => {
            clearTimeout(current.idle)
            if (this.tunnels.get(host.id) === current) this.tunnels.delete(host.id)
          })
        })
        .catch(() => {
          if (this.tunnels.get(host.id) === current) this.tunnels.delete(host.id)
        })
    }
    clearTimeout(entry.idle)
    entry.users++
    let released = false
    const release = () => {
      if (released) return
      released = true
      entry.users--
      if (entry.users || this.tunnels.get(host.id) !== entry) return
      entry.idle = setTimeout(() => {
        void this.closeHost(host.id).catch((error) =>
          console.warn('SSH tunnel cleanup failed', error),
        )
      }, 60000)
      entry.idle.unref()
    }
    try {
      const tunnel = await entry.pending
      return {
        endpoint: {
          hostname: '127.0.0.1',
          port: tunnel.port,
          address: tunnel.address,
          direct: false,
        },
        release,
      }
    } catch (error) {
      release()
      throw error
    }
  }

  directSocketUrl(host: DeviceHost, pathAndQuery: string): string {
    const runtime = new URL(host.runtimeAddress)
    const url = new URL(pathAndQuery, runtime.origin)
    url.protocol = runtime.protocol === 'https:' ? 'wss:' : 'ws:'
    return url.href
  }

  async request(
    host: DeviceHost,
    path: string,
    input: unknown = {},
    signal?: AbortSignal,
    authorize?: () => void,
  ): Promise<unknown> {
    authorize?.()
    signal?.throwIfAborted()
    if (!host.token)
      throw new HttpError(409, 'Pair this device host and save its device token first')
    const lease = await this.acquire(host)
    try {
      authorize?.()
      signal?.throwIfAborted()
      return await this.call(host, lease.endpoint, path, input, signal)
    } finally {
      lease.release()
    }
  }

  /** Streams a staged .apk file or .app tar.gz archive directly over HTTP(S) without SSH/scp. */
  async uploadArtifactDirect(
    host: DeviceHost,
    taskId: string,
    uploadId: string,
    filePath: string,
    directory: boolean,
    signal?: AbortSignal,
    authorize?: () => void,
  ): Promise<void> {
    authorize?.()
    signal?.throwIfAborted()
    if (!host.token)
      throw new HttpError(409, 'Pair this device host and save its device token first')
    const endpoint = directEndpoint(host)
    const runtime = new URL(host.runtimeAddress)
    const format = directory ? 'tar.gz' : 'raw'
    const path = `/api/device-host/upload/data?id=${encodeURIComponent(uploadId)}&taskId=${encodeURIComponent(taskId)}&format=${format}`

    await new Promise<void>((resolve, reject) => {
      let settled = false
      const done = (error?: Error) => {
        if (settled) return
        settled = true
        if (error) reject(error)
        else resolve()
      }

      const req = (runtime.protocol === 'https:' ? httpsRequest : httpRequest)(
        {
          hostname: endpoint.hostname,
          port: endpoint.port,
          path,
          method: 'POST',
          signal,
          servername: runtime.hostname.replace(/^\[|\]$/g, ''),
          headers: {
            Host: runtime.host,
            Authorization: `Bearer ${host.token}`,
            'Content-Type': directory ? 'application/gzip' : 'application/octet-stream',
          },
        },
        (response) => {
          const chunks: Buffer[] = []
          response.on('data', (chunk: Buffer) => chunks.push(chunk))
          response.on('error', (error) => done(error))
          response.on('end', () => {
            if (!response.statusCode || response.statusCode >= 400) {
              const status = response.statusCode ?? 502
              let message = `Direct artifact upload failed (${status})`
              try {
                const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString())
                if (
                  parsed &&
                  typeof parsed === 'object' &&
                  'error' in parsed &&
                  typeof parsed.error === 'string'
                ) {
                  message = parsed.error.replaceAll(host.token!, '[redacted]').slice(0, 2000)
                }
              } catch {
                // Keep default status message.
              }
              const missingEndpoint = status === 404 && message !== 'Artifact staging expired'
              done(
                new HttpError(
                  missingEndpoint ? 409 : status,
                  missingEndpoint
                    ? 'Update the destination Dovo runtime to support direct artifact uploads, or switch this device host to SSH.'
                    : message,
                ),
              )
              return
            }
            done()
          })
        },
      )

      req.setTimeout(180000, () =>
        req.destroy(new HttpError(504, 'Direct artifact upload timed out after 180 seconds')),
      )
      req.on('error', (error) =>
        done(
          error instanceof HttpError
            ? error
            : new HttpError(502, 'Could not upload artifact to the paired runtime'),
        ),
      )

      if (directory) {
        const tar = spawn('tar', ['-czf', '-', '-C', dirname(filePath), basename(filePath)], {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
        let stderr = ''
        tar.stderr.on('data', (chunk: Buffer) => {
          stderr = (stderr + chunk.toString()).slice(-4096)
        })
        tar.on('error', () => {
          req.destroy(new HttpError(502, 'Could not package .app bundle with tar'))
        })
        tar.on('exit', (code) => {
          if (code && !settled) {
            req.destroy(
              new HttpError(
                502,
                `Packaging .app bundle failed${stderr ? `: ${stderr.trim()}` : ''}`,
              ),
            )
          }
        })
        const onAbort = () => tar.kill('SIGTERM')
        signal?.addEventListener('abort', onAbort, { once: true })
        req.once('close', () => {
          signal?.removeEventListener('abort', onAbort)
          if (tar.exitCode === null && tar.signalCode === null) tar.kill('SIGTERM')
        })
        tar.stdout.pipe(req)
      } else {
        const stream = createReadStream(filePath)
        stream.on('error', () =>
          req.destroy(new HttpError(502, 'Could not read staged .apk artifact')),
        )
        stream.pipe(req)
      }
    })
  }

  private call(
    host: DeviceHost,
    endpoint: HostEndpoint,
    path: string,
    input: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const runtime = new URL(host.runtimeAddress)
    const payload = Buffer.from(JSON.stringify(input))
    return new Promise((resolve, reject) => {
      const request = (runtime.protocol === 'https:' ? httpsRequest : httpRequest)(
        {
          hostname: endpoint.hostname,
          port: endpoint.port,
          path,
          method: 'POST',
          signal,
          servername: runtime.hostname.replace(/^\[|\]$/g, ''),
          headers: {
            Host: runtime.host,
            Authorization: `Bearer ${host.token}`,
            'Content-Type': 'application/json',
            'Content-Length': payload.length,
          },
        },
        (response) => {
          let size = 0
          const chunks: Buffer[] = []
          response.on('data', (chunk: Buffer) => {
            size += chunk.length
            if (size > 16 * 1024 * 1024)
              response.destroy(new HttpError(502, 'Device host response exceeds limit'))
            else chunks.push(chunk)
          })
          response.on('error', reject)
          response.on('end', () => {
            try {
              if (!response.statusCode || response.statusCode >= 400) {
                const status = response.statusCode ?? 502
                let message = `Device host request failed (${status})`
                try {
                  const value: unknown = JSON.parse(Buffer.concat(chunks).toString())
                  if (
                    value &&
                    typeof value === 'object' &&
                    'error' in value &&
                    typeof value.error === 'string'
                  )
                    message = value.error.replaceAll(host.token!, '[redacted]').slice(0, 2000)
                } catch {
                  /* Older runtimes may return a non-JSON error. Preserve the status. */
                }
                throw new HttpError(
                  status,
                  status === 401
                    ? 'Device host pairing token was rejected. Pair again or update its token.'
                    : message,
                )
              }
              resolve(JSON.parse(Buffer.concat(chunks).toString()))
            } catch (error) {
              reject(error)
            }
          })
        },
      )
      const nativeUi =
        path === '/api/device-host/action' &&
        input &&
        typeof input === 'object' &&
        'action' in input &&
        (input.action === 'ui_snapshot' ||
          input.action === 'ui_tap' ||
          input.action === 'ui_wait' ||
          input.action === 'wait_ready')
      request.setTimeout(
        nativeUi
          ? 150000
          : path === '/api/device-host/deploy'
            ? 25 * 60 * 1000
            : path === '/api/device-host/install'
              ? 300000
              : path === '/api/device-host/open'
                ? // Targeted discovery, a cold native helper build and first-frame readiness.
                  300000
                : path === '/api/device-host/devices'
                  ? 120000
                  : 60000,
        () => request.destroy(new HttpError(504, 'Device host request timed out')),
      )
      request.on('error', (error) =>
        reject(
          error instanceof HttpError
            ? error
            : new HttpError(
                502,
                endpoint.direct
                  ? 'Could not reach the paired runtime over the network'
                  : 'Could not reach the paired runtime through SSH',
              ),
        ),
      )
      request.end(payload)
    })
  }

  async driver(
    host: DeviceHost,
    taskId: string,
    device: PreviewDevice,
    authorize?: () => void,
    signal?: AbortSignal,
  ): Promise<NativeSimulator> {
    if (!host.token)
      throw new HttpError(409, 'Pair this device host and save its device token first')
    let opened = decode(
      remoteOpenSchema,
      await this.request(
        host,
        '/api/device-host/open',
        { taskId, id: device.id },
        signal,
        authorize,
      ),
    )
    let socket: WebSocket | undefined
    let stopped = true
    let closed = false
    let generation = 0
    const invoke = (path: string, extra = {}) =>
      this.request(host, `/api/device-host/${path}`, { taskId, id: opened.id, ...extra })
    const stop = () => {
      stopped = true
      generation++
      socket?.close()
      socket = undefined
    }
    return {
      screenPoints: opened.screenPoints ? () => opened.screenPoints! : undefined,
      start: (frame, report) => {
        stop()
        stopped = false
        const current = ++generation
        const fail = (error: Error) => {
          if (!stopped && !closed && current === generation) report(error)
        }
        // Each attachment needs a fresh, single-use ticket; reconnect reuses the owned session.
        void this.acquire(host)
          .then(async (streamLease) => {
            let attached = false
            try {
              if (stopped || closed || current !== generation) return
              const ticket = decode(
                remoteOpenSchema,
                await this.call(host, streamLease.endpoint, '/api/device-host/open', {
                  taskId,
                  id: device.id,
                }),
              )
              if (closed) {
                await this.request(host, '/api/device-host/close', { taskId, id: ticket.id })
                return
              }
              opened = ticket
              if (stopped || current !== generation) return
              const runtime = new URL(host.runtimeAddress)
              const url = new URL(
                `/ws/device-host/simulator?ticket=${encodeURIComponent(ticket.ticket)}`,
                streamLease.endpoint.address,
              )
              url.protocol = runtime.protocol === 'https:' ? 'wss:' : 'ws:'
              const options = {
                servername: runtime.hostname.replace(/^\[|\]$/g, ''),
                headers: { Host: runtime.host },
                handshakeTimeout: 10000,
                maxPayload: 16 * 1024 * 1024,
              }
              const client = (socket = new WebSocket(url, options))
              client.once('close', streamLease.release)
              attached = true
              client.on('message', (raw, binary) => {
                if (stopped || closed || current !== generation) return
                try {
                  const buffer = Array.isArray(raw)
                    ? Buffer.concat(raw)
                    : Buffer.isBuffer(raw)
                      ? raw
                      : Buffer.from(raw)
                  if (binary) {
                    const packet = decodeBrowserFrame(Uint8Array.from(buffer).buffer)
                    frame({
                      type: 'frame',
                      width: packet.width,
                      height: packet.height,
                      data: packet.data,
                    })
                    client.send(JSON.stringify({ type: 'frameAck', sequence: packet.sequence }))
                  } else {
                    const message = decode(
                      remoteBrowserMessageSchema,
                      JSON.parse(buffer.toString()),
                    )
                    if (message.type === 'error' || message.type === 'closed') {
                      fail(new Error(message.message.replaceAll(host.token!, '[redacted]')))
                      client.close()
                    }
                  }
                } catch {
                  fail(new Error('Invalid device host stream message'))
                  client.close()
                }
              })
              client.on('error', () => fail(new Error('Device host simulator stream failed')))
              client.on('close', () => fail(new Error('Device host simulator stream disconnected')))
            } finally {
              if (!attached) streamLease.release()
            }
          })
          .catch((error: Error) => fail(error))
        return stop
      },
      input: async (input, authorize, signal) => {
        if (closed) throw new HttpError(404, 'Device host simulator preview closed')
        await this.request(
          host,
          '/api/device-host/input',
          { taskId, id: opened.id, input },
          signal,
          authorize,
        )
      },
      release: async () => {
        if (!closed) await invoke('release')
      },
      close: async () => {
        if (closed) return
        closed = true
        stop()
        await invoke('close')
      },
    }
  }

  async closeHost(id: string) {
    const entry = this.tunnels.get(id)
    if (!entry) return
    this.tunnels.delete(id)
    clearTimeout(entry.idle)
    const result = await Promise.allSettled([entry.pending])
    if (result[0].status === 'fulfilled') await stopSsh(result[0].value.child)
  }

  async dispose() {
    this.disposed = true
    await Promise.all([...this.tunnels.keys()].map((id) => this.closeHost(id)))
  }
}
