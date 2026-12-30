import { studioPeers } from '../../studio/peers.js'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vite-plus/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { startRuntime } from '../../index.js'
import { fixture } from '../../testing/fixture.js'
import { taskToolsServer } from '../../agent-tools/config.js'
import { runVerifyRunTool } from '../../agent-tools/code-intel-tools.js'
import { loadDovoRepoConfig } from '../../scm/repositories/repo-config-store.js'
import { domainTools } from '../../agent-tools/domain-tools.js'
import { localGit } from '../../scm/proof-ledger.js'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})
async function setup(projectMemory = false) {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const owner = 'test-owner-' + randomUUID()
  const runtime = await startRuntime({ databasePath: ':memory:', ownerToken: owner, port: 0 })
  const s = runtime.services
  cleanups.push(async () => {
    s.runCredentials.dispose()
    await runtime.close()
  })
  const taskId = randomUUID(),
    runId = randomUUID(),
    token = randomUUID()
  s.devices.add('Test phone', token)
  s.store.update(() => ({
    ...f.workspace,
    tasks: [
      {
        id: taskId,
        agentId: 'agent',
        title: 'Domain task',
        repositoryId: 'repo',
        execution: 'main',
        status: 'running',
        activeRunId: runId,
        messages: [],
        files: [],
        example: false,
        draft: '',
        createdAt: '2026-12-29T00:00:00.000Z',
      },
    ],
  }))
  const run = s.runCredentials.issue(
    {
      taskId,
      runId,
      permissions: { provider: 'codex', permission: 'ask' },
      readOnly: true,
      artifacts: false,
      deviceHub: false,
      pipelineWatching: false,
      pullRequestWatching: false,
      memoryScopes: projectMemory ? ['project'] : [],
      codeDirectories: { cwd: f.directory, linked: [] },
    },
    new AbortController().signal,
  )
  const base = 'http://127.0.0.1:' + runtime.port
  const post = async (
    path: string,
    command: object,
    details?: object,
    credential: string = token,
    status = 200,
  ) => {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId, parentRunId: runId, command, details }),
    })
    const data = await res.json()
    expect(res.status).toBe(status)
    return data
  }
  return {
    s,
    post,
    owner,
    token,
    base,
    run,
    taskId,
    runId,
    directory: f.directory,
    port: runtime.port,
  }
}

