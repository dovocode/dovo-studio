import { performance } from 'node:perf_hooks'
import { WebSocket } from 'ws'
import {
  decodeResult,
  encodeRemoteDesktopFrame,
  remoteDesktopStreamClientMessageSchema,
  type RemoteDesktopQuality,
  type RemoteDesktopStreamServerMessage,
} from '@dovo/protocol'
import type { RemoteDesktop } from '../../computer-use/remote-desktop.js'
import { errorMessage, HttpError } from '../../errors.js'

const MAX_IN_FLIGHT = 2
const IN_FLIGHT_STALE_MS = 10_000
const ACTIVE_INTERVAL_MS = 65
const IDLE_BACKOFF_MS = [140, 280, 500, 750]
const LOCKED_INTERVAL_MS = 1500
const HIDDEN_KEEPALIVE_MS = 4000

/** Adaptive binary WebSocket stream for one active human RemoteDesktop session. */
export function attachRemoteDesktopSocket(
  client: WebSocket,
  sessionId: string,
  deviceId: string,
  remoteDesktop: RemoteDesktop,
  authorize: () => void,
) {
  let closed = false
  let visible = true
  let quality: RemoteDesktopQuality = remoteDesktop.status()?.quality ?? 'auto'
  let sequence = 0
  let unchangedStreak = 0
  let needsDetail = false
  let forceSendNext = true
  let timer: ReturnType<typeof setTimeout> | undefined
  let capturing = false
  let wakePending = false
  let resumedAt = performance.now()
  let transportMs: number | undefined
  let lastEncodeMs = 0
  let lastMaxDimension = 1600
  let lastFrameBytes = 0
  let lastCodec: 'webp' | 'jpeg' = 'webp'
  let framesSentInWindow = 0
  let statsWindowStart = performance.now()
  let lastStatsAt = statsWindowStart
  let commandCount = 0
  let commandWindowStart = Date.now()
  let commandChain: Promise<void> = Promise.resolve()
  const inFlight = new Map<number, { sentAt: number; bytes: number }>()

  const sendJson = (message: RemoteDesktopStreamServerMessage) => {
    if (closed || client.readyState !== WebSocket.OPEN) return
    client.send(JSON.stringify(message))
  }

  let detach = () => {}
  const close = (code = 1000, reason = 'Desktop stream closed') => {
    if (closed) return
    closed = true
    clearTimeout(timer)
    timer = undefined
    inFlight.clear()
    detach()
    if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING)
      client.close(code, reason)
  }

  detach = remoteDesktop.attachStream(sessionId, deviceId, authorize, () => {
    sendJson({ type: 'closed', reason: 'Desktop session ended.' })
    close(1000, 'Desktop session ended')
  })

  const schedule = (delayMs: number) => {
    if (closed) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      void pump()
    }, delayMs)
    timer.unref?.()
  }

  const wake = () => {
    if (closed) return
    unchangedStreak = 0
    needsDetail = false
    if (capturing) wakePending = true
    else schedule(0)
  }

  const emitStatsIfDue = () => {
    const now = performance.now()
    if (now - lastStatsAt < 1000) return
    const elapsedSec = Math.max(0.001, (now - statsWindowStart) / 1000)
    const fps = +(framesSentInWindow / elapsedSec).toFixed(1)
    framesSentInWindow = 0
    statsWindowStart = now
    lastStatsAt = now
    sendJson({
      type: 'stats',
      fps,
      transportMs: Math.round(transportMs ?? 0),
      encodeMs: +lastEncodeMs.toFixed(1),
      quality,
      codec: lastCodec,
      maxDimension: lastMaxDimension,
      frameBytes: lastFrameBytes,
    })
  }

  const pump = async () => {
    if (closed || capturing) return
    if (client.readyState !== WebSocket.OPEN) {
      close()
      return
    }
    try {
      authorize()
      remoteDesktop.touch(sessionId, deviceId, authorize)
    } catch (error) {
      sendJson({ type: 'error', message: errorMessage(error), fatal: true })
      close(1008, 'Unauthorized')
      return
    }
    if (!visible) {
      schedule(HIDDEN_KEEPALIVE_MS)
      return
    }
    const now = performance.now()
    for (const [seq, entry] of inFlight) {
      if (now - Math.max(entry.sentAt, resumedAt) > IN_FLIGHT_STALE_MS) inFlight.delete(seq)
    }
    if (inFlight.size >= MAX_IN_FLIGHT || client.bufferedAmount > 256 * 1024) {
      schedule(25)
      return
    }
    capturing = true
    wakePending = false
    try {
      const sendDetail = needsDetail && unchangedStreak >= 2 && quality === 'auto'
      const result = await remoteDesktop.streamFrame(sessionId, deviceId, authorize, {
        quality,
        format: 'webp',
        transportMs,
        detail: sendDetail,
        skipIfUnchanged: !forceSendNext && !sendDetail,
      })
      if (closed) return
      if (result.kind === 'locked') {
        forceSendNext = true
        unchangedStreak = 0
        sendJson({ type: 'session', session: result.session })
        schedule(LOCKED_INTERVAL_MS)
        return
      }
      if (result.kind === 'unchanged') {
        unchangedStreak++
        const backoff =
          IDLE_BACKOFF_MS[Math.min(IDLE_BACKOFF_MS.length - 1, unchangedStreak - 1)] ?? 750
        emitStatsIfDue()
        schedule(backoff)
        return
      }
      forceSendNext = false
      if (sendDetail) needsDetail = false
      else if (quality === 'auto' && !result.frame.detail && result.frame.maxDimension < 1600)
        needsDetail = true
      unchangedStreak = 0
      const seq = ++sequence
      const packet = encodeRemoteDesktopFrame({
        sequence: seq,
        frameId: result.frame.id,
        width: result.frame.width,
        height: result.frame.height,
        mimeType: result.frame.mimeType,
        detail: result.frame.detail,
        data: result.frame.data,
      })
      lastEncodeMs = result.frame.encodeMs
      lastMaxDimension = result.frame.maxDimension
      lastFrameBytes = result.frame.data.byteLength
      lastCodec = result.frame.mimeType === 'image/webp' ? 'webp' : 'jpeg'
      framesSentInWindow++
      inFlight.set(seq, { sentAt: performance.now(), bytes: packet.byteLength })
      if (result.session) sendJson({ type: 'session', session: result.session })
      client.send(packet, (error) => {
        if (error) close(1011, 'Stream write failed')
      })
      emitStatsIfDue()
      schedule(ACTIVE_INTERVAL_MS)
    } catch (error) {
      if (closed) return
      const fatal = error instanceof HttpError && [401, 403, 410].includes(error.status)
      sendJson({ type: 'error', message: errorMessage(error), fatal })
      if (fatal) close(1008, errorMessage(error).slice(0, 120))
      else schedule(750)
    } finally {
      capturing = false
      if (wakePending && !closed && visible) {
        wakePending = false
        schedule(0)
      }
    }
  }

  client.on('message', (raw, isBinary) => {
    if (closed || isBinary) return
    let parsed: unknown
    try {
      const data = Array.isArray(raw)
        ? Buffer.concat(raw)
        : Buffer.isBuffer(raw)
          ? raw
          : Buffer.from(raw)
      parsed = JSON.parse(data.toString('utf8'))
    } catch {
      sendJson({ type: 'error', message: 'Invalid remote desktop message.' })
      return
    }
    const decoded = decodeResult(remoteDesktopStreamClientMessageSchema, parsed)
    if (!decoded.success) {
      sendJson({ type: 'error', message: 'Unsupported remote desktop stream command.' })
      return
    }
    const message = decoded.data
    try {
      authorize()
    } catch (error) {
      sendJson({ type: 'error', message: errorMessage(error), fatal: true })
      close(1008, 'Unauthorized')
      return
    }
    if (message.type === 'ack') {
      const sent = inFlight.get(message.sequence)
      if (sent) {
        inFlight.delete(message.sequence)
        const sample = Math.max(0, performance.now() - sent.sentAt - (message.decodeMs ?? 0))
        transportMs = transportMs === undefined ? sample : transportMs * 0.75 + sample * 0.25
        if (!capturing && visible && unchangedStreak === 0) schedule(10)
      }
      return
    }
    if (Date.now() - commandWindowStart > 1000) {
      commandCount = 0
      commandWindowStart = Date.now()
    }
    if (++commandCount > 120) {
      sendJson({ type: 'error', message: 'Too many desktop commands.' })
      return
    }
    if (message.type === 'visibility') {
      visible = message.visible
      if (visible) {
        resumedAt = performance.now()
        forceSendNext = true
        wake()
      }
      return
    }
    if (message.type === 'quality') {
      try {
        quality = message.quality
        const session = remoteDesktop.setQuality(sessionId, deviceId, quality, authorize)
        sendJson({ type: 'session', session })
        forceSendNext = true
        wake()
      } catch (error) {
        sendJson({ type: 'error', message: errorMessage(error) })
      }
      return
    }
    if (message.type === 'refresh') {
      forceSendNext = true
      wake()
      return
    }
    // Serialize mutating & driver commands in arrival order without blocking ACKs.
    commandChain = commandChain.then(async () => {
      if (closed) return
      try {
        if (message.type === 'control') {
          const result = await remoteDesktop.streamCommand(sessionId, deviceId, authorize, message)
          sendJson({ type: 'session', session: result.session })
          return
        }
        if (message.type === 'input') {
          const result = await remoteDesktop.streamCommand(sessionId, deviceId, authorize, message)
          if (result.locked) {
            sendJson({ type: 'session', session: result.session })
            return
          }
          forceSendNext = true
          sendJson({ type: 'action-result', requestId: message.requestId, ok: true })
          wake()
          return
        }
        if (message.type === 'clipboard-read') {
          const result = await remoteDesktop.streamCommand(sessionId, deviceId, authorize, {
            type: 'clipboard-read',
          })
          if (result.locked) {
            sendJson({ type: 'session', session: result.session })
            return
          }
          sendJson({
            type: 'clipboard',
            requestId: message.requestId,
            text: result.clipboard?.text ?? null,
            types: result.clipboard?.types ?? [],
          })
          return
        }
        if (message.type === 'clipboard-write') {
          const result = await remoteDesktop.streamCommand(sessionId, deviceId, authorize, {
            type: 'clipboard-write',
            text: message.text,
          })
          if (result.locked) {
            sendJson({ type: 'session', session: result.session })
            return
          }
          sendJson({ type: 'action-result', requestId: message.requestId, ok: true })
          return
        }
        if (message.type === 'windows') {
          const result = await remoteDesktop.streamCommand(sessionId, deviceId, authorize, {
            type: 'windows',
          })
          if (result.locked) {
            sendJson({ type: 'session', session: result.session })
            return
          }
          sendJson({
            type: 'windows',
            requestId: message.requestId,
            windows: result.windows ?? [],
          })
          return
        }
        if (message.type === 'apps') {
          const result = await remoteDesktop.streamCommand(sessionId, deviceId, authorize, {
            type: 'apps',
          })
          if (result.locked) {
            sendJson({ type: 'session', session: result.session })
            return
          }
          sendJson({ type: 'apps', requestId: message.requestId, apps: result.apps ?? [] })
          return
        }
        if (message.type === 'focus-window') {
          const result = await remoteDesktop.streamCommand(sessionId, deviceId, authorize, {
            type: 'focus-window',
            pid: message.pid,
            windowId: message.windowId,
          })
          if (result.locked) {
            sendJson({ type: 'session', session: result.session })
            return
          }
          forceSendNext = true
          sendJson({ type: 'action-result', requestId: message.requestId, ok: true })
          wake()
          return
        }
        if (message.type === 'launch-app') {
          const result = await remoteDesktop.streamCommand(sessionId, deviceId, authorize, {
            type: 'launch-app',
            name: message.name,
            bundleId: message.bundleId,
            launchPath: message.launchPath,
          })
          if (result.locked) {
            sendJson({ type: 'session', session: result.session })
            return
          }
          forceSendNext = true
          sendJson({ type: 'action-result', requestId: message.requestId, ok: true })
          wake()
        }
      } catch (error) {
        if (closed) return
        const requestId = 'requestId' in message ? message.requestId : undefined
        const msg = errorMessage(error)
        if (requestId) sendJson({ type: 'action-result', requestId, ok: false, error: msg })
        sendJson({
          type: 'error',
          message: msg,
          ...(requestId ? { requestId } : {}),
          fatal: error instanceof HttpError && [401, 403, 410].includes(error.status),
        })
        if (error instanceof HttpError && [401, 403, 410].includes(error.status))
          close(1008, msg.slice(0, 120))
      }
    })
  })

  client.on('close', () => close())
  client.on('error', () => close())

  sendJson({ type: 'session', session: remoteDesktop.status() })
  schedule(0)
}
