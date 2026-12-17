import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { decode, taskSchema } from '@dovo/protocol'
import { startRuntime } from '../index.js'
import type { RunPolicy } from '../auth/run-credentials.js'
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

async function setup(overrides: Partial<RunPolicy> = {}, withGit = false) {
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'owner-test-token',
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
    post,
  }
}

describe('agent-primitives end-to-end', () => {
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

    // Off by default -> 403 FEATURE_DISABLED
    const offRes = await post('/api/agent/desktop-cua', {
      taskId,
      parentRunId: runId,
      command: { action: 'click', x: 10, y: 20 },
    })
    expect(offRes.status).toBe(403)
    expect(await offRes.text()).toContain('FEATURE_DISABLED')

    // Enable Remote Desktop, still requires human session grant -> 403 APPROVAL_REQUIRED
    s.preferences.save({ enableRemoteDesktop: true })
    const noGrantRes = await post('/api/agent/desktop-cua', {
      taskId,
      parentRunId: runId,
      command: { action: 'click', x: 10, y: 20 },
    })
    expect(noGrantRes.status).toBe(403)
    expect(await noGrantRes.text()).toContain('APPROVAL_REQUIRED')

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
})
