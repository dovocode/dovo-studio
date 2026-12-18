import { deflateSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it, vi } from 'vite-plus/test'
import { compareImages } from './agent-tools/png-diff.js'
import { AgentPrimitiveRuntimeStore } from './agent-tools/operation-store.js'
import { runOperationTool } from './agent-tools/agent-primitives.js'
import { Approvals } from './agents/execution/approvals.js'
import { HarnessPlugins } from './agents/plugins/harness-plugins.js'
import { CompetitiveRuntimeStore } from './runtime-competitive.js'
import { Round34RuntimeStore } from './runtime-round3-4.js'
import { DailyErgonomicsStore } from './runtime-daily-ergonomics.js'
import { PushNotifications } from './notifications/push.js'
import type { Services } from './services.js'

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]!
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crc])
}

function makeRgbaPng(
  width: number,
  height: number,
  pixels: Uint8Array,
  extraTextChunk?: string,
): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  const raw = Buffer.alloc(height * (1 + width * 4))
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 4)] = 0 // filter: None
    for (let x = 0; x < width * 4; x++) {
      raw[y * (1 + width * 4) + 1 + x] = pixels[y * width * 4 + x]!
    }
  }
  const chunks = [pngChunk('IHDR', ihdr)]
  if (extraTextChunk) chunks.push(pngChunk('tEXt', Buffer.from(`Comment\0${extraTextChunk}`)))
  chunks.push(pngChunk('IDAT', deflateSync(raw)))
  chunks.push(pngChunk('IEND', Buffer.alloc(0)))
  return Buffer.concat([sig, ...chunks])
}

