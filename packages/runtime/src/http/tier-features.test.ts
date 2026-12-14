import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { startRuntime } from '../index.js'
import { discoverExternalMcpConfigs } from '../mcp-oauth/gateway.js'
import {
  shouldCompactWhileCacheWarm,
  WarmCacheCompactionCoordinator,
} from '../agents/tasks/warm-cache-compaction.js'
import { TerminalAccountFailoverCoordinator } from '../terminal/account-failover.js'
import { OutputSecretScrubber } from '../agents/execution/secret-scrubber.js'
import { LocalOtlpExporter } from '../diagnostics/otlp-exporter.js'
import { savePendingHarness } from '../agents/tasks/pending-harness.js'

describe('Tiers 1-3 runtime integration', () => {
  it('proxies MCP gateway requests with runtime-injected env credentials and discovers Claude/Codex configs without leaking secrets', async () => {
    let seenAuth: string | undefined
    let seenBody = ''
    const upstream = createServer(async (req, res) => {
      seenAuth = req.headers.authorization
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      seenBody = Buffer.concat(chunks).toString('utf8')
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true } }))
    })
    const listening = once(upstream, 'listening')
    upstream.listen(0, '127.0.0.1')
    await listening
    const addr = upstream.address()
    if (!addr || typeof addr === 'string') throw new Error('Missing upstream address')

    const ownerToken = 'mcp-gateway-owner-token-at-least-thirty-two-characters'
    process.env.DOVO_TEST_MCP_UPSTREAM_KEY = 'super-secret-upstream-token-999'
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken,
      port: 0,
    })

    const fakeHome = mkdtempSync(join(tmpdir(), 'dovo-mcp-import-'))
    try {
      const post = (path: string, body: unknown) =>
        fetch(`http://127.0.0.1:${runtime.port}${path}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })

      // Enable MCP gateway preference
      runtime.services.preferences.save({
        ...runtime.services.preferences.get(),
        enableMcpGateway: true,
      })

      const upserted = await post('/api/mcp-gateway/upsert', {
        name: 'Linear MCP',
        upstreamUrl: `http://127.0.0.1:${addr.port}/mcp`,
        authSource: 'env',
        secretRef: 'DOVO_TEST_MCP_UPSTREAM_KEY',
      })
      expect(upserted.status).toBe(200)
      const { server } = (await upserted.json()) as {
        server: { id: string; hasCredentials: boolean }
      }
      expect(server.id).toBe('linear-mcp')
      expect(server.hasCredentials).toBe(true)

      // Issue scoped session token for a harness (harness never sees upstream secret)
      const sessionToken = runtime.services.mcpGateway.issueSessionToken('task-123')
      const proxied = await fetch(`http://127.0.0.1:${runtime.port}/api/mcp/up/${server.id}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sessionToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      })
      expect(proxied.status).toBe(200)
      expect(await proxied.json()).toEqual({ jsonrpc: '2.0', id: 1, result: { ok: true } })
      expect(seenAuth).toBe('Bearer super-secret-upstream-token-999')
      expect(seenBody).toContain('tools/list')

      // Invalid bearer rejected
      const rejected = await fetch(`http://127.0.0.1:${runtime.port}/api/mcp/up/${server.id}`, {
        method: 'POST',
        headers: { Authorization: 'Bearer wrong-token' },
      })
      expect(rejected.status).toBe(401)

      // Discover Claude and Codex MCP configs without exposing secret values
      writeFileSync(
        join(fakeHome, '.claude.json'),
        JSON.stringify({
          mcpServers: {
            'Linear MCP': { url: 'https://mcp.linear.app/mcp', env: { LINEAR_KEY: 'secret-val' } },
            github: {
              command: 'npx',
              args: ['-y', '@modelcontextprotocol/server-github'],
              env: { GITHUB_TOKEN: 'ghp_xxx' },
            },
          },
        }),
      )
      mkdirSync(join(fakeHome, '.codex'), { recursive: true })
      writeFileSync(
        join(fakeHome, '.codex', 'config.toml'),
        `[mcp_servers.sentry]\nurl = "https://mcp.sentry.dev/mcp"\nbearer_token_env_var = "SENTRY_TOKEN"\n`,
      )
      const candidates = discoverExternalMcpConfigs({
        homeDir: fakeHome,
        existingNames: new Set(['Linear MCP']),
      })
      expect(candidates.map((c) => c.name).sort()).toEqual(['Linear MCP', 'github', 'sentry'])
      const serialized = JSON.stringify(candidates)
      expect(serialized).not.toContain('secret-val')
      expect(serialized).not.toContain('ghp_xxx')
      expect(candidates.find((c) => c.name === 'Linear MCP')?.alreadyConfigured).toBe(true)
      expect(candidates.find((c) => c.name === 'sentry')?.envKeys).toEqual(['SENTRY_TOKEN'])
    } finally {
      delete process.env.DOVO_TEST_MCP_UPSTREAM_KEY
      rmSync(fakeHome, { recursive: true, force: true })
      await runtime.close()
      upstream.closeAllConnections()
      await new Promise<void>((resolve) => upstream.close(() => resolve()))
    }
  })

  it('serves host resources, thread groups, routine condition tests, workflow builder drafts, browser takeover, history import, Bot digest/feedback, and WhatsApp/Signal local trust gates', async () => {
    const ownerToken = 'tier-features-owner-token-at-least-thirty-two-characters'
    const runtime = await startRuntime({
      databasePath: ':memory:',
      ownerToken,
      port: 0,
    })
    try {
      const post = (path: string, body: unknown) =>
        fetch(`http://127.0.0.1:${runtime.port}${path}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })

      // 1. Snapshot advertises all new capability flags
      const snapRes = await fetch(`http://127.0.0.1:${runtime.port}/api/snapshot`, {
        headers: { Authorization: `Bearer ${ownerToken}` },
      })
      expect(snapRes.status).toBe(200)
      const snapshot = (await snapRes.json()) as Record<string, unknown>
      expect(snapshot.previewTunnelSupported).toBe(true)
      expect(snapshot.previewTunnelLocalhostSupported).toBe(true)
      expect(snapshot.mcpGatewaySupported).toBe(true)
      expect(snapshot.warmCacheCompactionSupported).toBe(true)
      expect(snapshot.botDigestSupported).toBe(true)
      expect(snapshot.messageCitationsSupported).toBe(true)
      expect(snapshot.terminalAccountFailoverSupported).toBe(true)
      expect(snapshot.hostResourcesSupported).toBe(true)
      expect(snapshot.threadPendingHarnessSupported).toBe(true)
      expect(snapshot.browserTakeoverSupported).toBe(true)
      expect(snapshot.browserHistoryImportSupported).toBe(true)
      expect(snapshot.threadGroupsSupported).toBe(true)
      expect(snapshot.secretScrubbingSupported).toBe(true)
      expect(snapshot.automationBuilderChatSupported).toBe(true)
      expect(snapshot.localMessagingConnectorsSupported).toBe(true)

      // 2. Host resource telemetry
      const hostRes = await post('/api/diagnostics/host-resources', { force: true })
      expect(hostRes.status).toBe(200)
      const { resources } = (await hostRes.json()) as {
        resources: { cpuCores: number; memoryTotalBytes: number; pressure: string }
      }
      expect(resources.cpuCores).toBeGreaterThan(0)
      expect(resources.memoryTotalBytes).toBeGreaterThan(0)
      expect(['normal', 'elevated', 'critical']).toContain(resources.pressure)

      // 3. Thread groups CRUD
      const createdGroup = await post('/api/thread-groups/create', {
        name: 'Checkout Migration',
        pinned: true,
        members: [{ taskId: 'task-a' }, { taskId: 'task-b', runtimeId: 'mac-mini' }],
      })
      expect(createdGroup.status).toBe(200)
      const { group } = (await createdGroup.json()) as {
        group: { id: string; name: string; pinned: boolean }
      }
      expect(group.pinned).toBe(true)
      const updatedGroup = await post('/api/thread-groups/update', {
        id: group.id,
        pinned: false,
      })
      expect(updatedGroup.status).toBe(200)
      expect((await post('/api/thread-groups/remove', { id: group.id })).status).toBe(200)

      // 4. Routine condition dry-run
      const condRes = await post('/api/jobs/test-condition', {
        condition: 'only if urgent invoice over $500 not spam',
        samples: [
          { id: '1', title: 'Urgent Invoice #9', text: 'Total due $1,200' },
          { id: '2', title: 'Urgent Invoice spam', text: 'Total due $2,000' },
          { id: '3', title: 'Small invoice', text: 'Total due $100' },
        ],
      })
      expect(condRes.status).toBe(200)
      const condJson = (await condRes.json()) as { matchedCount: number; totalCount: number }
      expect(condJson.totalCount).toBe(3)
      expect(condJson.matchedCount).toBe(1)

      // 5. Workflow builder chat draft
      const draftRes = await post('/api/jobs/draft-from-prompt', {
        prompt:
          'Every weekday at 8am check open PRs and ask me for approval before posting summary',
      })
      expect(draftRes.status).toBe(200)
      const { draft } = (await draftRes.json()) as {
        draft: { triggerKind: string; cron: string; nodes: unknown[] }
      }
      expect(draft.triggerKind).toBe('schedule')
      expect(draft.cron).toBe('0 8 * * 1-5')
      expect(draft.nodes).toHaveLength(3)

      // 6. Browser human takeover & hand back
      const takeRes = await post('/api/previews/browser/takeover/set', {
        resourceId: 'task-1',
        active: true,
        reason: 'Completing 2FA login',
      })
      expect(takeRes.status).toBe(200)
      expect(runtime.services.browserTakeover.isHumanInControl('task-1')).toBe(true)
      expect(() => runtime.services.browserTakeover.assertAgentAllowed('task-1')).toThrow(
        /2FA login/,
      )
      const backRes = await post('/api/previews/browser/takeover/set', {
        resourceId: 'task-1',
        active: false,
      })
      expect(backRes.status).toBe(200)
      expect(runtime.services.browserTakeover.isHumanInControl('task-1')).toBe(false)

      // 7. Browser history/bookmarks import
      const histRes = await post('/api/previews/browser/history-import', {
        sourceBrowser: 'chrome',
        bookmarks: [
          { title: 'Docs', url: 'https://example.com/docs' },
          { title: 'Bad', url: 'javascript:alert(1)' },
        ],
        history: [{ title: 'Local', url: 'http://localhost:3000' }],
      })
      expect(histRes.status).toBe(200)
      const histJson = (await histRes.json()) as { bookmarkCount: number; historyCount: number }
      expect(histJson.bookmarkCount).toBe(1)
      expect(histJson.historyCount).toBe(1)

      // 8. Bot digest, Useful/Not useful feedback, and local WhatsApp/Signal fail-closed trust
      const botId = 'bot-digest-test'
      const now = new Date().toISOString()
      runtime.services.store.update((w) => ({
        ...w,
        tasks: [
          ...w.tasks,
          {
            id: botId,
            title: 'Ops Bot',
            repositoryId: 'scratch',
            agentId: w.agents[0]?.id ?? 'codex',
            status: 'done',
            createdAt: now,
            updatedAt: now,
            messages: [],
            files: [],
            draft: '',
            example: false,
            bot: {
              role: 'Watch builds and report issues',
              state: 'active',
              revision: '11111111-1111-4111-8111-111111111111',
              responsibilities: 'Watch builds',
              createdAt: now,
              updatedAt: now,
            },
          },
        ],
      }))
      const { suggestion } = runtime.services.botSuggestions.propose(botId, {
        title: 'Build flaky on Linux',
        why: 'Failed twice in the last hour',
        proposedAction: 'bot_item',
      })
      expect(suggestion).toBeDefined()
      const suggestionId = suggestion!.id
      const digestRes = await post('/api/bots/digest/preview', {})
      expect(digestRes.status).toBe(200)
      const { digest } = (await digestRes.json()) as {
        digest: { totalOpenSuggestions: number; markdown: string }
      }
      expect(digest.totalOpenSuggestions).toBe(1)
      expect(digest.markdown).toContain('Build flaky on Linux')

      const fbRes = await post('/api/bots/suggestions/feedback', {
        id: suggestionId,
        feedback: 'not_useful',
        ruleText: 'Ignore single flaky Linux retries',
      })
      expect(fbRes.status).toBe(200)
      const fbJson = (await fbRes.json()) as {
        config: { proactiveRules?: Array<{ text: string }> }
      }
      expect(
        fbJson.config.proactiveRules?.some((r) => r.text === 'Ignore single flaky Linux retries'),
      ).toBe(true)

      // Local WhatsApp/Signal message from non-owner fails closed into Access Request
      const waRes = await post('/api/connectors/messaging/local-ingest', {
        botId,
        connector: 'whatsapp-local',
        externalUserId: '+15551234567',
        senderName: 'Alex',
        text: 'Can you check production status?',
        isOwner: false,
      })
      expect(waRes.status).toBe(200)
      const { decision } = (await waRes.json()) as {
        decision: { allowed: boolean; accessRequest?: { connector: string } }
      }
      expect(decision.allowed).toBe(false)
      expect(decision.accessRequest?.connector).toBe('whatsapp-local')

      // 9. Mid-chat pending harness switch works on regular coding threads (not just Bots)
      const regularTaskId = 'regular-thread-1'
      runtime.services.store.update((w) => ({
        ...w,
        tasks: [
          ...w.tasks,
          {
            id: regularTaskId,
            title: 'Regular coding thread',
            repositoryId: 'scratch',
            agentId: w.agents[0]?.id ?? 'codex',
            harness: {
              provider: 'codex',
              model: 'gpt-5',
              endpoint: '',
              instructions: '',
              permission: 'workspace-write',
            },
            status: 'running',
            createdAt: now,
            updatedAt: now,
            messages: [],
            files: [],
            draft: '',
            example: false,
          },
        ],
      }))
      const pendingRes = savePendingHarness(runtime.services, {
        id: regularTaskId,
        requestId: 'req-switch-1',
        harness: {
          provider: 'claude',
          model: 'claude-sonnet-4-6',
          endpoint: '',
          instructions: '',
          permission: 'workspace-write',
        },
      })
      expect(pendingRes.ok).toBe(true)
      expect(
        runtime.services.store.taskSummary(regularTaskId).pendingHarness?.harness.provider,
      ).toBe('claude')
    } finally {
      await runtime.close()
    }
  })

  it('decides warm-cache compaction, terminal account failover, and secret scrubbing deterministically', () => {
    // Warm-cache compaction
    const nowMs = Date.UTC(2026, 11, 10, 12, 0, 0)
    const compactDecision = shouldCompactWhileCacheWarm({
      enabled: true,
      provider: 'claude',
      task: {
        id: 't1',
        sessionId: 'sess-1',
        status: 'done',
        messageCount: 10,
      },
      nextDueMs: nowMs + 60 * 60 * 1000, // 1 hour later -> misses 5-min cache
      nowMs,
    })
    expect(compactDecision.shouldCompact).toBe(true)
    const coord = new WarmCacheCompactionCoordinator()
    expect(coord.claim('t1', 'turn-1')).toBe(true)
    expect(coord.claim('t1', 'turn-1')).toBe(false)

    // Terminal account failover (busy -> defer, then consume on idle)
    const failover = new TerminalAccountFailoverCoordinator()
    const accounts = [
      { id: 'acc-1', label: 'Personal', active: true, env: { CLAUDE_CONFIG_DIR: '/tmp/c1' } },
      { id: 'acc-2', label: 'Work', active: false, env: { CLAUDE_CONFIG_DIR: '/tmp/c2' } },
    ]
    const deferred = failover.evaluate({
      terminalId: 'term-1',
      program: 'claude',
      output: '\u001b[31mError: You hit your limit for Claude.\u001b[0m',
      busy: true,
      enabled: true,
      accounts,
      nowMs,
    })
    expect(deferred.action).toBe('defer-until-idle')
    expect(deferred.nextAccount?.id).toBe('acc-2')
    const consumed = failover.consumeDeferred('term-1', nowMs + 1000)
    expect(consumed?.toAccountId).toBe('acc-2')
    expect(consumed?.deferredUntilIdle).toBe(false)

    // Output secret scrubbing (including dynamic env mutations and re-scrubbing)
    const scrubber = new OutputSecretScrubber()
    scrubber.registerSecret('ghp_VerySecretToken123456')
    const env: NodeJS.ProcessEnv = { MY_API_KEY: 'env-secret-value-777' }
    const cleaned = scrubber.scrub(
      'Leaked ghp_VerySecretToken123456 and env-secret-value-777',
      true,
      env,
    )
    expect(cleaned).not.toContain('ghp_VerySecretToken123456')
    expect(cleaned).not.toContain('env-secret-value-777')
    env.ROTATED_API_KEY = 'rotated-secret-value-999'
    const cleanedAfterRotate = scrubber.scrub('Leaked rotated-secret-value-999', true, env)
    expect(cleanedAfterRotate).not.toContain('rotated-secret-value-999')
  })

  it('retains buffered OTLP spans when fetch throws a network error', async () => {
    const exporter = new LocalOtlpExporter({
      enabled: true,
      endpointUrl: 'http://127.0.0.1:1',
    })
    exporter.recordSpan({ name: 'tool.run', durationMs: 42 })
    expect(exporter.peekSpans()).toHaveLength(1)
    await expect(exporter.flush()).rejects.toThrow(/fetch failed/i)
    expect(exporter.peekSpans()).toHaveLength(1)
  })
})
