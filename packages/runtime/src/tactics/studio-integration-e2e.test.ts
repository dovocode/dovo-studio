import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { createServer, get } from 'node:http'
import { once } from 'node:events'
import { join } from 'node:path'
import {
  PROOFS_GIT_NOTES_REF,
  applySnapshotDelta,
  decode,
  snapshotSchema,
  syncFrameSchema,
  syncTicketSchema,
  taskReviewReportSchema,
  type EgressProxyToolInput,
  type ProofLedgerToolInput,
  type RuntimeSnapshot,
  type Task,
} from '@dovo/protocol'
import { chromium } from 'playwright'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { WebSocket } from 'ws'
import { runVerifyRunTool } from '../agent-tools/code-intel-tools.js'
import type { AgentAdapter } from '../agents/execution/types.js'
import { startRuntime } from '../index.js'
import { EgressProxy } from '../policy/egress-proxy.js'
import { localGit } from '../scm/proof-ledger.js'
import { fixture } from '../testing/fixture.js'
import { runtimeIntegration, waitForRuntime } from '../testing/integration.js'

vi.setConfig(runtimeIntegration)
const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const close of cleanups.splice(0).reverse()) await close()
})

async function setup() {
  const files = await fixture()
  cleanups.push(files.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: randomUUID(),
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  const token = randomUUID()
  s.devices.add('Studio phone', token)
  const task: Task = {
    id: 'studio-task',
    agentId: 'agent',
    title: 'Review checkout',
    repositoryId: 'repo',
    execution: 'main',
    status: 'draft',
    messages: [{ id: 'question', role: 'user', text: 'Review this checkout' }],
    files: [],
    example: false,
    draft: '',
    createdAt: new Date().toISOString(),
  }
  s.store.update(() => ({ ...files.workspace, tasks: [task] }))
  const base = 'http://127.0.0.1:' + runtime.port
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' }
  const api = async (path: string, body?: object, status = 200) => {
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body: JSON.stringify(body),
    })
    const data = await response.json()
    expect(response.status, JSON.stringify(data).slice(0, 300)).toBe(status)
    return data
  }
  const snapshot = async () => decode(snapshotSchema, await api('/api/snapshot?scope=overview'))
  return { s, task, base, headers, api, snapshot, directory: files.directory }
}

async function addProjectCheck(directory: string) {
  const git = (...args: string[]) => localGit(directory, ...args)
  const parent = await git('rev-parse', 'HEAD')
  const parentTree = await git('rev-parse', 'HEAD^{tree}')
  await writeFile(join(directory, 'package.json'), JSON.stringify({ scripts: { test: 'exit 0' } }))
  await git('add', 'package.json')
  const treeOid = await git('write-tree')
  const commitSha = await git('commit-tree', treeOid, '-p', parent, '-m', 'Project check')
  await git('update-ref', 'HEAD', commitSha, parent)
  return { commitSha, treeOid, parent, parentTree }
}

