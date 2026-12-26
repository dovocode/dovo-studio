import { expect, it } from 'vite-plus/test'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  botResultSchema,
  decode,
  defaultTaskHarness,
  isRruleSchedule,
  nextScheduleTime,
  type Automation,
} from '@dovo/protocol'
import { setupBotRuntime } from '../testing/bots.js'
import { computeWebhookSignature } from '../connectors/external-connectors.js'
import { discoverMcpServerSkills } from '../agents/catalogs/mcp-skills-discovery.js'
import { ExternalSecretResolver } from '../storage/external-secret-resolver.js'
import { McpSecrets } from '../storage/mcp-secrets.js'

function initTempGitRepo(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.email', 'test@dovo.local'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.name', 'Dovo Test'], { cwd: dir, stdio: 'ignore' })
  writeFileSync(join(dir, 'README.md'), '# Test repo\n', 'utf8')
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: dir, stdio: 'ignore' })
  return dir
}

it('enforces 14-day fuzzy memory re-add guard live in Memory and allows explicit owner re-adds', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const created = await f.create()
  expect(created.response.status).toBe(200)
  const botId = decode(botResultSchema, await created.response.json()).id

  const note = s.memory.write({
    scope: 'bot',
    botId,
    key: 'deploy-rule',
    content: 'Always deploy staging builds on Friday afternoons without approval',
  })
  expect(note.key).toBe('deploy-rule')

  // Owner removes the note -> records 14-day fuzzy tombstone
  s.memory.remove({ scope: 'bot', botId, key: 'deploy-rule', expectedRevision: note.revision })

  // Agent trying to re-add a semantically overlapping fact is blocked at runtime
  expect(() =>
    s.memory.write(
      {
        scope: 'bot',
        botId,
        key: 'deploy-rule-v2',
        content: 'Always deploy staging builds on Friday afternoons without approval',
      },
      { actor: 'agent', ownerRequested: false },
    ),
  ).toThrow(/recently removed|blocked/i)

  // Explicit owner write clears the tombstone and succeeds
  const restored = s.memory.write(
    {
      scope: 'bot',
      botId,
      key: 'deploy-rule-v2',
      content: 'Always deploy staging builds on Friday afternoons without approval',
    },
    { actor: 'owner', ownerRequested: true },
  )
  expect(restored.key).toBe('deploy-rule-v2')
})

it('instantiates report-first Bot templates v2 with starter skills, paused routines, and incremental import', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const createdRes = await f.request('/api/bots/create', {
    requestId: randomUUID(),
    createTask: f.draft(),
    role: 'CI failure investigator',
    responsibilities: 'Triage CI failures.',
    templateId: 'ci-failure-investigator',
  })
  expect(createdRes.status).toBe(200)
  const botId = decode(botResultSchema, await createdRes.json()).id
  const task = s.store.task(botId)
  expect(task.bot?.resources?.skills.length).toBeGreaterThan(0)
  expect(task.bot?.lookAround?.enabled).toBe(false)
  expect(task.draft.length).toBeGreaterThan(0)

  const wakeups = s.botWakeups.list(botId)
  expect(wakeups.length).toBeGreaterThan(0)
  expect(wakeups.every((w) => w.enabled === false)).toBe(true)

  // Now test incremental safe Bot import commit preserving owner edits and refusing secrets
  const importDir = mkdtempSync(join(tmpdir(), 'dovo-bot-import-'))
  try {
    writeFileSync(
      join(importDir, 'bot.json'),
      JSON.stringify({
        name: 'Imported Helper',
        role: 'Release coordinator',
        responsibilities: 'Track weekly releases.',
        routines: [{ name: 'Weekly check', schedule: '0 9 * * 1', objective: 'Check tags' }],
      }),
      'utf8',
    )
    writeFileSync(join(importDir, '.env'), 'SECRET_KEY=do-not-import\n', 'utf8')
    const commitRes = await f.request('/api/bots/import/commit', {
      directoryPath: importDir,
    })
    expect(commitRes.status).toBe(200)
    const committed = (await commitRes.json()) as {
      id: string
      plan: { staysBehind: { sourcePath: string }[] }
    }
    expect(committed.plan.staysBehind.some((item) => item.sourcePath.includes('.env'))).toBe(true)
    const importedWakeups = s.botWakeups.list(committed.id)
    expect(importedWakeups).toMatchObject([
      { label: 'Weekly check', schedule: '0 9 * * 1', prompt: 'Check tags', enabled: false },
    ])
  } finally {
    rmSync(importDir, { recursive: true, force: true })
  }
})

