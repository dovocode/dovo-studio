import { deferred } from '../testing/integration.js'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it, vi } from 'vite-plus/test'
import { WebSocketServer } from 'ws'
import { openDatabase } from '../storage/database.js'
import { setupBotRuntime } from '../testing/bots.js'
import { computeWebhookSignature, ExternalTrustAndConnectorStore } from './external-connectors.js'
import { LocalConnectorManager } from './local-connector-runners.js'
import { compareRevisions, parseLinkNextUrl, parseRetryAfterMs } from './event-ingestion.js'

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
  throw new Error('Timed out waiting for condition.')
}

describe('Connector event-ingestion helpers', () => {
  it('compares ISO, Slack ts, numeric, and prefixed revisions monotonically', () => {
    expect(compareRevisions('2026-12-12T10:05:00Z', '2026-12-12T10:05:00.000Z')).toBe('equal')
    expect(compareRevisions('2026-12-12T10:06:00Z', '2026-12-12T10:05:00Z')).toBe('newer')
    expect(compareRevisions('2026-12-12T10:01:00Z', '2026-12-12T10:05:00Z')).toBe('stale')
    expect(compareRevisions('1700000002.000100', '1700000001.999999')).toBe('newer')
    expect(compareRevisions('1700000001.000050', '1700000001.000100')).toBe('stale')
    expect(compareRevisions('rev-10', 'rev-2')).toBe('newer')
    expect(compareRevisions('rev-2', 'rev-10')).toBe('stale')
    expect(compareRevisions('opaque-a', 'opaque-b')).toBe('incomparable')
  })

  it('parses RFC 5988 Link next URLs and Retry-After headers safely', () => {
    expect(
      parseLinkNextUrl(
        '<http://127.0.0.1:9000/issues?page=2>; rel="next", <http://127.0.0.1:9000/issues?page=4>; rel="last"',
        'http://127.0.0.1:9000/issues',
      ),
    ).toBe('http://127.0.0.1:9000/issues?page=2')
    expect(
      parseLinkNextUrl('<javascript:alert(1)>; rel="next"', 'http://127.0.0.1/x'),
    ).toBeUndefined()
    expect(
      parseLinkNextUrl('<//different.example/items>; rel="next"', 'https://api.example/items'),
    ).toBeUndefined()
    expect(parseLinkNextUrl('<?page=2>; rel="next"', 'http://lan/items')).toBe(
      'http://lan/items?page=2',
    )
    expect(parseRetryAfterMs('45', 1_000_000)).toBe(45_000)
  })
})

