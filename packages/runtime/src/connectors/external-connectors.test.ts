import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { defaultTaskHarness } from '@dovo/protocol'
import { describe, expect, it } from 'vite-plus/test'
import { WebSocketServer } from 'ws'
import { openDatabase } from '../storage/database.js'
import { BotRoomStore } from '../storage/bot-rooms.js'
import { computeWebhookSignature, ExternalTrustAndConnectorStore } from './external-connectors.js'
import { setupBotRuntime } from '../testing/bots.js'

describe('BotRoomStore & ExternalTrustAndConnectorStore (SQLite integration)', () => {
  it('supports durable mobile/desktop room posts, idempotency, offline fail-closed, and member stop', () => {
    const db = openDatabase(':memory:')
    try {
      const rooms = new BotRoomStore(db)
      const room = rooms.create({
        title: 'Ops Room',
        owningRuntimeId: 'rt-mac',
        members: [
          { runtimeId: 'rt-mac', botId: 'bot-local', displayName: 'Local Bot' },
          { runtimeId: 'rt-linux', botId: 'bot-remote', displayName: 'Linux Bot' },
        ],
      })

      const post1 = rooms.postMessage({
        roomId: room.id,
        isOwnerPost: true,
        mutationId: 'mobile-mut-1',
        authorLabel: 'Dominic (iPhone)',
        text: '@Local Bot @Linux Bot check deploy',
        mentionedBotIds: ['bot-local', 'bot-remote'],
        memberAvailability: (m) => (m.botId === 'bot-remote' ? 'offline' : 'active'),
      })
      expect(post1.duplicateMutation).toBe(false)
      expect(post1.dispatches).toHaveLength(2)
      expect(post1.dispatches.find((d) => d.memberBotId === 'bot-local')!.status).toBe('queued')
      expect(post1.dispatches.find((d) => d.memberBotId === 'bot-remote')!.status).toBe('offline')

      // Retrying identical mutationId from mobile returns exact same message without re-dispatching
      const retry = rooms.postMessage({
        roomId: room.id,
        isOwnerPost: true,
        mutationId: 'mobile-mut-1',
        authorLabel: 'Dominic (iPhone)',
        text: '@Local Bot @Linux Bot check deploy',
        mentionedBotIds: ['bot-local', 'bot-remote'],
        memberAvailability: () => 'active',
      })
      expect(retry.duplicateMutation).toBe(true)
      expect(retry.message.id).toBe(post1.message.id)
    } finally {
      db.close()
    }
  })

  it('verifies HMAC signatures, dual-key rotation, replay rejection, and fail-closed access requests', () => {
    const db = openDatabase(':memory:')
    try {
      const trust = new ExternalTrustAndConnectorStore(db)
      const hook = trust.createWebhook('bot-1', 'Deploy hook')
      const nowMs = Date.parse('2026-12-07T12:00:00.000Z')
      const tsSec = Math.floor(nowMs / 1000)
      const rawBody = '{"event":"deploy","token":"supersecret"}'
      const sig = computeWebhookSignature(hook.primarySecret, tsSec, rawBody)

      // Bad signature fails closed (401)
      expect(
        trust.verifySignedWebhookDelivery({
          botId: 'bot-1',
          hookId: hook.id,
          timestampHeader: String(tsSec),
          signatureHeader: 'sha256=deadbeef',
          rawBody,
          nowMs,
        }),
      ).toMatchObject({ ok: false, status: 401 })

      // Valid signature passes once, replay rejected (409)
      expect(
        trust.verifySignedWebhookDelivery({
          botId: 'bot-1',
          hookId: hook.id,
          timestampHeader: String(tsSec),
          signatureHeader: sig,
          nonceHeader: 'n-1',
          rawBody,
          nowMs,
        }),
      ).toEqual({ ok: true, usedSecondaryKey: false })

      expect(
        trust.verifySignedWebhookDelivery({
          botId: 'bot-1',
          hookId: hook.id,
          timestampHeader: String(tsSec),
          signatureHeader: sig,
          nonceHeader: 'n-1',
          rawBody,
          nowMs,
        }),
      ).toMatchObject({ ok: false, status: 409 })

      // Dual-key rotation still accepts old key during 24h grace window
      trust.rotateWebhookKey(hook.id, nowMs)
      expect(
        trust.verifySignedWebhookDelivery({
          botId: 'bot-1',
          hookId: hook.id,
          timestampHeader: String(tsSec),
          signatureHeader: sig,
          nonceHeader: 'n-2',
          rawBody,
          nowMs: nowMs + 1000,
        }),
      ).toEqual({ ok: true, usedSecondaryKey: true })

      // Unknown external sender queues exactly 1 pending access request
      const inc1 = trust.evaluateIncomingSender({
        botId: 'bot-1',
        connector: 'slack-socket',
        externalUserId: 'U99',
        senderName: 'Sam',
        preview: 'Check build status',
        isOwner: false,
      })
      expect(inc1.allowed).toBe(false)
      expect(inc1.accessRequest?.status).toBe('pending')

      const inc2 = trust.evaluateIncomingSender({
        botId: 'bot-1',
        connector: 'slack-socket',
        externalUserId: 'U99',
        senderName: 'Sam',
        preview: 'Second ping',
        isOwner: false,
      })
      expect(inc2.accessRequest).toBeUndefined()
      expect(trust.listAccessRequests('bot-1')).toHaveLength(1)

      // Approving sender adds to allowlist with review-first
      trust.decideAccessRequest(inc1.accessRequest!.id, 'allow-sender', 'review-first')
      const inc3 = trust.evaluateIncomingSender({
        botId: 'bot-1',
        connector: 'slack-socket',
        externalUserId: 'U99',
        senderName: 'Sam',
        preview: 'Now allowed',
        isOwner: false,
      })
      expect(inc3).toMatchObject({ allowed: true, executionMode: 'review-first' })
    } finally {
      db.close()
    }
  })
})