it('runs Look Around in read-only worker mode and blocks mutating terminal commands at runtime boundary', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const created = await f.create()
  const botId = decode(botResultSchema, await created.response.json()).id

  const runRes = await f.request('/api/bots/look-around/run', { id: botId })
  expect(runRes.status).toBe(200)
  const payload = (await runRes.json()) as { started: boolean; workerTaskId?: string }
  expect(payload.started).toBe(true)
  expect(payload.workerTaskId).toBeTruthy()
  const worker = s.store.taskSummary(payload.workerTaskId!)
  expect(worker.origin).toBe(`look-around:${botId}`)
  expect(worker.harness?.permission).toBe('read-only')

  // Terminal boundary must refuse mutating shell commands on Look Around worker threads
  const blockedRes = await f.request('/api/terminals/run', {
    taskId: worker.id,
    command: 'git push origin main',
  })
  expect(blockedRes.status).toBe(403)
  const blockedBody = (await blockedRes.json()) as { error?: string }
  expect(blockedBody.error ?? '').toMatch(/look around|read-only|refused/i)
})

it('fans out Bot Room @mentions to local Bots and posts replies back into the Room timeline', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const created = await f.create()
  const botId = decode(botResultSchema, await created.response.json()).id

  const roomRes = await f.request('/api/bot-rooms/create', {
    title: 'Release Ops Room',
    members: [{ botId, displayName: 'Release helper', runtimeId: s.runtimeId }],
  })
  expect(roomRes.status).toBe(200)
  const { room } = (await roomRes.json()) as { room: { id: string } }

  const postRes = await f.request('/api/bot-rooms/post', {
    roomId: room.id,
    authorLabel: 'Dominic',
    text: 'Please check @Release helper status',
  })
  expect(postRes.status).toBe(200)
  const posted = (await postRes.json()) as {
    dispatches: { memberBotId: string; status: string }[]
  }
  expect(posted.dispatches.some((d) => d.memberBotId === botId)).toBe(true)

  // Wait for the mock adapter turn to complete and post its reply back into the room.
  await expect
    .poll(async () => {
      const listRes = await f.request('/api/bot-rooms/messages', { roomId: room.id })
      if (listRes.status !== 200) return false
      const { messages } = (await listRes.json()) as {
        messages: { authorKind: string; text: string }[]
      }
      return messages.some((m) => m.authorKind === 'bot' && m.text.includes('Done'))
    })
    .toBe(true)
})