describe('Durable paged Bot event ingestion, review recovery, and reliability', () => {
  it('ingests a GitHub REST burst of 8 across 3 Link pages, enforces trust gates, and honors ETag 304', async () => {
    const f = await setupBotRuntime()
    const s = f.runtime.services
    const created = await f.create(f.draft())
    const { id: botId } = (await created.response.json()) as { id: string }

    s.externalTrust.setPolicy(botId, {
      mode: 'allowlist',
      allowedSenders: [
        {
          connector: 'github-poll',
          externalUserId: 'octocat',
          displayName: 'Octocat',
          executionMode: 'review-first',
          addedAt: '2026-12-12T00:00:00.000Z',
        },
      ],
    })

    const requestedUrls: string[] = []
    const srv = await startTestServer((req, res) => {
      requestedUrls.push(req.url ?? '')
      if (req.url === '/github/issues') {
        if (req.headers['if-none-match'] === '"gh-burst-v1"') {
          res.writeHead(304)
          res.end()
          return
        }
        res.writeHead(200, {
          'content-type': 'application/json',
          etag: '"gh-burst-v1"',
          link: `<${srv.baseUrl}/github/issues?page=2>; rel="next"`,
        })
        res.end(
          JSON.stringify([
            {
              id: 8008,
              title: 'Burst item 8',
              body: 'PR details 8',
              html_url: 'https://github.com/org/repo/pull/8',
              pull_request: { url: 'https://api.github.com/repos/org/repo/pulls/8' },
              updated_at: '2026-12-12T10:08:00Z',
              user: { login: 'octocat' },
            },
            {
              id: 8007,
              title: 'Burst item 7',
              body: 'Issue 7',
              html_url: 'https://github.com/org/repo/issues/7',
              updated_at: '2026-12-12T10:07:00Z',
              user: { login: 'octocat' },
            },
            {
              id: 8006,
              title: 'Burst item 6 (untrusted)',
              body: 'Should fail closed',
              html_url: 'https://github.com/org/repo/issues/6',
              updated_at: '2026-12-12T10:06:00Z',
              user: { login: 'stranger-dev' },
            },
          ]),
        )
        return
      }
      if (req.url === '/github/issues?page=2') {
        res.writeHead(200, {
          'content-type': 'application/json',
          link: `<${srv.baseUrl}/github/issues?page=3>; rel="next"`,
        })
        res.end(
          JSON.stringify([
            {
              id: 8005,
              title: 'Burst item 5',
              updated_at: '2026-12-12T10:05:00Z',
              user: { login: 'octocat' },
            },
            {
              id: 8004,
              title: 'Burst item 4',
              updated_at: '2026-12-12T10:04:00Z',
              user: { login: 'octocat' },
            },
            {
              id: 8003,
              title: 'Burst item 3',
              updated_at: '2026-12-12T10:03:00Z',
              user: { login: 'octocat' },
            },
          ]),
        )
        return
      }
      if (req.url === '/github/issues?page=3') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify([
            {
              id: 8002,
              title: 'Burst item 2',
              updated_at: '2026-12-12T10:02:00Z',
              user: { login: 'octocat' },
            },
            {
              id: 8001,
              title: 'Burst item 1',
              updated_at: '2026-12-12T10:01:00Z',
              user: { login: 'octocat' },
            },
          ]),
        )
        return
      }
      res.writeHead(404)
      res.end()
    })

    try {
      const gh = s.localConnectors.upsert({
        botId,
        kind: 'github-poll',
        label: 'GitHub Burst',
        enabled: true,
        target: `${srv.baseUrl}/github/issues`,
      })

      const poll1 = await s.localConnectors.pollConnectorOnce(s, gh.id, fetch, {
        startWorker: false,
      })
      expect(poll1).toEqual({ processed: 8 })
      expect(requestedUrls).toEqual([
        '/github/issues',
        '/github/issues?page=2',
        '/github/issues?page=3',
      ])

      // 7 allowlisted items became `needs-you` Bot review items; 1 untrusted item queued an Access Request.
      const items = s.botItems.list(botId)
      expect(items).toHaveLength(7)
      expect(items.every((i) => i.status === 'needs-you')).toBe(true)
      const prItem = items.find((i) => i.title.includes('Burst item 8'))
      expect(prItem?.links).toContainEqual({
        kind: 'pr',
        target: 'https://github.com/org/repo/pull/8',
        label: 'Burst item 8',
      })

      const accessReqs = s.externalTrust.listAccessRequests(botId)
      expect(accessReqs).toHaveLength(1)
      expect(accessReqs[0]?.externalUserId).toBe('stranger-dev')
      const decisions = s.localConnectors.recentDecisions(botId, s.externalTrust)
      expect(decisions.filter((d) => d.currentAccess === 'review-first')).toHaveLength(7)
      const original = s.externalTrust.getPolicy(botId)
      s.externalTrust.setPolicy(botId, { ...original, mode: 'owner-only', allowedSenders: [] })
      expect(
        s.localConnectors
          .recentDecisions(botId, s.externalTrust)
          .filter((d) => d.currentAccess === 'blocked'),
      ).toHaveLength(8)
      expect(s.externalTrust.listAccessRequests(botId)).toHaveLength(1)
      expect(s.botItems.list(botId)).toHaveLength(7)
      s.externalTrust.setPolicy(botId, original)
      expect(
        s.store.get().tasks.filter((t) => t.botJob?.botId === botId && t.id !== botId),
      ).toHaveLength(0)

      // 2nd poll sends If-None-Match -> 304 Not Modified -> 0 processed, no extra pages fetched.
      requestedUrls.length = 0
      const poll2 = await s.localConnectors.pollConnectorOnce(s, gh.id, fetch, {
        startWorker: false,
      })
      expect(poll2).toEqual({ processed: 0 })
      expect(requestedUrls).toEqual(['/github/issues'])
      expect(s.botItems.list(botId)).toHaveLength(7)
    } finally {
      await srv.close()
    }
  })

  it('ingests a Linear GraphQL burst of 8 across 3 cursor pages with page-2 interruption, restart durability, Retry-After backoff, and clean retry', async () => {
    const f = await setupBotRuntime()
    const s = f.runtime.services
    const created = await f.create(f.draft())
    const { id: botId } = (await created.response.json()) as { id: string }

    s.externalTrust.setPolicy(botId, {
      mode: 'allowlist',
      allowedSenders: [
        {
          connector: 'linear-poll',
          externalUserId: 'dominic@example.com',
          displayName: 'Dominic',
          executionMode: 'review-first',
          addedAt: '2026-12-12T00:00:00.000Z',
        },
      ],
    })

    let failPage2Once = true
    const requestedCursors: Array<string | null> = []

    const makeNode = (n: number) => ({
      id: `lin-${n}`,
      identifier: `DOV-${n}`,
      title: `Linear burst issue ${n}`,
      description: `Body for issue ${n}`,
      updatedAt: `2026-12-12T10:0${n}:00.000Z`,
      url: `https://linear.app/dovo/issue/DOV-${n}`,
      creator: { name: 'Dominic', email: 'dominic@example.com' },
    })

    const srv = await startTestServer((req, res) => {
      if (req.url === '/graphql' && req.method === 'POST') {
        const chunks: Buffer[] = []
        req.on('data', (c: Buffer) => chunks.push(c))
        req.on('end', () => {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            variables?: { after?: string }
          }
          const after = parsed.variables?.after ?? null
          requestedCursors.push(after)

          if (after === null) {
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(
              JSON.stringify({
                data: {
                  issues: {
                    nodes: [makeNode(8), makeNode(7), makeNode(6)],
                    pageInfo: { hasNextPage: true, endCursor: 'cursor-p2' },
                  },
                },
              }),
            )
            return
          }
          if (after === 'cursor-p2') {
            if (failPage2Once) {
              failPage2Once = false
              res.writeHead(502, {
                'content-type': 'application/json',
                'retry-after': '45',
              })
              res.end(JSON.stringify({ message: 'Upstream gateway timeout' }))
              return
            }
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(
              JSON.stringify({
                data: {
                  issues: {
                    nodes: [makeNode(5), makeNode(4), makeNode(3)],
                    pageInfo: { hasNextPage: true, endCursor: 'cursor-p3' },
                  },
                },
              }),
            )
            return
          }
          if (after === 'cursor-p3') {
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(
              JSON.stringify({
                data: {
                  issues: {
                    nodes: [makeNode(2), makeNode(1)],
                    pageInfo: { hasNextPage: false, endCursor: null },
                  },
                },
              }),
            )
            return
          }
          res.writeHead(400)
          res.end()
        })
        return
      }
      res.writeHead(404)
      res.end()
    })

    try {
      const lin = s.localConnectors.upsert({
        botId,
        kind: 'linear-poll',
        label: 'Linear Burst',
        enabled: true,
        target: `${srv.baseUrl}/graphql`,
      })

      const t0 = Date.parse('2026-12-12T12:00:00.000Z')
      const poll1 = await s.localConnectors.pollConnectorOnce(s, lin.id, fetch, {
        startWorker: false,
        nowMs: t0,
      })
      expect(poll1.processed).toBe(3)
      expect(poll1.error).toContain('502')
      expect(s.botItems.list(botId)).toHaveLength(3)

      // Durable checkpoint preserves cursor-p2 and Retry-After backoff across restart!
      const restarted = new LocalConnectorManager(s.db)
      const cp = restarted.getCheckpoint(lin.id)
      expect(cp?.pendingCursor).toBe('cursor-p2')
      expect(cp?.consecutiveErrors).toBe(1)
      expect(cp?.nextRetryAfterMs).toBe(t0 + 45_000)

      // tickEnabledConnectors respects Retry-After backoff window.
      requestedCursors.length = 0
      restarted.tickEnabledConnectors(s, t0 + 10_000)
      await new Promise((r) => setTimeout(r, 30))
      expect(requestedCursors).toEqual([])

      // Explicit retry on the restarted manager resumes directly at cursor-p2 -> cursor-p3 and completes all 8!
      const poll2 = await restarted.pollConnectorOnce(s, lin.id, fetch, {
        startWorker: false,
        nowMs: t0 + 50_000,
      })
      expect(poll2).toEqual({ processed: 5 })
      expect(requestedCursors).toEqual(['cursor-p2', 'cursor-p3'])
      expect(s.botItems.list(botId)).toHaveLength(8)
      expect(restarted.getCheckpoint(lin.id)?.pendingCursor).toBeUndefined()
      expect(restarted.getCheckpoint(lin.id)?.consecutiveErrors).toBe(0)
      expect(restarted.list(botId).find((c) => c.id === lin.id)?.lastCursor).toBe('lin-8')

      // Steady-state retry produces 0 duplicates and stops at page 1.
      requestedCursors.length = 0
      const poll3 = await restarted.pollConnectorOnce(s, lin.id, fetch, {
        startWorker: false,
        nowMs: t0 + 100_000,
      })
      expect(poll3).toEqual({ processed: 0 })
      expect(requestedCursors).toEqual([null])
      expect(s.botItems.list(botId)).toHaveLength(8)
    } finally {
      await srv.close()
    }
  })

  it('recovers interrupted mid-batch review items, missing review items, and explicit post-approval blocked reviews without auto-executing', async () => {
    const f = await setupBotRuntime()
    const s = f.runtime.services
    const created = await f.create(f.draft())
    const { id: botId } = (await created.response.json()) as { id: string }

    s.externalTrust.setPolicy(botId, {
      mode: 'allowlist',
      allowedSenders: [
        {
          connector: 'github-poll',
          externalUserId: 'octocat',
          displayName: 'Octocat',
          executionMode: 'review-first',
          addedAt: '2026-12-12T00:00:00.000Z',
        },
      ],
    })

    const srv = await startTestServer((req, res) => {
      if (req.url === '/github/issues') {
        res.writeHead(200, {
          'content-type': 'application/json',
          link: `<${srv.baseUrl}/github/issues?page=2>; rel="next"`,
        })
        res.end(
          JSON.stringify([
            {
              id: 901,
              title: 'Mid-batch 1',
              updated_at: '2026-12-12T10:01:00Z',
              user: { login: 'octocat' },
            },
            {
              id: 902,
              title: 'Mid-batch 2',
              updated_at: '2026-12-12T10:02:00Z',
              user: { login: 'octocat' },
            },
            {
              id: 903,
              title: 'Mid-batch 3',
              updated_at: '2026-12-12T10:03:00Z',
              user: { login: 'octocat' },
            },
            {
              id: 904,
              title: 'Mid-batch 4',
              updated_at: '2026-12-12T10:04:00Z',
              user: { login: 'octocat' },
            },
          ]),
        )
        return
      }
      if (req.url === '/github/issues?page=2') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify([
            {
              id: 905,
              title: 'Mid-batch 5',
              updated_at: '2026-12-12T10:05:00Z',
              user: { login: 'octocat' },
            },
            {
              id: 906,
              title: 'Blocked sender issue',
              updated_at: '2026-12-12T10:06:00Z',
              user: { login: 'later-approved' },
            },
          ]),
        )
        return
      }
      res.writeHead(404)
      res.end()
    })

    const originalCreate = s.botItems.create.bind(s.botItems)
    let createCalls = 0
    s.botItems.create = ((...args: Parameters<typeof originalCreate>) => {
      createCalls++
      if (createCalls === 3) {
        throw new Error('Simulated mid-batch review store interruption')
      }
      return originalCreate(...args)
    }) as typeof s.botItems.create

    try {
      const gh = s.localConnectors.upsert({
        botId,
        kind: 'github-poll',
        label: 'GitHub Recovery',
        enabled: true,
        target: `${srv.baseUrl}/github/issues`,
      })

      const poll1 = await s.localConnectors.pollConnectorOnce(s, gh.id, fetch, {
        startWorker: false,
      })
      expect(poll1.processed).toBe(2)
      expect(poll1.error).toContain('Simulated mid-batch review store interruption')
      expect(s.botItems.list(botId)).toHaveLength(2)

      // Restore normal BotItemStore and restart LocalConnectorManager against same SQLite DB.
      s.botItems.create = originalCreate
      const restarted = new LocalConnectorManager(s.db)
      expect(
        restarted.listIngestedEvents(gh.id, { statuses: ['review-recovery-needed', 'pending'] }),
      ).toHaveLength(2)

      const poll2 = await restarted.pollConnectorOnce(s, gh.id, fetch, {
        startWorker: false,
      })
      // Recovers 903 + 904, then resumes page 2 and processes 905 (review) + 906 (access-requested).
      expect(poll2).toEqual({ processed: 4 })
      expect(s.botItems.list(botId)).toHaveLength(5)
      expect(s.externalTrust.listAccessRequests(botId)).toHaveLength(1)

      // Close item for 901 intentionally; delete item for 902 out-of-band to test missing-review recovery.
      const item901 = s.botItems.list(botId).find((i) => i.title.includes('Mid-batch 1'))!
      s.botItems.resolve(item901.id, item901.revision, { nextStatus: 'done' }, 'owner-1')
      const item902 = s.botItems.list(botId).find((i) => i.title.includes('Mid-batch 2'))!
      s.db.prepare('DELETE FROM bot_items WHERE id = ?').run(item902.id)
      // Force BotItemStore cache refresh by reading get() -> recreate via recoverConnectorReviews.
      const accessReq = s.externalTrust.listAccessRequests(botId)[0]!
      // Even if owner later grants auto-readonly to `later-approved`, review recovery MUST cap historical blocked events to review-first!
      s.externalTrust.decideAccessRequest(accessReq.id, 'allow-sender', 'auto-readonly')

      const recovered = await restarted.recoverConnectorReviews(s, gh.id, {
        includeApprovedBlocked: true,
        senderId: 'later-approved',
      })
      expect(recovered).toEqual({
        recoveredPending: 0,
        recoveredUncertain: 0,
        recreatedMissingReviews: 1,
        recoveredApprovedBlocked: 1,
        failed: 0,
      })
      // Closed item 901 stayed done, 902 was recreated, 906 became a review-first item (0 child tasks!).
      expect(s.botItems.get(item901.id)?.status).toBe('done')
      expect(
        s.store.get().tasks.filter((t) => t.botJob?.botId === botId && t.id !== botId),
      ).toHaveLength(0)
      expect(s.botItems.list(botId).some((i) => i.title.includes('Blocked sender issue'))).toBe(
        true,
      )
    } finally {
      s.botItems.create = originalCreate
      await srv.close()
    }
  })

  it('handles reordered revisions cleanly without regressing open or closed review items', async () => {
    const f = await setupBotRuntime()
    const s = f.runtime.services
    const created = await f.create(f.draft())
    const { id: botId } = (await created.response.json()) as { id: string }

    s.externalTrust.setPolicy(botId, {
      mode: 'allowlist',
      allowedSenders: [
        {
          connector: 'github-poll',
          externalUserId: 'octocat',
          displayName: 'Octocat',
          executionMode: 'review-first',
          addedAt: '2026-12-12T00:00:00.000Z',
        },
      ],
    })

    let phase = 1
    const srv = await startTestServer((req, res) => {
      if (req.url !== '/github/reordered') {
        res.writeHead(404)
        res.end()
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      if (phase === 1) {
        // Same-page reordered revisions for both entities: descending on 501, ascending on 502.
        res.end(
          JSON.stringify([
            {
              id: 501,
              title: 'Issue 501 rev-5',
              body: 'Latest 10:05',
              updated_at: '2026-12-12T10:05:00Z',
              user: { login: 'octocat' },
            },
            {
              id: 501,
              title: 'Issue 501 rev-1',
              body: 'Stale 10:01',
              updated_at: '2026-12-12T10:01:00Z',
              user: { login: 'octocat' },
            },
            {
              id: 502,
              title: 'Issue 502 rev-2',
              body: 'Old 10:02',
              updated_at: '2026-12-12T10:02:00Z',
              user: { login: 'octocat' },
            },
            {
              id: 502,
              title: 'Issue 502 rev-8',
              body: 'Latest 10:08',
              updated_at: '2026-12-12T10:08:00Z',
              user: { login: 'octocat' },
            },
          ]),
        )
        return
      }
      if (phase === 2) {
        // Delayed stale revision arrives in a later poll.
        res.end(
          JSON.stringify([
            {
              id: 501,
              title: 'Issue 501 rev-3',
              body: 'Delayed stale 10:03',
              updated_at: '2026-12-12T10:03:00Z',
              user: { login: 'octocat' },
            },
          ]),
        )
        return
      }
      if (phase === 3) {
        // Newer revision arrives while review item is still open -> updates in place.
        res.end(
          JSON.stringify([
            {
              id: 501,
              title: 'Issue 501 rev-12',
              body: 'Updated 10:12',
              updated_at: '2026-12-12T10:12:00Z',
              user: { login: 'octocat' },
            },
          ]),
        )
        return
      }
      if (phase === 4) {
        // Newer revision arrives AFTER owner closed 501 -> opens fresh review item without mutating closed item.
        res.end(
          JSON.stringify([
            {
              id: 501,
              title: 'Issue 501 rev-20',
              body: 'Reopened follow-up 10:20',
              updated_at: '2026-12-12T10:20:00Z',
              user: { login: 'octocat' },
            },
          ]),
        )
        return
      }
      // Phase 5: stale revision after closure -> ignored.
      res.end(
        JSON.stringify([
          {
            id: 501,
            title: 'Issue 501 rev-15',
            body: 'Stale 10:15',
            updated_at: '2026-12-12T10:15:00Z',
            user: { login: 'octocat' },
          },
        ]),
      )
    })

    try {
      const gh = s.localConnectors.upsert({
        botId,
        kind: 'github-poll',
        label: 'GitHub Reorder',
        enabled: true,
        target: `${srv.baseUrl}/github/reordered`,
      })

      // Phase 1: 4 raw events for 2 entities -> only the 2 newest revisions become review items.
      expect(
        await s.localConnectors.pollConnectorOnce(s, gh.id, fetch, { startWorker: false }),
      ).toEqual({ processed: 2 })
      expect(s.botItems.list(botId)).toHaveLength(2)
      const item501 = s.botItems.list(botId).find((i) => i.title.includes('Issue 501'))!
      const item502 = s.botItems.list(botId).find((i) => i.title.includes('Issue 502'))!
      expect(item501.description).toContain('Latest 10:05')
      expect(item502.description).toContain('Latest 10:08')
      expect(
        s.localConnectors.listIngestedEvents(gh.id, { statuses: ['stale-ignored'] }),
      ).toHaveLength(2)

      // Phase 2: delayed stale revision 10:03 ignored, does NOT regress item501.
      phase = 2
      expect(
        await s.localConnectors.pollConnectorOnce(s, gh.id, fetch, { startWorker: false }),
      ).toEqual({ processed: 0 })
      expect(s.botItems.get(item501.id)?.description).toContain('Latest 10:05')

      // Phase 3: newer revision 10:12 updates open item501 in place (still 2 items total).
      phase = 3
      expect(
        await s.localConnectors.pollConnectorOnce(s, gh.id, fetch, { startWorker: false }),
      ).toEqual({ processed: 1 })
      expect(s.botItems.list(botId)).toHaveLength(2)
      const updated501 = s.botItems.get(item501.id)!
      expect(updated501.description).toContain('Updated 10:12')

      // Phase 4: owner closes item501, then newer revision 10:20 opens a fresh review item.
      s.botItems.resolve(updated501.id, updated501.revision, { nextStatus: 'done' }, 'owner-1')
      phase = 4
      expect(
        await s.localConnectors.pollConnectorOnce(s, gh.id, fetch, { startWorker: false }),
      ).toEqual({ processed: 1 })
      expect(s.botItems.get(item501.id)?.status).toBe('done')
      expect(s.botItems.list(botId)).toHaveLength(3)
      const fresh501 = s.botItems
        .list(botId)
        .find((i) => i.description.includes('Reopened follow-up 10:20'))
      expect(fresh501?.status).toBe('needs-you')

      // Phase 5: stale 10:15 after 10:20 is ignored.
      phase = 5
      expect(
        await s.localConnectors.pollConnectorOnce(s, gh.id, fetch, { startWorker: false }),
      ).toEqual({ processed: 0 })
      expect(s.botItems.list(botId)).toHaveLength(3)
    } finally {
      await srv.close()
    }
  })

  it('never replays uncertain external side effects on launch failure or crash mid-dispatch, converting them to review recovery instead', async () => {
    const f = await setupBotRuntime()
    const s = f.runtime.services
    const created = await f.create(f.draft())
    const { id: botId } = (await created.response.json()) as { id: string }

    s.externalTrust.setPolicy(botId, {
      mode: 'allowlist',
      allowedSenders: [
        {
          connector: 'github-poll',
          externalUserId: 'octocat',
          displayName: 'Octocat',
          executionMode: 'auto-readonly',
          addedAt: '2026-12-12T00:00:00.000Z',
        },
      ],
    })

    const srv = await startTestServer((req, res) => {
      if (req.url === '/github/auto') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify([
            {
              id: 777,
              title: 'Run deploy verification',
              body: 'Check staging rollout',
              html_url: 'https://github.com/org/repo/issues/777',
              updated_at: '2026-12-12T11:00:00Z',
              user: { login: 'octocat' },
            },
          ]),
        )
        return
      }
      res.writeHead(404)
      res.end()
    })

    const originalStart = s.tasks.start.bind(s.tasks)
    let startCalls = 0
    s.tasks.start = (async () => {
      startCalls++
      throw new Error('Simulated worker launch uncertainty')
    }) as typeof s.tasks.start

    try {
      const gh = s.localConnectors.upsert({
        botId,
        kind: 'github-poll',
        label: 'GitHub Auto',
        enabled: true,
        target: `${srv.baseUrl}/github/auto`,
      })

      // 1. Launch fails -> marked uncertain-side-effect + queued needs-you review recovery item.
      await s.localConnectors.pollConnectorOnce(s, gh.id, fetch, { startWorker: true })
      expect(startCalls).toBe(1)
      expect(
        s.localConnectors.listIngestedEvents(gh.id, { statuses: ['uncertain-side-effect'] }),
      ).toHaveLength(1)
      const recoveryItems = s.botItems.list(botId)
      expect(recoveryItems).toHaveLength(1)
      expect(recoveryItems[0]?.status).toBe('needs-you')
      expect(recoveryItems[0]?.description).toContain('NO AUTO-REPLAY')

      // Retrying poll & explicit recovery MUST NOT replay s.tasks.start!
      await s.localConnectors.pollConnectorOnce(s, gh.id, fetch, { startWorker: true })
      await s.localConnectors.recoverConnectorReviews(s, gh.id, { startWorker: true })
      expect(startCalls).toBe(1)
      expect(s.botItems.list(botId)).toHaveLength(1)

      // 2. Simulate hard crash leaving an event stuck in `dispatch-started` in SQLite.
      const now = '2026-12-12T11:05:00.000Z'
      s.db
        .prepare(
          `INSERT INTO local_connector_events (
             id, connector_id, bot_id, connector_kind, entity_key, revision,
             sender_id, sender_name, source_label, title, text, url, item_kind,
             status, execution_mode, task_id, attempts, created_at, updated_at
           ) VALUES (?, ?, ?, 'github-poll', '778', ?, 'octocat', 'Octocat', ?, 'Crashed run', 'Mid-flight body', NULL, 'issue', 'dispatch-started', 'auto-readonly', 'crashed-task-778', 1, ?, ?)`,
        )
        .run('ev-crashed-778', gh.id, botId, now, `${srv.baseUrl}/github/auto`, now, now)

      const restarted = new LocalConnectorManager(s.db)
      const rec = await restarted.recoverPendingEvents(s, gh.id, { startWorker: true })
      expect(rec).toEqual({ processed: 0, uncertainRecovered: 1, failed: 0 })
      // NEVER called s.tasks.start again!
      expect(startCalls).toBe(1)
      expect(
        restarted.listIngestedEvents(gh.id, { statuses: ['uncertain-side-effect'] }),
      ).toHaveLength(2)
      expect(s.botItems.list(botId)).toHaveLength(2)
    } finally {
      s.tasks.start = originalStart
      await srv.close()
    }
  })

  it('handles Google Direct paged nextPageToken bursts with retry and Calendar 410 Gone syncToken recovery', async () => {
    const f = await setupBotRuntime()
    const s = f.runtime.services
    const created = await f.create(f.draft())
    const { id: botId } = (await created.response.json()) as { id: string }

    s.externalTrust.setPolicy(botId, {
      mode: 'allowlist',
      allowedSenders: [
        {
          connector: 'google-direct',
          externalUserId: 'ops@example.com',
          displayName: 'Ops',
          executionMode: 'review-first',
          addedAt: '2026-12-12T00:00:00.000Z',
        },
      ],
    })

    let failGmailPage2Once = true
    let calendarCalls = 0
    const srv = await startTestServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname === '/gmail') {
        const pt = url.searchParams.get('pageToken')
        if (!pt) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify({
              nextPageToken: 'g-p2',
              messages: [
                { id: 'gm-8', from: 'ops@example.com', snippet: 'Mail 8', historyId: '108' },
                { id: 'gm-7', from: 'ops@example.com', snippet: 'Mail 7', historyId: '107' },
                { id: 'gm-6', from: 'ops@example.com', snippet: 'Mail 6', historyId: '106' },
              ],
            }),
          )
          return
        }
        if (pt === 'g-p2') {
          if (failGmailPage2Once) {
            failGmailPage2Once = false
            res.writeHead(503, { 'content-type': 'application/json', 'retry-after': '30' })
            res.end(JSON.stringify({ error: 'Temporarily unavailable' }))
            return
          }
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify({
              nextPageToken: 'g-p3',
              messages: [
                { id: 'gm-5', from: 'ops@example.com', snippet: 'Mail 5', historyId: '105' },
                { id: 'gm-4', from: 'ops@example.com', snippet: 'Mail 4', historyId: '104' },
                { id: 'gm-3', from: 'ops@example.com', snippet: 'Mail 3', historyId: '103' },
              ],
            }),
          )
          return
        }
        if (pt === 'g-p3') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify({
              messages: [
                { id: 'gm-2', from: 'ops@example.com', snippet: 'Mail 2', historyId: '102' },
                { id: 'gm-1', from: 'ops@example.com', snippet: 'Mail 1', historyId: '101' },
              ],
            }),
          )
          return
        }
      }
      if (url.pathname === '/calendar') {
        calendarCalls++
        const st = url.searchParams.get('syncToken')
        if (st === 'cal-sync-expired') {
          res.writeHead(410, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: 'Sync token expired' }))
          return
        }
        if (!url.searchParams.has('pageToken')) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify({
              ...(calendarCalls === 1
                ? { nextSyncToken: 'cal-sync-expired' }
                : { nextPageToken: 'calendar-2' }),
              items: [
                {
                  id: 'cal-ev-1',
                  summary: 'Sync 1',
                  updated: '2026-12-12T09:00:00Z',
                  creator: { email: 'ops@example.com', displayName: 'Ops' },
                },
              ],
            }),
          )
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            nextSyncToken: 'cal-sync-fresh',
            items: [
              {
                id: 'cal-ev-1',
                summary: 'Sync 1',
                updated: '2026-12-12T09:00:00Z',
                creator: { email: 'ops@example.com', displayName: 'Ops' },
              },
              {
                id: 'cal-ev-2',
                summary: 'Recovered after 410',
                updated: '2026-12-12T09:30:00Z',
                creator: { email: 'ops@example.com', displayName: 'Ops' },
              },
            ],
          }),
        )
        return
      }
      res.writeHead(404)
      res.end()
    })

    try {
      const gmail = s.localConnectors.upsert({
        botId,
        kind: 'google-direct',
        label: 'Gmail Burst',
        enabled: true,
        target: `${srv.baseUrl}/gmail`,
      })
      const g1 = await s.localConnectors.pollConnectorOnce(s, gmail.id, fetch, {
        startWorker: false,
      })
      expect(g1.processed).toBe(3)
      expect(g1.error).toContain('503')
      expect(s.localConnectors.getCheckpoint(gmail.id)?.pendingPageToken).toBe('g-p2')

      const g2 = await s.localConnectors.pollConnectorOnce(s, gmail.id, fetch, {
        startWorker: false,
      })
      expect(g2).toEqual({ processed: 5 })
      expect(s.botItems.list(botId)).toHaveLength(8)

      // Calendar 410 Gone sync token reset -> clean full sync recovers cal-ev-2 without duplicating cal-ev-1.
      const cal = s.localConnectors.upsert({
        botId,
        kind: 'google-direct',
        label: 'Calendar Sync',
        enabled: true,
        target: `${srv.baseUrl}/calendar`,
      })
      expect(
        await s.localConnectors.pollConnectorOnce(s, cal.id, fetch, { startWorker: false }),
      ).toEqual({ processed: 1 })
      expect(s.localConnectors.getCheckpoint(cal.id)?.syncToken).toBe('cal-sync-expired')

      expect(
        await s.localConnectors.pollConnectorOnce(s, cal.id, fetch, { startWorker: false }),
      ).toEqual({ processed: 1 })
      expect(s.localConnectors.getCheckpoint(cal.id)?.syncToken).toBe('cal-sync-fresh')
      expect(calendarCalls).toBe(4)
      expect(s.botItems.list(botId)).toHaveLength(10)
    } finally {
      await srv.close()
    }
  })

  it('deduplicates Slack Socket Mode redeliveries, ignores stale reordered edits, and handles refresh_requested disconnect', async () => {
    const f = await setupBotRuntime()
    const s = f.runtime.services
    const created = await f.create(f.draft())
    const { id: botId } = (await created.response.json()) as { id: string }

    s.externalTrust.setPolicy(botId, {
      mode: 'allowlist',
      allowedSenders: [
        {
          connector: 'slack-socket',
          externalUserId: 'U_OPS',
          displayName: 'Ops User',
          executionMode: 'review-first',
          addedAt: '2026-12-12T00:00:00.000Z',
        },
      ],
    })

    const acked: string[] = []
    const srv = await startTestServer((req, res) => {
      if (req.url === '/api/apps.connections.open' && req.method === 'POST') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, url: srv.wsUrl }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    const wss = new WebSocketServer({ server: srv.server, path: '/socket' })
    const sockets: import('ws').WebSocket[] = []
    wss.on('connection', (sock) => {
      sockets.push(sock)
      sock.on('message', (data) => {
        const parsed = JSON.parse(
          (Array.isArray(data)
            ? Buffer.concat(data)
            : Buffer.isBuffer(data)
              ? data
              : Buffer.from(data)
          ).toString(),
        ) as { envelope_id?: string }
        if (parsed.envelope_id) acked.push(parsed.envelope_id)
      })
    })

    try {
      const slack = s.localConnectors.upsert({
        botId,
        kind: 'slack-socket',
        label: 'Ops Slack',
        enabled: true,
      })
      const conn = await s.localConnectors.connectSlackSocketMode(s, slack.id, {
        appsConnectionsOpenUrl: `${srv.baseUrl}/api/apps.connections.open`,
        appTokenOverride: 'xapp-test',
        startWorker: false,
      })
      expect(conn).toEqual({ connected: true })
      await waitForCondition(() => sockets.length === 1)
      const ws = sockets[0]!

      // 1. Initial Slack event
      ws.send(
        JSON.stringify({
          envelope_id: 'env-1',
          payload: {
            event_id: 'Ev01',
            event: {
              user: 'U_OPS',
              channel: 'C_INC',
              ts: '1700000001.000100',
              text: 'Initial alert',
            },
          },
        }),
      )
      await waitForCondition(() => acked.includes('env-1') && s.botItems.list(botId).length === 1)

      // 2. Exact envelope redelivery AND same channel:ts under a new envelope_id -> acked, 0 duplicates
      ws.send(
        JSON.stringify({
          envelope_id: 'env-1',
          payload: {
            event_id: 'Ev01',
            event: {
              user: 'U_OPS',
              channel: 'C_INC',
              ts: '1700000001.000100',
              text: 'Initial alert',
            },
          },
        }),
      )
      ws.send(
        JSON.stringify({
          envelope_id: 'env-2-dup',
          payload: {
            event_id: 'Ev01-dup',
            event: {
              user: 'U_OPS',
              channel: 'C_INC',
              ts: '1700000001.000100',
              text: 'Initial alert',
            },
          },
        }),
      )
      await waitForCondition(() => acked.includes('env-2-dup'))
      expect(s.botItems.list(botId)).toHaveLength(1)

      // 3. Newer edit updates review item in place; stale reordered edit is ignored
      ws.send(
        JSON.stringify({
          envelope_id: 'env-3-edit-new',
          payload: {
            event: {
              user: 'U_OPS',
              channel: 'C_INC',
              ts: '1700000001.000100',
              edited: { ts: '1700000005.000100' },
              text: 'Updated alert v2',
            },
          },
        }),
      )
      await waitForCondition(
        () =>
          acked.includes('env-3-edit-new') &&
          Boolean(s.botItems.list(botId)[0]?.description.includes('Updated alert v2')),
      )
      expect(s.botItems.list(botId)).toHaveLength(1)

      ws.send(
        JSON.stringify({
          envelope_id: 'env-4-edit-stale',
          payload: {
            event: {
              user: 'U_OPS',
              channel: 'C_INC',
              ts: '1700000001.000100',
              edited: { ts: '1700000002.000100' },
              text: 'Stale edit v1.5',
            },
          },
        }),
      )
      await waitForCondition(() => acked.includes('env-4-edit-stale'))
      expect(s.botItems.list(botId)[0]?.description).toContain('Updated alert v2')

      // 4. Slack refresh_requested disconnect transitions status cleanly to idle without error
      ws.send(JSON.stringify({ type: 'disconnect', reason: 'refresh_requested' }))
      await waitForCondition(
        () => s.localConnectors.list(botId).find((c) => c.id === slack.id)?.lastStatus === 'idle',
      )
      expect(
        s.localConnectors.list(botId).find((c) => c.id === slack.id)?.lastError,
      ).toBeUndefined()
    } finally {
      s.localConnectors.stopAll()
      await new Promise<void>((resolve) => wss.close(() => resolve()))
      await srv.close()
    }
  })

  it('persists signed webhook replay nonces in SQLite across store restarts', () => {
    const db = openDatabase(':memory:')
    try {
      const trust1 = new ExternalTrustAndConnectorStore(db)
      const hook = trust1.createWebhook('bot-restart', 'LAN Hook')
      const nowMs = Date.parse('2026-12-12T12:00:00.000Z')
      const tsSec = Math.floor(nowMs / 1000)
      const rawBody = '{"text":"deploy check"}'
      const sig = computeWebhookSignature(hook.primarySecret, tsSec, rawBody)

      expect(
        trust1.verifySignedWebhookDelivery({
          botId: 'bot-restart',
          hookId: hook.id,
          timestampHeader: String(tsSec),
          signatureHeader: sig,
          nonceHeader: 'durable-nonce-1',
          rawBody,
          nowMs,
        }),
      ).toEqual({ ok: true, usedSecondaryKey: false })

      // Simulate restart with a fresh ExternalTrustAndConnectorStore against the same SQLite DB.
      const trust2 = new ExternalTrustAndConnectorStore(db)
      expect(
        trust2.verifySignedWebhookDelivery({
          botId: 'bot-restart',
          hookId: hook.id,
          timestampHeader: String(tsSec),
          signatureHeader: sig,
          nonceHeader: 'durable-nonce-1',
          rawBody,
          nowMs: nowMs + 5000,
        }),
      ).toMatchObject({ ok: false, status: 409 })
    } finally {
      db.close()
    }
  })
})