it.each(['main', 'worktree'] as const)(
  'binds signed proofs to the linked %s',
  async (execution) => {
    const { s, task, api, snapshot, directory } = await setup()
    const linked = await fixture()
    cleanups.push(linked.cleanup)
    const checkoutId = 'docs'
    const cwd = execution === 'main' ? linked.directory : join(linked.directory, 'worktree')
    if (execution === 'worktree')
      await localGit(linked.directory, 'worktree', 'add', '--detach', cwd, 'HEAD')
    s.store.update((w) => ({
      ...w,
      repositories: [
        ...w.repositories,
        { id: 'linked', name: 'Docs', path: linked.directory, branch: 'main' },
      ],
      tasks: [
        {
          ...task,
          linkedCheckouts: [{ id: checkoutId, repositoryId: 'linked', execution, access: 'edit' }],
          linkedCheckoutSetup: execution === 'worktree' ? [{ id: checkoutId, directory: cwd }] : [],
        },
      ],
    }))
    const { commitSha, treeOid, parent, parentTree } = await addProjectCheck(cwd)
    const proof = (command: ProofLedgerToolInput, status = 200) =>
      api('/api/proof-ledger', { taskId: task.id, command }, status)
    const target = { checkoutId, commitSha, expectedTreeOid: treeOid }
    expect((await snapshot()).proofIdentityResolutionSupported).toBe(true)
    expect(await proof({ action: 'resolve' })).toMatchObject({
      commitSha: await localGit(directory, 'rev-parse', 'HEAD'),
      treeOid: parentTree,
      matchesExpectedTree: true,
      signed: false,
      valid: false,
    })
    await proof({ action: 'resolve', checkoutId: 'missing' }, 404)
    expect(
      await proof({ action: 'resolve', checkoutId, expectedTreeOid: parentTree }),
    ).toMatchObject({
      commitSha: parent,
      treeOid: parentTree,
      matchesExpectedTree: true,
    })
    expect(
      await proof({ action: 'resolve', checkoutId, expectedTreeOid: '0'.repeat(40) }),
    ).toMatchObject({ commitSha, matchesExpectedTree: false })
    expect(await runVerifyRunTool(s, task.id, { kind: 'test', checkoutId })).toMatchObject({
      ok: true,
      revision: treeOid,
    })
    expect(s.store.taskSummary(task.id).proofSummary).toBeUndefined()
    const primary = await addProjectCheck(directory)
    expect(primary.treeOid).toBe(treeOid)
    await proof({ action: 'sign', commitSha: primary.commitSha, expectedTreeOid: treeOid }, 409)
    const mismatch = { ...target, expectedTreeOid: parentTree }
    expect(await proof({ action: 'sign', ...mismatch }, 409)).toMatchObject({
      error: 'Commit tree does not match the expected turn revision.',
    })
    expect(await proof({ action: 'list', checkoutId })).toEqual({ commits: [] })
    expect(await proof({ action: 'sign', ...target })).toMatchObject({
      entry: { payload: { commitSha, treeOid } },
    })
    expect(await proof({ action: 'verify', ...target })).toMatchObject({ valid: true })
    expect(await proof({ action: 'verify', ...mismatch })).toEqual({
      valid: false,
      reason: 'Proof commit tree does not match the expected revision.',
    })
    expect(await proof({ action: 'resolve', ...mismatch })).toMatchObject({
      commitSha,
      matchesExpectedTree: false,
    })
    expect(await proof({ action: 'list' })).toEqual({ commits: [] })
    expect(await proof({ action: 'inspect', checkoutId, commitSha })).toMatchObject({
      identity: { commitSha, treeOid },
    })
    // The signed commit is now outside HEAD's history.
    await localGit(cwd, 'update-ref', 'HEAD', parent, commitSha)
    expect(await proof({ action: 'resolve', checkoutId, expectedTreeOid: treeOid })).toMatchObject({
      commitSha,
      treeOid,
      matchesExpectedTree: true,
      signed: true,
      valid: true,
      checks: 1,
      failed: 0,
    })
    s.store.updateTask(task.id, (t) => ({
      ...t,
      linkedCheckouts: t.linkedCheckouts?.map((link) => ({ ...link, access: 'read-only' })),
    }))
    expect(await proof({ action: 'resolve', ...target })).toMatchObject({
      signed: true,
      valid: true,
    })
    await proof({ action: 'sign', ...target }, 403)
  },
)

