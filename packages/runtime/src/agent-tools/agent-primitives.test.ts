import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { decode, taskSchema } from '@dovo/protocol'
import { startRuntime } from '../index.js'
import type { RunPolicy } from '../auth/run-credentials.js'
import { studioPeers } from '../studio/peers.js'
import { supportsWorkspaceBundlePeerTransfer } from './agent-primitives.js'
import { agentPrimitiveStore } from './operation-store.js'

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn()
})

function makeGitRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'dovo-primitives-repo-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  execFileSync('git', ['init'], { cwd: dir })
  execFileSync('git', ['config', 'user.email', 'test@dovo.local'], { cwd: dir })
  execFileSync('git', ['config', 'user.name', 'Dovo Test'], { cwd: dir })
  writeFileSync(join(dir, 'index.ts'), 'export const v = 1\n', 'utf8')
  execFileSync('git', ['add', 'index.ts'], { cwd: dir })
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir })
  return dir
}

async function setup(
  overrides: Partial<RunPolicy> = {},
  withGit = false,
  ownerToken = 'owner-test-token-1234567890',
) {
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken,
    port: 0,
  })
  const s = runtime.services
  cleanups.push(async () => {
    s.runCredentials.dispose()
    await runtime.close()
  })
  const repoDir = withGit ? makeGitRepo() : undefined
  const repoId = repoDir ? randomUUID() : ''
  const taskId = randomUUID()
  const otherTaskId = randomUUID()
  const runId = randomUUID()
  const otherRunId = randomUUID()
  s.preferences.save({
    enableStudioThreads: true,
    enableStudioAutomations: true,
    enableStudioDiagnostics: true,
  })
  const agentId = randomUUID()
  const nowIso = new Date().toISOString()
  s.store.update((workspace) => ({
    ...workspace,
    agents: [
      ...workspace.agents,
      {
        id: agentId,
        name: 'Test Codex',
        provider: 'codex',
        model: 'gpt-5',
        reasoning: 'medium',
        permission: 'ask',
        instructions: '',
        endpoint: '',
      } as (typeof workspace.agents)[number],
    ],
    repositories: repoDir
      ? [
          ...workspace.repositories,
          {
            id: repoId,
            name: 'test-repo',
            path: repoDir,
            branch: 'main',
          } as (typeof workspace.repositories)[number],
        ]
      : workspace.repositories,
    tasks: [taskId, otherTaskId].map((id, idx) =>
      decode(taskSchema, {
        id,
        title: idx === 0 ? 'Primary thread' : 'Secondary thread',
        repositoryId: repoId,
        agentId,
        status: idx === 0 ? 'running' : 'done',
        activeRunId: idx === 0 ? runId : otherRunId,
        createdAt: nowIso,
        messages: [],
        files: [],
        draft: '',
        example: false,
        ...(overrides.memoryScopes?.includes('bot')
          ? {
              bot: {
                role: 'Engineer',
                responsibilities: 'Verify changes',
                state: 'active',
                revision: randomUUID(),
                createdAt: nowIso,
                updatedAt: nowIso,
              },
            }
          : {}),
      }),
    ),
  }))

  const issueFor = (tid: string, rid: string, extra: Partial<RunPolicy> = {}) => {
    const policy: RunPolicy = {
      permissions: { provider: 'codex', permission: 'ask' },
      taskId: tid,
      runId: rid,
      readOnly: false,
      artifacts: true,
      pipelineWatching: true,
      pullRequestWatching: true,
      deviceHub: true,
      memoryScopes: ['system'],
      studioTools: {
        threads: true,
        automations: true,
        browsers: false,
        ui: false,
        diagnostics: true,
      },
      ...overrides,
      ...extra,
    }
    return s.runCredentials.issue(policy, new AbortController().signal)
  }

  const token = issueFor(taskId, runId)
  const otherToken = issueFor(otherTaskId, otherRunId)
  const post = (path: string, body: unknown, auth = token) =>
    fetch(`http://127.0.0.1:${runtime.port}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

  return {
    s,
    runtime,
    repoDir,
    repoId,
    taskId,
    otherTaskId,
    runId,
    otherRunId,
    token,
    otherToken,
    issueFor,
    post,
  }
}

describe('agent-primitives end-to-end', () => {
  it('preserves tabs, newlines and Unicode in staged commit proposals', async () => {
    const { repoDir, taskId, runId, post } = await setup({}, true)
    const name = process.platform === 'win32' ? 'café test.txt' : ' café\tfile\ncopy.txt'
    writeFileSync(join(repoDir!, name), 'example')
    execFileSync('git', ['add', '--', name], { cwd: repoDir })
    const response = await post('/api/agent/git-context', {
      taskId,
      parentRunId: runId,
      command: { action: 'prepare_commit' },
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ files: [name], unrelatedStaged: [] })
  })

  it('supports gated git prepare_commit/commit, stale HEAD rejection, and push approval gate', async () => {
    const { repoDir, taskId, runId, post } = await setup({}, true)
    writeFileSync(join(repoDir!, 'index.ts'), 'export const v = 2\n', 'utf8')

    // Stage path
    const stageRes = await post('/api/agent/git-context', {
      taskId,
      parentRunId: runId,
      command: { action: 'stage_paths', paths: ['index.ts'] },
    })
    expect(stageRes.status).toBe(200)
    const staged = (await stageRes.json()) as { stagedFiles: string[] }
    expect(staged.stagedFiles).toContain('index.ts')

    // Prepare commit -> returns proposal + operationId + expectedHead
    const prepRes = await post('/api/agent/git-context', {
      taskId,
      parentRunId: runId,
      command: { action: 'prepare_commit', message: 'feat: bump v to 2' },
    })
    expect(prepRes.status).toBe(200)
    const prep = (await prepRes.json()) as {
      proposalId: string
      operationId: string
      expectedHead: string
    }
    expect(prep.proposalId).toMatch(/^prop_/)
    expect(prep.operationId).toMatch(/^op_/)

    // Stale expectedHead is rejected with 409 STALE_REVISION
    const staleRes = await post('/api/agent/git-context', {
      taskId,
      parentRunId: runId,
      command: {
        action: 'commit',
        message: 'feat: bump v to 2',
        expectedHead: '0000000000000000000000000000000000000000',
      },
    })
    expect(staleRes.status).toBe(409)
    expect(await staleRes.text()).toContain('STALE_REVISION')

    // Commit with matching expectedHead succeeds and returns durable operationId
    const commitRes = await post('/api/agent/git-context', {
      taskId,
      parentRunId: runId,
      command: {
        action: 'commit',
        message: 'feat: bump v to 2',
        expectedHead: prep.expectedHead,
        proposalId: prep.proposalId,
      },
    })
    expect(commitRes.status).toBe(200)
    const committed = (await commitRes.json()) as { commit: string; operationId: string }
    expect(committed.commit).toHaveLength(40)

    // External push without session grant returns 403 APPROVAL_REQUIRED
    const pushRes = await post('/api/agent/git-context', {
      taskId,
      parentRunId: runId,
      command: { action: 'push', expectedHead: committed.commit },
    })
    expect(pushRes.status).toBe(403)
    expect(await pushRes.text()).toContain('APPROVAL_REQUIRED')
  })

  it('stages forge PR / comment / review proposals and inspects durable operation receipts', async () => {
    const { taskId, runId, post } = await setup({}, true)

    const prepPr = await post('/api/agent/forge-work', {
      taskId,
      parentRunId: runId,
      command: { action: 'prepare_pr', title: 'Draft PR', base: 'main', draft: true },
    })
    expect(prepPr.status).toBe(200)
    const prData = (await prepPr.json()) as { operationId: string; status: string }
    expect(prData.status).toBe('pending_approval')

    // Ungranted create_pr is blocked with APPROVAL_REQUIRED
    const deniedCreate = await post('/api/agent/forge-work', {
      taskId,
      parentRunId: runId,
      command: { action: 'create_pr', title: 'Draft PR' },
    })
    expect(deniedCreate.status).toBe(403)
    expect(await deniedCreate.text()).toContain('APPROVAL_REQUIRED')

    // Inspect operation receipt & evidence
    const opRead = await post('/api/agent/operation', {
      taskId,
      parentRunId: runId,
      command: { action: 'read', operationId: prData.operationId },
    })
    expect(opRead.status).toBe(200)
    const evRead = await post('/api/agent/operation', {
      taskId,
      parentRunId: runId,
      command: { action: 'evidence', operationId: prData.operationId },
    })
    expect(evRead.status).toBe(200)
    const evBody = (await evRead.json()) as { count: number }
    expect(evBody.count).toBeGreaterThanOrEqual(1)

    // Cancel pending operation
    const cancelOp = await post('/api/agent/operation', {
      taskId,
      parentRunId: runId,
      command: { action: 'cancel', operationId: prData.operationId },
    })
    expect(cancelOp.status).toBe(200)
  })

  it('creates workspace bundles while stripping sensitive credential files', async () => {
    const { repoDir, taskId, runId, post } = await setup({}, true)
    writeFileSync(join(repoDir!, 'index.ts'), 'export const v = 42\n', 'utf8')
    writeFileSync(join(repoDir!, '.env'), 'SECRET=topsecret\n', 'utf8')
    writeFileSync(join(repoDir!, 'private.key'), 'KEYDATA\n', 'utf8')
    writeFileSync(join(repoDir!, 'safe.txt'), 'hello\n', 'utf8')

    const createRes = await post('/api/agent/workspace-bundle', {
      taskId,
      parentRunId: runId,
      command: {
        action: 'create',
        label: 'Linux -> Mac iOS check',
        paths: ['index.ts', 'safe.txt', '.env', 'private.key'],
      },
    })
    expect(createRes.status).toBe(200)
    const created = (await createRes.json()) as {
      bundleId: string
      excludedSensitivePaths: string[]
      fileCount: number
    }
    expect(created.excludedSensitivePaths).toContain('.env')
    expect(created.excludedSensitivePaths).toContain('private.key')
    expect(created.fileCount).toBe(2)

    const matRes = await post('/api/agent/workspace-bundle', {
      taskId,
      parentRunId: runId,
      command: { action: 'materialize', bundleId: created.bundleId },
    })
    expect(matRes.status).toBe(200)
    const releaseRes = await post('/api/agent/workspace-bundle', {
      taskId,
      parentRunId: runId,
      command: { action: 'release', bundleId: created.bundleId },
    })
    expect(releaseRes.status).toBe(200)
  })

  it('evaluates multi-condition watches and repeatable UI flows', async () => {
    const { s, repoDir, taskId, otherTaskId, runId, post } = await setup({}, true)
    const store = agentPrimitiveStore(s)
    const op = store.createOperation({
      taskId,
      kind: 'build',
      title: 'Build',
      status: 'running',
    })

    const subRes = await post('/api/agent/watch', {
      taskId,
      parentRunId: runId,
      command: {
        action: 'subscribe',
        mode: 'all',
        conditions: [
          { source: 'operation', targetId: op.id, state: 'succeeded' },
          { source: 'thread', targetId: otherTaskId, state: 'done' },
        ],
      },
    })
    expect(subRes.status).toBe(200)
    const sub = (await subRes.json()) as { watch: { id: string }; matched: boolean }
    expect(sub.matched).toBe(false)

    store.updateOperation(op.id, { status: 'succeeded' })
    const readRes = await post('/api/agent/watch', {
      taskId,
      parentRunId: runId,
      command: { action: 'read', watchId: sub.watch.id },
    })
    expect(readRes.status).toBe(200)
    expect(((await readRes.json()) as { matched: boolean }).matched).toBe(true)

    // UI flow record, run, compare
    writeFileSync(join(repoDir!, 'a.png'), 'PNG-A')
    writeFileSync(join(repoDir!, 'b.png'), 'PNG-B-DIFF')
    const flowRes = await post('/api/agent/ui-flow', {
      taskId,
      parentRunId: runId,
      command: {
        action: 'record',
        name: 'Checkout draft restore',
        target: 'browser',
        assertions: [{ kind: 'element_visible', selector: '#draft' }],
      },
    })
    expect(flowRes.status).toBe(200)
    const flow = ((await flowRes.json()) as { flow: { id: string } }).flow
    const runFlow = await post('/api/agent/ui-flow', {
      taskId,
      parentRunId: runId,
      command: { action: 'run', flowId: flow.id },
    })
    expect(runFlow.status).toBe(200)
    const cmpRes = await post('/api/agent/ui-flow', {
      taskId,
      parentRunId: runId,
      command: { action: 'compare', beforePath: 'a.png', afterPath: 'b.png' },
    })
    expect(cmpRes.status).toBe(200)
    expect(((await cmpRes.json()) as { identical: boolean }).identical).toBe(false)
  })

  it('enforces Bot Room membership, versioned CAS state, claims, and Bot-to-Bot asks', async () => {
    const { s, taskId, otherTaskId, runId, otherRunId, otherToken, post } = await setup({
      memoryScopes: ['system', 'bot'],
    })
    const room = s.botRooms.create({
      title: 'Release Room',
      owningRuntimeId: s.runtimeId,
      members: [
        {
          runtimeId: s.runtimeId,
          botId: taskId,
          displayName: 'Bot A',
        },
      ],
    })

    // Member posts and writes CAS state
    const postMsg = await post('/api/agent/room', {
      taskId,
      parentRunId: runId,
      command: { action: 'post', roomId: room.id, text: 'Ready to verify.' },
    })
    expect(postMsg.status).toBe(200)

    const cas1 = await post('/api/agent/room', {
      taskId,
      parentRunId: runId,
      command: {
        action: 'compare_and_set',
        roomId: room.id,
        key: 'release',
        value: { status: 'verified' },
        expectedVersion: 0,
      },
    })
    expect(cas1.status).toBe(200)
    const casStale = await post('/api/agent/room', {
      taskId,
      parentRunId: runId,
      command: {
        action: 'compare_and_set',
        roomId: room.id,
        key: 'release',
        value: { status: 'stale' },
        expectedVersion: 0,
      },
    })
    expect(casStale.status).toBe(409)

    // Non-member Bot is denied access to room
    const foreignRead = await post(
      '/api/agent/room',
      {
        taskId: otherTaskId,
        parentRunId: otherRunId,
        command: { action: 'read', roomId: room.id },
      },
      otherToken,
    )
    expect(foreignRead.status).toBe(403)

    // Bot-to-Bot ask lifecycle
    const askRes = await post('/api/agent/bot-ask', {
      taskId,
      parentRunId: runId,
      command: { action: 'create', targetBotId: otherTaskId, question: 'Is iOS green?' },
    })
    expect(askRes.status).toBe(200)
    const ask = ((await askRes.json()) as { ask: { id: string } }).ask

    const answerRes = await post(
      '/api/agent/bot-ask',
      {
        taskId: otherTaskId,
        parentRunId: otherRunId,
        command: { action: 'respond', askId: ask.id, response: 'Yes, build 42 passed.' },
      },
      otherToken,
    )
    expect(answerRes.status).toBe(200)
    expect(((await answerRes.json()) as { ask: { status: string } }).ask.status).toBe('answered')
  })

  it('gates desktop_cua behind remoteDesktopEnabled + human session grant and redacts proposal secrets', async () => {
    const { s, taskId, runId, post } = await setup()

    // Off by default (even when session desktop capability is available, before allocation) -> 403 FEATURE_DISABLED
    const offRes = await post('/api/agent/desktop-cua', {
      taskId,
      parentRunId: runId,
      command: { action: 'click', x: 10, y: 20 },
    })
    expect(offRes.status).toBe(403)
    expect(await offRes.text()).toContain('FEATURE_DISABLED')

    // An explicitly allocated session desktop opts this thread in, but still requires a human session grant -> 403 APPROVAL_REQUIRED
    const originalSessionDesktops = Object.getOwnPropertyDescriptor(s, 'sessionDesktops')
    Object.assign(s, {
      sessionDesktops: {
        capabilities: () => ({ available: true }),
        status: () => ({ state: 'running', isolation: 'isolated' }),
      },
    })
    const allocatedNoGrantRes = await post('/api/agent/desktop-cua', {
      taskId,
      parentRunId: runId,
      command: { action: 'click', x: 10, y: 20 },
    })
    expect(allocatedNoGrantRes.status).toBe(403)
    expect(await allocatedNoGrantRes.text()).toContain('APPROVAL_REQUIRED')
    if (originalSessionDesktops)
      Object.defineProperty(s, 'sessionDesktops', originalSessionDesktops)
    else Reflect.deleteProperty(s, 'sessionDesktops')

    // Enable Remote Desktop, still requires human session grant -> 403 APPROVAL_REQUIRED
    s.preferences.save({ enableRemoteDesktop: true })
    const noGrantRes = await post('/api/agent/desktop-cua', {
      taskId,
      parentRunId: runId,
      command: { action: 'click', x: 10, y: 20 },
    })
    expect(noGrantRes.status).toBe(403)
    expect(await noGrantRes.text()).toContain('APPROVAL_REQUIRED')

    s.sessionGrants.grantForSession({ taskId, toolPattern: 'desktop_cua', actionKind: 'ordinary' })
    const original = Object.getOwnPropertyDescriptor(s, 'computerUseBroker')
    Object.assign(s, {
      sessionDesktops: undefined,
      computerUseBroker: {
        waitForReady: async ({ timeoutMs }: { timeoutMs: number }) => ({
          state: 'locked',
          recovery: 'device-signed',
          timeoutMs,
          computerUse: { readiness: { state: 'locked' } },
        }),
        acquire: async () => ({
          kind: 'locked',
          recovery: 'device-signed',
          challenge: { challengeId: 'challenge' },
        }),
      },
    })
    const locked = await post('/api/agent/desktop-cua', {
      taskId,
      parentRunId: runId,
      command: { action: 'screenshot' },
    })
    expect(locked.status).toBe(409)
    const body = await locked.text()
    expect(body).toContain('DESKTOP_LOCKED')
    expect(body).toContain('device-signed')
    expect(body).toContain('challengeId')
    for (const action of ['desktop_readiness', 'wait_for_desktop_ready']) {
      const response = await post('/api/studio/tools', {
        taskId,
        parentRunId: runId,
        part: 'diagnostics',
        command: { action },
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({
        state: 'locked',
        recovery: 'device-signed',
        timeoutMs: action === 'desktop_readiness' ? 0 : 10000,
        computerUse: { readiness: { state: 'locked' } },
      })
    }
    if (original) Object.defineProperty(s, 'computerUseBroker', original)
    else Reflect.deleteProperty(s, 'computerUseBroker')
    if (originalSessionDesktops)
      Object.defineProperty(s, 'sessionDesktops', originalSessionDesktops)
    else Reflect.deleteProperty(s, 'sessionDesktops')
    // Prepare proposal redacts secret keys
    const propRes = await post('/api/agent/prepare-proposal', {
      taskId,
      parentRunId: runId,
      command: {
        action: 'mcp_server',
        title: 'Add Sentry MCP',
        config: { url: 'http://127.0.0.1:9999', apiKey: 'sk-live-secret' },
      },
    })
    expect(propRes.status).toBe(200)
    const prop = (await propRes.json()) as { sanitizedConfig: Record<string, unknown> }
    expect(String(prop.sanitizedConfig.apiKey)).toContain('REDACTED')
  })

  it('supports studio_discover hostLoad + capabilities, studio_threads queue/fork/handoff, automations draft/explain, and device reservations', async () => {
    const { taskId, otherTaskId, runId, post } = await setup()

    // studio_discover returns hostLoad and operationCapabilities
    const discRes = await post('/api/studio/tools', {
      taskId,
      parentRunId: runId,
      part: 'discover',
      command: { include: ['computers', 'capabilities'] },
    })
    expect(discRes.status).toBe(200)
    const disc = (await discRes.json()) as {
      hostLoad?: { activeThreads: number }
      operationCapabilities?: Array<{ tool: string }>
    }
    expect(disc.hostLoad?.activeThreads).toBeGreaterThanOrEqual(1)
    expect(disc.operationCapabilities?.some((c) => c.tool === 'operation')).toBe(true)

    // studio_threads queue_add, queue_read, queue_edit (optimistic version), fork, handoff_prepare
    const qAdd = await post('/api/studio/tools', {
      taskId,
      parentRunId: runId,
      part: 'threads',
      command: { action: 'queue_add', id: otherTaskId, text: 'Run integration tests' },
    })
    expect(qAdd.status).toBe(200)
    const added = (await qAdd.json()) as { messageId: string }

    const qStale = await post('/api/studio/tools', {
      taskId,
      parentRunId: runId,
      part: 'threads',
      command: {
        action: 'queue_edit',
        id: otherTaskId,
        messageId: added.messageId,
        text: 'Updated',
        expectedVersion: 99,
      },
    })
    expect(qStale.status).toBe(409)

    const handoff = await post('/api/studio/tools', {
      taskId,
      parentRunId: runId,
      part: 'threads',
      command: { action: 'handoff_prepare', id: otherTaskId, targetRuntimeId: 'mac-studio' },
    })
    expect(handoff.status).toBe(200)

    const draftAuto = await post('/api/studio/tools', {
      taskId,
      parentRunId: runId,
      part: 'automations',
      command: { action: 'draft', prompt: 'Every morning check failing builds' },
    })
    expect(draftAuto.status).toBe(200)
    expect(((await draftAuto.json()) as { trigger: string }).trigger).toBe('schedule')

    // Device reservation lease + release
    const resv = await post('/api/devices/reserve', {
      taskId,
      deviceId: 'ios:sim-1',
      leaseMs: 60_000,
    })
    expect(resv.status).toBe(200)
    const listResv = await post('/api/devices/reservations', { taskId })
    expect(listResv.status).toBe(200)
    expect(((await listResv.json()) as { reservations: unknown[] }).reservations).toHaveLength(1)
    const rel = await post('/api/devices/release', { taskId, deviceId: 'ios:sim-1' })
    expect(rel.status).toBe(200)
  })

  it('materializes real git worktrees with patches, untracked subdirs, binary files, skippedFiles, subagent access, and cleans up on release', async () => {
    const { s, repoDir, repoId, taskId, runId, post, issueFor } = await setup({}, true)
    // Tracked edit + untracked subdirectory + binary file + rename + sensitive file
    writeFileSync(join(repoDir!, 'index.ts'), 'export const v = 99\n', 'utf8')
    mkdirSync(join(repoDir!, 'nested/sub'), { recursive: true })
    writeFileSync(join(repoDir!, 'nested/sub/new.txt'), 'nested file\n', 'utf8')
    const binData = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0xff])
    writeFileSync(join(repoDir!, 'nested/logo.bin'), binData)
    writeFileSync(join(repoDir!, 'private.key'), 'API_KEY=secret\n', 'utf8')

    // Create bundle without paths filter so git status -z -uall discovers everything, plus verify explicit missing path reporting
    const createRes = await post('/api/agent/workspace-bundle', {
      taskId,
      parentRunId: runId,
      command: {
        action: 'create',
        label: 'Full worktree check',
      },
    })
    expect(createRes.status).toBe(200)
    const created = (await createRes.json()) as {
      bundleId: string
      gitRepo: boolean
      fileCount: number
      excludedSensitivePaths: string[]
      patchBytes: number
    }
    expect(created.gitRepo).toBe(true)
    expect(created.excludedSensitivePaths).toContain('private.key')
    expect(created.fileCount).toBe(3)
    expect(created.patchBytes).toBeGreaterThan(0)

    // Materialize into an isolated git worktree with patch applied
    const matRes = await post('/api/agent/workspace-bundle', {
      taskId,
      parentRunId: runId,
      command: { action: 'materialize', bundleId: created.bundleId },
    })
    expect(matRes.status).toBe(200)
    const mat = (await matRes.json()) as {
      ok: boolean
      materializedPath: string
      mode: string
      baseCommitMatched: boolean
      patchApplied: boolean
    }
    expect(mat.ok).toBe(true)
    expect(mat.mode).toBe('worktree')
    expect(mat.baseCommitMatched).toBe(true)
    expect(mat.patchApplied).toBe(true)
    expect(readFileSync(join(mat.materializedPath, 'index.ts'), 'utf8')).toBe(
      'export const v = 99\n',
    )
    expect(readFileSync(join(mat.materializedPath, 'nested/sub/new.txt'), 'utf8')).toBe(
      'nested file\n',
    )
    expect(readFileSync(join(mat.materializedPath, 'nested/logo.bin')).equals(binData)).toBe(true)
    expect(existsSync(join(mat.materializedPath, 'private.key'))).toBe(false)

    // Re-materialize without force is idempotent and does not leak a second worktree
    const mat2Res = await post('/api/agent/workspace-bundle', {
      taskId,
      parentRunId: runId,
      command: { action: 'materialize', bundleId: created.bundleId },
    })
    expect(mat2Res.status).toBe(200)
    const mat2 = (await mat2Res.json()) as {
      materializedPath: string
      alreadyMaterialized?: boolean
    }
    expect(mat2.alreadyMaterialized).toBe(true)
    expect(mat2.materializedPath).toBe(mat.materializedPath)

    // Child subagent spawned by parent task can inspect the parent's bundle
    const childTaskId = randomUUID()
    const childRunId = randomUUID()
    const nowIso = new Date().toISOString()
    s.store.update((w) => ({
      ...w,
      tasks: [
        ...w.tasks,
        decode(taskSchema, {
          id: childTaskId,
          title: 'Child verifier',
          repositoryId: repoId,
          agentId: w.agents[0]!.id,
          status: 'running',
          activeRunId: childRunId,
          createdAt: nowIso,
          messages: [],
          files: [],
          draft: '',
          example: false,
          delegation: { parentTaskId: taskId, parentRunId: runId, key: 'verify' },
        }),
      ],
    }))
    const childToken = issueFor(childTaskId, childRunId)
    const childInspect = await post(
      '/api/agent/workspace-bundle',
      {
        taskId: childTaskId,
        parentRunId: childRunId,
        command: { action: 'inspect', bundleId: created.bundleId },
      },
      childToken,
    )
    expect(childInspect.status).toBe(200)
    const inspected = (await childInspect.json()) as {
      bundle: { id: string; patchPreview?: string }
    }
    expect(inspected.bundle.id).toBe(created.bundleId)
    expect(inspected.bundle.patchPreview).toContain('export const v = 99')

    // Release removes both directory and git worktree registration
    const relRes = await post('/api/agent/workspace-bundle', {
      taskId,
      parentRunId: runId,
      command: { action: 'release', bundleId: created.bundleId },
    })
    expect(relRes.status).toBe(200)
    expect(existsSync(mat.materializedPath)).toBe(false)
    const wtList = execFileSync('git', ['worktree', 'list', '--porcelain'], {
      cwd: repoDir!,
      encoding: 'utf8',
    })
    expect(wtList).not.toContain(mat.materializedPath)

    // Explicit missing path is reported in skippedFiles instead of silently dropped
    const missingRes = await post('/api/agent/workspace-bundle', {
      taskId,
      parentRunId: runId,
      command: { action: 'create', paths: ['does-not-exist.ts'] },
    })
    expect(missingRes.status).toBe(200)
    const missingBody = (await missingRes.json()) as {
      skippedFiles: Array<{ path: string; reason: string }>
    }
    expect(missingBody.skippedFiles).toContainEqual({
      path: 'does-not-exist.ts',
      reason: 'not_found',
    })
  })

  it('transfers workspace bundles over HTTP to a paired peer runtime and rejects unknown peers', async () => {
    const source = await setup({}, true)
    const target = await setup({}, true)
    writeFileSync(join(source.repoDir!, 'index.ts'), 'export const v = 777\n', 'utf8')
    writeFileSync(join(source.repoDir!, 'new-feature.ts'), 'export const ok = true\n', 'utf8')

    const createRes = await source.post('/api/agent/workspace-bundle', {
      taskId: source.taskId,
      parentRunId: source.runId,
      command: { action: 'create', label: 'Cross-machine transfer' },
    })
    expect(createRes.status).toBe(200)
    const { bundleId } = (await createRes.json()) as { bundleId: string }

    // Unknown peer must return 404 instead of faking transferred status
    const missingPeerRes = await source.post('/api/agent/workspace-bundle', {
      taskId: source.taskId,
      parentRunId: source.runId,
      command: { action: 'transfer', bundleId, targetRuntimeId: 'nonexistent-mac' },
    })
    expect(missingPeerRes.status).toBe(404)

    // Register target runtime as a paired peer on source runtime
    studioPeers(source.s).register(
      'owner',
      {
        sessionId: randomUUID(),
        peers: [
          {
            id: target.s.runtimeId,
            name: 'Mac Studio Peer',
            connection: {
              address: `http://127.0.0.1:${target.runtime.port}`,
              token: 'owner-test-token-1234567890',
              runtimeId: target.s.runtimeId,
            },
          },
        ],
      },
      () => {},
    )

    const transferRes = await source.post('/api/agent/workspace-bundle', {
      taskId: source.taskId,
      parentRunId: source.runId,
      command: {
        action: 'transfer',
        bundleId,
        targetRuntimeId: target.s.runtimeId,
        targetRepositoryId: target.repoId,
      },
    })
    expect(transferRes.status).toBe(200)
    const transferBody = (await transferRes.json()) as {
      ok: boolean
      targetRuntimeId: string
      receivedAt: string
    }
    expect(transferBody.ok).toBe(true)
    expect(transferBody.targetRuntimeId).toBe(target.s.runtimeId)
    expect(transferBody.receivedAt).toBeTruthy()

    // Target runtime received the bundle and can inspect and materialize it
    const targetInspect = await target.post('/api/agent/workspace-bundle', {
      taskId: target.taskId,
      parentRunId: target.runId,
      command: { action: 'inspect', bundleId },
    })
    expect(targetInspect.status).toBe(200)
    const targetMat = await target.post('/api/agent/workspace-bundle', {
      taskId: target.taskId,
      parentRunId: target.runId,
      command: { action: 'materialize', bundleId },
    })
    expect(targetMat.status).toBe(200)
    const targetMatBody = (await targetMat.json()) as { materializedPath: string; ok: boolean }
    expect(targetMatBody.ok).toBe(true)
    expect(readFileSync(join(targetMatBody.materializedPath, 'new-feature.ts'), 'utf8')).toBe(
      'export const ok = true\n',
    )
    await target.post('/api/agent/workspace-bundle', {
      taskId: target.taskId,
      parentRunId: target.runId,
      command: { action: 'release', bundleId },
    })

    // Capability fallback for older runtimes omitting workspaceBundlePeerTransferSupported
    expect(supportsWorkspaceBundlePeerTransfer({})).toBe(false)
    expect(
      supportsWorkspaceBundlePeerTransfer({ workspaceBundlePeerTransferSupported: true }),
    ).toBe(true)
  })

  it('honestly evaluates ui_flow assertions, watch mcp_event/pipeline targets, and recursively redacts proposal secrets', async () => {
    const { s, taskId, runId, post } = await setup({}, true)

    // 1. ui_flow with unsupported target never fabricates passed: true
    const uiRec = await post('/api/agent/ui-flow', {
      taskId,
      parentRunId: runId,
      command: {
        action: 'record',
        name: 'Studio UI check',
        target: 'studio_ui',
        assertions: [{ kind: 'element_visible', selector: '#header' }],
      },
    })
    expect(uiRec.status).toBe(200)
    const flowId = ((await uiRec.json()) as { flow: { id: string } }).flow.id
    const uiRun = await post('/api/agent/ui-flow', {
      taskId,
      parentRunId: runId,
      command: { action: 'run', flowId },
    })
    expect(uiRun.status).toBe(200)
    const uiRunBody = (await uiRun.json()) as { ok: boolean; passed: number; failed: number }
    expect(uiRunBody.ok).toBe(false)
    expect(uiRunBody.passed).toBe(0)
    expect(uiRunBody.failed).toBe(1)

    // 2. watch evaluates real mcp_event_subscriptions table instead of permanent 'pending'
    const subId = 'a'.repeat(64)
    s.db
      .prepare('INSERT INTO mcp_event_subscriptions (task_id, id, value) VALUES (?, ?, ?)')
      .run(taskId, subId, JSON.stringify({ id: subId, inbox: [{ offset: 1, event: {} }] }))
    const watchRes = await post('/api/agent/watch', {
      taskId,
      parentRunId: runId,
      command: {
        action: 'subscribe',
        mode: 'all',
        conditions: [{ source: 'mcp_event', targetId: subId }],
      },
    })
    expect(watchRes.status).toBe(200)
    const watchBody = (await watchRes.json()) as {
      matched: boolean
      snapshot: Array<{ currentState: string }>
    }
    expect(watchBody.matched).toBe(true)
    expect(watchBody.snapshot[0]!.currentState).toBe('event_available')

    // 3. prepare_proposal recursively redacts nested secret keys
    const propRes = await post('/api/agent/prepare-proposal', {
      taskId,
      parentRunId: runId,
      command: {
        action: 'mcp_server',
        title: 'Nested secret check',
        config: {
          url: 'http://127.0.0.1:9000',
          headers: { Authorization: 'Bearer super-secret', 'X-Safe': 'ok' },
          nested: { apiKey: 'sk-nested-123' },
        },
      },
    })
    expect(propRes.status).toBe(200)
    const prop = (await propRes.json()) as {
      sanitizedConfig: { headers: Record<string, string>; nested: Record<string, string> }
    }
    expect(prop.sanitizedConfig.headers.Authorization).toContain('REDACTED')
    expect(prop.sanitizedConfig.headers['X-Safe']).toBe('ok')
    expect(prop.sanitizedConfig.nested.apiKey).toContain('REDACTED')
  })

  it('fixes studio_threads switch/revert_harness, start_after barrier, scheduled queue pause, history-preserving fork, context_control distill_thread, and read-only route guards', async () => {
    const { s, taskId, otherTaskId, runId, post, issueFor } = await setup({}, true)
    const secondAgentId = randomUUID()
    s.store.update((w) => ({
      ...w,
      agents: [
        ...w.agents,
        {
          id: secondAgentId,
          name: 'Test Claude',
          provider: 'claude',
          model: 'sonnet',
          reasoning: 'medium',
          permission: 'ask',
          instructions: '',
          endpoint: '',
        } as (typeof w.agents)[number],
      ],
    }))
    const msg1Id = randomUUID()
    const msg2Id = randomUUID()
    s.store.updateTaskHistory(otherTaskId, (t) => ({
      ...t,
      messages: [
        { id: msg1Id, role: 'user', text: 'First question', createdAt: '2026-12-18T09:00:00Z' },
        { id: msg2Id, role: 'assistant', text: 'First answer', createdAt: '2026-12-18T09:00:05Z' },
      ],
    }))

    // 1. studio_threads switch_harness -> revert_harness without explicit switchId
    const swRes = await post('/api/studio/tools', {
      taskId,
      parentRunId: runId,
      part: 'threads',
      command: { action: 'switch_harness', id: otherTaskId, agentId: secondAgentId },
    })
    expect(swRes.status).toBe(200)
    expect(s.store.taskSummary(otherTaskId).agentId).toBe(secondAgentId)

    const revRes = await post('/api/studio/tools', {
      taskId,
      parentRunId: runId,
      part: 'threads',
      command: { action: 'revert_harness', id: otherTaskId },
    })
    expect(revRes.status).toBe(200)
    expect(s.store.taskSummary(otherTaskId).agentId).not.toBe(secondAgentId)

    // 2. studio_threads start_after creates a real ThreadWaitBarrier instead of pushing a prefix to queue
    const waitRes = await post('/api/studio/tools', {
      taskId,
      parentRunId: runId,
      part: 'threads',
      command: {
        action: 'start_after',
        id: otherTaskId,
        afterTaskId: taskId,
        text: 'Run after parent',
      },
    })
    expect(waitRes.status).toBe(200)
    const waitBody = (await waitRes.json()) as { barrierId: string }
    expect(waitBody.barrierId).toBeTruthy()
    expect(s.threadBarriers.get(waitBody.barrierId)).toBeDefined()

    // 3. studio_threads schedule holds queued entry paused (not immediate) and rejects invalid runAt
    const badSched = await post('/api/studio/tools', {
      taskId,
      parentRunId: runId,
      part: 'threads',
      command: { action: 'schedule', id: otherTaskId, text: 'Later', runAt: 'not-a-date' },
    })
    expect(badSched.status).toBe(400)

    const schedRes = await post('/api/studio/tools', {
      taskId,
      parentRunId: runId,
      part: 'threads',
      command: { action: 'schedule', id: otherTaskId, text: 'After reset', afterQuotaReset: true },
    })
    expect(schedRes.status).toBe(200)
    const schedBody = (await schedRes.json()) as { messageId: string; paused: boolean }
    expect(schedBody.paused).toBe(true)
    const queuedItem = s.store.task(otherTaskId).queue?.find((q) => q.id === schedBody.messageId)
    expect(queuedItem?.paused).toBe(true)
    expect(queuedItem?.text).toBe('After reset')

    // 4. studio_threads fork copies conversation history (both full-thread and messageId fork)
    const forkRes = await post('/api/studio/tools', {
      taskId,
      parentRunId: runId,
      part: 'threads',
      command: { action: 'fork', id: otherTaskId, messageId: msg2Id },
    })
    expect(forkRes.status).toBe(200)
    const forked = (await forkRes.json()) as { id: string }
    expect(s.store.task(forked.id).messages.map((m) => m.text)).toEqual([
      'First question',
      'First answer',
    ])

    // 5. context_control distill_thread forwards distillTarget cleanly (no strictStruct 400)
    const distillRes = await post('/api/agent/context-control', {
      taskId,
      parentRunId: runId,
      command: { action: 'distill_thread', target: 'skill' },
    })
    expect(distillRes.status).toBe(200)
    expect(((await distillRes.json()) as { target: string }).target).toBe('skill')

    // 6. Server-side readOnly enforcement on thread-wait-barrier, thread-grouping, and context-control eval
    const roToken = issueFor(taskId, runId, { readOnly: true })
    const roBarrier = await post(
      '/api/agent/thread-wait-barrier',
      {
        taskId,
        parentRunId: runId,
        command: {
          action: 'create',
          targets: [{ taskId: otherTaskId, desiredStates: ['done'] }],
          prompt: 'Go',
        },
      },
      roToken,
    )
    expect(roBarrier.status).toBe(403)

    const roGroup = await post(
      '/api/agent/thread-grouping',
      {
        taskId,
        parentRunId: runId,
        command: { action: 'create_group', name: 'Blocked group' },
      },
      roToken,
    )
    expect(roGroup.status).toBe(403)

    const roEval = await post(
      '/api/agent/context-control',
      {
        taskId,
        parentRunId: runId,
        command: { action: 'distill_thread', target: 'eval' },
      },
      roToken,
    )
    expect(roEval.status).toBe(403)
  })
})