it.each(['disable', 'remove'] as const)(
  'ignores a delayed response after %s and prevents overlapping polls',
  async (action) => {
    const f = await setupBotRuntime()
    const s = f.runtime.services
    const { id: botId } = (await (await f.create()).response.json()) as { id: string }
    const manager = s.localConnectors
    const config = manager.upsert({
      botId,
      kind: 'github-poll',
      label: 'issues',
      enabled: true,
      target: 'http://lan/issues',
    })
    const started = deferred<void>()
    const response = deferred<Response>()
    let reads = 0
    const delayed: typeof fetch = async () => {
      reads++
      started.resolve()
      return response.promise
    }
    const first = manager.pollConnectorOnce(s, config.id, delayed)
    await started.promise
    const concurrent = manager.pollConnectorOnce(s, config.id, delayed)
    await Promise.resolve()
    if (action === 'disable') manager.upsert({ ...config, enabled: false })
    else manager.remove(config.id)
    response.resolve(Response.json([{ id: 1, title: 'old event', user: { login: 'sender' } }]))
    await Promise.all([first, concurrent])
    expect(reads).toBe(1)
    expect(manager.getCheckpoint(config.id)).toBeUndefined()
    expect(manager.listIngestedEvents(config.id)).toEqual([])
    expect(manager.list(botId).map((c) => c.lastStatus)).toEqual(
      action === 'disable' ? ['idle'] : [],
    )
  },
)