it('summarizes matching failures, enabled rules and the current checkout proof on review reads', async () => {
  const { s, api, task, directory } = await setup()
  s.preferences.save({ enableCodeReviews: true })
  const summary = async () =>
    decode(taskReviewReportSchema, await api('/api/review/task/read', { taskId: task.id })).summary
  const { commitSha, treeOid } = await addProjectCheck(directory)
  s.store.updateTask(task.id, (t) => ({
    ...t,
    files: [{ path: 'hello.txt', before: 'old', after: 'original\n', viewed: false }],
  }))
  const rules = s.counterfactualSovereignty
  const rule = (repositoryId?: string) =>
    rules.addBelief({
      scope: repositoryId ? 'repository' : 'global',
      repositoryId,
      label: 'Ask before deploy',
      matcherKind: 'command_prefix',
      pattern: 'deploy',
      effect: 'ask',
      reason: 'Needs approval',
    })
  rule()
  rule(task.repositoryId)
  rule('other')
  rules.toggleBelief(rule().id, false)
  for (const [repo, path] of [
    ['repo', 'hello.txt'],
    ['repo', 'other.txt'],
    ['other', 'hello.txt'],
  ]) {
    const check = s.revisionChecks.record(task.id, {
      revision: 'previous',
      command: 'test',
      status: 'failed',
      verifiedAt: task.createdAt,
    })
    s.revisionChecks.rememberFailures(repo, check.id, [path])
  }
  expect(await summary()).toEqual({
    recordedFailuresCount: 1,
    activeRulesCount: 2,
    proofStatus: 'not_run',
  })
  await runVerifyRunTool(s, task.id, {
    kind: 'custom',
    command: [
      'echo "hello.txt(3,4): error TS2345: bad input"',
      'echo "other.txt(1,2): error TS2345: unrelated"',
      'exit 1',
    ].join('; '),
  })
  const { findings } = await api('/api/frontier-ops', {
    taskId: task.id,
    command: { action: 'red_team_review' },
  })
  expect(findings).toMatchObject([{ filePath: 'hello.txt', line: 3 }])
  expect(await summary()).toMatchObject({ recordedFailuresCount: 2 })
  expect(await runVerifyRunTool(s, task.id, { kind: 'test' })).toMatchObject({ revision: treeOid })
  await api('/api/proof-ledger', {
    taskId: task.id,
    command: { action: 'sign', commitSha, expectedTreeOid: treeOid },
  })
  expect(await summary()).toMatchObject({
    recordedFailuresCount: 1,
    proofStatus: 'verified',
    proofCommitSha: commitSha,
  })
  await writeFile(join(directory, 'hello.txt'), 'edited\n')
  expect(await summary()).toMatchObject({ proofStatus: 'stale', proofCommitSha: commitSha })
  await writeFile(join(directory, 'hello.txt'), 'original\n')
  expect(await summary()).toMatchObject({ proofStatus: 'verified' })
  // A valid signature over failed checks still reports failed, not verified.
  await localGit(directory, 'notes', '--ref=' + PROOFS_GIT_NOTES_REF, 'remove', commitSha)
  const failedCheck = s.revisionChecks.record(task.id, {
    revision: treeOid,
    command: 'lint',
    status: 'failed',
    exitCode: 1,
    verifiedAt: new Date().toISOString(),
  })
  s.revisionChecks.recordOutput(failedCheck.id, '0'.repeat(64))
  await api('/api/proof-ledger', {
    taskId: task.id,
    command: { action: 'sign', commitSha, expectedTreeOid: treeOid },
  })
  expect(await summary()).toMatchObject({ proofStatus: 'failed', proofCommitSha: commitSha })
  await localGit(directory, 'notes', '--ref=' + PROOFS_GIT_NOTES_REF, 'add', '-f', '-m', '{}')
  expect(await summary()).toMatchObject({ proofStatus: 'failed', proofCommitSha: commitSha })
  await localGit(directory, 'symbolic-ref', 'HEAD', 'refs/heads/unborn')
  expect(await summary()).toMatchObject({ proofStatus: 'not_run', activeRulesCount: 2 })
})

it('keeps live protocol capture in the requested browser even when it has no matching traffic', async () => {
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'application/json')
    res.end('{"ok":true}')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing fixture address')
  const host = '127.0.0.1:' + address.port
  const { s, task, api } = await setup()
  const { browsers } = s
  const launch = chromium.launch.bind(chromium)
  vi.spyOn(chromium, 'launch').mockImplementation((options) =>
    launch({ ...options, chromiumSandbox: false }),
  )
  Object.defineProperty(browsers, 'executable', {
    value: async () => ({ chromium, executablePath: chromium.executablePath() }),
  })
  const capture = (taskId?: string) =>
    api('/api/protocol-compiler', { taskId, command: { action: 'capture_from_browser', host } })
  const other = 'http://' + host + '/other'
  await browsers.open(JSON.stringify(['other', task.id]), 'other', 'default', other)
  await waitForRuntime(async () =>
    expect(await browsers.recordedNetworkForHost(host, 'other')).toContainEqual(
      expect.objectContaining({ url: other }),
    ),
  )
  expect((await capture()).capturedCount).toBeGreaterThan(0)
  expect((await capture(task.id)).capturedCount).toBe(0)
  await browsers.open(JSON.stringify([task.id, 'empty']), task.id)
  expect((await capture(task.id)).capturedCount).toBe(0)
  await browsers.open(
    JSON.stringify([task.id, 'second']),
    task.id,
    'default',
    'http://' + host + '/own',
  )
  await waitForRuntime(async () =>
    expect(await browsers.recordedNetworkForHost(host, task.id)).toContainEqual(
      expect.objectContaining({ url: 'http://' + host + '/own' }),
    ),
  )
  const captured = await browsers.recordedNetworkForHost(host, task.id)
  expect(captured.map((entry) => entry.url)).not.toContain(other)
  expect((await capture(task.id)).capturedCount).toBeGreaterThan(0)
})

