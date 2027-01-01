import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { openDatabase } from '../storage/database.js'
import { RuntimeCommit } from '../storage/runtime-commit.js'
import { OperationJournal, computeOperationDigest } from './operation-journal.js'
import { ToolGateway } from './tool-gateway.js'
import { computeSchemaDigest } from './action-spec.js'
import { createServices } from '../services.js'
import { HttpError } from '../errors.js'

describe('Core Kernel Phase 2: ActionSpec, ToolGateway, OperationJournal, and Content-Bound DecisionDeck', () => {
  it('enforces content-bound digest verification, prevents silent cancellation of dispatched ops, and transitions crashed ops to unknown', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-phase2-op-'))
    const dbPath = join(dir, 'runtime.sqlite')
    try {
      const db = openDatabase(dbPath)
      const commit = new RuntimeCommit(db)
      const journal = new OperationJournal(db, commit)

      const op = journal.prepare({
        actionKey: 'forge_work.comment_reply',
        idempotencyKey: 'reply-42-1',
        taskId: 'task-1',
        title: 'Reply on PR #42',
        target: { pr: 42 },
        input: { body: 'LGTM after rebase' },
        requiresDecision: true,
      })
      expect(op.state).toBe('awaiting_decision')

      // Same idempotency key with mutated payload MUST fail with 409.
      expect(() =>
        journal.prepare({
          actionKey: 'forge_work.comment_reply',
          idempotencyKey: 'reply-42-1',
          taskId: 'task-1',
          target: { pr: 42 },
          input: { body: 'TAMPERED PAYLOAD' },
          requiresDecision: true,
        }),
      ).toThrow(/different target or payload/i)

      // Approving with a stale/mismatched digest MUST fail with 409.
      expect(() =>
        journal.approve(op.id, {
          deviceId: 'dev-1',
          expectedDigest: 'sha256:0000',
        }),
      ).toThrow(/changed since preparation/i)

      // Approving with the exact digest succeeds and unlocks findApprovedForDigest.
      const approved = journal.approve(op.id, {
        deviceId: 'dev-1',
        expectedDigest: op.digest,
      })
      expect(approved.state).toBe('prepared')
      expect(
        journal.findApprovedForDigest('forge_work.comment_reply', op.digest, 'task-1')?.id,
      ).toBe(op.id)

      // Simulate dispatch right before a process crash.
      const dispatched = journal.dispatch(op.id, { expectedDigest: op.digest })
      expect(dispatched.state).toBe('dispatched')

      // Silently cancelling a dispatched op without live confirmation MUST fail.
      expect(() => journal.cancel(op.id)).toThrow(/live cancel confirmation/i)

      // Close and reopen DB (crash recovery): startup reconciliation moves dispatched -> unknown, never auto-replaying.
      db.close()
      const db2 = openDatabase(dbPath)
      const commit2 = new RuntimeCommit(db2)
      const journal2 = new OperationJournal(db2, commit2)
      expect(journal2.reconcileOnStartup()).toBe(1)
      expect(journal2.require(op.id).state).toBe('unknown')

      // Re-dispatching an unknown operation MUST be refused until reconciled.
      await expect(
        journal2.runDispatched(op.id, {
          expectedDigest: op.digest,
          executor: () => 'duplicate-send',
        }),
      ).rejects.toThrow(/cannot dispatch from state "unknown"/i)

      // Explicit human reconciliation closes the unknown state.
      const reconciled = journal2.reconcileUnknown(op.id, {
        outcome: 'succeeded',
        deviceId: 'dev-1',
        result: { commentId: 'c-99' },
        note: 'Verified comment exists on GitHub',
      })
      expect(reconciled.state).toBe('succeeded')
      expect(reconciled.payload.result).toEqual({ commentId: 'c-99' })
      db2.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('enforces uniform policy, schema pinning, live auth rechecks, and single-effect replay across model, code, app, and feed origins', async () => {
    const db = openDatabase(':memory:')
    const commit = new RuntimeCommit(db)
    const journal = new OperationJournal(db, commit)
    const gateway = new ToolGateway(journal)

    const schemaV1 = computeSchemaDigest({ tool: 'mcp.publish', version: 1 })
    let sideEffects = 0
    let revoked = false

    gateway.register<
      { target: string; text: string },
      { target: string; text: string },
      { sent: number }
    >({
      key: 'mcp.publish',
      tool: 'mcp',
      action: 'publish',
      description: 'Send an external message through MCP.',
      readOnly: false,
      risk: 'external',
      requiresDecision: true,
      allowedOrigins: ['model', 'code', 'app'],
      schemaDigest: schemaV1,
      prepare: (_ctx, input) => ({
        target: { target: input.target },
        payload: { text: input.text },
        prepared: input,
        idempotencyKey: `pub:${input.target}:${input.text}`,
      }),
      execute: (_ctx, prepared) => {
        sideEffects += 1
        return { sent: sideEffects, target: prepared.target } as unknown as { sent: number }
      },
    })

    // 1. Disallowed origin (`feed`) fails closed.
    await expect(
      gateway.invoke(
        'mcp.publish',
        { target: '#eng', text: 'hello' },
        { origin: 'feed', readOnly: false, recheck: () => undefined },
      ),
    ).rejects.toThrow(/not allowed from origin "feed"/i)

    // 2. Read-only caller across `code` origin fails closed.
    await expect(
      gateway.invoke(
        'mcp.publish',
        { target: '#eng', text: 'hello' },
        { origin: 'code', readOnly: true, recheck: () => undefined },
      ),
    ).rejects.toThrow(/\[READ_ONLY\]/)

    // 3. Schema drift fails closed with 409.
    await expect(
      gateway.invoke(
        'mcp.publish',
        { target: '#eng', text: 'hello' },
        { origin: 'model', readOnly: false, recheck: () => undefined },
        { expectedSchemaDigest: 'sha256:stale' },
      ),
    ).rejects.toThrow(/\[STALE_REVISION\]/)

    // 4. First model invocation stages an awaiting_decision op (0 external side effects).
    const staged = await gateway.invoke(
      'mcp.publish',
      { target: '#eng', text: 'hello' },
      { origin: 'model', taskId: 't-1', readOnly: false, recheck: () => undefined },
      { expectedSchemaDigest: schemaV1 },
    )
    expect(staged.status).toBe('awaiting_decision')
    expect(sideEffects).toBe(0)

    // 5. Human approves the exact content digest.
    if (staged.status !== 'awaiting_decision') throw new Error('Expected awaiting_decision')
    journal.approve(staged.operationId, { deviceId: 'phone-1', expectedDigest: staged.digest })

    // 6. Mid-flight revocation caught by live auth recheck before execution.
    revoked = true
    await expect(
      gateway.invoke(
        'mcp.publish',
        { target: '#eng', text: 'hello' },
        {
          origin: 'code',
          taskId: 't-1',
          readOnly: false,
          recheck: () => {
            if (revoked) throw new HttpError(401, 'Device revoked')
          },
        },
        { expectedSchemaDigest: schemaV1 },
      ),
    ).rejects.toThrow(/Device revoked/)
    expect(sideEffects).toBe(0)

    // 7. Re-authorized invocation executes once; replaying the same approved idempotency key returns the stored output without re-running the side effect!
    revoked = false
    const first = await gateway.invoke<{ sent: number }>(
      'mcp.publish',
      { target: '#eng', text: 'hello' },
      { origin: 'code', taskId: 't-1', readOnly: false, recheck: () => undefined },
      { expectedSchemaDigest: schemaV1 },
    )
    expect(first.status).toBe('succeeded')
    expect(sideEffects).toBe(1)

    const replay = await gateway.invoke<{ sent: number }>(
      'mcp.publish',
      { target: '#eng', text: 'hello' },
      { origin: 'app', taskId: 't-1', readOnly: false, recheck: () => undefined },
      { expectedSchemaDigest: schemaV1 },
    )
    expect(replay.status).toBe('succeeded')
    expect(sideEffects).toBe(1)

    // 8. Deny rule blocks across every origin immediately.
    gateway.setDenied('mcp.publish', true)
    await expect(
      gateway.invoke(
        'mcp.publish',
        { target: '#eng', text: 'other' },
        { origin: 'app', readOnly: false, recheck: () => undefined },
      ),
    ).rejects.toThrow(/blocked by gateway policy/i)
    db.close()
  })

  it('surfaces awaiting_decision operations in DecisionDeck and resolves them with content-bound digest verification', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-phase2-deck-'))
    try {
      const db = openDatabase(join(dir, 'runtime.sqlite'))
      const s = createServices(db, 'owner-token')
      const digest = computeOperationDigest(
        'git_context.push',
        { cwd: '/repo', remote: 'origin', branch: 'feat/x' },
        { expectedHead: 'abc123', setUpstream: false },
      )
      const op = s.operationJournal.prepare({
        actionKey: 'git_context.push',
        taskId: 'task-push-1',
        kind: 'git_push',
        title: 'Push feat/x (abc123) to origin',
        target: { cwd: '/repo', remote: 'origin', branch: 'feat/x' },
        input: { expectedHead: 'abc123', setUpstream: false },
        digest,
        requiresDecision: true,
      })

      const items = s.decisionDeck.list(s)
      const found = items.find((i) => i.kind === 'operation_approval' && i.id === op.id)
      expect(found).toBeDefined()
      expect(found?.digest).toBe(digest)

      // Resolving with a mismatched expectedDigest MUST fail with 409.
      await expect(
        s.decisionDeck.resolve(
          s,
          {
            action: 'resolve',
            itemId: op.id,
            requestId: 'req-bad-digest',
            decision: 'approve',
            expectedDigest: 'sha256:tampered',
          },
          'dev-owner',
        ),
      ).rejects.toThrow(/changed since preparation/i)

      // Resolving with the exact digest approves the OperationJournal entry so the retry can proceed.
      await s.decisionDeck.resolve(
        s,
        {
          action: 'resolve',
          itemId: op.id,
          requestId: 'req-good-digest',
          decision: 'approve',
          expectedDigest: digest,
        },
        'dev-owner',
      )
      expect(
        s.operationJournal.findApprovedForDigest('git_context.push', digest, 'task-push-1')?.id,
      ).toBe(op.id)
      await s.runtimeScope.shutdown()
      s.db.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
