import { describe, expect, it, vi } from 'vite-plus/test'
import { recoverableMutation } from '@dovo/protocol'
import { openDatabase } from './storage/database.js'
import { AgentPrimitiveRuntimeStore, agentPrimitiveStore } from './agent-tools/operation-store.js'
import { runOperationTool } from './agent-tools/agent-primitives.js'
import { ThreadWaitBarrierStore } from './agents/tasks/thread-barriers.js'
import { CompetitiveRuntimeStore } from './runtime-competitive.js'
import { DailyErgonomicsStore } from './runtime-daily-ergonomics.js'
import { BriefStore } from './storage/briefs.js'
import { BriefService } from './briefs/brief-service.js'
import { BriefGitReader } from './briefs/git-reader.js'
import { ExternalTrustAndConnectorStore } from './connectors/external-connectors.js'
import { createHmac } from 'node:crypto'

describe('Batch 0.2 data integrity and Brief/sync/webhook regressions', () => {
  it('writes SQLite before mutating PersistedMap and protects unknown operations from eviction', () => {
    const db = openDatabase(':memory:')
    const store = new AgentPrimitiveRuntimeStore(db)
    const unknownOp = store.createOperation({
      taskId: 'task-1',
      kind: 'git_context.push',
      title: 'Push branch',
      status: 'unknown',
      retryable: false,
    })
    for (let i = 0; i < 450; i++) {
      store.createOperation({
        taskId: 'task-1',
        kind: 'verify_run',
        title: `check-${i}`,
        status: 'succeeded',
        retryable: false,
      })
    }
    expect(store.operations.get(unknownOp.id)?.status).toBe('unknown')

    // Inject a SQLite write failure via trigger and verify memory does NOT diverge from SQLite.
    db.exec(`
      CREATE TRIGGER fail_ops_insert BEFORE INSERT ON agent_primitives_kv
      WHEN NEW.id = 'boom-op'
      BEGIN SELECT RAISE(ABORT, 'disk full'); END;
    `)
    expect(() =>
      store.operations.set('boom-op', {
        ...unknownOp,
        id: 'boom-op',
      }),
    ).toThrow(/disk full/i)
    expect(store.operations.has('boom-op')).toBe(false)
    db.close()
  })

  it('refuses silent cancel of running operations with no live cancel handler', async () => {
    const db = openDatabase(':memory:')
    const fakeStore = {
      task: () => ({ id: 'task-1', repositoryId: 'repo-1', messages: [], files: [] }),
    }
    const fakeServices = {
      db,
      store: fakeStore,
    } as unknown as Parameters<typeof runOperationTool>[0]
    const primitives = agentPrimitiveStore(fakeServices)
    const running = primitives.createOperation({
      taskId: 'task-1',
      kind: 'forge_work.merge',
      title: 'Merge PR',
      status: 'running',
      retryable: false,
    })

    await expect(
      runOperationTool(
        fakeServices,
        'task-1',
        { action: 'cancel', operationId: running.id },
        false,
      ),
    ).rejects.toMatchObject({ status: 409 })
    expect(primitives.operations.get(running.id)?.status).toBe('running')

    // Pending approval operations CAN be cancelled cleanly without a live process cancel handler.
    const pending = primitives.createOperation({
      taskId: 'task-1',
      kind: 'forge_work.merge',
      title: 'Merge PR',
      status: 'pending_approval',
      retryable: false,
    })
    const cancelled = await runOperationTool(
      fakeServices,
      'task-1',
      { action: 'cancel', operationId: pending.id },
      false,
    )
    expect(cancelled).toMatchObject({ cancelled: true })
    expect(primitives.operations.get(pending.id)?.status).toBe('cancelled')
    db.close()
  })

  it('keeps scheduled queue releases on transient delivery failure and deletes after success', () => {
    vi.useFakeTimers()
    const now = 1_767_225_600_000
    vi.setSystemTime(now)
    try {
      const db = openDatabase(':memory:')
      const barriers = new ThreadWaitBarrierStore(db)
      barriers.scheduleQueueRelease('task-1', 'msg-1', now - 1000)

      let shouldFail = true
      const delivered: string[] = []
      barriers.attachHooks({
        lookupTask: () => undefined,
        resolveTaskTitle: () => 'Task 1',
        sendPromptToTask: async (taskId, messageId) => ({ taskId, messageId }),
        createThreadAndSend: async () => ({ taskId: 'task-new', messageId: 'msg-new' }),
        releaseScheduledQueueEntry: (_taskId, messageId) => {
          if (shouldFail) throw new Error('temporary database busy')
          delivered.push(messageId)
        },
      })

      expect(barriers.sweepScheduledQueueReleases(now)).toBe(0)
      expect(barriers.scheduledQueueReleases('task-1').has('msg-1')).toBe(true)

      shouldFail = false
      expect(barriers.sweepScheduledQueueReleases(now + 10_000)).toBe(1)
      expect(delivered).toEqual(['msg-1'])
      expect(barriers.scheduledQueueReleases('task-1').has('msg-1')).toBe(false)
      barriers.dispose()
      db.close()
    } finally {
      vi.useRealTimers()
    }
  })

  it('quarantines malformed JSON KV rows instead of silently losing corruption diagnostics', () => {
    const db = openDatabase(':memory:')
    const competitive = new CompetitiveRuntimeStore(db)
    const daily = new DailyErgonomicsStore(db)

    const fixedIso = '2026-01-01T00:00:00.000Z'
    db.prepare('INSERT INTO competitive_kv (key, payload, updated_at) VALUES (?, ?, ?)').run(
      'staged:draft-corrupt',
      '{broken json',
      fixedIso,
    )
    db.prepare('INSERT INTO daily_ergonomics_kv (key, payload, updated_at) VALUES (?, ?, ?)').run(
      'acp-quota:inst-1',
      'not-valid-json',
      fixedIso,
    )

    expect(competitive.listStagedAttachments('draft-corrupt')).toEqual([])
    expect(competitive.listCorruptedKv().some((item) => item.key === 'staged:draft-corrupt')).toBe(
      true,
    )
    expect(daily.listAcpQuotaPools('inst-1')).toEqual({ 'inst-1': [] })
    expect(daily.listCorruptedKv().some((item) => item.key === 'acp-quota:inst-1')).toBe(true)
    db.close()
  })

  it('packs only complete Brief rulings within UTF-8 budget and isolates same-key receipts across Briefs', () => {
    const db = openDatabase(':memory:')
    const store = new BriefStore(db)
    const service = new BriefService(store, new BriefGitReader(() => 'git'), {
      listTasks: () => [],
      listRepositories: () => [],
      getTask: () => undefined,
      bindTaskToBrief: () => {},
      enqueueUpdate: async () => false,
      spawnWorkItemThread: async () => ({ taskId: 'task-x' }),
    })

    const briefA = store.saveBrief({
      repositoryId: 'repo-1',
      title: 'Auth Brief',
      decisionsPath: 'docs/auth/decisions',
      pagesPath: 'docs/auth/pages',
    })
    const briefB = store.saveBrief({
      repositoryId: 'repo-1',
      title: 'Sync Brief',
      decisionsPath: 'docs/sync/decisions',
      pagesPath: 'docs/sync/pages',
    })

    // Create 30 large decisions in Brief A so they exceed BRIEF_CONTEXT_MAX_BYTES (~3200 bytes).
    for (let i = 1; i <= 30; i++) {
      store.saveDecision({
        briefId: briefA.id,
        decisionKey: String(i).padStart(4, '0'),
        title: `Policy Rule ${i}`,
        ruling: `Always enforce structured boundary rule number ${i} with full verification details ${'x'.repeat(220)}.`,
        body: 'Details.',
        status: 'local-accepted',
      })
    }

    // Same decision key `0001` in Brief B must NOT collide with Brief A's receipt.
    store.saveDecision({
      briefId: briefB.id,
      decisionKey: '0001',
      title: 'Sync Ordering Rule',
      ruling: 'Preserve monotonic sync sequence numbers across reconnect.',
      body: 'Details.',
      status: 'local-accepted',
    })

    const turn1 = service.prepareTurnPromptContext({
      id: 'task-budget',
      repositoryId: 'repo-1',
      briefId: briefA.id,
    })
    expect(Buffer.byteLength(turn1.prefix, 'utf8')).toBeLessThanOrEqual(4096)
    expect(turn1.receipts.length).toBeGreaterThan(0)
    expect(turn1.receipts.length).toBeLessThan(30)
    // Every receipted ruling must actually appear inside the emitted prefix!
    for (const receipt of turn1.receipts) {
      expect(turn1.prefix).toContain(`[${receipt.decisionKey}]`)
    }
    service.commitTurnReceipts('task-budget', turn1.receipts)

    // Next turn delivers the remaining rulings that did not fit in turn 1.
    const turn2 = service.prepareTurnPromptContext({
      id: 'task-budget',
      repositoryId: 'repo-1',
      briefId: briefA.id,
    })
    expect(turn2.receipts.length).toBeGreaterThan(0)
    expect(turn2.receipts[0]!.decisionKey).not.toBe(turn1.receipts[0]!.decisionKey)

    // Brief B's decision 0001 is still undelivered for the same task despite Brief A's 0001 receipt!
    const briefBTurn = service.prepareTurnPromptContext({
      id: 'task-budget',
      repositoryId: 'repo-1',
      briefId: briefB.id,
    })
    expect(briefBTurn.receipts.map((r) => `${r.briefId}:${r.decisionKey}`)).toEqual([
      `${briefB.id}:0001`,
    ])

    // Git index path partitioning keeps Brief A and Brief B isolated on the same repo/ref.
    store.replaceGitIndex(
      'repo-1',
      'main',
      'a'.repeat(40),
      [
        {
          filePath: 'docs/auth/decisions/0001-a.md',
          kind: 'decision',
          recordId: '0001',
          parsed: { id: '0001' },
        },
      ],
      [],
      ['docs/auth/decisions', 'docs/auth/pages'],
    )
    store.replaceGitIndex(
      'repo-1',
      'main',
      'b'.repeat(40),
      [
        {
          filePath: 'docs/sync/decisions/0001-b.md',
          kind: 'decision',
          recordId: '0001',
          parsed: { id: '0001' },
        },
      ],
      [],
      ['docs/sync/decisions', 'docs/sync/pages'],
    )
    expect(store.listGitIndex('repo-1', 'main', 'decision', 'docs/auth/decisions')).toHaveLength(1)
    expect(store.listGitIndex('repo-1', 'main', 'decision', 'docs/sync/decisions')).toHaveLength(1)
    db.close()
  })

  it('tracks durable webhook deliveries and only marks dead letters replayed after dispatch', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    try {
      const db = openDatabase(':memory:')
      const trust = new ExternalTrustAndConnectorStore(db)
      const hook = trust.createWebhook('bot-1', 'CI Hook')
      const nowSec = 1_767_225_600
      const rawBody = JSON.stringify({ senderId: 'ci', text: 'build ready' })
      const sig =
        'sha256=' +
        createHmac('sha256', hook.primarySecret).update(`${nowSec}.${rawBody}`).digest('hex')
      const verified = trust.verifySignedWebhookDeliveryDetailed({
        botId: 'bot-1',
        hookId: hook.id,
        timestampHeader: String(nowSec),
        signatureHeader: sig,
        rawBody,
      })
      expect(verified).toMatchObject({ ok: true, deliveryId: expect.any(String) })

      const dl = trust.recordWebhookDeadLetter({
        hookId: hook.id,
        botId: 'bot-1',
        statusCode: 500,
        reason: 'transient error',
        rawBody,
      })
      const prepared = trust.prepareWebhookDeadLetterReplay(dl.id, 'rk-1')
      expect(prepared.alreadyReplayed).toBe(false)
      // Preparing does NOT mark replayedAt yet!
      expect(trust.getWebhookDeadLetter(dl.id)?.replayedAt).toBeUndefined()

      const marked = trust.markWebhookDeadLetterReplayed(dl.id, 'rk-1')
      expect(marked.replayedAt).toBeTruthy()
      expect(trust.prepareWebhookDeadLetterReplay(dl.id, 'rk-1').alreadyReplayed).toBe(true)
      db.close()
    } finally {
      vi.useRealTimers()
    }
  })

  it('aligns recoverableMutation in protocol with server recoverable paths', () => {
    for (const path of [
      '/api/bots/wakeup/upsert',
      '/api/bots/wakeup/toggle',
      '/api/bots/wakeup/snooze',
      '/api/bots/wakeup/delete',
      '/api/bots/wakeup/trigger',
      '/api/agents/settings/organization',
    ]) {
      expect(recoverableMutation(path, 'POST')).toBe(true)
    }
  })
})
