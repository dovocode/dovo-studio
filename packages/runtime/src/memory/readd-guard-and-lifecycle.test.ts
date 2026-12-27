import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { openDatabase } from '../storage/database.js'
import { BotMemoryReaddGuard, MEMORY_READD_GUARD_TTL_MS } from './readd-guard.js'
import { ProviderAccountStore } from '../agents/configuration/provider-accounts.js'
import { McpSkillsDiscoveryStore } from '../agents/catalogs/mcp-skills-discovery.js'
import { SessionLifecycleStore } from '../terminal/chat-handoff.js'

describe('Memory re-add guard, isolated provider accounts, MCP skills 2026-07-28, hibernation & PTY handoff', () => {
  it('blocks stale-session memory re-adds for 14 days while permitting verified owner requests', () => {
    const db = openDatabase(':memory:')
    try {
      const guard = new BotMemoryReaddGuard(db)
      const t0 = Date.parse('2026-12-07T10:00:00.000Z')
      guard.recordTombstone(
        'bot-1',
        'deploy-branch',
        'Always deploy from release-v1 staging branch',
        t0,
      )

      // Stale session trying to re-add paraphrased deleted note is blocked
      const blocked = guard.checkWrite(
        'bot-1',
        'branch-preference',
        'Deploy from release-v1 staging branch',
        false,
        t0 + 2 * 24 * 60 * 60 * 1000,
      )
      expect(blocked.allowed).toBe(false)

      // Verified owner request succeeds and clears matching tombstone
      const ownerOverride = guard.checkWrite(
        'bot-1',
        'deploy-branch',
        'Always deploy from release-v1 staging branch',
        true,
        t0 + 2 * 24 * 60 * 60 * 1000,
      )
      expect(ownerOverride.allowed).toBe(true)

      // After 14-day expiry, tombstones expire cleanly and are pruned from the table
      guard.recordTombstone('bot-1', 'old-pref', 'Use legacy webpack build flag', t0)
      const after15Days = guard.checkWrite(
        'bot-1',
        'old-pref',
        'Use legacy webpack build flag',
        false,
        t0 + MEMORY_READD_GUARD_TTL_MS + 1000,
      )
      expect(after15Days.allowed).toBe(true)
      const remainingRows = db
        .prepare<[], { count: number }>('SELECT COUNT(*) as count FROM bot_memory_tombstones')
        .get()
      expect(remainingRows?.count).toBe(0)
    } finally {
      db.close()
    }
  })

  it('manages isolated provider auth homes, failover, MCP skill digest invalidation, and PTY mutual exclusion', () => {
    const root = mkdtempSync(join(tmpdir(), 'dovo-accounts-'))
    const db = openDatabase(':memory:')
    try {
      const accounts = new ProviderAccountStore(db, root)
      const def = accounts.createIsolatedAccount('claude', 'System Default', true)
      const work = accounts.createIsolatedAccount('claude', 'Work Team', false)
      expect(accounts.launchEnvForAccount(def.id)).toEqual({})
      expect(accounts.launchEnvForAccount(work.id).CLAUDE_CONFIG_DIR).toContain(work.id)
      expect(accounts.failoverAccount(def.id, new Set([def.id]))?.id).toBe(work.id)

      const skills = new McpSkillsDiscoveryStore(db)
      const [s1] = skills.syncServerSkills('tools-mcp', [
        { name: 'deploy-check', description: 'Verify rollout', content: '# Step 1\nCheck status' },
      ])
      expect(s1!.approvedByOwner).toBe(false)
      skills.setApproval('tools-mcp', 'deploy-check', true, true)
      expect(skills.list()[0]!.approvedByOwner).toBe(true)
      // Digest change automatically revokes approval until owner re-reviews!
      const [s2] = skills.syncServerSkills('tools-mcp', [
        {
          name: 'deploy-check',
          description: 'Verify rollout',
          content: '# Step 1\nChanged payload',
        },
      ])
      expect(s2!.approvedByOwner).toBe(false)

      const lifecycle = new SessionLifecycleStore(db)
      expect(lifecycle.canSendStructuredMessage('task-1')).toBe(true)
      lifecycle.handoffToTerminal({
        taskId: 'task-1',
        threadIdle: true,
        queueEmptyOrPaused: true,
        providerSupportsResume: true,
        terminalId: 'term-1',
        providerSessionId: 'sess-1',
        transcriptWatermark: 4,
      })
      expect(lifecycle.canSendStructuredMessage('task-1')).toBe(false)
      expect(() =>
        lifecycle.returnFromTerminal({
          taskId: 'task-1',
          ptyProcessExited: false,
          watermarkCommitted: true,
        }),
      ).toThrow(/Exit or detach/i)
      lifecycle.returnFromTerminal({
        taskId: 'task-1',
        ptyProcessExited: true,
        watermarkCommitted: true,
      })
      expect(lifecycle.canSendStructuredMessage('task-1')).toBe(true)

      // Hibernation disabled by default; when enabled, active viewer blocks; idle eligible succeeds & resumes
      expect(
        lifecycle.tryHibernate('task-1', 'sess-1', {
          turnDone: true,
          hasPendingHumanInput: false,
          hasActiveChildrenOrTerminals: false,
          hasActiveViewer: false,
          providerSupportsResume: true,
          idleMs: 40 * 60_000,
        }).hibernated,
      ).toBe(false)
      lifecycle.setHibernationSettings({ enabled: true, idleMinutes: 30 })
      const hib = lifecycle.tryHibernate('task-1', 'sess-1', {
        turnDone: true,
        hasPendingHumanInput: false,
        hasActiveChildrenOrTerminals: false,
        hasActiveViewer: false,
        providerSupportsResume: true,
        idleMs: 40 * 60_000,
      })
      expect(hib.hibernated).toBe(true)
      expect(lifecycle.resumeHibernated('task-1')?.providerSessionId).toBe('sess-1')
    } finally {
      db.close()
      rmSync(root, { recursive: true, force: true })
    }
  })
})
