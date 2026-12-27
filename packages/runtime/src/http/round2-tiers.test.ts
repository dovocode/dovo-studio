import { afterEach, describe, expect, it } from 'vite-plus/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SCRATCH_PROJECT_ID } from '@dovo/protocol'
import { startRuntime } from '../index.js'
import { fetchCustomHttpQuotas } from '../usage/custom-http-quota.js'

const cleanupFns: Array<() => void | Promise<void>> = []

afterEach(async () => {
  while (cleanupFns.length) {
    const fn = cleanupFns.pop()
    await fn?.()
  }
})

async function startRuntimeHarness() {
  const token = 'test-owner-token-round2-1234567890-extra-secure'
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: token,
    port: 0,
  })
  const baseUrl = `http://127.0.0.1:${runtime.port}`

  cleanupFns.push(async () => {
    await runtime.close()
  })

  async function post<T = unknown>(
    path: string,
    body: unknown,
  ): Promise<{ status: number; json: T }> {
    const res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    })
    const json = (await res.json()) as T
    return { status: res.status, json }
  }

  return { services: runtime.services, baseUrl, token, post }
}

describe('Round 2 S/A/B/C runtime endpoints', () => {
  it('enforces semantic approval guardrails, /clear session reset, MCP schema guard, and OOM status', async () => {
    const { services, post } = await startRuntimeHarness()
    const now = new Date().toISOString()
    services.store.update((ws) => ({
      ...ws,
      tasks: [
        ...ws.tasks,
        {
          id: 'task-s1',
          title: 'S-tier task',
          repositoryId: SCRATCH_PROJECT_ID,
          agentId: 'codex',
          status: 'done',
          sessionId: 'sess-old-123',
          createdAt: now,
          messages: [{ id: 'm1', role: 'user', text: 'First prompt', createdAt: now }],
          files: [],
          draft: '',
          example: false,
        },
      ],
    }))

    // High-risk payment action cannot get a persistent session grant
    const blocked = await post<{ error?: string }>('/api/approvals/session-grants/grant', {
      taskId: 'task-s1',
      toolPattern: 'stripe_charge',
      actionKind: 'payment',
    })
    expect(blocked.status).toBe(400)

    // Ordinary grant works and does NOT cover payment/delete actions
    const granted = await post<{ granted: boolean; grant: { id: string } }>(
      '/api/approvals/session-grants/grant',
      {
        taskId: 'task-s1',
        toolPattern: '*',
        actionKind: 'ordinary',
      },
    )
    expect(granted.status).toBe(200)
    expect(
      services.sessionGrants.matches({ taskId: 'task-s1', toolName: 'read_file' }).covered,
    ).toBe(true)
    expect(
      services.sessionGrants.matches({
        taskId: 'task-s1',
        toolName: 'browser_click',
        buttonLabel: 'Pay now',
      }).covered,
    ).toBe(false)

    // Revoking session grant works cleanly
    const revoked = await post<{ ok: boolean }>('/api/approvals/session-grants/revoke', {
      grantId: granted.json.grant.id,
    })
    expect(revoked.status).toBe(200)
    expect(services.sessionGrants.list('task-s1')).toHaveLength(0)

    // /clear resets sessionId in-place while keeping full transcript
    const cleared = await post<{
      ok: boolean
      previousSessionId?: string
      keptMessageCount: number
    }>('/api/tasks/clear-session', { taskId: 'task-s1', reason: 'switch topic' })
    expect(cleared.status).toBe(200)
    expect(cleared.json.previousSessionId).toBe('sess-old-123')
    expect(cleared.json.keptMessageCount).toBe(2)
    expect(services.store.task('task-s1')?.sessionId).toBeUndefined()

    // MCP schema sanitizer & Cloudflare WAF check
    const sanitized = await post<{ totalCyclesBroken: number; warnings: string[] }>(
      '/api/mcp/schema-guard/sanitize',
      {
        tools: [
          {
            name: 'tree_walk',
            inputSchema: {
              $defs: { Node: { type: 'object', properties: { next: { $ref: '#/$defs/Node' } } } },
              type: 'object',
              properties: { root: { $ref: '#/$defs/Node' } },
            },
          },
        ],
      },
    )
    expect(sanitized.status).toBe(200)
    expect(sanitized.json.totalCyclesBroken).toBeGreaterThan(0)

    const waf = await post<{ blocked: boolean; provider?: string }>(
      '/api/mcp/schema-guard/check-waf',
      {
        status: 403,
        headers: { 'cf-mitigated': 'challenge', 'content-type': 'text/html' },
        body: '<html>Just a moment...</html>',
      },
    )
    expect(waf.status).toBe(200)
    expect(waf.json.blocked).toBe(true)
    expect(waf.json.provider).toBe('cloudflare')

    // OOM protection status endpoint
    const oom = await post<{ supported: boolean }>('/api/runtime/oom-protect', { apply: false })
    expect(oom.status).toBe(200)
    expect(typeof oom.json.supported).toBe('boolean')
  })

  it('supports context breakdown, model-fit recovery, real git graph & blame, and scratch promotion', async () => {
    const { services, post } = await startRuntimeHarness()
    const repoDir = mkdtempSync(join(tmpdir(), 'dovo-r2-git-'))
    cleanupFns.push(() => rmSync(repoDir, { recursive: true, force: true }))
    execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir })
    execFileSync('git', ['config', 'user.email', 'test@dovo.local'], { cwd: repoDir })
    execFileSync('git', ['config', 'user.name', 'Dovo Test'], { cwd: repoDir })
    writeFileSync(join(repoDir, 'hello.ts'), 'export const greeting = "hello"\n', 'utf8')
    execFileSync('git', ['add', 'hello.ts'], { cwd: repoDir })
    execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: repoDir })

    const now = new Date().toISOString()
    services.store.update((ws) => ({
      ...ws,
      repositories: [
        ...ws.repositories,
        { id: 'repo-git', name: 'demo', path: repoDir, branch: 'main' },
      ],
      tasks: [
        ...ws.tasks,
        {
          id: 'task-a1',
          title: 'Scratch exploration',
          repositoryId: SCRATCH_PROJECT_ID,
          agentId: 'codex',
          status: 'done',
          createdAt: now,
          messages: Array.from({ length: 8 }, (_, idx) => ({
            id: `msg-${idx}`,
            role: idx % 2 === 0 ? ('user' as const) : ('assistant' as const),
            text: `Turn ${idx}: ${'lorem ipsum '.repeat(40)}`,
            createdAt: now,
          })),
          files: [],
          draft: 'keep this draft',
          example: false,
        },
      ],
    }))

    const breakdown = await post<{ totalTokens: number; categories: unknown[] }>(
      '/api/tasks/context-breakdown',
      { taskId: 'task-a1', contextLimit: 8000 },
    )
    expect(breakdown.status).toBe(200)
    expect(breakdown.json.totalTokens).toBeGreaterThan(800)

    const fit = await post<{ fit: { fits: boolean; recommendation: string } }>(
      '/api/tasks/check-model-fit',
      { taskId: 'task-a1', modelContextLimit: 500 },
    )
    expect(fit.status).toBe(200)
    expect(fit.json.fit.fits).toBe(false)
    expect(fit.json.fit.recommendation).toBe('overflow-recovery-required')

    const recovered = await post<{ ok: boolean; compactedCount: number; preservedCount: number }>(
      '/api/tasks/recover-overflow',
      { taskId: 'task-a1', keepRecentMessages: 3, targetModelLabel: 'gpt-4o-mini' },
    )
    expect(recovered.status).toBe(200)
    expect(recovered.json.compactedCount).toBe(5)
    expect(recovered.json.preservedCount).toBe(3)

    const graph = await post<{ commits: Array<{ subject: string; lane: number }> }>(
      '/api/scm/git-graph',
      { repositoryId: 'repo-git', limit: 10 },
    )
    expect(graph.status).toBe(200)
    expect(graph.json.commits[0]?.subject).toBe('Initial commit')
    expect(graph.json.commits[0]?.lane).toBe(0)

    const blame = await post<{ lines: Array<{ author: string; text: string }> }>(
      '/api/scm/git-blame',
      { repositoryId: 'repo-git', path: 'hello.ts' },
    )
    expect(blame.status).toBe(200)
    expect(blame.json.lines[0]?.author).toBe('Dovo Test')
    expect(blame.json.lines[0]?.text).toContain('greeting')

    // Promote scratch thread to real project preserving draft & history
    const promoted = await post<{ ok: boolean; repositoryId: string }>(
      '/api/tasks/promote-project',
      {
        taskId: 'task-a1',
        repositoryId: 'repo-git',
      },
    )
    expect(promoted.status).toBe(200)
    expect(services.store.task('task-a1')?.repositoryId).toBe('repo-git')
    expect(services.store.task('task-a1')?.draft).toBe('keep this draft')
  })

  it('supports Telegram polling, API-key accounts, thread tags/recording mode, Bot move, guest share, custom HTTP quota, and feedback cards', async () => {
    const { services, post } = await startRuntimeHarness()
    const now = new Date().toISOString()
    services.store.update((ws) => ({
      ...ws,
      tasks: [
        ...ws.tasks,
        {
          id: 'bot-alpha',
          title: 'Alpha Bot',
          repositoryId: SCRATCH_PROJECT_ID,
          agentId: 'codex',
          status: 'done',
          createdAt: now,
          messages: [],
          files: [],
          draft: '',
          example: false,
          bot: {
            role: 'Ops assistant',
            responsibilities: 'Monitor staging',
            state: 'active',
            revision: '00000000-0000-4000-8000-000000000001',
            createdAt: now,
            updatedAt: now,
          },
        },
        {
          id: 'bot-beta',
          title: 'Beta Bot',
          repositoryId: SCRATCH_PROJECT_ID,
          agentId: 'claude',
          status: 'done',
          createdAt: now,
          messages: [],
          files: [],
          draft: '',
          example: false,
          bot: {
            role: 'Support assistant',
            responsibilities: 'Triage customer issues',
            state: 'active',
            revision: '00000000-0000-4000-8000-000000000002',
            createdAt: now,
            updatedAt: now,
          },
        },
        {
          id: 'conv-1',
          title: 'Customer issue',
          repositoryId: SCRATCH_PROJECT_ID,
          agentId: 'codex',
          status: 'done',
          createdAt: now,
          messages: [
            {
              id: 'm1',
              role: 'user',
              text: 'Check /home/dominic/app for dominic@example.com',
              createdAt: now,
            },
          ],
          files: [],
          draft: '',
          example: false,
          botJob: { botId: 'bot-alpha', runId: 'conv-1' },
        },
      ],
    }))

    // Telegram long-polling connector fails closed for unknown sender (queues Access Request)
    const conn = services.localConnectors.upsert({
      botId: 'bot-alpha',
      kind: 'telegram-local',
      label: 'My Telegram Bot',
      enabled: true,
      pollIntervalSeconds: 60,
    })
    const tgRes = await services.localConnectors.pollConnectorOnce(
      services,
      conn.id,
      (async () =>
        new Response(
          JSON.stringify({
            ok: true,
            result: [
              {
                update_id: 9001,
                message: {
                  text: 'Please restart staging',
                  from: { id: 777, username: 'stranger' },
                  chat: { id: 777 },
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )) as typeof fetch,
      {
        tokenOverride: '12345:fake-token',
        startWorker: false,
      },
    )
    expect(tgRes.processed).toBe(1)
    expect(services.externalTrust.listAccessRequests('bot-alpha')).toHaveLength(1)

    // API-key provider account stores secretRef only (never raw key)
    const addedKey = await post<{ account: { id: string; authKind: string; secretRef: string } }>(
      '/api/provider-accounts/api-key/add',
      {
        provider: 'claude',
        label: 'Anthropic API Key',
        secretRef: 'ANTHROPIC_API_KEY',
        discoveredModels: ['claude-sonnet-4-6'],
      },
    )
    expect(addedKey.status).toBe(200)
    expect(addedKey.json.account.authKind).toBe('api-key')

    // Thread tags & Recording Mode
    await post('/api/thread-tags/set', { taskId: 'conv-1', tags: ['Private', 'Client'] })
    const rec = await post<{ recordingPrivacy: { recordingMode: boolean }; hiddenCount: number }>(
      '/api/thread-tags/recording-mode',
      { recordingMode: true },
    )
    expect(rec.status).toBe(200)
    expect(rec.json.recordingPrivacy.recordingMode).toBe(true)
    expect(rec.json.hiddenCount).toBe(1)

    // Move conversation from Alpha Bot to Beta Bot
    const moved = await post<{ ok: boolean; previousBotId?: string; targetBotId: string }>(
      '/api/bots/move-conversation',
      { taskId: 'conv-1', targetBotId: 'bot-beta', reason: 'Better suited for support' },
    )
    expect(moved.status).toBe(200)
    expect(moved.json.previousBotId).toBe('bot-alpha')
    expect(services.store.task('conv-1')?.botJob?.botId).toBe('bot-beta')

    // Live Guest Thread Sharing + max 3 pending + owner approval
    const createdShare = await post<{ share: { id: string; token: string } }>(
      '/api/guest-share/create',
      { taskId: 'conv-1', label: 'Pair with Alex' },
    )
    expect(createdShare.status).toBe(200)
    const g1 = await post<{ message: { id: string } }>('/api/guest-share/propose', {
      token: createdShare.json.share.token,
      guestName: 'Alex',
      text: 'Can we check the retry backoff?',
    })
    expect(g1.status).toBe(200)
    await post('/api/guest-share/propose', {
      token: createdShare.json.share.token,
      guestName: 'Alex',
      text: 'Second note',
    })
    await post('/api/guest-share/propose', {
      token: createdShare.json.share.token,
      guestName: 'Alex',
      text: 'Third note',
    })
    const g4 = await post('/api/guest-share/propose', {
      token: createdShare.json.share.token,
      guestName: 'Alex',
      text: 'Fourth note blocked',
    })
    expect(g4.status).toBe(403)
    expect(services.guestShares.listShares('conv-1')[0]?.pendingCount).toBe(3)

    const decided = await post<{ message: { status: string } }>('/api/guest-share/decide', {
      messageId: g1.json.message.id,
      decision: 'sent',
    })
    expect(decided.status).toBe(200)
    expect(decided.json.message.status).toBe('sent')
    expect(services.guestShares.listShares('conv-1')[0]?.pendingCount).toBe(2)
    expect(
      services.store.task('conv-1')?.messages.some((m) => m.text.includes('[Guest: Alex]')),
    ).toBe(true)

    const doubleDecided = await post('/api/guest-share/decide', {
      messageId: g1.json.message.id,
      decision: 'dismissed',
    })
    expect(doubleDecided.status).toBe(409)

    services.guestShares.revokeShare(createdShare.json.share.id)
    const afterRevoke = await post('/api/guest-share/propose', {
      token: createdShare.json.share.token,
      guestName: 'Alex',
      text: 'After revoke',
    })
    expect(afterRevoke.status).toBe(403)

    // Shared local speech model folder discovery
    const speechDir = mkdtempSync(join(tmpdir(), 'dovo-speech-'))
    cleanupFns.push(() => rmSync(speechDir, { recursive: true, force: true }))
    writeFileSync(join(speechDir, 'ggml-base.en.bin'), 'mock-weights')
    const speech = await post<{ models: Array<{ name: string }> }>('/api/speech/models/discover', {
      folders: [speechDir],
    })
    expect(speech.status).toBe(200)
    expect(speech.json.models.some((m) => m.name === 'ggml-base.en.bin')).toBe(true)

    // User-hosted HTTP quota endpoint (LAN HTTP preserved!)
    const quotas = await fetchCustomHttpQuotas(
      [
        {
          id: 'lan-1',
          label: 'Home Proxy',
          url: 'http://192.168.1.50:8080/quota',
          enabled: true,
        },
      ],
      {
        fetchImpl: (async () =>
          new Response(JSON.stringify({ usedPercent: 32, remainingUsd: 18.4 }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })) as typeof fetch,
      },
    )
    expect(quotas[0]?.ok).toBe(true)
    expect(quotas[0]?.usedPercent).toBe(32)

    // Agent scrubbed feedback card preview & human decision
    const fb = await post<{
      card: { id: string; redactionsApplied: number; scrubbedTrace: Array<{ summary: string }> }
    }>('/api/agent-feedback/preview', {
      taskId: 'conv-1',
      kind: 'confusing',
      title: 'Unclear error message',
      description: 'Retried twice before seeing reason',
    })
    expect(fb.status).toBe(200)
    expect(fb.json.card.redactionsApplied).toBeGreaterThanOrEqual(2)
    expect(JSON.stringify(fb.json.card.scrubbedTrace)).not.toContain('dominic@example.com')

    const fbDecided = await post<{ card: { status: string } }>('/api/agent-feedback/decide', {
      id: fb.json.card.id,
      decision: 'sent',
    })
    expect(fbDecided.status).toBe(200)
    expect(fbDecided.json.card.status).toBe('sent')

    const fbDouble = await post('/api/agent-feedback/decide', {
      id: fb.json.card.id,
      decision: 'declined',
    })
    expect(fbDouble.status).toBe(409)

    // MCP action receipts: idempotent recordPending and atomic review/delete cleanup
    const rec1 = services.mcpActionReceipts.recordPending({
      actionId: 'mcp-act-1',
      taskId: 'conv-1',
      server: 'github',
      tool: 'create_issue',
    })
    const rec1Dup = services.mcpActionReceipts.recordPending({
      actionId: 'mcp-act-1',
      taskId: 'conv-1',
      server: 'github',
      tool: 'create_issue',
    })
    expect(rec1Dup).toEqual(rec1)
    services.mcpActionReceipts.markUnknown('mcp-act-1')
    expect(services.mcpActionReceipts.unresolvedCount('conv-1')).toBe(1)
    expect(services.mcpActionReceipts.setReviewed('conv-1', 'mcp-act-1', true)).toBe(true)
    expect(services.mcpActionReceipts.unresolvedCount('conv-1')).toBe(0)
    services.mcpActionReceipts.deleteByTask('conv-1')
    expect(services.mcpActionReceipts.listForTask('conv-1')).toHaveLength(0)
    expect(services.mcpActionReceipts.reviewed('conv-1')).toHaveLength(0)

    // ghq clone layout + JSM internal note visibility
    const ghq = await post<{ relativePath: string }>('/api/scm/ghq-clone-path', {
      rootDir: '/src',
      cloneUrl: 'https://github.com/stablyai/orca.git',
    })
    expect(ghq.status).toBe(200)
    expect(ghq.json.relativePath).toBe('github.com/stablyai/orca')

    const jsm = await post<{ visibility: string; jsmProperties: unknown[] }>(
      '/api/issues/jira/comment-visibility',
      { issueKey: 'SUP-42', visibility: 'internal', body: 'Internal triage note' },
    )
    expect(jsm.status).toBe(200)
    expect(jsm.json.visibility).toBe('internal')
    expect(jsm.json.jsmProperties).toEqual([
      { key: 'sd.public.comment', value: { internal: true } },
    ])
  })

  it('supports atomic edit-and-approve behind atomicEditApproveSupported and rejects stale IDs without side effects', async () => {
    const { services, baseUrl, token, post } = await startRuntimeHarness()
    const now = new Date().toISOString()
    services.store.update((ws) => ({
      ...ws,
      tasks: [
        ...ws.tasks,
        {
          id: 'task-atomic-approve',
          title: 'Atomic approval task',
          repositoryId: SCRATCH_PROJECT_ID,
          agentId: 'codex',
          status: 'running',
          createdAt: now,
          messages: [],
          files: [],
          draft: '',
          example: false,
        },
      ],
    }))

    // Snapshot advertises atomicEditApproveSupported capability flag
    const snapRes = await fetch(`${baseUrl}/api/snapshot`, {
      headers: { authorization: `Bearer ${token}` },
    })
    expect(snapRes.status).toBe(200)
    const snap = (await snapRes.json()) as { atomicEditApproveSupported?: boolean }
    expect(snap.atomicEditApproveSupported).toBe(true)

    // Missing/non-pending approval rejects 404 when applyDecision is true and stores no edits
    const stale = await post<{ error?: string }>('/api/approvals/edit-decide', {
      approvalId: 'missing-approval-id',
      decision: 'approve',
      editedArgs: { command: 'echo stale' },
      applyDecision: true,
    })
    expect(stale.status).toBe(404)
    expect(services.approvals.consumeEditedArgs('missing-approval-id')).toBeUndefined()

    // Live pending approval is atomically edited and resolved in one request
    const controller = new AbortController()
    const pendingPromise = services.approvals.requestWithEdits(
      'task-atomic-approve',
      'Run shell command',
      JSON.stringify({ command: 'rm -rf /tmp/old' }),
      controller.signal,
    )
    const approval = services.approvals.list().find((item) => item.taskId === 'task-atomic-approve')
    expect(approval).toBeDefined()
    expect(approval?.editable).toBe(true)

    const applied = await post<{
      ok: boolean
      approvalId: string
      decided?: boolean
      decision?: string
      editedArgs?: Record<string, unknown>
    }>('/api/approvals/edit-decide', {
      approvalId: approval!.id,
      decision: 'approve',
      editedArgs: { command: 'echo safe\nls -la' },
      applyDecision: true,
    })
    expect(applied.status).toBe(200)
    expect(applied.json.decided).toBe(true)
    expect(applied.json.decision).toBe('approve')
    expect(applied.json.editedArgs).toEqual({ command: 'echo safe\nls -la' })
    const resolution = await pendingPromise
    expect(resolution).toEqual({
      decision: 'approve',
      editedArgs: { command: 'echo safe\nls -la' },
    })
    expect(services.approvals.list().some((item) => item.id === approval!.id)).toBe(false)
  })
})