it('keeps Bot connector identity fixed and deletes its local history with the Bot', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const { id: botId } = (await (await f.create()).response.json()) as { id: string }
  const config = {
    botId,
    kind: 'github-poll',
    label: 'issues',
    enabled: true,
    target: 'http://lan/issues',
  }
  const post = (action: string, input: unknown) =>
    f.request('/api/bot-trust/connectors/' + action, input)
  const { connector } = (await (await post('upsert', config)).json()) as {
    connector: { id: string }
  }
  const { id } = connector
  await s.localConnectors.pollConnectorOnce(s, id, async () =>
    Response.json([{ id: 1, title: 'old event', user: { login: 'sender' } }]),
  )
  expect(s.localConnectors.listIngestedEvents(id)).toHaveLength(1)
  for (const change of [
    { target: 'http://other/issues' },
    { kind: 'linear-poll' },
    { botId: 'other' },
  ]) {
    expect((await post('upsert', { ...config, id, ...change })).status).toBe(409)
  }
  expect(await (await post('list', { botId })).json()).toMatchObject({
    connectors: [{ ...config, id }],
  })
  const check = s.revisionChecks.record(botId, {
    revision: 'tree',
    command: 'test',
    status: 'failed',
    verifiedAt: new Date().toISOString(),
  })
  s.revisionChecks.rememberFailures('project', check.id, ['index.ts'])
  s.mcpActionReceipts.recordPending({
    taskId: botId,
    actionId: 'write',
    server: 'test',
    tool: 'create',
  })
  s.mcpActionReceipts.reconcilePendingOnStartup()
  s.mcpActionReceipts.setReviewed(botId, 'write', true)
  expect((await f.request('/api/tasks/lifecycle', { id: botId, action: 'delete' })).status).toBe(
    200,
  )
  expect(s.localConnectors.list(botId)).toEqual([])
  expect(s.localConnectors.listIngestedEvents(id)).toEqual([])
  expect(s.localConnectors.getCheckpoint(id)).toBeUndefined()
  expect(s.revisionChecks.listForTask(botId)).toEqual([])
  expect(s.db.prepare('select * from check_failure_paths where check_id=?').all(check.id)).toEqual(
    [],
  )
  expect(s.mcpActionReceipts.reviewed(botId)).toEqual([])
  expect(s.mcpActionReceipts.listForTask(botId)).toEqual([])
})