it('keeps audit_log scoped when a bot and repository share an ID', async () => {
  const { api, task } = await setup()
  const scopeId = task.repositoryId
  for (const scopeKind of ['bot', 'repository']) {
    await api('/api/egress-proxy', {
      command: { action: 'evaluate', scopeId, scopeKind, host: scopeKind + '.test' },
    })
  }
  for (const scopeKind of ['bot', 'repository', undefined]) {
    const { entries } = await api('/api/egress-proxy', {
      command: { action: 'audit_log', scopeId, scopeKind },
    })
    expect(entries).toMatchObject([{ host: (scopeKind ?? 'repository') + '.test' }])
  }
})

it('publishes pinned app links, live lease and decision counts on device and mobile writes', async () => {
  const { s, api, snapshot, base, task } = await setup()
  expect(await snapshot()).toMatchObject({
    knowledgeBrainGlobalSearchSupported: true,
    pinnedSovereignApps: [],
    pendingDecisionCount: 0,
    activeCapabilityLeaseCount: 0,
  })
  const { ticket } = decode(
    syncTicketSchema,
    await api('/api/sync/ticket?format=5&history=paged&task=' + task.id, {}),
  )
  const socket = new WebSocket(base.replace('http:', 'ws:') + '/ws/sync?ticket=' + ticket)
  cleanups.push(async () => socket.terminate())
  let live: RuntimeSnapshot | undefined
  socket.on('message', (raw) => {
    const frame = decode(syncFrameSchema, JSON.parse(raw.toString()))
    if (frame.type === 'snapshot') live = frame.snapshot
    if (frame.type === 'delta' && live) live = applySnapshotDelta(live, frame.delta)
  })
  await once(socket, 'open')
  socket.send(JSON.stringify({ type: 'resume' }))
  await waitForRuntime(() => expect(live?.pinnedSovereignApps).toEqual([]))
  const mutate = async (path: string, body: object) => {
    const before = s.store.version()
    const result = await api(path, body)
    expect(s.store.version()).toBeGreaterThan(before)
    return result
  }
  const app = (command: object) => mutate('/api/sovereign-app', { repositoryId: 'repo', command })
  const { app: created } = await app({
    action: 'create',
    name: 'Memo',
    slug: 'memo',
    uiSource: '<p>Private bundle</p>',
  })
  const appId = created.id
  expect((await snapshot()).pinnedSovereignApps).toEqual([])
  await mutate('/api/sovereign-apps/pin', { id: appId, pinnedMobile: true })
  await waitForRuntime(() => expect(live?.pinnedSovereignApps?.[0]?.id).toBe(appId))
  expect((await snapshot()).pinnedSovereignApps).toEqual([
    {
      id: appId,
      slug: 'memo',
      name: 'Memo',
      activeVersion: 1,
      status: 'running',
      pinnedDesktop: false,
      pinnedMobile: true,
    },
  ])
  await app({ action: 'upgrade', appId, uiSource: '<p>Second</p>' })
  expect((await snapshot()).pinnedSovereignApps?.[0]?.activeVersion).toBe(2)
  await mutate('/api/sovereign-apps/rollback', { id: appId, targetVersion: 1 })
  await app({ action: 'set_pin', appId, pinnedDesktop: true, pinnedMobile: false })
  expect((await snapshot()).pinnedSovereignApps?.[0]).toMatchObject({
    activeVersion: 1,
    status: 'rolled_back',
    pinnedDesktop: true,
    pinnedMobile: false,
  })
  await app({ action: 'delete', appId })
  await waitForRuntime(() => expect(live?.pinnedSovereignApps).toEqual([]))
  expect((await snapshot()).pinnedSovereignApps).toEqual([])

  const grant = () =>
    mutate('/api/capability-lease', {
      repositoryId: 'repo',
      command: { action: 'propose', label: 'Run tests', durationMinutes: 5 },
    })
  const { lease } = await grant()
  await waitForRuntime(() => expect(live?.activeCapabilityLeaseCount).toBe(1))
  expect((await snapshot()).activeCapabilityLeaseCount).toBe(1)
  await mutate('/api/capability-leases/revoke', { id: lease.id })
  await waitForRuntime(() => expect(live?.activeCapabilityLeaseCount).toBe(0))
  expect((await snapshot()).activeCapabilityLeaseCount).toBe(0)
  const second = await grant()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(second.lease.expiresAt))
  expect((await snapshot()).activeCapabilityLeaseCount).toBe(0)
  clock.mockRestore()

  s.decisionDeck.record('studio-task', 'same error')
  s.decisionDeck.record('studio-task', 'same error')
  const before = s.store.version()
  expect(s.decisionDeck.record('studio-task', 'same error')).toBe(true)
  expect(s.store.version()).toBeGreaterThan(before)
  await waitForRuntime(() => expect(live?.pendingDecisionCount).toBe(1))
  expect((await snapshot()).pendingDecisionCount).toBe(1)
  const [pause] = s.decisionDeck.list(s)
  await mutate('/api/decision-deck/resolve', {
    itemId: pause.id,
    decision: 'approve',
    requestId: randomUUID(),
    resolvedAt: new Date().toISOString(),
  })
  expect((await snapshot()).pendingDecisionCount).toBe(0)
  await waitForRuntime(() => expect(live?.pendingDecisionCount).toBe(0))
})