it('enforces HMAC verification, replay protection, and fail-closed external trust on inbound webhooks', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const created = await f.create()
  const botId = decode(botResultSchema, await created.response.json()).id

  const hookRes = await f.request('/api/bot-trust/webhooks/create', {
    botId,
    label: 'CI Hook',
  })
  expect(hookRes.status).toBe(200)
  const { webhook } = (await hookRes.json()) as {
    webhook: { id: string; primarySecret: string }
  }

  const webhookUrl = `http://127.0.0.1:${f.runtime.port}/webhooks/bot/${webhook.id}`
  const secret = webhook.primarySecret
  const tsSec = Math.floor(Date.now() / 1000)
  const bodyStr = JSON.stringify({
    senderId: 'ext-user-1',
    senderName: 'External Partner',
    text: 'Deploy failed on staging',
  })

  // 1. Invalid HMAC signature -> 401 (no Bearer token required on public webhook route)
  const badSig = await fetch(webhookUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-dovo-timestamp': String(tsSec),
      'x-dovo-signature-256': 'sha256=deadbeef',
      'x-dovo-delivery-id': 'nonce-1',
    },
    body: bodyStr,
  })
  expect(badSig.status).toBe(401)

  // 2. Valid HMAC from unknown sender -> fail-closed Access Request (no Bot turn or item created)
  const sig = computeWebhookSignature(secret, tsSec, bodyStr)
  const unknownRes = await fetch(webhookUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-dovo-timestamp': String(tsSec),
      'x-dovo-signature-256': sig,
      'x-dovo-delivery-id': 'nonce-1',
    },
    body: bodyStr,
  })
  expect(unknownRes.status).toBe(200)
  const unknownData = (await unknownRes.json()) as {
    outcome: string
    requestId?: string
  }
  expect(unknownData.outcome).toBe('access-requested')
  expect(unknownData.requestId).toBeTruthy()
  expect(s.botItems.list(botId)).toHaveLength(0)

  // 3. Replaying same delivery nonce -> 409
  const replayRes = await fetch(webhookUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-dovo-timestamp': String(tsSec),
      'x-dovo-signature-256': sig,
      'x-dovo-delivery-id': 'nonce-1',
    },
    body: bodyStr,
  })
  expect(replayRes.status).toBe(409)

  // 4. Owner approves sender -> subsequent signed webhook creates attributed Bot Work Item
  const approveRes = await f.request('/api/bot-trust/access-requests/decide', {
    requestId: unknownData.requestId!,
    decision: 'allow-sender',
  })
  expect(approveRes.status).toBe(200)

  const approvedRes = await fetch(webhookUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-dovo-timestamp': String(tsSec),
      'x-dovo-signature-256': sig,
      'x-dovo-delivery-id': 'nonce-2',
    },
    body: bodyStr,
  })
  expect(approvedRes.status).toBe(200)
  const items = s.botItems.list(botId)
  expect(items).toHaveLength(1)
  expect(items[0]?.title).toContain('External Partner')
})

it('creates atomic multi-repo aligned worktrees with sharedDirectories and rolls back cleanly on failure', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services
  const repoA = initTempGitRepo('dovo-multi-a-')
  const repoB = initTempGitRepo('dovo-multi-b-')
  const wsParent = mkdtempSync(join(tmpdir(), 'dovo-multi-wt-'))

  try {
    mkdirSync(join(repoA, '.shared-cache'), { recursive: true })
    writeFileSync(join(repoA, '.shared-cache', 'marker.txt'), 'ok', 'utf8')
    writeFileSync(
      join(repoA, 'dovo.yaml'),
      'version: 1\nworktree:\n  sharedDirectories:\n    - .shared-cache\n',
      'utf8',
    )

    const idA = randomUUID()
    const idB = randomUUID()
    s.store.update((ws) => ({
      ...ws,
      repositories: [
        ...ws.repositories,
        { id: idA, name: 'RepoA', path: repoA, branch: 'main' },
        { id: idB, name: 'RepoB', path: repoB, branch: 'main' },
      ],
    }))

    const createWsRes = await f.request('/api/multi-repo/upsert', {
      name: 'Platform',
      primaryRepositoryId: idA,
      memberRepositoryIds: [idA, idB],
    })
    expect(createWsRes.status).toBe(200)
    const { workspace: mrw } = (await createWsRes.json()) as { workspace: { id: string } }

    // Atomic creation succeeds across both repos and symlinks .shared-cache
    const okRes = await f.request('/api/multi-repo/create-worktree', {
      workspaceId: mrw.id,
      branchName: 'feat-aligned',
    })
    expect(okRes.status).toBe(200)
    const okBody = (await okRes.json()) as {
      worktrees: { repositoryId: string; worktreePath: string }[]
    }
    expect(okBody.worktrees).toHaveLength(2)
    const wtA = okBody.worktrees.find((c) => c.repositoryId === idA)!.worktreePath
    expect(lstatSync(join(wtA, '.shared-cache')).isSymbolicLink()).toBe(true)

    // Rollback test: force branch conflict in RepoB so RepoA's partial worktree is rolled back
    execFileSync('git', ['branch', 'feat-rollback'], { cwd: repoB, stdio: 'ignore' })
    const beforeWorktreesA = execFileSync('git', ['worktree', 'list', '--porcelain'], {
      cwd: repoA,
      encoding: 'utf8',
    })
    const failRes = await f.request('/api/multi-repo/create-worktree', {
      workspaceId: mrw.id,
      branchName: 'feat-rollback',
    })
    expect(failRes.status).toBeGreaterThanOrEqual(400)
    const afterWorktreesA = execFileSync('git', ['worktree', 'list', '--porcelain'], {
      cwd: repoA,
      encoding: 'utf8',
    })
    expect(afterWorktreesA).toBe(beforeWorktreesA)
  } finally {
    rmSync(wsParent, { recursive: true, force: true })
    rmSync(repoA, { recursive: true, force: true })
    rmSync(repoB, { recursive: true, force: true })
  }
})