it('queues the approved event once for review only, and keeps newer sender choices on retries', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const { id: botId } = (await (await f.create()).response.json()) as { id: string }
  const { id } = s.localConnectors.upsert({
    botId,
    kind: 'github-poll',
    target: 'http://lan/issues',
    label: 'Issues',
    enabled: true,
  })
  await s.localConnectors.pollConnectorOnce(s, id, async () =>
    Response.json([
      { id: 1, title: 'First', user: { login: 'first' } },
      { id: 2, title: 'Second', user: { login: 'second' } },
    ]),
  )
  const first = s.externalTrust.listAccessRequests(botId).find((r) => r.externalUserId === 'first')!
  const decide = (decision: string) =>
    f.request('/api/bot-trust/access-requests/decide', {
      requestId: first.id,
      decision,
      executionMode: 'auto-readonly',
    })
  expect((await decide('allow-sender')).status).toBe(200)
  expect((await decide('allow-sender')).status).toBe(200)
  expect(s.botItems.list(botId)).toHaveLength(1)
  expect(s.localConnectors.listIngestedEvents(id).map((e) => e.status)).toEqual([
    'review-queued',
    'access-requested',
  ])
  expect(f.inputs).toEqual([])
  const sender = s.externalTrust.getPolicy(botId).allowedSenders[0]!
  const revoke = (addedAt: string) =>
    f.request('/api/bot-trust/access-requests/revoke', { botId, sender: { ...sender, addedAt } })
  expect((await revoke('2020-01-01T00:00:00.000Z')).status).toBe(409)
  expect((await revoke(sender.addedAt)).status).toBe(200)
  expect((await decide('allow-sender')).status).toBe(200)
  expect(s.externalTrust.getPolicy(botId).allowedSenders).toEqual([])
  expect((await decide('deny')).status).toBe(409)
  const second = s.externalTrust
    .listAccessRequests(botId)
    .find((r) => r.externalUserId === 'second')!
  const once = () =>
    f.request('/api/bot-trust/access-requests/decide', {
      requestId: second.id,
      decision: 'allow-once',
    })
  const reviewable = async () =>
    (
      (await (await f.request('/api/bot-trust/connectors/list', { botId })).json()) as {
        reviewableRequestIds: string[]
      }
    ).reviewableRequestIds
  expect(await reviewable()).toEqual([second.id])
  const config = s.localConnectors.list(botId)[0]!
  s.localConnectors.upsert({ ...config, enabled: false })
  expect(await reviewable()).toEqual([])
  expect((await once()).status).toBe(409)
  expect(s.botItems.list(botId)).toHaveLength(1)
  s.localConnectors.upsert({ ...config, enabled: true })
  expect(await reviewable()).toEqual([second.id])
  expect((await once()).status).toBe(200)
  expect(await reviewable()).toEqual([])
  expect((await once()).status).toBe(200)
  expect(s.botItems.list(botId)).toHaveLength(2)
  expect(s.externalTrust.getPolicy(botId).allowedSenders).toEqual([])
  expect(f.inputs).toEqual([])
  expect(
    (
      await f.request('/api/bot-trust/access-requests/decide', {
        requestId: second.id,
        decision: 'allow-sender',
      })
    ).status,
  ).toBe(409)
  await s.localConnectors.pollConnectorOnce(s, id, async () =>
    Response.json([{ id: 3, title: 'Next', user: { login: 'second' } }]),
  )
  expect(s.botItems.list(botId)).toHaveLength(2)
  expect(
    s.externalTrust
      .listAccessRequests(botId)
      .some((r) => r.status === 'pending' && r.externalUserId === 'second'),
  ).toBe(true)
})

