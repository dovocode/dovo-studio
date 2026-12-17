import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { Artifact, Repository, TaskSummary } from '@dovo/protocol'
import { openDatabase } from '../storage/database.js'
import { BriefStore } from '../storage/briefs.js'
import { BriefGitReader } from './git-reader.js'
import { BriefService, type BriefTaskHooks } from './brief-service.js'

const tempDirs: string[] = []

function makeTempGitRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dovo-brief-repo-'))
  tempDirs.push(dir)
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: dir,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test User',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'Test User',
        GIT_COMMITTER_EMAIL: 'test@example.com',
      },
      stdio: 'pipe',
    }).toString('utf8')
  git('init', '-b', 'main')
  writeFileSync(join(dir, 'README.md'), '# Repo\n', 'utf8')
  git('add', 'README.md')
  git('commit', '-m', 'init')
  return dir
}

function makeTask(partial: Partial<TaskSummary> & { id: string }): TaskSummary {
  return {
    repositoryId: 'repo-1',
    title: partial.id,
    status: 'review',
    agentId: 'agent-1',
    directory: '/tmp/worktree',
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
    files: [],
    history: { messages: 0 },
    ...partial,
  } as TaskSummary
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('BriefStore, BriefGitReader, and BriefService', () => {
  it('commits decisions via Git plumbing without dirtying checkouts and syncs from ref', async () => {
    const repoDir = makeTempGitRepo()
    // Dirty the main checkout with an uncommitted edit; branch-mode plumbing commit must not touch it.
    writeFileSync(join(repoDir, 'README.md'), '# Dirty local edit\n', 'utf8')

    const db = openDatabase(':memory:')
    const store = new BriefStore(db)
    const reader = new BriefGitReader(() => 'git')
    const repos: Repository[] = [
      {
        id: 'repo-1',
        name: 'demo',
        path: repoDir,
        branch: 'main',
      } as Repository,
    ]
    const hooks: BriefTaskHooks = {
      listTasks: () => [],
      listRepositories: () => repos,
      getTask: () => undefined,
      bindTaskToBrief: () => undefined,
      enqueueUpdate: async () => true,
      spawnWorkItemThread: async () => ({ taskId: 'task-new' }),
    }
    const service = new BriefService(store, reader, hooks)

    const brief = service.saveBrief({
      repositoryId: 'repo-1',
      title: 'Offline Sync',
      summary: 'Keep drafts and decisions resilient offline.',
    })
    const decision = service.saveDecision({
      briefId: brief.id,
      title: 'Store prototypes in SQLite',
      ruling: 'Keep immutable prototype files in runtime SQLite.',
      status: 'local-accepted',
      owner: 'dominic',
    })

    // Direct mode refuses when checked-out branch has local edits.
    await expect(
      service.commitDecisionToRepo({
        briefId: brief.id,
        decisionId: decision.id,
        mode: 'direct',
      }),
    ).rejects.toThrow(/local changes/i)

    // Branch mode succeeds via Git plumbing while leaving README.md dirty untouched.
    const committed = await service.commitDecisionToRepo({
      briefId: brief.id,
      decisionId: decision.id,
      mode: 'branch',
      branchName: 'brief/offline-sync-0001',
    })
    expect(committed.branch).toBe('brief/offline-sync-0001')
    expect(committed.filePath).toBe('docs/decisions/0001-store-prototypes-in-sqlite.md')

    const status = execFileSync('git', ['status', '--porcelain'], { cwd: repoDir }).toString('utf8')
    expect(status.trim()).toBe('M README.md')

    // Point Brief designatedRef at the committed branch and sync via GitBlobReader.
    service.saveBrief({
      id: brief.id,
      expectedRevision: brief.revision,
      title: brief.title,
      designatedRef: 'brief/offline-sync-0001',
    })
    const { detail } = await service.syncFromGit(brief.id, { fetchRemote: false })
    expect(detail.syncState?.lastSha).toBe(committed.commitSha)
    expect(detail.decisions).toHaveLength(1)
    expect(detail.decisions[0]!.status).toBe('git-accepted')
    expect(detail.decisions[0]!.source).toBe('git')
    expect(detail.decisions[0]!.ruling).toBe('Keep immutable prototype files in runtime SQLite.')
    db.close()
  })

  it('delivers bounded context once, queues running threads on supersession, and never auto-wakes idle threads', async () => {
    const db = openDatabase(':memory:')
    const store = new BriefStore(db)
    const reader = new BriefGitReader(() => 'git')
    const tasks: TaskSummary[] = [
      makeTask({ id: 'task-running', status: 'running', title: 'Running worker' }),
      makeTask({ id: 'task-idle', status: 'review', title: 'Idle worker' }),
      makeTask({ id: 'task-paused', status: 'running', queuePaused: true, title: 'Paused worker' }),
    ]
    const enqueued: Array<{ taskId: string; messageId: string; text: string; wakeIdle: boolean }> =
      []
    const hooks: BriefTaskHooks = {
      listTasks: () => tasks,
      listRepositories: () => [],
      getTask: (id) => tasks.find((t) => t.id === id),
      bindTaskToBrief: () => undefined,
      enqueueUpdate: async (input) => {
        enqueued.push(input)
        return true
      },
      spawnWorkItemThread: async () => ({ taskId: 'task-spawned' }),
    }
    const service = new BriefService(store, reader, hooks)

    const brief = service.saveBrief({ repositoryId: 'repo-1', title: 'Auth Rules' })
    const d1 = service.saveDecision({
      briefId: brief.id,
      title: 'Use paired device tokens',
      ruling: 'Require paired device tokens on every runtime call.',
      status: 'local-accepted',
    })
    const workItem = store.saveWorkItem({
      briefId: brief.id,
      title: 'Wire auth middleware',
      decisionKeys: [d1.decisionKey],
    })

    // Turn 1 for all three threads records receipts.
    for (const task of tasks) {
      const turn1 = service.prepareTurnPromptContext(task)
      expect(turn1.prefix).toContain('<brief_context>')
      expect(turn1.prefix).toContain(d1.decisionKey)
      service.commitTurnReceipts(task.id, turn1.receipts)

      // Immediate second turn with no changes sends nothing.
      const turn2 = service.prepareTurnPromptContext(task)
      expect(turn2.prefix).toBe('')
    }

    // Supersede 0001 with 0002.
    const result = await service.supersedeDecision({
      briefId: brief.id,
      supersededDecisionKey: d1.decisionKey,
      title: 'Support scoped Brief grants alongside device tokens',
      ruling: 'Accept per-Brief scoped tokens on the external MCP bridge only.',
      status: 'local-accepted',
      notifyRunningThreads: true,
    })

    // Running threads were queued once; idle thread was NOT auto-woken.
    expect(result.notifiedTaskIds.sort()).toEqual(['task-paused', 'task-running'])
    expect(enqueued.map((e) => e.taskId).sort()).toEqual(['task-paused', 'task-running'])
    expect(enqueued.every((e) => e.wakeIdle === false)).toBe(true)

    // Re-running notify sends zero duplicates because delivery receipts exist.
    const replay = await service.notifyAffectedThreads(brief, result.decision, { wakeIdle: false })
    expect(replay.notifiedTaskIds).toEqual([])

    // Idle thread is flagged stale and gets the bounded <brief_update> delta on its next normal turn.
    const detail = service.getDetail(brief.id)
    expect(detail.staleThreads.map((t) => t.taskId)).toEqual(['task-idle'])
    expect(detail.workItems.find((w) => w.id === workItem.id)?.staleDecisionKeys).toEqual(['0001'])

    const idleNextTurn = service.prepareTurnPromptContext(tasks[1]!)
    expect(idleNextTurn.prefix).toContain('<brief_update>')
    expect(idleNextTurn.prefix).toContain(result.decision.decisionKey)
    service.commitTurnReceipts('task-idle', idleNextTurn.receipts)
    expect(service.getDetail(brief.id).staleThreads).toEqual([])
    db.close()
  })

  it('copies immutable prototypes into SQLite, enforces agent guardrails, and authenticates revocable grants', async () => {
    const db = openDatabase(':memory:')
    const store = new BriefStore(db)
    const reader = new BriefGitReader(() => 'git')
    const artifactMap = new Map<string, Artifact>([
      [
        'task-1:art-1',
        {
          id: 'art-1',
          taskId: 'task-1',
          title: 'Checkout Flow Prototype',
          format: 'html',
          revision: 3,
          entrypoint: 'index.html',
          content: '<html><body>v3</body></html>',
          files: [
            { path: 'index.html', content: '<html><body>v3</body></html>' },
            { path: 'style.css', content: 'body { color: #111; }' },
          ],
          createdAt: '2026-12-17T10:00:00.000Z',
          updatedAt: '2026-12-17T10:00:00.000Z',
        },
      ],
    ])
    const service = new BriefService(
      store,
      reader,
      {
        listTasks: () => [],
        listRepositories: () => [],
        getTask: () => undefined,
        bindTaskToBrief: () => undefined,
        enqueueUpdate: async () => true,
        spawnWorkItemThread: async () => ({ taskId: 'task-work-1' }),
      },
      {
        read: (taskId, artifactId) => {
          const found = artifactMap.get(`${taskId}:${artifactId}`)
          if (!found) throw new Error('Artifact deleted')
          return found
        },
      },
    )

    const brief = service.saveBrief({ repositoryId: 'repo-1', title: 'Checkout' })
    const proto = service.savePrototypeFromArtifact({
      briefId: brief.id,
      taskId: 'task-1',
      artifactId: 'art-1',
    })
    expect(proto.version).toBe(1)
    expect(proto.fileCount).toBe(2)

    // Delete the source artifact completely; Brief prototype bytes survive intact.
    artifactMap.clear()
    const files = store.getPrototypeFiles(proto.id)
    expect(files).toHaveLength(2)
    expect(files.find((f) => f.path === 'index.html')?.content).toContain('v3')

    // Read-only agent cannot propose decisions; write agent creates draft (never accepted).
    expect(() =>
      service.executeAgentCommand(
        {
          action: 'propose_decision',
          briefId: brief.id,
          title: 'Use optimistic locking',
          ruling: 'Check expectedRevision on every mutation.',
        },
        { repositoryId: 'repo-1', readOnly: true, actorLabel: 'agent' },
      ),
    ).toThrow(/write access/i)

    const proposed = service.executeAgentCommand(
      {
        action: 'propose_decision',
        briefId: brief.id,
        title: 'Use optimistic locking',
        ruling: 'Check expectedRevision on every mutation.',
      },
      { repositoryId: 'repo-1', readOnly: false, actorLabel: 'agent', taskId: 'task-2' },
    ) as { decision: { status: string } }
    expect(proposed.decision.status).toBe('draft')

    // Idempotent Run with agent reuses the same spawned task on retry.
    const item = store.saveWorkItem({ briefId: brief.id, title: 'Implement checkout' })
    const run1 = await service.runWorkItemWithAgent({
      briefId: brief.id,
      workItemId: item.id,
      requestId: 'req-123',
    })
    const run2 = await service.runWorkItemWithAgent({
      briefId: brief.id,
      workItemId: item.id,
      requestId: 'req-123',
    })
    expect(run1.taskId).toBe('task-work-1')
    expect(run2.taskId).toBe('task-work-1')

    // Per-Brief external grant authenticates only before revocation.
    const { grant, token } = store.createGrant(brief.id, 'Claude Desktop')
    expect(token.startsWith('dovo_brief_')).toBe(true)
    expect(store.authenticateGrant(token)?.briefId).toBe(brief.id)
    store.revokeGrant(brief.id, grant.id)
    expect(store.authenticateGrant(token)).toBeUndefined()
    db.close()
  })
})