describe('runtime stub wiring regressions', () => {
  it('compares PNG images at the pixel level regardless of metadata chunks and falls back for non-PNG', () => {
    const p1 = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255])
    const pngA = makeRgbaPng(2, 2, p1, 'meta-a')
    const pngSamePixels = makeRgbaPng(2, 2, p1, 'different-metadata-chunk')
    const same = compareImages(pngA, pngSamePixels)
    expect(same.mode).toBe('pixel')
    expect(same.identical).toBe(true)
    expect(same.differentPixels).toBe(0)
    expect(same.totalPixels).toBe(4)
    expect(same.diffRatio).toBe(0)
    expect(same.beforeHash).not.toBe(same.afterHash)

    const p2 = new Uint8Array(p1)
    p2[0] = 0 // flip top-left pixel red -> black
    const pngOnePixelDiff = makeRgbaPng(2, 2, p2)
    const changed = compareImages(pngA, pngOnePixelDiff)
    expect(changed.mode).toBe('pixel')
    expect(changed.identical).toBe(false)
    expect(changed.differentPixels).toBe(1)
    expect(changed.totalPixels).toBe(4)
    expect(changed.diffRatio).toBe(0.25)

    const fallback = compareImages(Buffer.from('abcd'), Buffer.from('abef'))
    expect(fallback.mode).toBe('bytes')
    expect(fallback.identical).toBe(false)
    expect(fallback.differingBytes).toBe(2)
    expect(fallback.diffRatio).toBe(0.5)
  })

  it('persists AgentPrimitiveRuntimeStore across SQLite reopens and runs live cancel/retry handlers', async () => {
    const db = new Database(':memory:')
    const store1 = new AgentPrimitiveRuntimeStore(db)
    const prop = store1.createProposal({
      taskId: 'task-1',
      kind: 'git_push',
      title: 'Push main',
      payload: { branch: 'main' },
      runtimeId: 'rt-1',
    })
    store1.uiFlows.set('flow_1', {
      id: 'flow_1',
      taskId: 'task-1',
      name: 'Smoke',
      target: 'device',
      targetId: 'sim-1',
      steps: [],
      assertions: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })

    // Fresh store instance on the same DB recovers operations, evidence, proposals, and UI flows.
    const store2 = new AgentPrimitiveRuntimeStore(db)
    expect(store2.operations.get(prop.operationId)?.title).toBe('Push main')
    expect(store2.proposals.get(prop.id)?.operationId).toBe(prop.operationId)
    expect(store2.uiFlows.get('flow_1')?.target).toBe('device')

    // Test runOperationTool live cancel & retry semantics via mock Services
    const mockServices = {
      db,
      store: {} as Services['store'],
      runtimeId: 'rt-1',
    } as unknown as Services

    // Prime the cached store for mockServices.store (hydrates from db)
    const liveCancel = vi.fn<() => void>()
    const liveRetry = vi.fn<() => Promise<{ ok: boolean; attempt: number }>>(async () => ({
      ok: true,
      attempt: 2,
    }))
    const opRes = await runOperationTool(mockServices, 'task-1', { action: 'list' })
    expect((opRes as { count: number }).count).toBe(1)

    // Register live cancel handler on the loaded proposal operation and cancel it
    const { agentPrimitiveStore } = await import('./agent-tools/operation-store.js')
    const cached = agentPrimitiveStore(mockServices)
    cached.registerOperationHandlers(prop.operationId, { cancel: liveCancel })
    const cancelled = (await runOperationTool(mockServices, 'task-1', {
      action: 'cancel',
      operationId: prop.operationId,
    })) as { cancelled: boolean; invokedLiveCancel: boolean; operation: { status: string } }
    expect(cancelled.cancelled).toBe(true)
    expect(cancelled.invokedLiveCancel).toBe(true)
    expect(cancelled.operation.status).toBe('cancelled')
    expect(liveCancel).toHaveBeenCalledTimes(1)
    expect(cached.proposals.get(prop.id)?.consumedAt).toBeTruthy()

    // Retrying an operation with no live retry handler throws 409 instead of leaving it queued
    const noHandlerOp = cached.createOperation({
      taskId: 'task-1',
      kind: 'test',
      title: 'Failed op without handler',
      status: 'failed',
      retryable: true,
    })
    await expect(
      runOperationTool(mockServices, 'task-1', { action: 'retry', operationId: noHandlerOp.id }),
    ).rejects.toThrow(/no automated retry handler/i)

    // Retrying an operation WITH a live retry handler runs it and settles to succeeded
    const withHandlerOp = cached.createOperation({
      taskId: 'task-1',
      kind: 'test',
      title: 'Failed op with handler',
      status: 'failed',
      retryable: true,
    })
    cached.registerOperationHandlers(withHandlerOp.id, { retry: liveRetry })
    const retried = (await runOperationTool(mockServices, 'task-1', {
      action: 'retry',
      operationId: withHandlerOp.id,
    })) as { retried: boolean; operation: { status: string; result: unknown } }
    expect(retried.retried).toBe(true)
    expect(retried.operation.status).toBe('succeeded')
    expect(retried.operation.result).toEqual({ ok: true, attempt: 2 })
    expect(liveRetry).toHaveBeenCalledTimes(1)
    db.close()
  })

  it('auto-approves WebFetch allow-listed URLs and consumes editedArgs in Approvals.requestWithEdits', async () => {
    const approvals = new Approvals()
    approvals.setWebFetchSkipChecker((url) => url.startsWith('https://docs.example.com/'))
    const controller = new AbortController()

    const auto = await approvals.requestWithEdits(
      'task-1',
      'Fetch docs',
      JSON.stringify({ url: 'https://docs.example.com/api' }),
      controller.signal,
      'web',
    )
    expect(auto.decision).toBe('approve')
    expect(approvals.list()).toHaveLength(0)

    const pending = approvals.requestWithEdits(
      'task-1',
      'Run shell',
      'rm -rf tmp',
      controller.signal,
      'command',
    )
    const item = approvals.list()[0]!
    expect(item).toBeDefined()
    approvals.recordEditedArgs(item.id, { command: 'echo safe' })
    approvals.decide(item.id, 'approve')
    const resolved = await pending
    expect(resolved.decision).toBe('approve')
    expect(resolved.editedArgs).toEqual({ command: 'echo safe' })
  })

  it('enforces PluginSourcePolicy in HarnessPlugins.addMarketplace', async () => {
    const db = new Database(':memory:')
    const competitive = new CompetitiveRuntimeStore(db)
    competitive.setPluginSourcePolicy({ allow: ['github:trusted/repo'], deny: ['*'] })
    const plugins = new HarnessPlugins(db, join(tmpdir(), 'dovo-plugin-policy-test'))
    plugins.setSourcePolicyChecker((spec) => competitive.verifyPluginSource(spec))

    await expect(
      plugins.command({ action: 'add-marketplace', repository: 'untrusted/repo' }),
    ).rejects.toThrow(/allow rule|blocked/i)
    db.close()
  })

  it('persists OTLP config and executes enabled Managed Hooks', async () => {
    const db = new Database(':memory:')
    const comp1 = new CompetitiveRuntimeStore(db)
    comp1.setOtlpConfig({
      enabled: true,
      endpointUrl: 'http://127.0.0.1:4318',
      source: 'settings',
      includeTokenUsage: true,
      includeToolLatencies: true,
      includePluginErrors: true,
    })
    const comp2 = new CompetitiveRuntimeStore(db)
    expect(comp2.otlp.getConfig().enabled).toBe(true)
    expect(comp2.otlp.getConfig().endpointUrl).toBe('http://127.0.0.1:4318')

    comp2.upsertManagedHook({
      id: 'stop-exit-2',
      source: 'user',
      sourcePath: '/tmp/hook',
      event: 'Stop',
      command: 'echo "needs followup" >&2; exit 2',
      async: false,
      enabled: true,
    })
    const hookResults = await comp2.runManagedHooks('Stop', {
      taskId: 'task-1',
      status: 'completed',
    })
    expect(hookResults).toHaveLength(1)
    expect(hookResults[0]).toMatchObject({
      hookId: 'stop-exit-2',
      exitCode: 2,
      notifyUser: true,
      sendToAgent: true,
      message: 'needs followup',
    })
    db.close()
  })

  it('tracks live viewer presence in PushNotifications.hasActiveViewer', async () => {
    const db = new Database(':memory:')
    const store = {
      onCommitted: () => () => {},
      get: () => ({ tasks: [] }),
    } as unknown as Parameters<(typeof PushNotifications)['prototype']['onDispose']> extends never
      ? never
      : ConstructorParameters<typeof PushNotifications>[1]
    const devices = { list: () => [] } as unknown as ConstructorParameters<
      typeof PushNotifications
    >[2]
    const push = new PushNotifications(db, store, devices, () => () => [])

    const now = Date.now()
    expect(push.hasActiveViewer('task-1', now)).toBe(false)
    push.setViewerPresence({
      clientId: 'dev-1',
      taskId: 'task-1',
      focused: true,
      ttlMs: 60_000,
      nowMs: now,
    })
    expect(push.hasActiveViewer('task-1', now + 1000)).toBe(true)
    expect(push.hasActiveViewer('task-1', now + 120_000)).toBe(false)
    await push.dispose()
    db.close()
  })

  it('feeds terminal output into PTY replay buffer + DailyErgonomics blocks/search and delivers Lark outbox', async () => {
    const db = new Database(':memory:')
    const round34 = new Round34RuntimeStore(db)
    const daily = new DailyErgonomicsStore(db)

    const chunk =
      '\u001b]133;A\u0007$ \u001b]133;B\u0007echo hello-world\n\u001b]133;C\u0007hello-world\n\u001b]133;D;0\u0007'
    round34.ptyReplay.append('term-1', chunk)
    daily.recordTerminalOutput('term-1', chunk, true)

    expect(
      Buffer.from(round34.ptyReplay.getReplayBuffer('term-1').replayBase64, 'base64').toString(
        'utf8',
      ),
    ).toContain('hello-world')
    expect(daily.listTerminalCommandBlocks('term-1').length).toBeGreaterThanOrEqual(1)
    expect(daily.searchTerminalOutput('term-1', 'hello-world').length).toBeGreaterThanOrEqual(1)

    daily.clearTerminalOutput('term-1')
    expect(daily.listTerminalCommandBlocks('term-1')).toHaveLength(0)

    // Lark outbox delivery via OpenAPI
    process.env.TEST_LARK_SECRET = 'sec-123'
    round34.saveLarkConnector({
      enabled: true,
      appId: 'cli_test',
      appSecretEnv: 'TEST_LARK_SECRET',
      domain: 'lark',
      whoCanAsk: 'owner-only',
      allowedOpenIds: [],
    })
    round34.enqueueLarkReply('oc_chat_1', 'Build finished')
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ tenant_access_token: 'tok-xyz' }), { status: 200 }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 0 }), { status: 200 }))
    const delivered = await round34.deliverLarkOutbox(mockFetch)
    expect(delivered).toEqual({ sent: 1, failed: 0, pending: 0 })
    expect(round34.hasLarkOutboxPending()).toBe(false)
    delete process.env.TEST_LARK_SECRET
    db.close()
  })
})
