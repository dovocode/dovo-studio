import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vite-plus/test'
import { BrowserTakeoverRegistry } from './previews/browser-takeover.js'
import {
  SessionDesktopManager,
  createMemorySessionDesktopPersistence,
} from './computer-use/session-desktops.js'
import { createCuaMcpProxy } from './computer-use/cua-mcp-proxy.js'
import { createOAuthFetch, McpOAuth, mcpOAuthKey } from './mcp-oauth/oauth.js'
import { PeerSyncScheduler } from './sync/peer-sync-scheduler.js'
import { ClaudePrewarmer } from './agents/providers/claude/claude-prewarm.js'
import { CodexPrewarmer } from './agents/providers/codex/codex-prewarm.js'
import { GithubTriggers } from './jobs/github-triggers.js'
import { PullCache } from './scm/pulls/pull-cache.js'
import { HttpError } from './errors.js'
import { RuntimeRecordStore } from './storage/runtime-records.js'
import { MeshwareFabric } from './meshware/meshware-fabric.js'
import { TacticCommons } from './tactics/tactic-commons.js'
import { MacOsDesktopCoordinator } from './computer-use/session-desktop-macos.js'
import { join } from 'node:path'

describe('Batch 0.3-0.4 ownership, concurrency, and write-storm regressions', () => {
  it('persists browser takeovers in SQLite, bumps revision, and throws 409 HttpError until explicit hand-back', () => {
    const db = new Database(':memory:')
    let changes = 0
    const registry1 = new BrowserTakeoverRegistry(db, () => {
      changes += 1
    })
    registry1.takeControl('task-1', 'iphone-1', 'Completing MFA')
    expect(registry1.revision).toBe(1)
    expect(changes).toBe(1)

    // Survives runtime restart / viewer disconnect until explicit hand-back from any paired device
    const registry2 = new BrowserTakeoverRegistry(db)
    expect(registry2.isHumanInControl('task-1')).toBe(true)
    expect(registry2.get('task-1')?.reason).toBe('Completing MFA')

    let thrown: unknown
    try {
      registry2.assertAgentAllowed('task-1')
    } catch (err) {
      thrown = err
    }
    expect(thrown).toBeInstanceOf(HttpError)
    expect((thrown as HttpError).status).toBe(409)

    expect(registry2.handBack('task-1')).toBe(true)
    expect(registry2.isHumanInControl('task-1')).toBe(false)
    const registry3 = new BrowserTakeoverRegistry(db)
    expect(registry3.list()).toEqual([])
    db.close()
  })

  it('keeps desktop human takeover active across viewer disconnect until explicit hand-back and keeps persisted record if Xvfb orphan exit is unconfirmed', async () => {
    const persistence = createMemorySessionDesktopPersistence()
    let orphanCleaned = false
    const manager = new SessionDesktopManager({
      runtimeId: 'rt-1',
      platform: 'linux',
      persistence,
      linuxLauncher: {
        detect: () => ({
          platform: 'linux',
          isolation: 'isolated',
          backend: 'linux-xvfb',
          supported: true,
          available: true,
          lazyAllocation: true,
          separateBrowserProfile: true,
          terminalRouting: true,
          cuaRouting: true,
          sharedInput: false,
          fallback: null,
          detail: null,
        }),
        async start({ sessionDir, browserProfileDir, resolution }) {
          return {
            display: ':99',
            authority: join(sessionDir, 'Xauthority'),
            bus: 'unix:path=/tmp/bus',
            runtimeDir: join(sessionDir, 'runtime'),
            browserProfileDir,
            windowManager: 'openbox',
            resolution,
            xvfbPid: 99999,
            sessionPid: 99998,
            exited: new Promise<string>(() => {}),
            launchEnv: () => ({ DISPLAY: ':99' }),
            stop: async () => {},
          }
        },
        async cleanupOrphan() {
          return orphanCleaned
        },
      },
    })

    // Seed an expired orphan record whose Xvfb failed to exit: must NOT purge persistence record!
    persistence.save({
      taskId: 'orphan-1',
      sessionId: 'sd-orphan',
      browserProfileId: 'bp-orphan',
      browserProfileDir: '/tmp/bp-orphan',
      backend: 'linux-xvfb',
      resolution: '1920x1080',
      display: ':77',
      xvfbPid: 12345,
      allocatedAt: new Date(0).toISOString(),
      lastActiveAt: new Date(0).toISOString(),
      expiresAt: new Date(1000).toISOString(),
    })
    const firstRecovery = await manager.recoverOnStartup()
    expect(firstRecovery.purged).toEqual([])
    expect(persistence.loadAll().some((r) => r.taskId === 'orphan-1')).toBe(true)

    // Once orphan cleanup confirms exit, expired record is purged cleanly.
    orphanCleaned = true
    const secondRecovery = await manager.recoverOnStartup()
    expect(secondRecovery.purged).toEqual(['orphan-1'])
    expect(persistence.loadAll().some((r) => r.taskId === 'orphan-1')).toBe(false)

    // Viewer disconnect keeps humanTakeover active until explicit handback.
    const driver = await manager.connectViewer('task-takeover', async () => ({
      start: async () => {},
      call: async () => ({ content: [] }),
      sendInput: async () => {},
      close: async () => {},
      setHumanControl: () => {},
    }))
    driver.setHumanControl?.(true)
    expect(manager.status('task-takeover').humanTakeover).toBe(true)
    await driver.close()
    expect(manager.status('task-takeover').humanTakeover).toBe(true)
    expect(manager.status('task-takeover').paused).toBe(true)

    const blocked = await manager.runGuardedAgentOperation(
      'task-takeover',
      'input',
      async () => 'ok',
    )
    expect(blocked.ok).toBe(false)

    manager.handback('task-takeover')
    expect(manager.status('task-takeover').humanTakeover).toBe(false)
    expect(manager.status('task-takeover').paused).toBe(false)
    await manager.dispose()
  })

  it('serializes macOS out-of-process input across acquire -> driver -> complete in CUA proxy', async () => {
    const events: string[] = []
    const coordinator = new MacOsDesktopCoordinator(
      {
        osVersion: async () => '15.0',
        permissions: async () => ({ accessibilityGranted: true, screenRecordingGranted: true }),
        displays: async () => [
          { id: '1', name: 'Main', width: 1920, height: 1080, isVirtual: false, isMain: true },
        ],
        spacesEnabled: async () => true,
        hidIdleMs: async () => 10_000,
        focusState: async () => ({
          frontmostPid: 42,
          frontmostApp: 'TestApp',
          frontmostWindowTitle: 'Window',
          frontmostWindowId: 1,
          activeSpaceId: null,
        }),
        listWindows: async () => [],
      },
      { now: () => 100_000 },
    )
    const state = {
      taskId: 't1',
      sessionId: 's1',
      ownedWindows: [
        { pid: 42, app: 'TestApp', title: 'Window', windowId: 1, ownedBySession: true },
      ],
      expectedSpaceId: null,
      paused: false,
      pauseReason: null,
      needsObservation: false,
      lastAgentInputAt: 0,
    }
    const lock1 = await coordinator.acquireSerializedInputLock(state)
    expect(lock1.ok).toBe(true)
    events.push('lock1-acquired')
    let lock2Acquired = false
    const lock2Promise = coordinator.acquireSerializedInputLock(state).then((res) => {
      lock2Acquired = true
      events.push('lock2-acquired')
      return res
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(lock2Acquired).toBe(false)
    if (lock1.ok) lock1.release()
    events.push('lock1-released')
    const lock2 = await lock2Promise
    expect(lock2.ok).toBe(true)
    if (lock2.ok) lock2.release()
    expect(events).toEqual(['lock1-acquired', 'lock1-released', 'lock2-acquired'])

    // Verify CUA proxy calls complete after driver responds.
    const actions: string[] = []
    const proxy = createCuaMcpProxy(
      async (action) => {
        actions.push(action)
        return { kind: action === 'complete' ? 'completed' : 'allowed' }
      },
      async () => {
        actions.push('driver')
      },
      async () => {
        actions.push('client')
      },
    )
    await proxy.request({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'click', arguments: {} },
    })
    await proxy.response({
      jsonrpc: '2.0',
      id: 1,
      result: { content: [{ type: 'text', text: 'ok' }] },
    })
    expect(actions).toEqual(['acquire', 'driver', 'complete', 'client'])
  })

  it('blocks public-to-private OAuth SSRF while allowing direct LAN/VPN HTTP MCP servers and deduplicates concurrent OAuth refreshes', async () => {
    const publicFetch = createOAuthFetch('https://mcp.example.com/sse')
    expect(() => publicFetch('http://169.254.169.254/latest/meta-data')).toThrow(HttpError)
    expect(() => publicFetch('http://127.0.0.1:8080/token')).toThrow(HttpError)
    expect(() => publicFetch('http://192.168.1.10/token')).toThrow(HttpError)

    // LAN / Tailscale HTTP servers explicitly configured by Dominic remain allowed (fetch would run, not throw 403 SSRF).
    const lanFetch = createOAuthFetch('http://100.64.0.5:3000/mcp')
    const abort = new AbortController()
    abort.abort()
    await expect(
      Promise.resolve().then(() =>
        lanFetch('http://100.64.0.5:3000/oauth/token', { signal: abort.signal }),
      ),
    ).rejects.not.toBeInstanceOf(HttpError)

    const db = new Database(':memory:')
    db.exec('CREATE TABLE IF NOT EXISTS documents (id TEXT PRIMARY KEY, value TEXT NOT NULL)')
    const oauth = new McpOAuth(db)
    let refreshCalls = 0
    let release!: () => void
    const blocker = new Promise<void>((resolve) => {
      release = resolve
    })
    const key = mcpOAuthKey({ name: 'demo', url: 'https://mcp.example.com/sse' })
    const p1 = oauth.runSingleFlightRefresh(key, async () => {
      refreshCalls += 1
      await blocker
    })
    const p2 = oauth.runSingleFlightRefresh(key, async () => {
      refreshCalls += 1
    })
    release()
    await Promise.all([p1, p2])
    expect(refreshCalls).toBe(1)
    oauth.close()
    db.close()
  })

  it('coalesces overlapping PeerSyncScheduler runs before first lastRun and awaits in-flight run on close()', async () => {
    const db = new Database(':memory:')
    try {
      const store = new RuntimeRecordStore(db)
      let syncCalls = 0
      let finishSync!: () => void
      const gate = new Promise<void>((resolve) => {
        finishSync = resolve
      })
      const meshware = {
        syncWithPeer: vi.fn<() => Promise<{ channelId: string; pulled: number; pushed: number }>>(
          async () => {
            syncCalls += 1
            await gate
            return { channelId: 'ch-1', pulled: 0, pushed: 0 }
          },
        ),
      } as unknown as MeshwareFabric
      const tactics = {
        syncPeerBundle: vi.fn<() => Promise<void>>(async () => {}),
      } as unknown as TacticCommons
      const scheduler = new PeerSyncScheduler(store, meshware, tactics, () => [])
      scheduler.configure({
        enabled: false,
        syncTactics: false,
        autoDiscoverPairedPeers: false,
        meshwareSubscriptions: [
          {
            channelId: 'ch-1',
            peerUrl: 'http://100.64.0.9:3200',
            peerToken: 'tok-1',
            actorId: 'peer-1',
          },
        ],
      })
      const r1 = scheduler.syncOnce()
      const r2 = scheduler.syncOnce()
      let closedDone = false
      const closePromise = scheduler.close().then(() => {
        closedDone = true
      })
      await Promise.resolve()
      expect(closedDone).toBe(false)
      finishSync()
      const [res1, res2] = await Promise.all([r1, r2])
      await closePromise
      expect(closedDone).toBe(true)
      expect(syncCalls).toBe(1)
      expect(res1).toBe(res2)
      store.close()
    } finally {
      db.close()
    }
  })

  it('recovers Claude and Codex prewarmers after cooldown instead of permanently disabling prewarm', async () => {
    let now = 1_000_000
    let claudeAttempts = 0
    const claude = new ClaudePrewarmer(
      async () => {
        claudeAttempts += 1
        throw new Error('transient spawn failure')
      },
      1,
      () => now,
      1_000,
      10_000,
    )
    claude.remember(() => ({
      options: { cwd: '/tmp' } as Parameters<typeof claude.claim>[0],
      bind: () => {},
    }))
    const flushMicrotasks = async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve()
    }
    claude.prepare(1)
    await flushMicrotasks()
    expect(claudeAttempts).toBe(1)
    // Inside cooldown window: skipped
    claude.prepare(1)
    await flushMicrotasks()
    expect(claudeAttempts).toBe(1)
    // Past cooldown window: retries!
    now += 1_500
    claude.prepare(1)
    await flushMicrotasks()
    expect(claudeAttempts).toBe(2)
    await claude.dispose()

    let codexAttempts = 0
    const codex = new CodexPrewarmer(
      async () => {
        codexAttempts += 1
        throw new Error('transient codex failure')
      },
      1,
      () => now,
      1_000,
      10_000,
    )
    codex.remember({
      key: 'k1',
      endpoint: 'codex',
      cwd: '/tmp',
      args: [],
      env: {},
    })
    codex.prepare(1)
    await flushMicrotasks()
    expect(codexAttempts).toBe(1)
    codex.prepare(1)
    await flushMicrotasks()
    expect(codexAttempts).toBe(1)
    now += 1_500
    codex.prepare(1)
    await flushMicrotasks()
    expect(codexAttempts).toBe(2)
    await codex.dispose()
  })

  it('stores GitHub trigger pending deliveries in row-indexed table without N+1 whole-document rewrites', async () => {
    const db = new Database(':memory:')
    db.exec('CREATE TABLE documents (id TEXT PRIMARY KEY, value TEXT NOT NULL)')
    db.exec('CREATE TABLE deliveries (key TEXT PRIMARY KEY)')
    let docWrites = 0
    const origPrepare = db.prepare.bind(db)
    vi.spyOn(db, 'prepare').mockImplementation(((sql: string) => {
      const stmt = origPrepare(sql)
      if (/INSERT INTO documents/i.test(sql)) {
        const origRun = stmt.run.bind(stmt)
        stmt.run = ((...args: unknown[]) => {
          docWrites += 1
          return origRun(...args)
        }) as typeof stmt.run
      }
      return stmt
    }) as typeof db.prepare)

    const deliveries = Array.from({ length: 25 }, (_, i) => ({
      id: `d-${i}`,
      event: 'issue.created' as const,
      at: new Date(1_700_000_000_000 + i * 1000).toISOString(),
      actor: 'octocat',
      context: { title: `Issue ${i}`, number: i + 1 },
    }))
    const started: string[] = []
    const triggers = new GithubTriggers(
      db,
      {
        collect: async () => ({ deliveries, heads: {} }),
      },
      () => [
        {
          id: 'flow-1',
          name: 'GH',
          enabled: true,
          nodes: [
            {
              id: 't1',
              type: 'automation',
              position: { x: 0, y: 0 },
              data: {
                kind: 'trigger',
                trigger: 'github',
                github: { host: 'github.com', repository: 'org/repo', event: 'issues' },
              },
            },
          ],
          edges: [],
        } as unknown as import('@dovo/protocol').Automation,
      ],
      (_id, key) => {
        started.push(key)
      },
      () => {},
    )
    await triggers.tick(1_700_000_100_000)
    expect(started).toHaveLength(25)
    // Only 2 document writes total (initial state + post-poll cursor), NOT 27 (N+2)!
    expect(docWrites).toBeLessThanOrEqual(2)
    db.close()
  })

  it('clears 404 negative cache entries in PullCache.invalidate() so newly created PRs load immediately', async () => {
    const db = new Database(':memory:')
    let found = false
    const fixedIso = '2026-01-01T00:00:00.000Z'
    const detail = {
      pull: {
        number: 42,
        title: 'Fix',
        state: 'open' as const,
        draft: false,
        url: 'https://github.com/org/repo/pull/42',
        author: 'dev',
        headRef: 'fix',
        baseRef: 'main',
        updatedAt: fixedIso,
        createdAt: fixedIso,
        body: '',
      },
      comments: [],
      reviews: [],
      files: [],
      commits: [],
      checks: [],
    }
    const cache = new PullCache(
      db,
      {
        list: async () => ({ pulls: [], hasMore: false, page: 1 }),
        detail: async () => {
          if (!found) throw new HttpError(404, 'PR not found')
          return detail as never
        },
      },
      {} as never,
    )
    await expect(cache.detail('/repo', 42)).rejects.toThrow(/404|not found/i)
    found = true
    // Without invalidate, 404 negative cache returns cached 404.
    await expect(cache.detail('/repo', 42)).rejects.toThrow(/404|not found/i)
    // After invalidate, 404 negative cache is cleared and fresh PR loads immediately.
    cache.invalidate('/repo', 42)
    const loaded = await cache.detail('/repo', 42)
    expect(loaded.pull.number).toBe(42)
    await cache.dispose()
    db.close()
  })
})