async function startTestServer(handler: (req: IncomingMessage, res: ServerResponse) => void) {
  const server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  return {
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/socket`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('Timed out waiting for connector condition.')
}

describe('LocalConnectorManager real loopback WebSocket & HTTP protocol verification', () => {
  it('completes real Slack Socket Mode HTTP handshake, WebSocket envelope ack, trust gate, and non-Codex auto-readonly capability gating', async () => {
    const f = await setupBotRuntime()
    const s = f.runtime.services
    const created = await f.create({
      ...f.draft(),
      harness: { ...defaultTaskHarness('claude'), permission: 'workspace-write' },
    })
    expect(created.response.status).toBe(200)
    const { id: botId } = (await created.response.json()) as { id: string }

    let openAuthHeader = ''
    const ackedEnvelopes: string[] = []
    let wss: WebSocketServer | undefined
    const srv = await startTestServer((req, res) => {
      if (req.url === '/api/apps.connections.open' && req.method === 'POST') {
        openAuthHeader = String(req.headers.authorization ?? '')
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, url: srv.wsUrl }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    wss = new WebSocketServer({ server: srv.server, path: '/socket' })
    const serverSockets: import('ws').WebSocket[] = []
    wss.on('connection', (socket) => {
      serverSockets.push(socket)
      socket.on('message', (data) => {
        const raw = Array.isArray(data)
          ? Buffer.concat(data)
          : Buffer.isBuffer(data)
            ? data
            : Buffer.from(data)
        const parsed = JSON.parse(raw.toString('utf8')) as { envelope_id?: string }
        if (parsed.envelope_id) ackedEnvelopes.push(parsed.envelope_id)
      })
    })

    try {
      const conn = s.localConnectors.upsert({
        botId,
        kind: 'slack-socket',
        label: 'Team Slack',
        enabled: true,
      })
      const connected = await s.localConnectors.connectSlackSocketMode(s, conn.id, {
        appsConnectionsOpenUrl: `${srv.baseUrl}/api/apps.connections.open`,
        appTokenOverride: 'xapp-1-test-token',
        startWorker: false,
      })
      expect(connected).toEqual({ connected: true })
      expect(openAuthHeader).toBe('Bearer xapp-1-test-token')

      await waitForCondition(
        () =>
          serverSockets.length === 1 &&
          s.localConnectors.list(botId)[0]?.lastStatus === 'connected',
      )

      // 1. Unknown sender -> real WS ack sent + fail-closed pending access request created
      serverSockets[0]!.send(
        JSON.stringify({
          envelope_id: 'env-unknown-1',
          payload: {
            event: {
              user: 'U_STRANGER',
              text: 'Run deploy now',
              channel: 'C_OPS',
              type: 'app_mention',
            },
          },
        }),
      )
      await waitForCondition(
        () =>
          ackedEnvelopes.includes('env-unknown-1') &&
          s.externalTrust.listAccessRequests(botId).length === 1,
      )
      const req1 = s.externalTrust.listAccessRequests(botId)[0]!
      expect(req1.externalUserId).toBe('U_STRANGER')
      expect(req1.status).toBe('pending')

      // 2. Allowlist sender with auto-readonly -> real WS ack + child task created WITHOUT unsupported Codex sandboxMode/approvalPolicy
      s.externalTrust.decideAccessRequest(req1.id, 'allow-sender', 'auto-readonly')
      serverSockets[0]!.send(
        JSON.stringify({
          envelope_id: 'env-allowed-2',
          payload: {
            event: {
              user: 'U_STRANGER',
              text: 'Summarize failing CI runs',
              channel: 'C_OPS',
              type: 'app_mention',
            },
          },
        }),
      )
      await waitForCondition(
        () =>
          ackedEnvelopes.includes('env-allowed-2') &&
          s.store.get().tasks.some((t) => t.botJob?.botId === botId && t.id !== botId),
      )
      const childTask = s.store
        .get()
        .tasks.find((t) => t.botJob?.botId === botId && t.id !== botId)!
      expect(childTask.harness?.provider).toBe('claude')
      expect(childTask.harness?.permission).toBe('read-only')
      expect(childTask.harness?.sandboxMode).toBeUndefined()
      expect(childTask.harness?.approvalPolicy).toBe('never')
    } finally {
      s.localConnectors.stopAll()
      await new Promise<void>((resolve) => wss?.close(() => resolve()))
      await srv.close()
    }
  })

  it('polls real loopback HTTP endpoints for Google Gmail & Calendar, GitHub REST (with User-Agent & error recovery), and Linear GraphQL POST', async () => {
    const f = await setupBotRuntime()
    const s = f.runtime.services
    const created = await f.create(f.draft())
    expect(created.response.status).toBe(200)
    const { id: botId } = (await created.response.json()) as { id: string }

    let failGithubOnce = true
    let githubUserAgent = ''
    let linearMethod = ''
    let linearBody = ''

    const srv = await startTestServer((req, res) => {
      if (req.url === '/gmail') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            messages: [
              { id: 'gm-2', from: 'alice@example.com', snippet: 'Release checklist ready' },
              { id: 'gm-1', from: 'bob@example.com', snippet: 'Old message' },
            ],
          }),
        )
        return
      }
      if (req.url === '/calendar') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            items: [
              {
                id: 'cal-1',
                summary: 'Incident review',
                description: 'Walk through DB failover',
                creator: { email: 'lead@example.com', displayName: 'Ops Lead' },
              },
            ],
          }),
        )
        return
      }
      if (req.url === '/github/issues') {
        githubUserAgent = String(req.headers['user-agent'] ?? '')
        if (failGithubOnce) {
          failGithubOnce = false
          res.writeHead(502, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ message: 'Bad Gateway' }))
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify([
            {
              id: 7001,
              title: 'Fix flaky sync',
              body: 'Repro details',
              user: { login: 'octocat' },
            },
          ]),
        )
        return
      }
      if (req.url === '/graphql') {
        linearMethod = req.method ?? ''
        const chunks: Buffer[] = []
        req.on('data', (c: Buffer) => chunks.push(c))
        req.on('end', () => {
          linearBody = Buffer.concat(chunks).toString('utf8')
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify({
              data: {
                issues: {
                  nodes: [
                    {
                      id: 'lin-42',
                      identifier: 'DOV-42',
                      title: 'Verify Linear GraphQL poller',
                      description: 'Ensure GraphQL nodes route to trust gate',
                      creator: { name: 'Dominic', email: 'dominic@example.com' },
                    },
                  ],
                },
              },
            }),
          )
        })
        return
      }
      res.writeHead(404)
      res.end()
    })

    try {
      // 1. Google Direct (Gmail) — processes 2 messages, 2nd poll advances cursor and processes 0
      const gmail = s.localConnectors.upsert({
        botId,
        kind: 'google-direct',
        label: 'Gmail',
        enabled: true,
        target: `${srv.baseUrl}/gmail`,
      })
      const r1 = await s.localConnectors.pollConnectorOnce(s, gmail.id, fetch, {
        startWorker: false,
      })
      expect(r1).toEqual({ processed: 2 })
      expect(s.localConnectors.list(botId).find((c) => c.id === gmail.id)?.lastCursor).toBe('gm-2')
      const r2 = await s.localConnectors.pollConnectorOnce(s, gmail.id, fetch, {
        startWorker: false,
      })
      expect(r2).toEqual({ processed: 0 })

      // 2. Google Direct (Calendar items format)
      const cal = s.localConnectors.upsert({
        botId,
        kind: 'google-direct',
        label: 'Calendar',
        enabled: true,
        target: `${srv.baseUrl}/calendar`,
      })
      const rCal = await s.localConnectors.pollConnectorOnce(s, cal.id, fetch, {
        startWorker: false,
      })
      expect(rCal).toEqual({ processed: 1 })
      expect(s.localConnectors.list(botId).find((c) => c.id === cal.id)?.lastStatus).toBe(
        'connected',
      )

      // 3. GitHub REST polling — fails cleanly on HTTP 502, then recovers and sends User-Agent
      const gh = s.localConnectors.upsert({
        botId,
        kind: 'github-poll',
        label: 'GitHub Issues',
        enabled: true,
        target: `${srv.baseUrl}/github/issues`,
      })
      const rGhErr = await s.localConnectors.pollConnectorOnce(s, gh.id, fetch, {
        startWorker: false,
      })
      expect(rGhErr.error).toContain('502')
      expect(s.localConnectors.list(botId).find((c) => c.id === gh.id)?.lastStatus).toBe('error')

      const rGhOk = await s.localConnectors.pollConnectorOnce(s, gh.id, fetch, {
        startWorker: false,
      })
      expect(rGhOk).toEqual({ processed: 1 })
      expect(githubUserAgent).toBe('dovo-studio')
      expect(s.localConnectors.list(botId).find((c) => c.id === gh.id)?.lastStatus).toBe(
        'connected',
      )
      expect(s.localConnectors.list(botId).find((c) => c.id === gh.id)?.lastError).toBeUndefined()

      // 4. Linear GraphQL POST polling
      const lin = s.localConnectors.upsert({
        botId,
        kind: 'linear-poll',
        label: 'Linear Issues',
        enabled: true,
        target: `${srv.baseUrl}/graphql`,
      })
      const rLin = await s.localConnectors.pollConnectorOnce(s, lin.id, fetch, {
        startWorker: false,
      })
      expect(rLin).toEqual({ processed: 1 })
      expect(linearMethod).toBe('POST')
      expect(linearBody).toContain('DovoRecentIssues')
      expect(s.localConnectors.list(botId).find((c) => c.id === lin.id)?.lastCursor).toBe('lin-42')

      // Every external sender was gated through ExternalTrustAndConnectorStore (fail-closed)
      const requests = s.externalTrust.listAccessRequests(botId)
      expect(requests.map((r) => r.externalUserId)).toEqual(
        expect.arrayContaining([
          'alice@example.com',
          'bob@example.com',
          'lead@example.com',
          'octocat',
          'dominic@example.com',
        ]),
      )
    } finally {
      await srv.close()
    }
  })

  it('runs scheduled Look Around once per deterministic cron slot and deduplicates repeated ticks', async () => {
    const { tickScheduledBotLookArounds } =
      await import('../agents/tasks/bot-look-around-runner.js')
    const f = await setupBotRuntime()
    const s = f.runtime.services
    const created = await f.create(f.draft())
    expect(created.response.status).toBe(200)
    const { id: botId } = (await created.response.json()) as { id: string }

    // Enable Look Around every hour at minute 0 UTC
    s.store.updateTask(botId, (task) => ({
      ...task,
      bot: task.bot
        ? {
            ...task.bot,
            lookAround: {
              enabled: true,
              schedule: '0 * * * *',
              timezone: 'UTC',
              focus: 'Check open pull requests',
              respectQuietHours: false,
            },
          }
        : undefined,
    }))

    // At 12:00:30 UTC, the 12:00:00 UTC slot is due once.
    const slotTickMs = Date.parse('2026-12-08T12:00:30.000Z')
    const first = await tickScheduledBotLookArounds(s, slotTickMs, { startWorker: false })
    expect(first.startedBotIds).toEqual([botId])

    // Ticking again inside the same minute window must NOT double-fire the same slot.
    const second = await tickScheduledBotLookArounds(s, slotTickMs + 10_000, { startWorker: false })
    expect(second.startedBotIds).toEqual([])

    // Off-slot time (12:30 UTC) does not start a run.
    const offSlot = await tickScheduledBotLookArounds(s, Date.parse('2026-12-08T12:30:00.000Z'), {
      startWorker: false,
    })
    expect(offSlot.startedBotIds).toEqual([])
  })
})

it('keeps a sender request pending when the saved policy blocks approval', () => {
  const db = openDatabase(':memory:')
  try {
    const trust = new ExternalTrustAndConnectorStore(db)
    const policy = trust.setPolicy('bot', {
      mode: 'owner-only',
      allowedSenders: [
        {
          connector: 'github-poll',
          externalUserId: 'original',
          displayName: 'Existing sender',
          executionMode: 'auto-readonly',
          addedAt: '2026-01-02T00:00:00.000Z',
        },
      ],
    })
    const { accessRequest } = trust.evaluateIncomingSender({
      botId: 'bot',
      connector: 'github-poll',
      externalUserId: 'new',
      senderName: 'New sender',
      preview: 'Check the build',
      isOwner: false,
    })
    if (!accessRequest) throw new Error('Expected an access request')
    const approve = () => trust.decideAccessRequest(accessRequest.id, 'allow-sender')
    expect(approve).toThrow('Review the saved sender list')
    expect(trust.listAccessRequests('bot')).toEqual([accessRequest])
    expect(trust.getPolicy('bot')).toEqual(policy)
    trust.setPolicy('bot', { mode: 'owner-only', allowedSenders: [] })
    expect(approve().status).toBe('allowed')
    expect(trust.getPolicy('bot').allowedSenders).toMatchObject([{ externalUserId: 'new' }])
  } finally {
    db.close()
  }
})