it('advertises all flags and reaches all ten scoped bridges with read-only runs', async () => {
  const { post, token, run, base, taskId, runId, port } = await setup()
  const snapshot = await (
    await fetch(base + '/api/snapshot', { headers: { authorization: 'Bearer ' + token } })
  ).json()
  const actions = {
    knowledge_brain: 'search',
    capability_lease: 'list',
    egress_proxy: 'get_policy',
    decision_deck: 'list',
    bug_capsule: 'list',
    proof_ledger: 'list',
    sovereign_app: 'list',
    mission_program: 'list',
    client_vault: 'list',
    frontier_ops: 'file_locks',
    tactic_commons: 'list',
    counterfactual_sovereignty: 'list_beliefs',
    protocol_compiler: 'list_servers',
    meshware: 'list_channels',
  }
  for (const tool of domainTools) {
    expect(snapshot[tool.capabilityFlag]).toBe(true)
    const cmd = {
      action: actions[tool.tool],
      ...(tool.tool === 'knowledge_brain' ? { query: 'hello' } : {}),
    }
    await post(tool.endpoint, cmd, undefined, run)
    await post(tool.devicePath, cmd)
    await post(tool.endpoint, cmd, undefined, token, 403)
    await post(tool.devicePath, cmd, undefined, run, 403)
  }
  expect(snapshot.extensionsV2Supported).toBe(true)
  const resolved = await post('/api/agent/proof-ledger', { action: 'resolve' }, undefined, run)
  expect(resolved).toMatchObject({ matchesExpectedTree: true, signed: false })
  await post(
    '/api/agent/proof-ledger',
    { action: 'sign', commitSha: resolved.commitSha },
    undefined,
    run,
    403,
  )
  await post(
    '/api/agent/knowledge-brain',
    { action: 'search', repositoryId: 'elsewhere', query: 'test' },
    undefined,
    run,
    403,
  )
  await post(
    '/api/agent/decision-deck',
    { action: 'resolve', decision: 'approve' },
    undefined,
    run,
    403,
  )
  await post(
    '/api/agent/capability-lease',
    { action: 'list', unexpected: true },
    undefined,
    run,
    400,
  )
  const client = new Client({ name: 'domain-tools', version: '1' })
  const config = taskToolsServer(taskId, port, run, '127.0.0.1', true, false, runId)
  const transport = new StdioClientTransport({
    command: config.command,
    args: config.args,
    env: config.envValues,
    stderr: 'ignore',
  })
  try {
    await client.connect(transport)
    const direct = await client.callTool({
      name: 'capability_lease',
      arguments: { action: 'list' },
    })
    expect(direct.isError).not.toBe(true)
    expect(JSON.stringify(direct.content)).toContain('leases')
    const viaCode = await client.callTool({
      name: 'code',
      arguments: { code: 'return await tools.dovo.capability_lease({action:"list"})' },
    })
    expect(viaCode.isError).not.toBe(true)
    expect(JSON.stringify(viaCode.content)).toContain('leases')
    for (let i = 0; i < 3; i++)
      await post('/api/knowledge-brain', {
        action: 'index',
        title: 'retention',
        resolution: 'watermelon ' + 'result'.repeat(320) + i,
      })
    const large = await client.callTool({
      name: 'knowledge_brain',
      arguments: { action: 'search', query: 'watermelon' },
    })
    const [block] = large.content as { text: string }[]
    const reference = JSON.parse(block.text)
    expect(reference).toMatchObject({ retained: true, toolCompleted: true })
    const read = await client.callTool({
      name: 'code',
      arguments: {
        code:
          'return await tools.harness.read_tool_result({resultId:' +
          JSON.stringify(reference.resultId) +
          '})',
      },
    })
    expect(read.isError).not.toBe(true)
    const [page] = read.content as { text: string }[]
    expect(JSON.parse(JSON.parse(page.text).result.text).hits).toHaveLength(3)
  } finally {
    await client.close()
    await transport.close()
  }
}, 30000)

it('scopes a lesson, resolves its decision once and invalidates recall after a file changes', async () => {
  const { post, directory } = await setup()
  const { vault } = await post('/api/client-vault', {
    action: 'create',
    name: 'A',
    repositoryIds: ['repo'],
  })
  const other = await post('/api/client-vault', {
    action: 'create',
    name: 'B',
    repositoryIds: ['another'],
  })
  expect(
    await post('/api/client-vault', {
      action: 'check_boundary',
      vaultId: vault.id,
      targetVaultId: other.vault.id,
    }),
  ).toMatchObject({ allowed: false })
  expect(
    (await post('/api/client-vault', { action: 'isolation_status', vaultId: vault.id })).exists,
  ).toBe(true)
  const { lesson } = await post(
    '/api/knowledge-brain',
    {
      action: 'distill_lesson',
      errorSignature: 'parse failure',
      resolution: 'Use the JSON decoder',
    },
    { citedPaths: ['hello.txt'] },
  )
  expect(lesson.citedFileHashes['hello.txt']).toHaveLength(64)
  const recall = () =>
    post('/api/knowledge-brain', { action: 'recall_fix', query: 'parse failure' })
  expect((await recall()).hits).toEqual([])
  expect((await post('/api/decision-deck', { action: 'list' })).items[0].id).toBe(lesson.id)
  const resolve = {
    action: 'resolve',
    requestId: 'approve-1',
    itemId: lesson.id,
    decision: 'approve',
  }
  const result = await post('/api/decision-deck', resolve)
  expect(await post('/api/decision-deck', resolve)).toEqual(result)
  expect((await recall()).hits[0]).toMatchObject({
    documentId: lesson.id,
    ftsScore: 1,
    vectorScore: expect.any(Number),
  })
  await writeFile(join(directory, 'hello.txt'), 'changed')
  expect((await recall()).hits).toEqual([])
  expect((await post('/api/knowledge-brain', { action: 'list_lessons' })).lessons[0].status).toBe(
    'stale',
  )
})

