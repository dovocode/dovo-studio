import { describe, expect, it } from 'vite-plus/test'
import Database from 'better-sqlite3'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveScopedSpendLimit } from '@dovo/protocol'
import { isLocalZeroCostTurn } from '../agents/tasks/spend-limit.js'
import { ExternalTrustAndConnectorStore } from '../connectors/external-connectors.js'
import { Sandboxes } from '../sandbox/sandboxes.js'
import { RuntimeBackups } from './backups.js'

describe('Wave A runtime upgrades (#82, #84, #85, #86, #89)', () => {
  it('resolves per-Bot and per-project spend limit overrides cleanly (#82)', () => {
    expect(
      resolveScopedSpendLimit({
        globalLimitUsd: 5,
        overrides: { 'bot:b1': 2, 'repository:r1': 10 },
        botId: 'b1',
        repositoryId: 'r1',
      }),
    ).toBe(2)

    expect(
      resolveScopedSpendLimit({
        globalLimitUsd: 5,
        overrides: { 'repository:r1': null },
        repositoryId: 'r1',
      }),
    ).toBeNull()

    expect(
      isLocalZeroCostTurn({
        taskId: 't1',
        title: 'Local run',
        turn: {
          id: 'turn-1',
          assistantId: 'asst-1',
          agentId: 'agent-1',
          provider: 'codex',
          model: 'ollama:qwen3-coder',
          startedAt: '2026-01-01T00:00:00.000Z',
          finishedAt: '2026-01-01T00:00:05.000Z',
          status: 'completed',
        },
      }),
    ).toBe(true)
  })

  it('samples sandbox stats, reads bounded setup logs, and rebuilds containers (#84, #85)', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dovo-sandbox-wave-a-'))
    try {
      const commands: string[][] = []
      const sandboxes = new Sandboxes({
        runtimeId: 'rt-1',
        root,
        taskTools: () => undefined,
        keepThread: () => true,
        detect: async () => ({ cli: { kind: 'docker', command: 'docker', rootless: false } }),
        runner: async (_cmd, args) => {
          commands.push([...args])
          if (args[0] === 'stats') {
            return {
              code: 0,
              stdout: '12.5%\t256MiB / 8GiB\t3.1%\t18\t10MB / 4MB\t1.2MB / 500kB\n',
              stderr: '',
            }
          }
          return { code: 0, stdout: '', stderr: '' }
        },
      })

      const sampled = await sandboxes.stats('task-1', '2026-01-01T00:00:00.000Z')
      expect(sampled).toMatchObject({
        taskId: 'task-1',
        available: true,
        running: true,
        cpuPercent: 12.5,
        memoryUsage: '256MiB / 8GiB',
        memoryPercent: 3.1,
        pids: 18,
      })

      const logsDir = join(root, 'logs')
      await mkdir(logsDir, { recursive: true })
      const emptyLog = await sandboxes.buildLog('task-1')
      expect(emptyLog.available).toBe(false)

      const rebuilt = await sandboxes.rebuild('task-1')
      expect(rebuilt.rebuilt).toBe(true)
      expect(commands.some((args) => args[0] === 'rm' && args[1] === '--force')).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('applies dynamic backup retention caps in RuntimeBackups (#86)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dovo-backups-wave-a-'))
    try {
      const dbPath = join(dir, 'runtime.sqlite')
      await writeFile(dbPath, 'placeholder')
      let maxCount = 2
      const backups = new RuntimeBackups(dbPath, () => ({
        maxCount,
        maxBytes: 128 * 1024 * 1024,
      }))
      const status1 = await backups.status()
      expect(status1.maxCount).toBe(2)
      expect(status1.maxBytes).toBe(128 * 1024 * 1024)

      maxCount = 12
      const status2 = await backups.status()
      expect(status2.maxCount).toBe(12)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('records signed webhook dead letters and enforces idempotent replay (#89)', () => {
    const db = new Database(':memory:')
    try {
      const store = new ExternalTrustAndConnectorStore(db)
      const hook = store.createWebhook('bot-1', 'Deploy Hook')
      const dl = store.recordWebhookDeadLetter({
        hookId: hook.id,
        botId: 'bot-1',
        statusCode: 401,
        reason: 'Invalid webhook HMAC signature.',
        rawBody: JSON.stringify({ text: 'Deploy finished', secret: 'top-secret-123' }),
        nowMs: 1_700_000_000_000,
      })

      expect(dl.redactedPreview).toContain('[REDACTED]')
      expect(dl.redactedPreview).not.toContain('top-secret-123')

      const listed = store.listWebhookDeadLetters({ botId: 'bot-1' })
      expect(listed).toHaveLength(1)
      expect(listed[0]?.id).toBe(dl.id)

      const firstClaim = store.claimWebhookDeadLetterReplay(
        dl.id,
        'replay-key-1',
        1_700_000_010_000,
      )
      expect(firstClaim.alreadyReplayed).toBe(false)
      expect(firstClaim.item.replayCount).toBe(1)

      const duplicateClaim = store.claimWebhookDeadLetterReplay(
        dl.id,
        'replay-key-1',
        1_700_000_020_000,
      )
      expect(duplicateClaim.alreadyReplayed).toBe(true)
      expect(duplicateClaim.item.replayCount).toBe(1)

      expect(store.listWebhookDeadLetters({ botId: 'bot-1' })).toHaveLength(0)
      expect(store.listWebhookDeadLetters({ botId: 'bot-1', includeReplayed: true })).toHaveLength(
        1,
      )
    } finally {
      db.close()
    }
  })
})
