import { afterEach, describe, expect, it } from 'vite-plus/test'
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startRuntime } from '../index.js'

describe('competitive & architectural runtime endpoints', () => {
  const cleanups: Array<() => Promise<void>> = []

  afterEach(async () => {
    while (cleanups.length) {
      await cleanups.pop()?.()
    }
  })

  async function boot() {
    const dir = await mkdtemp(join(tmpdir(), 'dovo-competitive-'))
    const token = 'competitive-test-device-token-at-least-32-chars-long'
    const server = await startRuntime({
      databasePath: ':memory:',
      ownerToken: `${token}-owner`,
      port: 0,
    })
    server.services.devices.add('Test desktop', token)
    cleanups.push(async () => {
      await server.close()
      await rm(dir, { recursive: true, force: true })
    })
    const post = async (path: string, payload: unknown = {}) => {
      const res = await fetch(`http://127.0.0.1:${server.port}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      })
      return { status: res.status, json: (await res.json()) as Record<string, unknown> }
    }
    const get = async (path: string) => {
      const res = await fetch(`http://127.0.0.1:${server.port}${path}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      return { status: res.status, json: (await res.json()) as Record<string, unknown> }
    }
    return { dir, server, post, get }
  }

  it('exposes snapshot capability flags and serves staged uploads, selective compaction, WebMCP, and workflows', async () => {
    const { post, get } = await boot()
    const snap = await get('/api/snapshot')
    expect(snap.status).toBe(200)
    expect(snap.json.stagedAttachmentUploadsSupported).toBe(true)
    expect(snap.json.browserWebMcpSupported).toBe(true)
    expect(snap.json.dynamicWorkflowsSupported).toBe(true)
    expect(snap.json.swarmsSupported).toBe(true)
    expect(snap.json.sidecarsSupported).toBe(true)
    expect(snap.json.mcpConnectionPoolingSupported).toBe(true)
    expect(snap.json.otlpExportSupported).toBe(true)

    const stage = await post('/api/tasks/attachments/stage', {
      draftId: 'd1',
      clientAttachmentId: 'c1',
      name: 'screen.png',
      mimeType: 'image/png',
      sizeBytes: 2048,
      state: 'ready',
    })
    expect(stage.status).toBe(200)
    expect((stage.json.dispatch as { ready: boolean }).ready).toBe(true)

    const compact = await post('/api/tasks/selective-compact', {
      action: 'create',
      taskId: 't1',
      messageIds: ['m1', 'm2', 'm3'],
      anchorMessageId: 'm2',
      direction: 'up_to_here',
      summaryText: 'Summarized m1..m2',
    })
    expect(compact.status).toBe(200)
    const recordId = (compact.json.record as { id: string }).id
    const restored = await post('/api/tasks/selective-compact', {
      action: 'restore',
      taskId: 't1',
      compactionId: recordId,
    })
    expect((restored.json.record as { restored: boolean }).restored).toBe(true)

    const reg = await post('/api/previews/webmcp/register', {
      tabId: 'tab-1',
      tools: [
        {
          name: 'checkout',
          description: 'Submit order',
          pageOrigin: 'http://localhost:3000',
          destructiveHint: true,
        },
      ],
    })
    expect(reg.status).toBe(200)
    const listed = await post('/api/previews/webmcp/list', { tabId: 'tab-1' })
    expect((listed.json.tools as Array<{ requiresApproval: boolean }>)[0]?.requiresApproval).toBe(
      true,
    )

    const wf = await post('/api/workflows/dynamic/create', {
      taskId: 't1',
      title: 'Parallel review',
      script: 'await phase("review", () => parallel(...))',
      phases: [{ id: 'p1', title: 'Review', mode: 'parallel', status: 'pending', logs: [] }],
      agents: [
        { id: 'a1', phaseId: 'p1', role: 'r1', prompt: 'p1', state: 'completed' },
        { id: 'a2', phaseId: 'p1', role: 'r2', prompt: 'p2', state: 'failed' },
      ],
    })
    const wfId = (wf.json.workflow as { id: string }).id
    expect((await post('/api/workflows/dynamic/approve', { id: wfId })).status).toBe(200)
    const resumed = await post('/api/workflows/dynamic/resume', { id: wfId })
    expect((resumed.json.plan as { skipAgentIds: string[] }).skipAgentIds).toEqual(['a1'])
  })

  it('serves swarms, bot asks, sidecars, lazy subdir instructions, MCP pooling, hooks, plugin policy, OTLP, and git lock sweep', async () => {
    const { dir, post } = await boot()

    const swarm = await post('/api/swarms/create', {
      taskId: 't1',
      title: 'Refactor',
      members: [
        {
          name: 'parser',
          role: 'worker',
          model: 'claude',
          workspace: 'share',
          state: 'waiting',
          brief: 'parse',
        },
        {
          name: 'verifier',
          role: 'verifier',
          model: 'codex',
          workspace: 'inherit',
          state: 'waiting',
          brief: 'verify',
        },
      ],
    })
    const swarmId = (swarm.json.swarm as { id: string }).id
    const swapped = await post('/api/swarms/swap-model', {
      swarmId,
      memberName: 'parser',
      model: 'gemini-4-neon',
    })
    expect(swapped.status).toBe(200)
    const posted = await post('/api/swarms/post', {
      swarmId,
      author: 'coordinator',
      body: '@parser please start',
    })
    expect(posted.json.wokenMembers).toEqual(['parser'])

    const ask = await post('/api/bots/asks/create', { botId: 'b1', taskId: 't1', prompt: 'Ship?' })
    const askId = (ask.json.ask as { id: string }).id
    const delivered = await post('/api/bots/asks/update', {
      id: askId,
      state: 'delivered',
    })
    expect((delivered.json.ask as { state: string }).state).toBe('delivered')

    const sidecar = await post('/api/sidecars/upsert', {
      id: 'mail-watch',
      displayName: 'Mail Watch',
      command: 'node',
      args: ['watch.js'],
      restartPolicy: 'on-failure',
      enabled: true,
      trusted: true,
    })
    expect(sidecar.status).toBe(200)
    expect(
      (await post('/api/sidecars/event', { sidecarId: 'mail-watch', event: { count: 3 } })).json
        .accepted,
    ).toBe(true)

    const subdir1 = await post('/api/instructions/subdir-claim', {
      sessionKey: 'sess-1',
      ancestorPaths: ['/repo/AGENTS.md'],
      candidates: [
        { path: '/repo/AGENTS.md', content: 'root' },
        { path: '/repo/pkg/AGENTS.md', content: 'pkg rule' },
      ],
    })
    expect(subdir1.json.deliveredPaths).toEqual(['/repo/pkg/AGENTS.md'])
    const subdir2 = await post('/api/instructions/subdir-claim', {
      sessionKey: 'sess-1',
      candidates: [{ path: '/repo/pkg/AGENTS.md', content: 'pkg rule' }],
    })
    expect(subdir2.json.deliveredPaths).toEqual([])

    const poolCfg = await post('/api/mcp/pool/config', { serverId: 'linear', pool: false })
    expect(poolCfg.json.pool).toBe(false)

    const policy = await post('/api/plugins/source-policy', {
      policy: { allow: ['github:acme/safe'], deny: ['*'] },
      verifySpec: 'github:acme/evil',
    })
    expect((policy.json.verification as { allowed: boolean }).allowed).toBe(false)

    const otlpCfg = await post('/api/diagnostics/otlp/config', {
      config: {
        enabled: true,
        endpointUrl: 'http://127.0.0.1:4318',
        source: 'settings',
        includeTokenUsage: true,
        includeToolLatencies: true,
        includePluginErrors: true,
      },
    })
    expect(otlpCfg.status).toBe(200)
    const span = await post('/api/diagnostics/otlp/record', {
      name: 'agent.turn',
      canonicalModel: 'anthropic/claude-sonnet-5.5',
      durationMs: 420,
      costUsd: 0.02,
      contextWindowSize: 1_000_000,
    })
    expect(span.status).toBe(200)

    const lockPath = join(dir, 'dovo-checkpoint-123.lock')
    await writeFile(lockPath, 'stale')
    const oldDate = new Date(Date.now() - 10 * 60 * 1000)
    await utimes(lockPath, oldDate, oldDate)
    const swept = await post('/api/scm/sweep-locks', { gitDir: dir })
    expect(swept.json.removed).toEqual(['dovo-checkpoint-123.lock'])

    const badRef = await post('/api/scm/validate-ref', { ref: '--exec=evil' })
    expect(badRef.status).toBe(500)
    const goodRef = await post('/api/scm/validate-ref', { ref: 'dovo/safe-branch' })
    expect(goodRef.status).toBe(200)
  })
})