it('schedules enabled Telegram sources and resumes at the next update', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const { id: botId } = (await (await f.create()).response.json()) as { id: string }
  const requests: string[] = []
  const srv = await startTestServer((req, res) => {
    requests.push(req.url ?? '')
    res.end(
      JSON.stringify({
        ok: true,
        result:
          requests.length === 1
            ? [
                {
                  update_id: 91,
                  message: { text: 'Build status', from: { id: 21, username: 'visitor' } },
                },
              ]
            : [],
      }),
    )
  })
  const manager = s.localConnectors
  const resolve = vi.spyOn(s.externalSecrets, 'resolve').mockResolvedValue('fixture')
  const polls = vi.spyOn(manager, 'pollConnectorOnce')
  try {
    const config = manager.upsert({
      botId,
      kind: 'telegram-local',
      label: 'Updates',
      enabled: true,
      pollIntervalSeconds: 60,
      target: srv.baseUrl,
      secretRef: { provider: 'keychain', service: 'fixture', account: 'fixture' },
    })
    const start = Date.now()
    manager.tickEnabledConnectors(s, start)
    expect(polls).toHaveBeenCalledTimes(1)
    await polls.mock.results[0]?.value
    expect(manager.list(botId)[0]?.lastCursor).toBe('91')
    expect(s.externalTrust.listAccessRequests(botId)).toMatchObject([{ externalUserId: '21' }])
    manager.tickEnabledConnectors(s, start + 59999)
    expect(polls).toHaveBeenCalledTimes(1)
    manager.tickEnabledConnectors(s, start + 60000)
    expect(polls).toHaveBeenCalledTimes(2)
    await polls.mock.results[1]?.value
    manager.upsert({ ...config, enabled: false })
    manager.tickEnabledConnectors(s, start + 120000)
    expect(polls).toHaveBeenCalledTimes(2)
    expect(requests).toEqual([
      '/botfixture/getUpdates?timeout=0&limit=50',
      '/botfixture/getUpdates?timeout=0&limit=50&offset=92',
    ])
  } finally {
    manager.stopAll()
    resolve.mockRestore()
    polls.mockRestore()
    await srv.close()
  }
})

