import { describe, expect, it } from 'vite-plus/test'
import Database from 'better-sqlite3'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildSingleHunkPatch } from '@dovo/protocol'
import { DailyErgonomicsStore } from '../runtime-daily-ergonomics.js'
import { GitService } from '../scm/git/git.js'
import {
  deleteAcpSessionViaRpc,
  logoutAcpViaRpc,
  preserveAcpToolResultMeta,
  rewindAcpSessionViaRpc,
  sendAcpMidTurnFollowUpViaRpc,
} from '../agents/providers/acp/acp.js'
import {
  filterCodexMcpResourcesForModel,
  withCodexMcpAppsServer,
} from '../agents/providers/codex/codex.js'
import { computeTurnReasoningBudgetWarning } from '../agents/tasks/context-usage.js'
import { resolveConflictFreeTransferBranch } from '../scm/repositories/project-transfers.js'

function createTempGitRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'dovo-hunk-test-'))
  execFileSync('git', ['init', '-q'], { cwd: dir })
  execFileSync('git', ['config', 'user.email', 'test@dovo.local'], { cwd: dir })
  execFileSync('git', ['config', 'user.name', 'Dovo Test'], { cwd: dir })
  writeFileSync(
    join(dir, 'demo.ts'),
    [
      'line1',
      'line2',
      'line3',
      'line4',
      'line5',
      'line6',
      'line7',
      'line8',
      'line9',
      'line10',
    ].join('\n') + '\n',
  )
  execFileSync('git', ['add', 'demo.ts'], { cwd: dir })
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir })
  return dir
}

