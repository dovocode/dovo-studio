import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { openDatabase } from '../storage/database.js'
import { RuntimeCommit } from '../storage/runtime-commit.js'
import { RuntimeScope } from './runtime-scope.js'
import { DurableWaitStore } from './durable-wait.js'
import { AttemptStore } from './attempt.js'
import { ProviderDriverRegistry } from './provider-driver.js'
import { ContextLedger } from './context-ledger.js'
import { ScopedCredentialResolver } from './credential-resolver.js'
import { SecretReferences } from '../agents/configuration/secret-references.js'
import { ExternalSecretResolver } from '../storage/external-secret-resolver.js'
import {
  OutputSecretScrubber,
  serializeWarmConfigKey,
} from '../agents/execution/secret-scrubber.js'
import { ThreadWatch } from '../studio/thread-watch.js'

describe('Core Kernel Phase 3: DurableWait, Attempt, ProviderDriver, ContextLedger, and ScopedCredentialResolver', () => {
  it('wakes event-driven waits immediately on RuntimeCommit without polling and recovers expired deadlines on startup', async () => {
    const db = openDatabase(':memory:')
    const commit = new RuntimeCommit(db)
    const scope = new RuntimeScope()
    const waits = new DurableWaitStore(db, commit, scope)

    // Register a past deadline and verify startup recovery expires it.
    const expiredWait = waits.register({
      taskId: 'task-1',
      kind: 'thread_settled',
      targetId: 'child-1',
      deadlineAt: '2020-01-01T00:00:00.000Z',
    })
    const recovered = waits.recoverOnStartup()
    expect(recovered.expired).toBe(1)
    expect(waits.require(expiredWait.id).status).toBe('timed_out')

    // Event-driven waitForSignal resolves immediately when RuntimeCommit emits an outbox event.
    const pending = waits.waitForSignal({ topics: ['operation-journal'], timeoutMs: 5000 })
    queueMicrotask(() => {
      commit.commit('operation-journal', (ctx) => {
        ctx.emit('operation-journal', 'op-1', { done: true })
      })
    })
    const reason = await pending
    expect(reason).toBe('signaled')

    // Verify task_thread_watches parentId expression index exists.
    new ThreadWatch(db, {} as never, async () => null)
    const idx = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'task_thread_watches_parent_idx'",
      )
      .get() as { name: string } | undefined
    expect(idx?.name).toBe('task_thread_watches_parent_idx')

    waits.close()
    await scope.shutdown()
    db.close()
  })

  it('enforces Attempt transitions, atomic ProviderAcceptance with ContextLedger delivery, distinct restart recovery, and ProviderDriver conformance', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dovo-phase3-attempt-'))
    const dbPath = join(dir, 'runtime.sqlite')
    try {
      const db = openDatabase(dbPath)
      const commit = new RuntimeCommit(db)
      const attempts = new AttemptStore(db, commit)
      const ledger = new ContextLedger(db, commit)

      // Pin 6 Brief rulings on task-1.
      for (let i = 1; i <= 6; i++) {
        ledger.pinRef({
          taskId: 'task-1',
          refKey: `brief:ruling-${i}`,
          kind: 'brief_ruling',
          revision: `v1-${i}`,
          content: `Ruling #${i}: keep HTTP over LAN/VPN working.`,
        })
      }

      // Pack for Claude session 1: all 6 rulings included.
      const packetClaude = ledger.packContextPacket('task-1', {
        provider: 'claude',
        nativeSessionId: 'claude-sess-1',
        conversationRevision: 1,
      })
      expect(packetClaude.includedRefs).toHaveLength(6)
      expect(packetClaude.omittedRefKeys).toHaveLength(0)

      // Create thread attempt and atomically commit provider acceptance + ContextLedger receipts!
      const att1 = attempts.create({ kind: 'thread', ownerId: 'task-1', provider: 'claude' })
      attempts.transition(att1.id, 'starting')
      attempts.acceptProvider(
        att1.id,
        {
          providerSessionId: 'claude-sess-1',
          nativeTurnId: 'turn-1',
          deliveredRefKeys: packetClaude.includedRefs.map((r) => r.refKey),
        },
        (ctx) => {
          ledger.recordDeliveryOnAcceptance(
            {
              taskId: 'task-1',
              provider: 'claude',
              nativeSessionId: 'claude-sess-1',
              conversationRevision: 1,
              deliveredRefs: packetClaude.includedRefs.map((r) => ({
                refKey: r.refKey,
                revision: r.revision,
              })),
            },
            ctx,
          )
        },
      )

      // Same Claude session now sees all 6 already delivered.
      const packetClaude2 = ledger.packContextPacket('task-1', {
        provider: 'claude',
        nativeSessionId: 'claude-sess-1',
        conversationRevision: 2,
      })
      expect(packetClaude2.includedRefs).toHaveLength(0)
      expect(packetClaude2.alreadyDeliveredRefKeys).toHaveLength(6)

      // Switching provider mid-thread to Codex MUST re-deliver ALL 6 Brief rulings!
      const packetCodex = ledger.packContextPacket('task-1', {
        provider: 'codex',
        nativeSessionId: 'codex-sess-1',
        conversationRevision: 2,
      })
      expect(packetCodex.includedRefs).toHaveLength(6)

      // Compaction epoch stays staged until verified delta replay matches coversThroughMessageId.
      const staged = ledger.stageEpoch({
        taskId: 'task-1',
        nativeSessionId: 'codex-sess-1',
        provider: 'codex',
        conversationRevision: 2,
        coversThroughMessageId: 'msg-12',
        summaryText: 'Compacted summary through msg-12',
      })
      expect(staged.status).toBe('staged')
      expect(ledger.activeEpoch('task-1')).toBeUndefined()
      expect(() => ledger.activateEpochAfterReplay('task-1', staged.epochId, 'msg-10')).toThrow(
        /Delta replay verified through/,
      )
      const active = ledger.activateEpochAfterReplay('task-1', staged.epochId, 'msg-12')
      expect(active.status).toBe('active')
      expect(ledger.activeEpoch('task-1')?.epochId).toBe(staged.epochId)

      // Test illegal transition rejection.
      attempts.transition(att1.id, 'completed')
      expect(() => attempts.transition(att1.id, 'streaming')).toThrow(/Illegal attempt transition/)

      // Test distinct thread vs job startup recovery policies.
      const activeThread = attempts.create({
        kind: 'thread',
        ownerId: 'task-2',
        provider: 'claude',
      })
      attempts.transition(activeThread.id, 'starting')
      const preAcceptJob = attempts.create({ kind: 'job', ownerId: 'job-1', provider: 'codex' })
      attempts.transition(preAcceptJob.id, 'starting')
      const postAcceptJob = attempts.create({ kind: 'job', ownerId: 'job-2', provider: 'codex' })
      attempts.transition(postAcceptJob.id, 'starting')
      attempts.acceptProvider(postAcceptJob.id, { providerSessionId: 'sess-job-2' })

      const rec = attempts.recoverOnStartup()
      expect(rec).toEqual({ threadsInterrupted: 1, jobsFailedRetryable: 1, jobsInterrupted: 1 })
      expect(attempts.require(activeThread.id).state).toBe('interrupted')
      expect(attempts.require(preAcceptJob.id).state).toBe('failed')
      expect(attempts.require(preAcceptJob.id).retryable).toBe(true)
      expect(attempts.require(postAcceptJob.id).state).toBe('interrupted')
      expect(attempts.require(postAcceptJob.id).retryable).toBe(false)

      // Verify built-in ProviderDriverRegistry conformance across Claude, Codex, ACP v1/v2, OpenCode v1/v2.
      const drivers = new ProviderDriverRegistry()
      for (const id of ['claude', 'codex', 'acp-v1', 'acp-v2', 'opencode-v1', 'opencode-v2']) {
        expect(drivers.verifyConformance(id)).toEqual({ providerId: id, ok: true, issues: [] })
      }
      db.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('redacts probe credentials, rotates secrets without leaking into warm keys or replies, and audits stdio env allow-lists', async () => {
    let secretVal = 'sk-initial-secret-token-998877'
    const secretRefs = new SecretReferences(() => ({ MY_API_KEY: secretVal }))
    const externalSecrets = new ExternalSecretResolver(
      async () => 'vault-secret-value-112233',
      'linux',
    )
    const scrubber = new OutputSecretScrubber()
    const resolver = new ScopedCredentialResolver(secretRefs, externalSecrets, scrubber)

    // Probe scope NEVER returns raw secret value.
    const probe = await resolver.resolve(
      { kind: 'agent_ref', ref: { provider: 'environment', reference: 'MY_API_KEY' } },
      'probe',
    )
    expect(probe.resolved).toBe(true)
    expect(probe.value).toBeUndefined()
    expect(probe.hint).not.toContain('998877')

    // Launch scope returns value and registers it with OutputSecretScrubber.
    const launch1 = await resolver.resolve(
      { kind: 'agent_ref', ref: { provider: 'environment', reference: 'MY_API_KEY' } },
      'launch',
    )
    expect(launch1.value).toBe(secretVal)
    const warmKey1 = serializeWarmConfigKey({ env: { MY_API_KEY: launch1.value } })
    expect(warmKey1).not.toContain(secretVal)
    expect(scrubber.scrub(`Reply leaked ${secretVal} here`, true)).not.toContain(secretVal)

    // Rotate secret: generation bumps, new warm key invalidates reuse, and new value is scrubbed!
    secretVal = 'sk-rotated-secret-token-554433'
    const gen2 = resolver.rotate()
    expect(gen2).toBeGreaterThan(launch1.generation)
    const launch2 = await resolver.resolve(
      { kind: 'agent_ref', ref: { provider: 'environment', reference: 'MY_API_KEY' } },
      'launch',
    )
    expect(launch2.value).toBe(secretVal)
    const warmKey2 = serializeWarmConfigKey({ env: { MY_API_KEY: launch2.value } })
    expect(warmKey2).not.toBe(warmKey1)
    expect(warmKey2).not.toContain(secretVal)
    expect(scrubber.scrub(`Rotated reply ${secretVal}`, true)).not.toContain(secretVal)

    // Warn-before-enforce stdio env allow-list audit.
    const env = {
      PATH: '/usr/bin',
      HOME: '/home/dev',
      GITHUB_TOKEN: 'ghp_leak_me',
      AWS_SECRET_ACCESS_KEY: 'aws_secret_leak',
      ALLOWED_CUSTOM_TOKEN: 'explicitly-permitted',
    }
    const warnAudit = resolver.auditStdioEnv(env, {
      mode: 'warn',
      explicitAllowKeys: ['ALLOWED_CUSTOM_TOKEN'],
    })
    expect(warnAudit.flaggedKeys).toEqual(['GITHUB_TOKEN', 'AWS_SECRET_ACCESS_KEY'])
    expect(warnAudit.sanitizedEnv.GITHUB_TOKEN).toBe('ghp_leak_me')

    const enforceAudit = resolver.auditStdioEnv(env, {
      mode: 'enforce',
      explicitAllowKeys: ['ALLOWED_CUSTOM_TOKEN'],
    })
    expect(enforceAudit.flaggedKeys).toEqual(['GITHUB_TOKEN', 'AWS_SECRET_ACCESS_KEY'])
    expect(enforceAudit.sanitizedEnv.GITHUB_TOKEN).toBeUndefined()
    expect(enforceAudit.sanitizedEnv.AWS_SECRET_ACCESS_KEY).toBeUndefined()
    expect(enforceAudit.sanitizedEnv.ALLOWED_CUSTOM_TOKEN).toBe('explicitly-permitted')
    expect(enforceAudit.sanitizedEnv.PATH).toBe('/usr/bin')
  })
})
