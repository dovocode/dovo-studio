import { once } from 'node:events'
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http'
import https from 'node:https'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { decode, relayNotificationSchema } from '@dovo/protocol'
import { createDelivery, ProviderRejectionError } from './delivery'

vi.mock('firebase-admin/app', async (original) => ({
  ...(await original<typeof import('firebase-admin/app')>()),
  applicationDefault: () => ({
    getAccessToken: async () => ({ access_token: 'token', expires_in: 3600 }),
  }),
}))

afterEach(() => vi.restoreAllMocks())

type Answer = (response: ServerResponse) => void
const lostReply: Answer = (response) => response.destroy()
const refuse =
  (status: number, code: string): Answer =>
  (response) => {
    response.writeHead(status, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ error: { status: code, message: code } }))
  }
/** The SDK does not retry when the server asks it to wait for more than a minute. */
const gatewayTimeout: Answer = (response) => {
  response.writeHead(503, { 'Retry-After': '120' })
  response.end('upstream timed out')
}

// These cases run the installed Firebase SDK, including its own retries, against a local server.
it('allows a retry only when Firebase could not have delivered any attempt', async () => {
  let answers: Answer[] = []
  let attempts = 0
  const server = createServer((request, response) => {
    attempts++
    request.resume().once('end', () => answers.shift()?.(response))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No port')
  const sendLocally = (
    { headers }: https.RequestOptions,
    listener: (response: IncomingMessage) => void,
  ) => httpRequest({ method: 'POST', headers, port: address.port, agent: false }, listener)
  vi.spyOn(https, 'request').mockImplementation(sendLocally as typeof https.request)
  const delivery = createDelivery({ DOVO_FCM_PROJECT_ID: 'project' })
  const send = async (...next: Answer[]) => {
    answers = next
    attempts = 0
    const error: unknown = await delivery
      .send(
        decode(relayNotificationSchema, {
          platform: 'android',
          environment: 'production',
          token: 'device',
          id: 'b'.repeat(64),
          title: 'Finished',
          body: 'Done',
          data: { runtimeId: 'computer', taskId: 'thread', kind: 'done' },
        }),
      )
      .catch((cause: unknown) => cause)
    return { attempts, retryAllowed: error instanceof ProviderRejectionError }
  }
  try {
    expect(await send(refuse(400, 'INVALID_ARGUMENT'))).toEqual({ attempts: 1, retryAllowed: true })
    expect(await send(refuse(403, 'SENDER_ID_MISMATCH'))).toEqual({
      attempts: 1,
      retryAllowed: true,
    })
    for (const answer of [refuse(429, 'QUOTA_EXCEEDED'), refuse(401, 'UNAUTHENTICATED')])
      expect(await send(lostReply, answer)).toEqual({ attempts: 2, retryAllowed: false })
    for (const answer of [refuse(500, 'INTERNAL'), gatewayTimeout])
      expect(await send(answer)).toEqual({ attempts: 1, retryAllowed: false })
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