describe('Daily Ergonomics runtime features', () => {
  it('stages and unstages a single hunk via git apply --cached and sweeps stale checkpoint locks', async () => {
    const dir = createTempGitRepo()
    writeFileSync(
      join(dir, 'demo.ts'),
      [
        'line1-A',
        'line2',
        'line3',
        'line4',
        'line5',
        'line6',
        'line7',
        'line8',
        'line9',
        'line10-B',
      ].join('\n') + '\n',
    )
    const git = new GitService()
    const hunk1 = buildSingleHunkPatch({
      path: 'demo.ts',
      oldStart: 1,
      oldLines: 1,
      newStart: 1,
      newLines: 1,
      lines: ['-line1', '+line1-A'],
    })

    const staged = await git.applyIndexHunk(dir, 'demo.ts', hunk1, 'stage')
    expect(staged.stagedFiles).toBe(1)
    expect(staged.unstagedFiles).toBe(1)

    const cachedDiff = execFileSync('git', ['diff', '--cached'], { cwd: dir, encoding: 'utf8' })
    expect(cachedDiff).toContain('+line1-A')
    expect(cachedDiff).not.toContain('+line10-B')

    const unstaged = await git.applyIndexHunk(dir, 'demo.ts', hunk1, 'unstage')
    expect(unstaged.stagedFiles).toBe(0)
    expect(unstaged.unstagedFiles).toBe(1)

    // Verify stale checkpoint lock sweep
    const lockPath = join(dir, '.git', 'dovo-checkpoint-123.lock')
    writeFileSync(lockPath, 'stale')
    const oldTime = new Date(Date.now() - 20 * 60 * 1000)
    const { utimesSync } = await import('node:fs')
    utimesSync(lockPath, oldTime, oldTime)
    const removed = await git.sweepStaleCheckpointLocks(dir)
    expect(removed).toContain('dovo-checkpoint-123.lock')
  })

  it('tracks durable completion watches, OSC 133 blocks, media pagination, and smart clips', async () => {
    const db = new Database(':memory:')
    const store = new DailyErgonomicsStore(db)

    // Completion watch
    const watch = store.registerCompletionWatch({
      callerTaskId: 'caller-1',
      targetTaskId: 'target-1',
      targetRuntimeId: 'mac-studio',
    })
    expect(watch.status).toBe('watching')
    const claimed = store.claimCompletionWatchesForTarget('target-1', 'Build succeeded')
    expect(claimed).toHaveLength(1)
    expect(claimed[0]?.summary).toBe('Build succeeded')
    // Second claim is idempotent (at-most-once delivery)
    expect(store.claimCompletionWatchesForTarget('target-1', 'Build succeeded')).toHaveLength(0)

    // OSC 133 terminal blocks + search
    const blocks = store.recordTerminalOutput(
      'pty-1',
      '\x1b]133;A\x07$ \x1b]133;B\x07pnpm check\x1b]133;C\x07Error: missing type\x1b]133;D;1\x07',
      true,
    )
    expect(blocks).toHaveLength(1)
    expect(blocks[0]?.exitCode).toBe(1)
    expect(store.searchTerminalOutput('pty-1', 'missing type')).toHaveLength(1)

    // Media filmstrip pagination
    const page1 = store.indexThreadMedia({
      taskId: 't1',
      messages: [
        {
          id: 'm1',
          attachments: [
            { id: 'a1', name: 'before.png', mimeType: 'image/png' },
            { id: 'a2', name: 'notes.txt', mimeType: 'text/plain' },
            { id: 'a3', name: 'demo-clip.webm', mimeType: 'video/webm' },
          ],
        },
      ],
      limit: 1,
    })
    expect(page1.total).toBe(2)
    expect(page1.items).toHaveLength(1)
    expect(page1.nextCursor).toBe('1')

    // Smart browser clip planning
    const clip = store.planBrowserSmartClip({
      enabled: true,
      frames: [
        { timestampMs: 0, changedPixelsRatio: 0.4, hasDomMutation: true },
        { timestampMs: 500, changedPixelsRatio: 0, hasDomMutation: false },
        { timestampMs: 5500, changedPixelsRatio: 0, hasDomMutation: false },
        {
          timestampMs: 6000,
          changedPixelsRatio: 0.3,
          hasDomMutation: true,
          click: { x: 120, y: 80 },
        },
      ],
    })
    expect(clip.savedMs).toBeGreaterThan(4000)
    expect(clip.glides).toHaveLength(1)
    expect(clip.glides[0]?.waypoints.at(-1)).toMatchObject({ x: 120, y: 80 })

    // Live swarm @mention wake-up + reversible selective compaction
    const delivered: Array<{ taskId: string; text: string }> = []
    const dispatch = await store.dispatchLiveSwarmPost({
      swarmId: 'sw-1',
      postId: 'p-1',
      author: 'coordinator',
      body: 'Hey @frontend please check the layout',
      members: [
        { name: 'frontend', taskId: 'child-fe', state: 'waiting' },
        { name: 'backend', taskId: 'child-be', state: 'waiting' },
      ],
      sendToTask: async (taskId, _messageId, text) => {
        delivered.push({ taskId, text })
      },
    })
    expect(dispatch.wokenMembers).toHaveLength(1)
    expect(delivered[0]?.taskId).toBe('child-fe')

    const compacted = store.saveSelectiveCompactionSnapshot({
      taskId: 't1',
      direction: 'up_to_here',
      anchorMessageId: 'm2',
      originalMessages: [{ id: 'm1' }, { id: 'm2' }],
      summaryText: 'Summary',
      stoppedRunningProcesses: ['pty-1'],
    })
    expect(compacted.restorable).toBe(true)
    const restored = store.restoreSelectiveCompactionSnapshot(compacted.compactionId)
    expect(restored?.originalMessages).toHaveLength(2)
    expect(store.restoreSelectiveCompactionSnapshot(compacted.compactionId)).toBeNull()

    // Worktree compare
    const compared = store.buildWorktreeCompareFiles(
      [
        { path: 'a.ts', patch: '+foo' },
        { path: 'shared.ts', patch: '+left' },
      ],
      [
        { path: 'b.ts', patch: '+bar' },
        { path: 'shared.ts', patch: '+right' },
      ],
    )
    expect(compared.map((f) => [f.path, f.status])).toEqual([
      ['a.ts', 'only-left'],
      ['b.ts', 'only-right'],
      ['shared.ts', 'both-different'],
    ])
  })

  it('supports ACP rewind/delete/logout/mid-turn steer, _meta, Codex MCP Apps, reasoning warning, and conflict-free transfer branch', async () => {
    const calls: Array<{ method: string; params: unknown }> = []
    const rpc = {
      request: async (method: string, params: unknown) => {
        calls.push({ method, params })
        return { ok: true }
      },
    }
    await rewindAcpSessionViaRpc({ rpc, sessionId: 's1', cursorId: 'c1' })
    await deleteAcpSessionViaRpc({ rpc, sessionId: 's1' })
    await logoutAcpViaRpc({ rpc })
    await sendAcpMidTurnFollowUpViaRpc({ rpc, sessionId: 's1', text: 'also check tests' })
    expect(calls.map((c) => c.method)).toEqual([
      'session/rewind',
      'session/delete',
      'logout',
      'session/prompt',
    ])

    const preserved = preserveAcpToolResultMeta(
      { _meta: { ui: { resourceUri: 'ui://card/1' } } },
      { text: 'rendered' },
    )
    expect(preserved._meta).toEqual({ ui: { resourceUri: 'ui://card/1' } })

    expect(
      filterCodexMcpResourcesForModel([{ uri: 'ui://card/1' }, { uri: 'file:///README.md' }]),
    ).toEqual([{ uri: 'file:///README.md' }])
    const codexServers = withCodexMcpAppsServer(undefined, 'http://127.0.0.1:4123/mcp', 'tok')
    expect(codexServers?.dovo_mcp_apps?.url).toBe('http://127.0.0.1:4123/mcp')

    const warn = computeTurnReasoningBudgetWarning({
      reasoningTokens: 15000,
      outputTokens: 15100,
      maxOutputTokens: 16000,
      replyText: '',
    })
    expect(warn?.truncated).toBe(true)

    const resolved = resolveConflictFreeTransferBranch({
      requestedBranch: 'dovo/fix-auth',
      checkedOutBranches: new Set(['dovo/fix-auth']),
      machineSlug: 'linux-box',
    })
    expect(resolved).toEqual({
      branch: 'dovo/fix-auth-linux-box',
      detached: false,
      renamedFrom: 'dovo/fix-auth',
    })
    // Ensure applyWorkingPatch works cleanly on a real repo
    const dir = createTempGitRepo()
    const git = new GitService()
    const res = await git.applyWorkingPatch(
      dir,
      buildSingleHunkPatch({
        path: 'demo.ts',
        oldStart: 2,
        oldLines: 1,
        newStart: 2,
        newLines: 1,
        lines: ['-line2', '+line2-picked'],
      }),
    )
    expect(res.ok).toBe(true)
    expect(readFileSync(join(dir, 'demo.ts'), 'utf8')).toContain('line2-picked')
  })

  it('keeps completion watches in watching state across failed deliveries and restarts until actually delivered', () => {
    const db = new Database(':memory:')
    const store = new DailyErgonomicsStore(db)
    const watch = store.registerCompletionWatch({
      callerTaskId: 'caller-a',
      targetTaskId: 'target-b',
    })

    // Begin delivery: in-flight lease prevents duplicate concurrent sends, but SQLite stays `watching`.
    const started = store.beginCompletionWatchDelivery('target-b', 1_000)
    expect(started).toHaveLength(1)
    expect(store.beginCompletionWatchDelivery('target-b', 1_000)).toHaveLength(0)
    expect(store.listCompletionWatches({ targetTaskId: 'target-b' })[0]?.status).toBe('watching')

    // Simulated host restart mid-retry: a fresh store instance sees the watch is still `watching`.
    const afterRestart = new DailyErgonomicsStore(db)
    expect(afterRestart.beginCompletionWatchDelivery('target-b', 2_000)).toHaveLength(1)

    // Delivery failure releases lease with backoff while keeping SQLite `watching` (never `notified`).
    afterRestart.releaseCompletionWatchDelivery(watch.id, 60_000, 2_000)
    expect(afterRestart.listCompletionWatches({ targetTaskId: 'target-b' })[0]?.status).toBe(
      'watching',
    )
    expect(afterRestart.beginCompletionWatchDelivery('target-b', 10_000)).toHaveLength(0)

    // Clearing caller backoff (or waiting past backoff) lets delivery retry and complete.
    afterRestart.clearCallerWatchBackoff('caller-a')
    expect(afterRestart.beginCompletionWatchDelivery('target-b', 10_000)).toHaveLength(1)
    expect(afterRestart.completeCompletionWatchDelivery(watch.id, 'Target B done')).toBe(true)
    const finalWatch = afterRestart.listCompletionWatches({ targetTaskId: 'target-b' })[0]
    expect(finalWatch?.status).toBe('notified')
    expect(finalWatch?.summary).toBe('Target B done')
    db.close()
  })
})