it('does not recreate connector history when a worker finishes starting after removal', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const { id: botId } = (await (await f.create()).response.json()) as { id: string }
  s.externalTrust.setPolicy(botId, {
    mode: 'allowlist',
    allowedSenders: [
      {
        connector: 'github-poll',
        externalUserId: 'sender',
        displayName: 'Sender',
        executionMode: 'auto-readonly',
        addedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
  })
  const manager = s.localConnectors
  const config = manager.upsert({
    botId,
    kind: 'github-poll',
    label: 'issues',
    enabled: true,
    target: 'http://lan/issues',
  })
  const started = deferred<void>()
  const finish = deferred<void>()
  const start = vi.spyOn(s.tasks, 'start').mockImplementation(async () => {
    started.resolve()
    await finish.promise
    return { done: Promise.resolve() }
  })
  try {
    const poll = manager.pollConnectorOnce(s, config.id, async () =>
      Response.json([{ id: 1, title: 'Check build', user: { login: 'sender' } }]),
    )
    await started.promise
    expect(manager.listIngestedEvents(config.id)).toMatchObject([{ status: 'dispatch-started' }])
    manager.remove(config.id)
    finish.resolve()
    await poll
    expect(manager.listIngestedEvents(config.id)).toEqual([])
    expect(manager.getCheckpoint(config.id)).toBeUndefined()
    expect(manager.list(botId)).toEqual([])
    expect(s.botItems.list(botId)).toEqual([])
  } finally {
    finish.resolve()
    start.mockRestore()
  }
})

it('resolves Gmail list IDs to distinct review-only senders once and retries failed metadata reads', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const { id: botId } = (await (await f.create()).response.json()) as { id: string }
  const manager = s.localConnectors
  const config = manager.upsert({ botId, kind: 'google-direct', label: 'Gmail', enabled: true })
  const details: string[] = []
  const read: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input)
    expect(url.origin).toBe('https://gmail.googleapis.com')
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture')
    if (url.pathname.endsWith('/messages'))
      return Response.json({
        messages: [
          { id: 'm1', threadId: 'thread' },
          { id: 'm2', threadId: 'thread' },
        ],
      })
    expect(url.searchParams.get('format')).toBe('metadata')
    expect(url.searchParams.getAll('metadataHeaders')).toEqual(['From', 'Subject'])
    const id = url.pathname.split('/').at(-1)!
    details.push(id)
    if (details.length === 1) return new Response(null, { status: 503 })
    return Response.json({
      id,
      payload: {
        headers: [
          { name: 'from', value: id + '@example.com' },
          { name: 'Subject', value: 'Subject ' + id },
        ],
      },
    })
  }
  const poll = () =>
    manager.pollConnectorOnce(s, config.id, read, { tokenOverride: 'fixture', startWorker: false })
  expect((await poll()).error).toContain('503')
  expect(manager.list(botId)[0]?.lastCursor).toBeUndefined()
  expect(s.externalTrust.listAccessRequests(botId)).toEqual([])
  s.externalTrust.setPolicy(botId, {
    mode: 'allowlist',
    allowedSenders: [
      {
        connector: 'google-direct',
        externalUserId: 'gmail:m1@example.com',
        displayName: 'Mail',
        addedAt: '2026-01-01T00:00:00.000Z',
        executionMode: 'auto-readonly',
      },
    ],
  })
  expect(await poll()).toEqual({ processed: 2 })
  expect(s.externalTrust.listAccessRequests(botId)).toMatchObject([
    { externalUserId: 'gmail:m2@example.com', preview: 'Subject m2' },
  ])
  expect(s.botItems.list(botId)).toHaveLength(1)
  expect(
    manager
      .listIngestedEvents(config.id)
      .map((e) => e.status)
      .sort(),
  ).toEqual(['access-requested', 'review-queued'])
  expect(await poll()).toEqual({ processed: 0 })
  expect(details).toEqual(['m1', 'm1', 'm2'])
})