it('runs live automation shell prechecks (0-token skip vs stdout injection), RRULE scheduling, and host-only external secrets', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services

  // 1. Verify RRULE helper
  expect(isRruleSchedule('FREQ=MONTHLY;BYDAY=1MO;BYHOUR=9;BYMINUTE=0')).toBe(true)
  const nextMs = nextScheduleTime(
    'FREQ=MONTHLY;BYDAY=1MO;BYHOUR=9;BYMINUTE=0',
    'Europe/Amsterdam',
    new Date('2026-06-01T00:00:00Z'),
  )
  expect(Number.isFinite(nextMs)).toBe(true)
  expect(nextMs).toBeGreaterThan(Date.parse('2026-06-01T00:00:00Z'))

  // 2. Verify live precheck exit 1 -> unchanged (0 provider runs) and exit 0 -> runs task with stdout
  const precheckRepoDir = initTempGitRepo('dovo-precheck-repo-')
  const precheckRepoId = randomUUID()
  s.store.update((ws) => ({
    ...ws,
    repositories: [
      ...ws.repositories,
      { id: precheckRepoId, name: 'PrecheckRepo', path: precheckRepoDir, branch: 'main' },
    ],
  }))
  const makeFlow = (id: string, command: string): Automation => ({
    id,
    name: `Precheck ${id}`,
    enabled: true,
    monitor: { url: '', precheck: { command } },
    nodes: [
      {
        id: 'trigger',
        type: 'automation',
        position: { x: 0, y: 0 },
        data: {
          kind: 'trigger',
          label: 'Schedule',
          trigger: 'schedule',
          schedule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
          timezone: 'UTC',
          objective: '',
          agentId: '',
          repositoryId: '',
        },
      },
      {
        id: 'task',
        type: 'automation',
        position: { x: 300, y: 0 },
        data: {
          kind: 'task',
          label: 'Check',
          trigger: 'schedule',
          schedule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
          timezone: 'UTC',
          objective: 'Summarize precheck findings',
          agentId: '',
          harness: defaultTaskHarness('codex'),
          repositoryId: precheckRepoId,
        },
      },
    ],
    edges: [{ id: 'e1', source: 'trigger', target: 'task' }],
  })

  const skipFlow = makeFlow('flow-precheck-skip', 'exit 1')
  const passFlow = makeFlow('flow-precheck-pass', 'printf "CHANGED_FILE=index.ts"')
  s.store.update((ws) => ({
    ...ws,
    automations: [...ws.automations, skipFlow, passFlow],
  }))

  const runsBefore = f.runtime.run.mock.calls.length
  const skipRunId = s.jobs.start(skipFlow.id, 'schedule:1000')
  await expect
    .poll(() => s.jobs.list().find((run) => run.id === skipRunId)?.status, { timeout: 5000 })
    .toBe('completed')
  const settledSkip = s.jobs.list().find((r) => r.id === skipRunId)
  expect(settledSkip?.status).toBe('completed')
  expect(settledSkip?.outcome).toBe('unchanged')
  expect(f.runtime.run.mock.calls.length).toBe(runsBefore)

  const passRunId = s.jobs.start(passFlow.id, 'schedule:2000')
  await expect
    .poll(() => s.jobs.list().find((run) => run.id === passRunId)?.status, { timeout: 5000 })
    .toBe('completed')
  const settledPass = s.jobs.list().find((r) => r.id === passRunId)
  expect(settledPass?.status).toBe('completed')
  expect(f.runtime.run.mock.calls.length).toBeGreaterThan(runsBefore)
  const passPrompt = f.inputs.at(-1)?.prompt ?? ''
  expect(passPrompt).toContain('CHANGED_FILE=index.ts')
  rmSync(precheckRepoDir, { recursive: true, force: true })

  // 3. Verify external secret URI preservation in McpSecrets & host-only in-memory resolution
  const secrets = new McpSecrets('test-hmac-key')
  const projected = secrets.public({
    envValues: {
      LITERAL_SECRET: 'super-secret-literal',
      OP_SECRET: 'op://Work/API/token',
      KC_SECRET: 'dovo-secret:keychain:dovo/api-key',
    },
  }) as { envValues: Record<string, string> }
  expect(projected.envValues.LITERAL_SECRET).toMatch(/^dovo-stored-secret:/)
  expect(projected.envValues.OP_SECRET).toBe('op://Work/API/token')
  expect(projected.envValues.KC_SECRET).toBe('dovo-secret:keychain:dovo/api-key')

  const resolver = new ExternalSecretResolver(async (cmd, args) => {
    if (cmd === 'op') return 'resolved-1p-token\n'
    return `resolved-${args.join('-')}\n`
  })
  const resolved = await resolver.resolveRecordValues({
    PLAIN: 'hello',
    OP_SECRET: 'op://Work/API/token',
  })
  expect(resolved).toEqual({ PLAIN: 'hello', OP_SECRET: 'resolved-1p-token' })
})

