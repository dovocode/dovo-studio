import { DeliveryReceipts } from './receipts.js'
import { drainUpload } from './drain-upload.js'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createHash, timingSafeEqual } from 'node:crypto'
import { decode, relayMessageSchema, ValidationError, type RelayMessage } from '@dovo/protocol'
import { ProviderRejectionError, RelayConfigurationError, type DeliveryResult } from './delivery.js'

const digest = (value: string) => createHash('sha256').update(value).digest()
export function createRelay(options: {
  receiptPath?: string
  token: string
  platforms: { ios: boolean; android: boolean }
  send: (value: RelayMessage) => Promise<DeliveryResult>
}) {
  if (options.token.length < 32)
    throw new Error('DOVO_RELAY_TOKEN must contain at least 32 characters')
  const expectedAuthDigest = digest(`Bearer ${options.token}`)
  const receipts = options.receiptPath ? new DeliveryReceipts(options.receiptPath) : undefined
  const recent = new Map<string, { expires: number; result: DeliveryResult }>()
  const pending = new Map<string, Promise<DeliveryResult>>()
  const startedAt = Date.now()
  let active = 0
  const respond = (
    response: ServerResponse,
    status: number,
    value: object,
    extraHeaders?: Record<string, string>,
  ) => {
    response.writeHead(status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    })
    response.end(JSON.stringify(value))
  }
  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const parsedUrl = new URL(request.url ?? '/', 'http://localhost')
    const authorized = timingSafeEqual(
      digest(request.headers.authorization ?? ''),
      expectedAuthDigest,
    )
    if (request.method === 'GET' && parsedUrl.pathname === '/health') {
      const wantsDetail = parsedUrl.searchParams.get('detail') === '1'
      return respond(response, 200, {
        ok: true,
        platforms: options.platforms,
        ...(wantsDetail && authorized
          ? {
              detail: {
                uptimeSeconds: Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
                activeRequests: active,
                maxRequests: 16,
                pendingDeliveries: pending.size,
                recentCached: recent.size,
                ready: active < 16,
              },
            }
          : {}),
      })
    }
    if (!authorized) return respond(response, 401, { error: 'Relay authentication required' })
    if (request.method !== 'POST' || parsedUrl.pathname !== '/v1/notifications')
      return respond(response, 404, { error: 'Not found' })
    if (active >= 16)
      return respond(response, 429, { error: 'Relay is busy; retry later' }, { 'Retry-After': '5' })
    active++
    try {
      const chunks: Buffer[] = []
      let bytes = 0
      // Destroying an oversized request also resets the socket before the client reads the 413.
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        bytes += buffer.length
        if (bytes > 16_384) break
        chunks.push(buffer)
      }
      if (bytes > 16_384) {
        respond(response, 413, { error: 'Notification is too large' })
        await drainUpload(request)
        return
      }
      let value: RelayMessage
      try {
        value = decode(relayMessageSchema, JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (error) {
        if (error instanceof SyntaxError || error instanceof ValidationError)
          return respond(response, 400, { error: 'Invalid notification' })
        throw error
      }
      if (value.platform === 'ios' && !/^[a-fA-F0-9]{32,512}$/.test(value.token))
        return respond(response, 400, { error: 'Invalid Apple token' })
      if (!options.platforms[value.platform])
        return respond(response, 503, { error: 'Push provider is not configured' })
      const now = Date.now()
      for (const [entryKey, entry] of recent) {
        if (entry.expires <= now) recent.delete(entryKey)
        else break
      }
      // Deduplication is scoped to token and payload, not a client-supplied id alone.
      const key = createHash('sha256').update(JSON.stringify(value)).digest('hex')
      const cached = recent.get(key)
      if (cached) return respond(response, 200, cached.result)
      let delivery = pending.get(key)
      if (!delivery) {
        const claim = receipts?.claim(key, Date.now())
        if (claim === 'unknown')
          return respond(response, 409, {
            error: 'Unconfirmed provider delivery. Duplicate suppressed.',
          })
        if (claim && claim !== 'send') return respond(response, 200, claim)
        delivery = options
          .send(value)
          .then((result) => {
            receipts?.finish(key, result)
            return result
          })
          .catch((error: unknown) => {
            if (error instanceof RelayConfigurationError || error instanceof ProviderRejectionError)
              receipts?.release(key)
            throw error
          })
        pending.set(key, delivery)
        void delivery
          .finally(() => {
            pending.delete(key)
          })
          .catch(() => {})
      }
      const result = await delivery
      if (recent.size >= 10_000) {
        const oldest = recent.keys().next().value
        if (oldest) recent.delete(oldest)
      }
      recent.delete(key)
      recent.set(key, { expires: Date.now() + 3_600_000, result })
      respond(response, 200, result)
    } finally {
      active--
    }
  }
  const server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      if (!response.headersSent)
        respond(response, error instanceof RelayConfigurationError ? 503 : 502, {
          error:
            error instanceof RelayConfigurationError
              ? error.message
              : 'Push delivery failed; check relay provider configuration',
        })
      else response.destroy()
    })
  })
  server.once('close', () => {
    void Promise.allSettled([...pending.values()]).then(() => receipts?.close())
  })
  server.requestTimeout = 15_000
  server.headersTimeout = 10_000
  return server
}