it('enforces live grants, high risk prompts, revocation and consecutive failure pauses', async () => {
  const { s, post, taskId } = await setup()
  const { lease } = await post('/api/capability-lease', {
    action: 'propose',
    label: 'Checks',
    commandPrefixes: ['pnpm test', 'git push'],
  })
  const request = (command: string) =>
    s.approvals.request(
      taskId,
      'Run command',
      JSON.stringify({ command }),
      new AbortController().signal,
      'command',
    )
  expect(await request('pnpm test')).toBe('approve')
  const pending = request('git push')
  const { items } = await post('/api/decision-deck', { action: 'list' })
  expect(items[0].kind).toBe('approval')
  await post('/api/decision-deck', {
    action: 'resolve',
    decision: 'deny',
    itemId: items[0].id,
    requestId: 'deny-push',
  })
  expect(await pending).toBe('deny')
  await post('/api/capability-lease', { action: 'revoke', leaseId: lease.id })
  expect(
    await post('/api/capability-lease', {
      action: 'evaluate',
      checkKind: 'command',
      checkTarget: 'pnpm test',
    }),
  ).toMatchObject({ allowed: false })
  for (let i = 0; i < 3; i++)
    await runVerifyRunTool(s, taskId, { kind: 'custom', command: 'echo failed; exit 1' })
  await expect(runVerifyRunTool(s, taskId, { kind: 'custom', command: 'true' })).rejects.toThrow(
    'paused',
  )
  expect(
    (await post('/api/decision-deck', { action: 'morning_brief' })).brief.loopBreakerPauses,
  ).toBe(1)
  const pause = (await post('/api/decision-deck', { action: 'list' })).items[0]
  await post('/api/decision-deck', {
    action: 'resolve',
    decision: 'approve',
    itemId: pause.id,
    requestId: 'resume',
  })
  expect((await runVerifyRunTool(s, taskId, { kind: 'custom', command: 'true' })).ok).toBe(true)
}, 15000)

it('requires trust for the v2 matrix, binds its real output to the tree and verifies the commit', async () => {
  const { directory, s, taskId, post } = await setup()
  await mkdir(join(directory, '.dovo'))
  const config = join(directory, '.dovo', 'config.json')
  const write = (command: string) =>
    writeFile(
      config,
      JSON.stringify({
        version: 2,
        verificationMatrix: [{ id: 'check', label: 'Check', globs: ['*.txt'], command }],
      }),
    )
  await write('test -f hello.txt')
  await localGit(directory, 'add', '.dovo/config.json')
  await localGit(directory, 'commit', '-m', 'test config')
  const sha = await localGit(directory, 'rev-parse', 'HEAD')
  const check = () => runVerifyRunTool(s, taskId, { kind: 'test', paths: ['hello.txt'] })
  await expect(check()).rejects.toThrow('Review')
  s.repoConfigs.trustRepoScripts('repo', loadDovoRepoConfig(directory).scriptHash, 'phone')
  expect((await check()).ok).toBe(true)
  await write('false')
  await expect(check()).rejects.toThrow('Review')
  await write('test -f hello.txt')
  await writeFile(
    join(directory, 'package.json'),
    JSON.stringify({ scripts: { test: 'node -e "process.exit(0)"' } }),
  )
  await localGit(directory, 'add', 'package.json')
  await localGit(directory, 'commit', '-m', 'test script')
  const commitSha = await localGit(directory, 'rev-parse', 'HEAD')
  expect((await runVerifyRunTool(s, taskId, { kind: 'test' })).ok).toBe(true)
  await post('/api/proof-ledger', { action: 'sign', commitSha: sha }, undefined, undefined, 409)
  const { entry } = await post('/api/proof-ledger', { action: 'sign', commitSha })
  expect(entry.payload.checks[0].outputSha256).toHaveLength(64)
  expect((await post('/api/proof-ledger', { action: 'sign', commitSha })).entry).toEqual(entry)
  s.revisionChecks.record(taskId, {
    revision: entry.payload.treeOid,
    command: 'manually entered check',
    status: 'passed',
    exitCode: 0,
    logRef: 'sha256:' + '1'.repeat(64),
    verifiedAt: '2026-12-29T00:00:00.000Z',
  })
  expect(s.revisionChecks.proofDigests(taskId, entry.payload.treeOid)).toEqual(entry.payload.checks)
  expect(await post('/api/proof-ledger', { action: 'verify', commitSha })).toMatchObject({
    valid: true,
    checks: 1,
    commitSha,
  })
}, 20000)