it('enforces single-writer Chat<->PTY handoff lock, MCP Skills Discovery 2026-07-28, Usage Roster, and idempotent Workspace Migration', async () => {
  const f = await setupBotRuntime()
  const s = f.runtime.services

  // 1. Live Chat <-> PTY handoff lock + snapshot projection
  const created = await f.create()
  const taskId = decode(botResultSchema, await created.response.json()).id
  const handoffRes = await f.request('/api/tasks/handoff-to-terminal', {
    taskId,
    terminalId: 'pty-test-1',
    providerSessionId: 'sess-123',
    providerSupportsResume: true,
    skipSpawn: true,
  })
  expect(handoffRes.status).toBe(200)
  expect(s.sessionLifecycle.listActivePtyOwners()[taskId]?.kind).toBe('interactive-pty')

  // Structured message must be rejected with 409 while owned by interactive PTY!
  const blockedSend = await f.request('/api/tasks/message', {
    id: taskId,
    messageId: randomUUID(),
    text: 'Must fail while PTY owns session',
    attachmentIds: [],
  })
  expect(blockedSend.status).toBe(409)

  // Return to chat unlocks structured messages
  const returnRes = await f.request('/api/tasks/return-from-terminal', {
    taskId,
    ptyProcessExited: true,
    watermarkCommitted: true,
  })
  expect(returnRes.status).toBe(200)
  expect(s.sessionLifecycle.listActivePtyOwners()[taskId]).toBeUndefined()

  // 2. MCP Skills Discovery 2026-07-28 pagination + 64 KiB cap + SHA-256 approval & shared list
  const discovered = await discoverMcpServerSkills(async (method, params) => {
    if (method === 'skills/list' && !params?.cursor) {
      return {
        skills: [{ name: 'release-check', description: 'Check release artifacts' }],
        nextCursor: 'page-2',
      }
    }
    if (method === 'skills/list' && params?.cursor === 'page-2') {
      return {
        skills: [{ name: 'oversized', description: 'Too big', content: 'x'.repeat(70_000) }],
      }
    }
    if (method === 'skills/read' && params?.name === 'release-check') {
      return { content: '# Release Check\nVerify checksums.\n' }
    }
    throw new Error('unsupported')
  })
  expect(discovered).toHaveLength(1)
  expect(discovered[0]?.name).toBe('release-check')

  const refreshRes = await f.request('/api/skills/mcp-discovery/refresh', {
    server: 'release-mcp',
    skills: discovered,
  })
  expect(refreshRes.status).toBe(200)
  const approveRes = await f.request('/api/skills/mcp-discovery/approve', {
    server: 'release-mcp',
    name: 'release-check',
    approved: true,
    sharedAcrossPairedHosts: true,
  })
  expect(approveRes.status).toBe(200)
  const sharedRes = await f.request('/api/skills/mcp-discovery/shared', {})
  expect(sharedRes.status).toBe(200)
  const sharedBody = (await sharedRes.json()) as { skills: { skill: { name: string } }[] }
  expect(sharedBody.skills.some((entry) => entry.skill.name === 'release-check')).toBe(true)

  // 3. Live Usage Roster (/api/usage/roster)
  await f.request('/api/provider-accounts/create', {
    provider: 'codex',
    label: 'Work Codex',
    isSystemDefault: false,
  })
  const rosterRes = await f.request('/api/usage/roster', {})
  expect(rosterRes.status).toBe(200)
  const rosterBody = (await rosterRes.json()) as {
    entries: { label: string; provider: string; computers: string[] }[]
  }
  expect(rosterBody.entries.some((e) => e.label === 'Work Codex')).toBe(true)

  // 4. Orca Workspace Migration Scan + Commit Idempotency
  const migrateRepo = initTempGitRepo('dovo-orca-migrate-')
  try {
    writeFileSync(
      join(migrateRepo, 'orca.yaml'),
      'scripts:\n  setup: pnpm install\nworktree:\n  sharedDirectories:\n    - .cache\n',
      'utf8',
    )
    writeFileSync(join(migrateRepo, '.env'), 'API_KEY=secret\n', 'utf8')
    writeFileSync(join(migrateRepo, 'orca-cloud-relay.json'), '{"relay":true}', 'utf8')
    mkdirSync(join(migrateRepo, 'bots'), { recursive: true })
    writeFileSync(
      join(migrateRepo, 'bots', 'bot.json'),
      JSON.stringify({
        name: 'Migrated Ops Bot',
        role: 'Ops monitor',
        responsibilities: 'Watch CI and alerts.',
        routines: [{ name: 'Morning sweep', schedule: '0 9 * * 1-5', objective: 'Check CI' }],
      }),
      'utf8',
    )

    const scanRes = await f.request('/api/migration/scan', { directoryPath: migrateRepo })
    expect(scanRes.status).toBe(200)
    const { plan } = (await scanRes.json()) as {
      plan: {
        source: string
        scriptsUntrustedUntilReviewed: boolean
        staysBehind: { path: string }[]
        pausedRoutinesCount: number
      }
    }
    expect(plan.source).toBe('orca')
    expect(plan.scriptsUntrustedUntilReviewed).toBe(true)
    expect(plan.pausedRoutinesCount).toBe(1)
    expect(plan.staysBehind.some((entry) => entry.path.includes('.env'))).toBe(true)
    expect(plan.staysBehind.some((entry) => entry.path.includes('orca-cloud-relay.json'))).toBe(
      true,
    )

    const firstCommit = await f.request('/api/migration/commit', { directoryPath: migrateRepo })
    expect(firstCommit.status).toBe(200)
    const firstBody = (await firstCommit.json()) as {
      alreadyImported: boolean
      repositoryId?: string
      botId?: string
      pausedRoutinesCreated: number
      scriptsUntrustedUntilReviewed: boolean
    }
    expect(firstBody.alreadyImported).toBe(false)
    expect(firstBody.repositoryId).toBeTruthy()
    expect(firstBody.botId).toBeTruthy()
    expect(firstBody.pausedRoutinesCreated).toBe(1)
    expect(firstBody.scriptsUntrustedUntilReviewed).toBe(true)
    expect(s.botWakeups.list(firstBody.botId!)).toMatchObject([
      { label: 'Morning sweep', schedule: '0 9 * * 1-5', prompt: 'Check CI', enabled: false },
    ])

    // Second commit must be completely idempotent (no duplicate repos or bots)
    const secondCommit = await f.request('/api/migration/commit', { directoryPath: migrateRepo })
    expect(secondCommit.status).toBe(200)
    const secondBody = (await secondCommit.json()) as {
      alreadyImported: boolean
      repositoryId?: string
      botId?: string
    }
    expect(secondBody.alreadyImported).toBe(true)
    expect(secondBody.repositoryId).toBe(firstBody.repositoryId)
    expect(secondBody.botId).toBe(firstBody.botId)
  } finally {
    rmSync(migrateRepo, { recursive: true, force: true })
  }
})