it('searches eligible namespaces, scopes strict vaults explicitly and indexes clean turns once', async () => {
  const { s, api, task, base, headers, directory } = await setup()
  const path = '/api/knowledge-brain/search?q=oranges'
  expect((await fetch(base + path)).status).toBe(401)
  const agent = await fetch(base + path, { headers: { ...headers, 'x-dovo-agent-access': '1' } })
  expect(agent.status).toBe(403)
  await api('/api/knowledge-brain/search?q=%20', undefined, 400)
  s.store.update((w) => ({
    ...w,
    repositories: [
      ...w.repositories,
      ...['shared', 'private', 'archived', 'scratch'].map((id) => ({
        id,
        name: id,
        path: join(directory, id),
        branch: 'main',
        archived: id === 'archived',
        ...(id === 'scratch' ? { kind: 'scratch' as const } : {}),
      })),
    ],
  }))
  s.clientVaults.create('Private', ['private'])
  s.clientVaults.create('Shared', ['shared'], false)
  for (const repositoryId of ['shared', 'private', 'archived', 'scratch']) {
    s.knowledgeBrain.index(s.clientVaults.scope(repositoryId), {
      kind: 'document',
      title: repositoryId,
      content: 'oranges',
    })
  }
  const complete = async (id: string, text: string, repositoryId = 'repo', file?: string) => {
    const assistantId = 'reply-' + id
    s.store.updateTaskHistory(task.id, (t) => ({
      ...t,
      repositoryId,
      status: 'review',
      files: file ? [{ path: file, before: '', after: 'unindexed body', viewed: false }] : [],
      messages: [...t.messages, { id: assistantId, turnId: id, role: 'assistant', text }],
      turns: [
        ...(t.turns ?? []),
        {
          id,
          assistantId,
          status: 'completed',
          provider: 'codex',
          model: 'test',
          agentId: task.agentId,
          startedAt: task.createdAt,
          finishedAt: new Date().toISOString(),
        },
      ],
    }))
    await s.tasks.onTurnCompleted!(task.id, id)
  }
  await complete('clean', 'Kept the oranges fresh in the cache.')
  await s.tasks.onTurnCompleted!(task.id, 'clean')
  await complete('secret', 'oranges ' + 'padding '.repeat(200) + 'ghp_' + 'z'.repeat(30))
  await complete('archived', 'Stored more oranges.', 'archived')
  await complete('paths', '', 'private', 'oranges.ts')
  await complete('hidden', 'Stored private oranges behind the vault.', 'private')
  await waitForRuntime(() =>
    expect(
      s.knowledgeBrain.search(s.clientVaults.scope('private'), 'oranges', directory),
    ).toHaveLength(3),
  )
  const { hits } = await api(path)
  expect(hits).toHaveLength(2)
  expect(hits[0].score).toBeGreaterThanOrEqual(hits[1].score)
  expect(hits).toContainEqual(expect.objectContaining({ title: 'shared' }))
  expect(hits).toContainEqual(
    expect.objectContaining({
      kind: 'thread_summary',
      snippet: 'Kept the oranges fresh in the cache.',
    }),
  )
  expect((await api(path + '&limit=0')).hits).toMatchObject([{ documentId: hits[0].documentId }])
  expect((await api(path + '&repositoryId=repo')).hits).toHaveLength(1)
  expect((await api(path + '&repositoryId=archived')).hits).toHaveLength(1)
  const scoped = await api(path + '&repositoryId=private')
  expect(scoped.hits).toHaveLength(3)
  expect(scoped.hits).toContainEqual(
    expect.objectContaining({ snippet: 'Changed files: oranges.ts' }),
  )
  for (let i = 0; i < 22; i++)
    s.knowledgeBrain.index(s.clientVaults.scope('shared'), {
      kind: 'document',
      title: 'Sample ' + i,
      content: 'oranges',
    })
  expect((await api(path + '&limit=50')).hits).toHaveLength(20)
})