it('indexes every active note and respects edits, removal and live project access changes', async () => {
  const { s, post, run } = await setup(true)
  const scope = { scope: 'project' as const, repositoryId: 'repo' }
  s.memory.configure({ ...scope, enabled: true })
  for (let i = 0; i < 50; i++) s.memory.write({ ...scope, key: 'note' + i, content: 'first page' })
  const note = s.memory.write({ ...scope, key: 'zeta', content: 'blueberry' })
  const search = async (query: string) =>
    (await post('/api/agent/knowledge-brain', { action: 'search', query }, undefined, run)).hits
  expect((await post('/api/knowledge-brain', { action: 'index' })).indexed).toBe(51)
  expect(await search('blueberry')).toContainEqual(expect.objectContaining({ title: 'zeta' }))
  s.memory.configure({ ...scope, enabled: false })
  expect(await search('blueberry')).toEqual([])
  s.memory.configure({ ...scope, enabled: true })
  const edit = s.memory.write({
    ...scope,
    key: note.key,
    expectedRevision: note.revision,
    content: 'plum',
  })
  expect(await search('blueberry')).toEqual([])
  await post('/api/knowledge-brain', { action: 'index' })
  expect(await search('plum')).toContainEqual(expect.objectContaining({ title: 'zeta' }))
  s.memory.remove({ ...scope, key: note.key, expectedRevision: edit.revision })
  expect(await search('plum')).toEqual([])
})

it('validates signed charters, spend and retry reservations, approvals, KPIs and the kill switch', async () => {
  const { s, post, run } = await setup()
  const path = '/api/mission-program'
  const { program, signature } = await post(path, {
    action: 'create',
    name: 'Tests',
    dailySpendCapUsd: 10,
    dailyRetryCap: 1,
    repositoryIds: ['repo'],
  })
  expect(signature.algorithm).toBe('ed25519')
  const programId = program.id
  const step = { action: 'check_gate', programId, gateAction: 'autonomous_step' }
  const gate = async (estimatedSpendUsd: number, isRetry = false) =>
    (await post(path, { ...step, estimatedSpendUsd }, { isRetry, reserve: true })).decision
  await post('/api/agent/mission-program', step, { reserve: true }, run, 403)
  expect((await post(path, { ...step, gateAction: 'merge' })).decision).toBe(
    'require_human_approval',
  )
  expect(await gate(4, true)).toBe('allow')
  expect(await gate(1, true)).toBe('halt_budget')
  expect((await post(path, { action: 'resume', programId })).program.spendTodayUsd).toBe(4)
  expect(await gate(6)).toBe('allow')
  expect(await gate(1)).toBe('halt_budget')
  expect((await post(path, { action: 'pause', programId }, { kill: true })).program.status).toBe(
    'killed',
  )
  expect(await gate(0)).toBe('blocked_paused')
  await post(path, { action: 'resume', programId })
  expect(await gate(0)).toBe('allow')
  await post(path, { action: 'update_kpi', programId, kpiId: 'pass', kpiValue: 92 })
  const report = await post(path, { action: 'brief', programId })
  expect(report.brief.kpis[0].currentValue).toBe(92)
  expect(s.proofSigner.verify(JSON.stringify(report.brief), report.signature.signatureBase64)).toBe(
    true,
  )
  s.db
    .prepare(
      "UPDATE runtime_records SET payload=json_set(payload,'$.charter.dailySpendCapUsd',110) WHERE collection='mission' AND id=?",
    )
    .run(programId)
  await post(path, step, undefined, undefined, 409)
})

it('aggregates a paired runtime over HTTP and resolves its card only once', async () => {
  const a = await setup(),
    b = await setup()
  const runtimeId = b.s.runtimeId
  studioPeers(a.s).register(
    'owner',
    {
      sessionId: 'test-session',
      peers: [
        { id: 'peer', name: 'Second', connection: { address: b.base, token: b.token, runtimeId } },
      ],
    },
    () => {},
  )
  const pending = b.s.approvals.request(
    b.taskId,
    'Request',
    'Approve',
    new AbortController().signal,
    'command',
  )
  const list = () => a.post('/api/decision-deck', { action: 'list' }, { fleet: true })
  const deck = await list()
  expect(deck.unavailable).toEqual([])
  expect(deck.items).toMatchObject([{ runtimeId, runtimeName: 'Second', taskId: b.taskId }])
  const resolve = () =>
    a.post(
      '/api/decision-deck',
      { action: 'resolve', itemId: deck.items[0].id, requestId: 'paired', decision: 'deny' },
      { runtimeId },
    )
  const result = await resolve()
  expect(await pending).toBe('deny')
  expect(await resolve()).toEqual(result)
  expect((await list()).items).toEqual([])
}, 20000)