it.each(['whatsapp-local', 'signal-local'] as const)(
  'accepts a paired %s delivery once, requiring review even with an automatic sender grant',
  async (connector) => {
    const f = await setupBotRuntime()
    const s = f.runtime.services
    const { id: botId } = (await (await f.create()).response.json()) as { id: string }
    const post = (deliveryId: string, text = 'Status?') =>
      f.request('/api/connectors/messaging/local-ingest', {
        botId,
        connector,
        externalUserId: 'sender',
        senderName: 'Visitor',
        text,
        deliveryId,
        isOwner: true,
      })
    const first = await (await post('one')).json()
    expect(first).toMatchObject({ delivery: { status: 'access-requested' } })
    expect(await (await post('one')).json()).toEqual(first)
    expect((await post('one', 'Changed message')).status).toBe(409)
    const requests = s.externalTrust.listAccessRequests(botId)
    expect(requests).toHaveLength(1)
    expect(
      (
        await f.request('/api/bot-trust/access-requests/decide', {
          requestId: requests[0]!.id,
          decision: 'allow-sender',
          executionMode: 'auto-readonly',
        })
      ).status,
    ).toBe(200)
    expect(await (await post('one')).json()).toMatchObject({
      delivery: { status: 'review-queued' },
    })
    const second = await (await post('two')).json()
    expect(second).toMatchObject({ delivery: { status: 'review-queued' } })
    expect(await (await post('two')).json()).toEqual(second)
    expect(s.botItems.list(botId)).toHaveLength(2)
    expect(f.inputs).toEqual([])
    expect(s.localConnectors.recentDecisions(botId, s.externalTrust)).toHaveLength(2)
    expect((await f.request('/api/tasks/lifecycle', { id: botId, action: 'delete' })).status).toBe(
      200,
    )
    expect(s.localConnectors.recentDecisions(botId, s.externalTrust)).toEqual([])
  },
)