it('isolates host terminal and agent cache and temp directories without replacing auth homes', async () => {
  const { s, task, directory } = await setup()
  const vault = s.clientVaults.create('Client', [task.repositoryId])
  s.clientVaults.create('Shared', ['shared'], false)
  expect(s.clientVaults.shellEnvForRepository('other')).toBeUndefined()
  expect(s.clientVaults.shellEnvForRepository('shared')).toBeUndefined()
  const root = vault.isolationRoot!
  const env = {
    DOVO_CLIENT_VAULT_ID: vault.id,
    DOVO_CLIENT_VAULT_ROOT: root,
    TMPDIR: join(root, 'tmp'),
    XDG_CACHE_HOME: join(root, 'cache'),
  }
  expect(s.clientVaults.shellEnvForRepository(task.repositoryId)).toEqual(env)
  if (process.platform !== 'win32') {
    for (const dir of [root, env.TMPDIR, env.XDG_CACHE_HOME])
      expect(statSync(dir).mode & 0o777).toBe(0o700)
    const terminal = s.terminals.createCheck(
      task.id,
      directory,
      'printf "%s\\n" "$DOVO_CLIENT_VAULT_ID" "$DOVO_CLIENT_VAULT_ROOT" "$TMPDIR" "$XDG_CACHE_HOME"',
    )
    const result = await s.terminals.checkSummary(terminal.id, 5000, new AbortController().signal)
    expect(result.exitCode).toBe(0)
    for (const value of Object.values(env)) expect(result.outputTail).toContain(value)
    const verified = await runVerifyRunTool(s, task.id, {
      kind: 'custom',
      command: 'test "$TMPDIR" = "$DOVO_CLIENT_VAULT_ROOT/tmp" && test -n "$DOVO_CLIENT_VAULT_ID"',
    })
    expect(verified.ok).toBe(true)
  }
  let agentEnv: Record<string, string> | undefined
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      agentEnv = run.agent.env
      run.onText('Completed the private checkout review.')
    },
  })
  await (
    await s.tasks.start(task.id)
  ).done
  expect(agentEnv).toMatchObject(env)
  expect(agentEnv).not.toHaveProperty('HOME')
  await waitForRuntime(() =>
    expect(
      s.knowledgeBrain.search(s.clientVaults.scope('repo'), 'checkout', directory),
    ).toHaveLength(1),
  )
})

it('suggests locally proven rewrites alongside recalled fixes only for matching failures', async () => {
  const { s, task } = await setup()
  s.knowledgeBrain.index(s.clientVaults.scope(task.repositoryId), {
    kind: 'terminal_fix',
    title: 'Guard null lists',
    content: 'NULL_MAP',
  })
  const pattern = {
    language: 'javascript' as const,
    preconditionKind: 'null_guard' as const,
    astPattern: '$A.map($B)',
    astRewrite: '($A ?? []).map($B)',
  }
  const capsule = s.tacticCommons.distill({ ...pattern, errorClass: 'NULL_MAP' })
  s.tacticCommons.distill({ ...pattern, errorClass: 'NULL_MAP_UNVERIFIED' })
  const { verification } = await s.tacticCommons.verifyCapsule({
    capsuleId: capsule.id,
    baseSample: 'const list = null; const out = list.map(x => x + 1);',
    checkExpression: 'Array.isArray(out) && out.length === 0',
  })
  expect(verification.accepted).toBe(true)
  const verify = (command: string) => runVerifyRunTool(s, task.id, { kind: 'custom', command })
  expect(await verify('echo NULL_MAP; exit 1')).toMatchObject({
    ok: false,
    recalledFixes: [{ title: 'Guard null lists' }],
    verifiedTactics: [{ id: capsule.id, errorClass: 'NULL_MAP' }],
  })
  expect(await verify('echo unrelated; exit 1')).not.toHaveProperty('verifiedTactics')
  expect(await verify('echo NULL_MAP')).not.toHaveProperty('verifiedTactics')
})