it.runIf(process.platform === 'linux' && !!process.env.DOVO_TEST_BROWSER)(
  'captures the owned preview and measures overflow in Chromium',
  async () => {
    const { s, post, taskId } = await setup()
    const server = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html')
      res.end(
        '<!doctype html><body><div style="width: 650px">Hello</div><input value="private"><script>console.warn("password=private")</script></body>',
      )
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    cleanups.push(async () => {
      server.close()
    })
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing fixture address')
    s.threadServers.registerProcess(taskId, process.pid, 'terminal')
    const url = 'http://127.0.0.1:' + address.port
    const { capsule } = await post('/api/bug-capsule', { action: 'capture', url })
    expect(capsule.domSnippet).toContain('Hello')
    expect(JSON.stringify(capsule)).not.toContain('private')
    const { report } = await post('/api/bug-capsule', { action: 'layout_audit', url })
    expect(report.viewports).toHaveLength(6)
    expect(
      report.viewports
        .filter((v: { passed: boolean }) => !v.passed)
        .map((v: { name: string }) => v.name),
    ).toEqual(['mobile', 'mobile'])
  },
  30000,
)

it('accepts paired Mobile and Watch requests while rejecting stale rollbacks and agent tokens', async () => {
  const { s, taskId, post, base, token, run } = await setup()
  async function mobile(path: string, body?: object, status = 200, credential: string = token) {
    const result = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + credential, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    expect(result.status).toBe(status)
    return result.json()
  }
  const appId = (
    await post('/api/sovereign-app', {
      action: 'create',
      name: 'Memo',
      slug: 'memo',
      uiSource: '<p>First</p>',
    })
  ).app.id
  await post('/api/sovereign-app', { action: 'upgrade', appId, uiSource: '<p>New</p>' })
  await mobile('/api/sovereign-apps/pin', { id: appId, pinnedMobile: true }, 403, run)
  await mobile('/api/sovereign-apps/pin', { id: appId, pinnedMobile: true })
  await mobile('/api/sovereign-apps/rollback', { id: appId, targetVersion: 7 }, 409)
  for (let i = 0; i < 2; i++)
    await mobile('/api/sovereign-apps/rollback', { id: appId, targetVersion: 1 })
  expect((await mobile('/api/sovereign-apps')).apps).toMatchObject([
    { id: appId, pinnedMobile: true, activeVersion: 1 },
  ])
  const { program } = await post('/api/mission-program', {
    action: 'create',
    name: 'Build',
    repositoryIds: ['repo'],
    dailySpendCapUsd: 30,
  })
  for (const action of ['pause', 'resume']) {
    await mobile('/api/missions/' + action, { id: program.id })
    expect((await mobile('/api/missions')).programs[0].charter.paused).toBe(action === 'pause')
  }
  const { lease } = await post('/api/capability-lease', {
    action: 'propose',
    label: 'Mobile',
    commandPrefixes: ['pnpm test'],
  })
  await mobile('/api/capability-leases/revoke', { id: lease.id })
  expect((await post('/api/capability-lease', { action: 'list' })).leases[0].revokedAt).toBeTruthy()
  const pending = s.approvals.request(
    taskId,
    'Request',
    'Approve',
    new AbortController().signal,
    'command',
  )
  const approval = s.approvals.list()[0]
  const input = {
    itemId: 'profile:approval:' + approval.id + ':' + approval.createdAt,
    requestId: 'watch',
    decision: 'deny',
    deviceId: 'apple-watch',
    resolvedAt: new Date().toISOString(),
  }
  await mobile('/api/decision-deck/resolve', input)
  expect(await pending).toBe('deny')
  await mobile('/api/decision-deck/resolve', input)
  expect((await mobile('/api/studio-extensions/hooks')).events).toEqual([])
})
