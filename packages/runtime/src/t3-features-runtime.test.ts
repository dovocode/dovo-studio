import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { BackgroundCompactionCoordinator } from './agents/tasks/background-compaction.js'
import { McpOAuth, mcpOAuthKey } from './mcp-oauth/oauth.js'
import { executePrStackMerge } from './scm/forges/pr-stack-merge.js'
import { AgentWidgetStore } from './storage/agent-widgets.js'
import { ThreadGroupStore } from './storage/thread-groups.js'
import { TerminalBrowserOpenService } from './terminal/browser-open.js'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('T3 adoption runtime services', () => {
  it('coordinates Claude fork background compaction and preserves post-fork deltas', async () => {
    const coordinator = new BackgroundCompactionCoordinator()
    const started = coordinator.maybeStart(
      {
        taskId: 't1',
        provider: 'claude',
        sessionId: 'sess-1',
        attemptId: 'att-1',
        messageCount: 10,
        usageRatio: 0.72,
        enabled: true,
      },
      async () => ({ forkSessionId: 'fork-1' }),
    )
    expect(started).toBe('start-fork')
    const state = await coordinator.waitFor('t1')
    expect(state.phase).toBe('ready')
    expect(state.forkSessionId).toBe('fork-1')

    // Stale attempt discards cleanly instead of corrupting the live thread.
    const stale = coordinator.resolveTurnBoundary({
      taskId: 't1',
      provider: 'claude',
      currentSessionId: 'sess-1',
      currentAttemptId: 'att-2',
      currentMessageCount: 12,
      manualCompactRequested: true,
      nextTurnWouldExceedLimit: false,
    })
    expect(stale.decision).toBe('discard-stale')

    // Matching session & attempt swaps with remaining delta preserved.
    coordinator.maybeStart(
      {
        taskId: 't2',
        provider: 'claude',
        sessionId: 'sess-2',
        attemptId: 'att-2',
        messageCount: 10,
        usageRatio: 0.7,
        enabled: true,
      },
      async () => ({ forkSessionId: 'fork-2' }),
    )
    await coordinator.waitFor('t2')
    const swapped = coordinator.resolveTurnBoundary({
      taskId: 't2',
      provider: 'claude',
      currentSessionId: 'sess-2',
      currentAttemptId: 'att-2',
      currentMessageCount: 14,
      manualCompactRequested: false,
      nextTurnWouldExceedLimit: true,
    })
    expect(swapped).toEqual({
      decision: 'swap-with-delta',
      forkSessionId: 'fork-2',
      deltaFromMessageCount: 10,
    })
  })

  it('schedules proactive MCP OAuth background refreshes and cancels them on disconnect', async () => {
    const db = new Database(':memory:')
    let now = 1_000_000
    const callbacks = new Map<number, () => void>()
    let nextTimerId = 1
    const refreshCalls: string[] = []
    const oauth = new McpOAuth(
      db,
      () => now,
      {
        setTimeout: (cb) => {
          const id = nextTimerId++
          callbacks.set(id, cb)
          return id as unknown as ReturnType<typeof setTimeout>
        },
        clearTimeout: (handle) => {
          callbacks.delete(handle as unknown as number)
        },
      },
      async (_provider, server) => {
        refreshCalls.push(server.name)
        oauth.saveTokens(mcpOAuthKey(server), server, {
          access_token: 'tok-2',
          token_type: 'bearer',
          refresh_token: 'ref-2',
          expires_in: 3600,
        })
      },
    )

    const server = { name: 'github', url: 'https://mcp.example.com' }
    oauth.saveTokens(mcpOAuthKey(server), server, {
      access_token: 'tok-1',
      token_type: 'bearer',
      refresh_token: 'ref-1',
      expires_in: 600,
    })
    expect(callbacks.size).toBe(1)
    expect(oauth.refreshStatus(server).scheduledAt).toBeDefined()

    // Fire the scheduled refresh timer before expiry.
    const [firstId, firstCb] = [...callbacks.entries()][0]
    callbacks.delete(firstId)
    firstCb()
    await new Promise((r) => setTimeout(r, 10))
    expect(refreshCalls).toEqual(['github'])
    expect(oauth.refreshStatus(server).lastRefreshedAt).toBeDefined()

    // Disconnecting clears pending timers and prevents any further background refreshes.
    await oauth.disconnect(server)
    expect(callbacks.size).toBe(0)

    // Short-lived tokens (e.g. 60s TTL) schedule a delayed refresh rather than firing immediately.
    const shortServer = { name: 'short-ttl', url: 'https://short.example.com' }
    oauth.saveTokens(mcpOAuthKey(shortServer), shortServer, {
      access_token: 'short-1',
      token_type: 'bearer',
      refresh_token: 'short-ref-1',
      expires_in: 60,
    })
    expect(refreshCalls).toEqual(['github'])
    expect(callbacks.size).toBe(1)
    expect(oauth.refreshStatus(shortServer).scheduledAt).toBeDefined()

    oauth.close()
    db.close()
  })

  it('issues scoped terminal BROWSER shim tokens, rejects unsafe schemes, and preserves HTTP', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-browser-open-'))
    tempDirs.push(dir)
    const service = new TerminalBrowserOpenService(dir)
    service.setOrigin('http://127.0.0.1:8787')

    const env = service.environmentForTerminal('term-1', 'task-1')
    expect(env.BROWSER).toBeTruthy()
    expect(env.DOVO_BROWSER_OPEN_TOKEN).toBeTruthy()
    expect(service.verifyTerminalToken('term-1', env.DOVO_BROWSER_OPEN_TOKEN)).toMatchObject({
      terminalId: 'term-1',
      taskId: 'task-1',
    })
    expect(service.verifyTerminalToken('term-1', 'wrong-token')).toBeUndefined()

    const blocked = service.record({
      terminalId: 'term-1',
      taskId: 'task-1',
      rawUrl: 'javascript:alert(1)',
    })
    expect(blocked.route).toBe('reject')
    expect(service.list()).toHaveLength(0)

    const ok = service.record({
      terminalId: 'term-1',
      taskId: 'task-1',
      rawUrl: 'http://100.64.0.2:3000/auth',
    })
    expect(ok.route).toBe('thread-browser')
    expect(ok.url).toBe('http://100.64.0.2:3000/auth')
    expect(service.list()).toHaveLength(1)
    expect(service.acknowledge(ok.event!.id)).toBe(true)
    expect(service.list()).toHaveLength(0)
  })

  it('persists interactive agent widgets and enforces authorization boundaries', () => {
    const db = new Database(':memory:')
    const store = new AgentWidgetStore(db)
    const widget = store.upsert({
      id: 'deploy-card',
      title: 'Release Checklist',
      taskId: 'task-a',
      elements: [
        {
          kind: 'checklist',
          id: 'list-1',
          items: [{ id: 'i1', label: 'Run tests', checked: false }],
        },
        {
          kind: 'button',
          id: 'btn-bad',
          label: 'Hijack',
          action: { kind: 'send-prompt', taskId: 'task-other', prompt: 'run' },
        },
      ],
    })
    expect(widget.id).toBe('deploy-card')

    const toggled = store.interact({
      interaction: {
        kind: 'toggle-checklist',
        widgetId: 'deploy-card',
        elementId: 'list-1',
        itemId: 'i1',
      },
      authenticated: true,
      threadExists: () => true,
      automationExists: () => false,
    })
    expect(toggled.outcome).toEqual({ allowed: true, effect: 'mutate-widget' })
    expect(toggled.widget.elements[0]).toMatchObject({
      kind: 'checklist',
      items: [{ id: 'i1', checked: true }],
    })

    const crossThread = store.interact({
      interaction: { kind: 'button', widgetId: 'deploy-card', elementId: 'btn-bad' },
      authenticated: true,
      threadExists: () => true,
      automationExists: () => false,
    })
    expect(crossThread.outcome).toEqual({ allowed: false, reason: 'thread-mismatch' })
    db.close()
  })

  it('merges a valid PR stack bottom-up while retargeting upper PRs before deleting parent branches', async () => {
    const order: string[] = []
    const res = await executePrStackMerge({
      defaultBranch: 'main',
      targetNumber: 12,
      members: [
        {
          number: 10,
          headBranch: 'stack/1',
          baseBranch: 'main',
          state: 'open',
          checksPassing: true,
          mergeable: true,
        },
        {
          number: 11,
          headBranch: 'stack/2',
          baseBranch: 'stack/1',
          state: 'open',
          checksPassing: true,
          mergeable: true,
        },
        {
          number: 12,
          headBranch: 'stack/3',
          baseBranch: 'stack/2',
          state: 'open',
          checksPassing: true,
          mergeable: true,
        },
      ],
      executor: {
        retargetPullBase: async (num, base) => {
          order.push(`retarget:${num}->${base}`)
        },
        mergePull: async (num) => {
          order.push(`merge:${num}`)
        },
        deleteBranch: async () => {},
      },
    })
    expect(res).toEqual({
      mergedNumbers: [10, 11, 12],
      retargetedNumbers: [11, 12],
    })
    // Every child PR is retargeted to main BEFORE its parent merges!
    expect(order).toEqual([
      'retarget:11->main',
      'merge:10',
      'retarget:12->main',
      'merge:11',
      'merge:12',
    ])
  })

  it('persists and clears optional Thread Group icon, color, and tint reversibly', () => {
    const db = new Database(':memory:')
    const groups = new ThreadGroupStore(db)
    const created = groups.create({
      name: 'Release',
      pinned: true,
      icon: '🚀',
      color: 'blue',
      tint: true,
      members: [{ taskId: 't1' }],
    })
    expect(created).toMatchObject({ icon: '🚀', color: 'blue', tint: true })
    const cleared = groups.update({ id: created.id, icon: null, color: null, tint: false })
    expect(cleared.icon).toBeUndefined()
    expect(cleared.color).toBeUndefined()
    expect(cleared.tint).toBe(false)
    db.close()
  })
})