async function createLoopbackRequest(port: number) {
  const upstream = createServer((_req, res) => res.writeHead(204).end())
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  cleanups.push(() => new Promise<void>((resolve) => upstream.close(() => resolve())))
  const address = upstream.address()
  if (!address || typeof address === 'string') throw new Error('Missing test server address')
  const path = 'http://127.0.0.1:' + address.port
  return () =>
    new Promise<number | undefined>((resolve, reject) => {
      get({ host: '127.0.0.1', port, path, agent: false }, (res) => {
        res.resume()
        res.once('end', () => resolve(res.statusCode))
      }).on('error', reject)
    })
}

it('applies set_policy edits on the next request through the original bot proxy port', async () => {
  const { s, api } = await setup()
  const scope = { scopeKind: 'bot', scopeId: 'running-bot' } as const
  const setPolicy = (
    patch: Pick<
      EgressProxyToolInput,
      'mode' | 'allowedDomains' | 'blockedDomains' | 'allowLocalNetwork'
    >,
  ) => api('/api/egress-proxy', { command: { action: 'set_policy', ...scope, ...patch } })

  await setPolicy({ mode: 'strict', allowLocalNetwork: false })
  const { port } = await s.egressProxy.listenLoopback(scope)
  const request = await createLoopbackRequest(port)
  expect(await request()).toBe(403)
  await setPolicy({ allowedDomains: ['127.0.0.1'] })
  expect(await request()).toBe(204)
  await setPolicy({ allowedDomains: [] })
  expect(await request()).toBe(403)
  await setPolicy({ mode: 'off' })
  expect(await request()).toBe(204)
  await setPolicy({ blockedDomains: ['127.0.0.1'] })
  expect(await request()).toBe(403)
  await setPolicy({ mode: 'strict', blockedDomains: [], allowLocalNetwork: true })
  expect(await request()).toBe(204)
})

it('deduplicates proxy misses and applies a durable human approval to the live bot proxy', async () => {
  const { s, api, snapshot } = await setup()
  const scope = { scopeKind: 'bot', scopeId: 'lan-bot' } as const
  const proxy = s.egressProxy
  proxy.set(scope, { action: 'set_policy', mode: 'allowlisted', blockedDomains: ['deny.test'] })
  expect(proxy.evaluate(scope, '100.80.10.2', 'http').decision).toBe('allowed')
  expect(proxy.evaluate(scope, 'deny.test', 'https').decision).toBe('blocked')
  expect(proxy.evaluate({ ...scope, scopeId: 'strict' }, 'example.org', 'http').decision).toBe(
    'blocked',
  )
  expect(s.decisionDeck.list(s)).toEqual([])
  proxy.set(scope, { action: 'set_policy', allowLocalNetwork: false })
  const { port } = await proxy.listenLoopback(scope)
  const request = await createLoopbackRequest(port)
  const before = s.store.version()
  expect(await request()).toBe(403)
  expect(s.store.version()).toBeGreaterThan(before)
  expect(await request()).toBe(403)
  expect((await snapshot()).pendingDecisionCount).toBe(1)
  const [item] = s.decisionDeck.list(s)
  expect(item).toMatchObject({
    kind: 'egress_prompt',
    botId: 'lan-bot',
    actionChoices: [
      { id: 'approve', label: 'Approve (Allow domain)' },
      { id: 'deny', label: 'Deny' },
    ],
  })
  expect(item.summary).toContain('127.0.0.1')
  const command = {
    action: 'resolve',
    itemId: item.id,
    decision: 'approve',
    requestId: randomUUID(),
  }
  await api('/api/decision-deck', { command })
  await api('/api/decision-deck', { command })
  expect((await snapshot()).pendingDecisionCount).toBe(0)
  expect(new EgressProxy(s.runtimeRecords, () => undefined).get(scope).allowedDomains).toEqual([
    '127.0.0.1',
  ])
  expect(await request()).toBe(204)
  await api('/api/egress-proxy', {
    command: { ...scope, action: 'set_policy', allowedDomains: [] },
  })
  expect(await request()).toBe(403)
  const [retry] = s.decisionDeck.list(s)
  expect(retry.id).not.toBe(item.id)
  await api('/api/decision-deck', {
    command: { action: 'resolve', itemId: retry.id, decision: 'deny', requestId: randomUUID() },
  })
  expect(proxy.get(scope).allowedDomains).toEqual([])
})

it('keeps prompts scoped and refuses stale approvals after a policy change', async () => {
  const { s, api } = await setup()
  const bot = { scopeKind: 'bot', scopeId: 'build' } as const
  const sandbox = { scopeKind: 'sandbox', scopeId: 'build' } as const
  const repository = { scopeKind: 'repository', scopeId: 'repo' } as const
  const proxy = s.egressProxy
  for (const scope of [bot, sandbox, repository]) {
    proxy.set(scope, { action: 'set_policy', mode: 'allowlisted' })
    proxy.evaluate(scope, 'Example.org', 'http')
    proxy.evaluate(scope, 'example.org', 'https')
  }
  const prompts = s.decisionDeck.list(s)
  expect(prompts).toHaveLength(2)
  const resolve = (itemId: string, status = 200) =>
    api(
      '/api/decision-deck',
      { command: { action: 'resolve', itemId, decision: 'approve', requestId: randomUUID() } },
      status,
    )
  await resolve(prompts.find((p) => p.summary.includes('sandbox'))!.id)
  expect(proxy.evaluate(sandbox, 'example.org', 'http').decision).toBe('allowed')
  expect(proxy.get(bot).allowedDomains).toEqual([])
  expect(proxy.get(repository).allowedDomains).toEqual([])
  proxy.set(bot, { action: 'set_policy', blockedDomains: ['example.org'] })
  await resolve(prompts.find((p) => p.botId === 'build')!.id, 409)
  expect(proxy.get(bot).allowedDomains).toEqual([])
  expect(proxy.evaluate(bot, 'example.org', 'http').decision).toBe('blocked')
})

it('reads git blame and commit graph from a thread worktree when taskId is supplied', async () => {
  const { s, task, api, snapshot } = await setup()
  expect((await snapshot()).worktreeGitInsightsSupported).toBe(true)
  s.store.update((ws) => ({
    ...ws,
    tasks: ws.tasks.map((item) =>
      item.id === task.id ? { ...item, execution: 'worktree' } : item,
    ),
  }))
  const worktreeDir = await s.checkouts.directory(task.id)
  await writeFile(join(worktreeDir, 'worktree-only.ts'), 'export const fromWorktree = 42\n')
  await localGit(worktreeDir, 'add', 'worktree-only.ts')
  await localGit(
    worktreeDir,
    '-c',
    'user.name=Worktree Author',
    '-c',
    'user.email=worktree@dovo.test',
    'commit',
    '-m',
    'Worktree-only commit',
  )

  const repoBlame = await api(
    '/api/scm/git-blame',
    { repositoryId: 'repo', path: 'worktree-only.ts' },
    400,
  )
  expect(repoBlame.error).toBeTruthy()

  const worktreeBlame = await api('/api/scm/git-blame', {
    repositoryId: 'repo',
    taskId: task.id,
    path: 'worktree-only.ts',
  })
  expect(worktreeBlame.lines[0]?.author).toBe('Worktree Author')
  expect(worktreeBlame.lines[0]?.text).toContain('fromWorktree')

  const worktreeGraph = await api('/api/scm/git-graph', {
    repositoryId: 'repo',
    taskId: task.id,
    limit: 10,
  })
  expect(worktreeGraph.commits[0]?.subject).toBe('Worktree-only commit')

  await api(
    '/api/scm/git-blame',
    {
      repositoryId: 'repo',
      taskId: task.id,
      checkoutId: 'missing-checkout',
      path: 'worktree-only.ts',
    },
    404,
  )
})
