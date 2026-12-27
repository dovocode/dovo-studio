import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { startRuntime } from '../index.js'
import { fixture } from '../testing/fixture.js'
import { deferred, runtimeIntegration, waitForRuntime } from '../testing/integration.js'
import type { AgentAdapter, AgentRun } from '../agents/execution/types.js'
import { taskToolsHttpServer } from './config.js'
import { snapshotTag } from '../http/support/body.js'
import { resolveCompactTaskTools } from '../agents/execution/run-turn.js'

vi.setConfig(runtimeIntegration)

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  vi.restoreAllMocks()
})

function textResult(result: Awaited<ReturnType<Client['callTool']>>) {
  const parsed = CallToolResultSchema.parse(result)
  const block = parsed.content.find((part) => part.type === 'text')
  return {
    isError: !!parsed.isError,
    text: block && 'text' in block ? block.text : '',
  }
}

it('serves dovo_task tools in-process over Streamable HTTP MCP with run-token authentication and readOnly enforcement', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'http-mcp-test-owner-token-at-least-32-chars',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => ({
    ...f.workspace,
    agents: f.workspace.agents.map((agent) => ({
      ...agent,
      permission: 'ask',
      resources: { ...agent.resources, mcpServers: [], skills: [] },
    })),
  }))

  // Unauthenticated request is strictly rejected with 401.
  const unauth = await fetch(`http://127.0.0.1:${runtime.port}/api/agent-tools/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  })
  expect(unauth.status).toBe(401)

  const runs: AgentRun[] = []
  let finish!: () => void
  const gate = new Promise<void>((resolve) => {
    finish = resolve
  })
  cleanups.push(async () => finish())
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onSession('http-mcp-session')
      await gate
      run.onText('Done')
    },
  })

  const scratch = await s.scratch.ensure()
  const task = s.tasks.create({
    title: 'HTTP MCP thread',
    repositoryId: scratch.id,
    agentId: 'agent',
    objective: 'Test in-process Streamable HTTP MCP',
  })
  const execution = await s.tasks.start(task.id)
  await waitForRuntime(() => expect(runs).toHaveLength(1))

  const stdioConfig = runs[0].agent.resources?.mcpServers.find(
    (server) => server.name === 'dovo_task',
  )
  const credFile = stdioConfig?.envValues?.DOVO_TASK_CREDENTIAL_FILE
  const creds = credFile
    ? (JSON.parse(readFileSync(credFile, 'utf8')) as { token: string; runId: string })
    : {
        token: stdioConfig?.envValues?.DOVO_TASK_TOKEN ?? '',
        runId: stdioConfig?.envValues?.DOVO_TASK_RUN_ID ?? '',
      }
  expect(creds.token).toBeTruthy()
  const httpConfig = taskToolsHttpServer(
    task.id,
    runtime.port,
    creds.token,
    '127.0.0.1',
    creds.runId,
  )
  expect(httpConfig.transport).toBe('http')
  expect(httpConfig.url).toBe(`http://127.0.0.1:${runtime.port}/api/agent-tools/mcp`)

  const client = new Client({ name: 'http-mcp-test', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL(httpConfig.url!), {
    requestInit: { headers: httpConfig.headerValues },
  })
  cleanups.push(async () => {
    await client.close().catch(() => undefined)
    await transport.close().catch(() => undefined)
  })
  await client.connect(transport)

  const listed = await client.listTools()
  const names = listed.tools.map((tool) => tool.name)
  expect(names).toContain('code')
  expect(names).toContain('todos')
  // Compact tool mode is on by default, deferring secondary tools into `code` discovery.
  const codeDescription = listed.tools.find((tool) => tool.name === 'code')?.description ?? ''
  expect(codeDescription).toContain('tools.search')
  expect(codeDescription.length).toBeLessThan(850)
  expect(names).not.toContain('workspace_intel')
  expect(names).not.toContain('semantic_search')
  expect(names).not.toContain('analyze_blast_radius')
  expect(names).not.toContain('recall_context')

  // Verify the host-attached session-bound `dovo_mcp_` transport secret is present on dovo_task,
  // authenticates while active, and returns 401 as soon as the turn finishes and retires.
  expect(stdioConfig?.url).toBe(`http://127.0.0.1:${runtime.port}/api/agent-tools/mcp`)
  expect(stdioConfig?.headerValues?.Authorization).toMatch(/^Bearer dovo_mcp_/)
  const sessionClient = new Client({ name: 'http-mcp-session-test', version: '1.0.0' })
  const sessionTransport = new StreamableHTTPClientTransport(new URL(stdioConfig!.url!), {
    requestInit: { headers: stdioConfig!.headerValues },
  })
  cleanups.push(async () => {
    await sessionClient.close().catch(() => undefined)
    await sessionTransport.close().catch(() => undefined)
  })
  await sessionClient.connect(sessionTransport)
  const sessionListed = await sessionClient.listTools()
  expect(sessionListed.tools.map((tool) => tool.name)).toContain('todos')

  const setResult = textResult(
    await sessionClient.callTool({
      name: 'todos',
      arguments: {
        action: 'set',
        items: [{ text: 'Verify HTTP MCP', status: 'in-progress' }],
      },
    }),
  )
  expect(setResult.isError).toBe(false)
  expect(JSON.parse(setResult.text)).toEqual({
    items: [{ text: 'Verify HTTP MCP', status: 'in-progress' }],
  })

  const blast = textResult(await client.callTool({ name: 'analyze_blast_radius', arguments: {} }))
  expect(blast.isError).toBe(false)
  expect(JSON.parse(blast.text)).toMatchObject({ taskId: task.id })

  finish()
  await execution.done

  // Once the turn finishes and retires, the session transport secret carries ZERO active grant.
  const idleResponse = await fetch(stdioConfig!.url!, {
    method: 'POST',
    headers: {
      ...stdioConfig!.headerValues,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/list' }),
  })
  expect(idleResponse.status).toBe(401)

  // Opting out of compact tool mode advertises the full catalog directly on the next turn.
  s.preferences.save({ compactAgentTools: false })
  let finishFull!: () => void
  const fullGate = new Promise<void>((resolve) => {
    finishFull = resolve
  })
  cleanups.push(async () => finishFull())
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      await fullGate
      run.onText('Done full')
    },
  })
  const fullExecution = await s.tasks.start(task.id)
  await waitForRuntime(() => expect(runs).toHaveLength(2))
  const fullServer = runs[1].agent.resources?.mcpServers.find(
    (server) => server.name === 'dovo_task',
  )
  const fullListRes = await fetch(fullServer!.url!, {
    method: 'POST',
    headers: {
      ...fullServer!.headerValues,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/list' }),
  })
  expect(fullListRes.status).toBe(200)
  const fullListJson = (await fullListRes.json()) as { result: { tools: Array<{ name: string }> } }
  const fullNames = fullListJson.result.tools.map((tool) => tool.name)
  expect(fullNames).toContain('workspace_intel')
  expect(fullNames).toContain('semantic_search')
  expect(fullNames).toContain('operation')
  expect(fullNames).not.toContain('analyze_blast_radius')
  expect(fullNames).not.toContain('recall_context')
  finishFull()
  await fullExecution.done
})

it('keeps streaming snapshotTag deterministic while reusing unchanged message prefix digests', () => {
  const prefix = Array.from({ length: 40 }, (_, index) => ({
    id: `m-${index}`,
    role: index % 2 === 0 ? 'user' : 'assistant',
    text: `Message body ${index} `.repeat(30),
  }))
  const snap1 = {
    workspace: {
      tasks: [{ id: 't1', messages: [...prefix, { id: 'm-40', role: 'assistant', text: 'Hel' }] }],
    },
    rev: 1,
  }
  const snap2 = {
    workspace: {
      tasks: [
        { id: 't1', messages: [...prefix, { id: 'm-40', role: 'assistant', text: 'Hello!' }] },
      ],
    },
    rev: 1,
  }
  const snap2Clone = structuredClone(snap2)

  const tag1 = snapshotTag(snap1)
  const tag2 = snapshotTag(snap2)
  const tag2FromClone = snapshotTag(snap2Clone)

  expect(tag1).toBeTruthy()
  expect(tag2).toBeTruthy()
  expect(tag1).not.toBe(tag2)
  // Determinism: cloned array with identical content produces the exact same tag.
  expect(tag2).toBe(tag2FromClone)
})

it('normalizes Accept headers, returns 405 on GET/DELETE, and runs ask_question, a2ui, code mode, task_checkpoint, and Bot tools over HTTP MCP', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'http-mcp-acp-tools-owner-token-32-chars',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => ({
    ...f.workspace,
    agents: f.workspace.agents.map((agent) => ({
      ...agent,
      provider: 'acp',
      permission: 'full-access',
      resources: { ...agent.resources, mcpServers: [], skills: [] },
    })),
  }))

  const runs: AgentRun[] = []
  let finish!: () => void
  const gate = new Promise<void>((resolve) => {
    finish = resolve
  })
  cleanups.push(async () => finish())
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      run.onSession('http-mcp-bot-session')
      await gate
      run.onText('Done')
    },
  })

  const now = new Date().toISOString()
  const scratch = await s.scratch.ensure()
  const bot = s.tasks.create({
    title: 'ACP Ops Bot',
    repositoryId: scratch.id,
    agentId: 'agent',
    objective: 'Manage deliverables and interactive cards',
  })
  s.store.updateTask(bot.id, (current) => ({
    ...current,
    bot: {
      role: 'Operations assistant',
      responsibilities: 'Track items and ask when needed',
      state: 'active',
      revision: randomUUID(),
      createdAt: now,
      updatedAt: now,
    },
  }))
  const execution = await s.tasks.start(bot.id)
  await waitForRuntime(() => expect(runs).toHaveLength(1))

  const dovoServer = runs[0].agent.resources?.mcpServers.find(
    (server) => server.name === 'dovo_task',
  )
  expect(dovoServer?.url).toBe(`http://127.0.0.1:${runtime.port}/api/agent-tools/mcp`)
  const headers = dovoServer!.headerValues!

  // Non-POST methods return 405 with Allow: POST instead of hanging an SSE stream.
  for (const method of ['GET', 'DELETE'] as const) {
    const res = await fetch(dovoServer!.url!, { method, headers })
    expect(res.status).toBe(405)
    expect(res.headers.get('allow')).toBe('POST')
  }

  // POST succeeds with JSON-only, wildcard, or omitted Accept headers, and supports SSE-only too.
  for (const accept of ['application/json', '*/*', undefined] as const) {
    const reqHeaders: Record<string, string> = {
      ...headers,
      'Content-Type': 'application/json',
      ...(accept ? { Accept: accept } : {}),
    }
    const res = await fetch(dovoServer!.url!, {
      method: 'POST',
      headers: reqHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/json')
    const json = (await res.json()) as { result: { tools: Array<{ name: string }> } }
    const names = json.result.tools.map((tool) => tool.name)
    expect(names).toEqual(
      expect.arrayContaining([
        'ask_question',
        'todos',
        'code',
        'bot_item',
        'bot_suggest',
        'bot_wakeup',
      ]),
    )
    expect(names).not.toContain('a2ui')
    expect(names).not.toContain('task_checkpoint')
  }

  const sseRes = await fetch(dovoServer!.url!, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
  })
  expect(sseRes.status).toBe(200)
  expect(sseRes.headers.get('content-type')).toContain('text/event-stream')
  expect(await sseRes.text()).toContain('data: ')

  const rpc = async (name: string, args: Record<string, unknown>) => {
    const res = await fetch(dovoServer!.url!, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Math.floor(Math.random() * 100000),
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    })
    expect(res.status).toBe(200)
    const json = (await res.json()) as { result: Awaited<ReturnType<Client['callTool']>> }
    return textResult(json.result)
  }

  const asked = await rpc('ask_question', {
    key: 'deploy-target',
    title: 'Deploy target',
    questions: [
      {
        id: 'env',
        header: 'Environment',
        question: 'Which environment should receive this build?',
        options: [
          { value: 'staging', label: 'Staging' },
          { value: 'prod', label: 'Production' },
        ],
      },
    ],
  })
  expect(asked.isError).toBe(false)
  expect(JSON.parse(asked.text)).toMatchObject({ status: 'pending' })

  const published = await rpc('a2ui', {
    action: 'publish',
    key: 'release-check',
    title: 'Release Check',
    expectedRevision: 0,
    messages: [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 'release',
          catalogId: 'https://dovo.dev/a2ui/catalog/v1',
          components: [
            { id: 'root', component: 'Column', children: ['heading'] },
            { id: 'heading', component: 'Text', variant: 'heading', text: 'Ready to ship' },
          ],
        },
      },
    ],
  })
  expect(published.isError).toBe(false)
  expect(JSON.parse(published.text)).toMatchObject({ revision: 1 })

  const codeResult = await rpc('code', {
    code: [
      'const catalog = data(await tools.dovo.a2ui({ action: "read", key: "release-check" }))',
      'const search = await tools.search({ source: "dovo", query: "task_checkpoint" })',
      'return { revision: catalog.revision, foundCheckpoint: search.tools.some((t) => t.name === "task_checkpoint") }',
    ].join('\n'),
  })
  expect(codeResult.isError).toBe(false)
  expect(JSON.parse(codeResult.text).result).toEqual({ revision: 1, foundCheckpoint: true })

  const checkpoint = await rpc('task_checkpoint', {
    action: 'set',
    status: 'in-progress',
    summary: 'Running HTTP MCP checks',
  })
  expect(checkpoint.isError).toBe(false)
  expect(s.store.task(bot.id).statusCheckpoint).toMatchObject({
    status: 'in-progress',
    summary: 'Running HTTP MCP checks',
  })

  const addedItem = await rpc('bot_item', {
    action: 'add',
    title: 'Verify ACP HTTP MCP',
    doneMeans: 'All tools return 200',
  })
  expect(addedItem.isError).toBe(false)
  const itemId = (JSON.parse(addedItem.text) as { item: { id: string } }).item.id
  expect(itemId).toBeTruthy()

  const listedItems = await rpc('bot_item', { action: 'list' })
  expect(listedItems.isError).toBe(false)
  expect((JSON.parse(listedItems.text) as { items: Array<{ id: string }> }).items).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: itemId })]),
  )

  const suggestion = await rpc('bot_suggest', {
    title: 'Add ACP HTTP MCP tests',
    why: 'Keep ACP parity locked in',
  })
  expect(suggestion.isError).toBe(false)

  const wakeups = await rpc('bot_wakeup', { action: 'list' })
  expect(wakeups.isError).toBe(false)

  const spawnedMany = await rpc('subagent_spawn_many', {
    children: [
      { key: 'batch-1', name: 'Batch A', prompt: 'Check module A', provider: 'codex' },
      { key: 'batch-2', name: 'Batch B', prompt: 'Check module B', provider: 'codex' },
    ],
  })
  expect(spawnedMany.isError).toBe(false)
  const batchPayload = JSON.parse(spawnedMany.text) as {
    spawned: number
    failed: number
    results: Array<{ ok: boolean; key: string; name: string }>
  }
  expect(batchPayload.spawned).toBe(2)
  expect(batchPayload.failed).toBe(0)
  expect(batchPayload.results.map((entry) => entry.key)).toEqual(['batch-1', 'batch-2'])

  finish()
  await execution.done
})

it('applies the smart lazy compact tools profile to Antigravity ACP and respects the compactAgentTools toggle', async () => {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'http-mcp-antigravity-token-at-least-32-chars',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.preferences.save({
    compactAgentTools: true,
    enableStudioThreads: true,
    enableStudioDiagnostics: true,
  })
  s.deviceHosts.settings.save({ enabled: true, hosts: [] })
  const baseAgent = f.workspace.agents[0]!
  s.store.update(() => ({
    ...f.workspace,
    agents: [
      {
        ...baseAgent,
        id: 'dovo:antigravity',
        name: 'Antigravity',
        provider: 'acp',
        executablePath: '/usr/local/bin/agy',
        args: ['acp'],
        permission: 'full-access',
        resources: { ...baseAgent.resources, mcpServers: [], skills: [] },
      },
      {
        ...baseAgent,
        id: 'generic-acp',
        name: 'Generic ACP',
        provider: 'acp',
        executablePath: '/usr/local/bin/other-acp',
        permission: 'full-access',
        resources: { ...baseAgent.resources, mcpServers: [], skills: [] },
      },
    ],
  }))

  const runs: AgentRun[] = []
  let finishAgyLazy!: () => void
  let finishAgyFull!: () => void
  let finishGeneric!: () => void
  const agyLazyGate = new Promise<void>((resolve) => {
    finishAgyLazy = resolve
  })
  const agyFullGate = new Promise<void>((resolve) => {
    finishAgyFull = resolve
  })
  const genericGate = new Promise<void>((resolve) => {
    finishGeneric = resolve
  })
  cleanups.push(async () => {
    finishAgyLazy()
    finishAgyFull()
    finishGeneric()
  })
  let agyRunCount = 0
  vi.spyOn(s.agents, 'get').mockResolvedValue({
    probe: vi.fn<AgentAdapter['probe']>(),
    run: async (run) => {
      runs.push(run)
      if (run.agent.id === 'dovo:antigravity') {
        agyRunCount += 1
        await (agyRunCount === 1 ? agyLazyGate : agyFullGate)
      } else {
        await genericGate
      }
      run.onText('Done')
    },
  })

  const mcpPost = async (
    server: NonNullable<typeof agyLazyServer>,
    body: Record<string, unknown>,
  ) => {
    const res = await fetch(server.url!, {
      method: 'POST',
      headers: {
        ...server.headerValues,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
    })
    expect(res.status).toBe(200)
    return (await res.json()) as Record<string, unknown>
  }

  const scratch = await s.scratch.ensure()
  const agyLazyTask = s.tasks.create({
    title: 'Antigravity ACP smart lazy compact catalog',
    repositoryId: scratch.id,
    agentId: 'dovo:antigravity',
    objective: 'Verify lazy compact profile on Antigravity ACP',
  })
  const agyLazyExecution = await s.tasks.start(agyLazyTask.id)
  await waitForRuntime(() => expect(runs).toHaveLength(1))

  const agyLazyServer = runs[0].agent.resources?.mcpServers.find(
    (server) => server.name === 'dovo_task',
  )
  expect(agyLazyServer?.envValues?.DOVO_TASK_COMPACT_TOOLS).toBe('1')
  expect(agyLazyServer?.envValues?.DOVO_TASK_COMPACT_PROFILE).toBe('lazy')

  // 1. MCP InitializeResult.instructions lists deferred niche tools for <appDataDir>/mcp/.../instructions.md.
  const agyLazyInit = (await mcpPost(agyLazyServer!, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'agy-test', version: '1.0.0' },
    },
  })) as { result: { instructions?: string } }
  expect(agyLazyInit.result.instructions).toContain('Deferred dovo_task tools')
  expect(agyLazyInit.result.instructions).toContain('workspace_intel')
  expect(agyLazyInit.result.instructions).toContain('dashboards')
  expect(agyLazyInit.result.instructions).toContain('operation')
  expect(agyLazyInit.result.instructions).not.toContain('device_deploy')
  expect(agyLazyInit.result.instructions).not.toContain('studio_threads')

  // 2. tools/list advertises curated high-signal tools directly while deferring niche tools.
  const agyLazyList = (await mcpPost(agyLazyServer!, {
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/list',
  })) as { result: { tools: Array<{ name: string; description?: string }> } }
  const agyLazyNames = agyLazyList.result.tools.map((tool) => tool.name)
  expect(agyLazyNames).toEqual(
    expect.arrayContaining([
      'code',
      'devices',
      'device',
      'device_deploy',
      'device_install',
      'studio_discover',
      'studio_threads',
      'studio_diagnostics',
      'desktop_cua',
      'git_context',
      'forge_work',
      'semantic_search',
    ]),
  )
  expect(agyLazyNames).not.toContain('workspace_intel')
  expect(agyLazyNames).not.toContain('dashboards')
  expect(agyLazyNames).not.toContain('operation')
  expect(agyLazyNames).not.toContain('brief')
  expect(agyLazyNames).not.toContain('room')
  expect(agyLazyNames).not.toContain('analyze_blast_radius')
  expect(agyLazyNames).not.toContain('recall_context')

  // 3. Deferred tools remain discoverable via dovo_task:code tools.search.
  const agyLazySearch = (await mcpPost(agyLazyServer!, {
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: {
      name: 'code',
      arguments: {
        code: 'return await tools.search({ source: "dovo", query: "workspace_intel" })',
      },
    },
  })) as { result: { isError?: boolean; content: Array<{ type: string; text?: string }> } }
  expect(agyLazySearch.result.isError).not.toBe(true)
  const searchPayload = JSON.parse(agyLazySearch.result.content[0]?.text ?? '{}') as {
    result?: { tools?: Array<{ name: string }> }
  }
  expect((searchPayload.result?.tools ?? []).map((tool) => tool.name)).toContain('workspace_intel')

  // 4. Deferred prompt index is appended to agent.instructions without duplicating direct tools.
  expect(runs[0].agent.instructions).toContain('Deferred dovo_task tools')
  expect(runs[0].agent.instructions).toContain('workspace_intel')
  expect(runs[0].agent.instructions).toContain('dashboards')
  expect(runs[0].agent.instructions).toContain('operation')
  const deferredLine =
    runs[0].agent.instructions
      .split('\n')
      .find((line) => line.startsWith('Deferred dovo_task tools')) ?? ''
  expect(deferredLine).not.toContain('device_deploy')
  expect(deferredLine).not.toContain('studio_threads')
  expect(deferredLine).not.toContain('semantic_search')

  finishAgyLazy()
  await agyLazyExecution.done

  // 5. Turning compactAgentTools off gives Antigravity ACP the full discoverable catalog and omits deferred notices.
  s.preferences.save({ compactAgentTools: false })
  const agyFullTask = s.tasks.create({
    title: 'Antigravity ACP full catalog when compactAgentTools is off',
    repositoryId: scratch.id,
    agentId: 'dovo:antigravity',
    objective: 'Verify compactAgentTools=false disables lazy compaction on Antigravity ACP',
  })
  const agyFullExecution = await s.tasks.start(agyFullTask.id)
  await waitForRuntime(() => expect(runs).toHaveLength(2))

  const agyFullServer = runs[1].agent.resources?.mcpServers.find(
    (server) => server.name === 'dovo_task',
  )
  expect(agyFullServer?.envValues?.DOVO_TASK_COMPACT_TOOLS).toBeUndefined()
  expect(agyFullServer?.envValues?.DOVO_TASK_COMPACT_PROFILE).toBeUndefined()
  const agyFullInit = (await mcpPost(agyFullServer!, {
    jsonrpc: '2.0',
    id: 4,
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'agy-test', version: '1.0.0' },
    },
  })) as { result: { instructions?: string } }
  expect(agyFullInit.result.instructions).toBeUndefined()

  const agyFullList = (await mcpPost(agyFullServer!, {
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/list',
  })) as { result: { tools: Array<{ name: string }> } }
  const agyFullNames = agyFullList.result.tools.map((tool) => tool.name)
  expect(agyFullNames.length).toBeGreaterThan(agyLazyNames.length)
  expect(agyFullNames).toEqual(
    expect.arrayContaining([
      'device_deploy',
      'studio_threads',
      'workspace_intel',
      'dashboards',
      'operation',
      'brief',
      'room',
    ]),
  )
  expect(agyFullNames).not.toContain('analyze_blast_radius')
  expect(agyFullNames).not.toContain('recall_context')
  expect(runs[1].agent.instructions).not.toContain('Deferred dovo_task tools')
  finishAgyFull()
  await agyFullExecution.done

  // 6. Non-Antigravity ACP harnesses stay on the standard compact profile when compactAgentTools is true.
  s.preferences.save({ compactAgentTools: true })
  const genericTask = s.tasks.create({
    title: 'Generic ACP compact catalog',
    repositoryId: scratch.id,
    agentId: 'generic-acp',
    objective: 'Verify non-Antigravity ACP keeps standard compact mode',
  })
  const genericExecution = await s.tasks.start(genericTask.id)
  await waitForRuntime(() => expect(runs).toHaveLength(3))

  const genericServer = runs[2].agent.resources?.mcpServers.find(
    (server) => server.name === 'dovo_task',
  )
  expect(genericServer?.envValues?.DOVO_TASK_COMPACT_TOOLS).toBe('1')
  expect(genericServer?.envValues?.DOVO_TASK_COMPACT_PROFILE).toBeUndefined()
  const genericInit = (await mcpPost(genericServer!, {
    jsonrpc: '2.0',
    id: 6,
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'generic-acp-test', version: '1.0.0' },
    },
  })) as { result: { instructions?: string } }
  expect(genericInit.result.instructions).toContain('Deferred dovo_task tools')
  expect(genericInit.result.instructions).toContain('tools.search')
  expect((genericInit.result.instructions ?? '').length).toBeLessThan(350)

  const genericList = (await mcpPost(genericServer!, {
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/list',
  })) as { result: { tools: Array<{ name: string; description?: string }> } }
  const genericNames = genericList.result.tools.map((tool) => tool.name)
  expect(genericNames.length).toBeLessThan(agyLazyNames.length)
  expect(genericNames).toContain('devices')
  expect(genericNames).not.toContain('studio_discover')
  expect(genericNames).not.toContain('device_deploy')
  expect(genericNames).not.toContain('studio_threads')
  expect(genericNames).not.toContain('workspace_intel')
  expect(runs[2].agent.instructions).not.toContain('Deferred dovo_task tools')
  finishGeneric()
  await genericExecution.done
})

it('resolveCompactTaskTools selects lazy profile for Antigravity ACP, standard for other harnesses, and disables when preference is off', () => {
  expect(
    resolveCompactTaskTools(true, {
      id: 'dovo:antigravity',
      provider: 'acp',
    }),
  ).toEqual({ enabled: true, profile: 'lazy' })
  expect(
    resolveCompactTaskTools(true, {
      id: 'custom-acp',
      provider: 'acp',
      acpInstallationId: 'antigravity-acp',
    }),
  ).toEqual({ enabled: true, profile: 'lazy' })
  expect(
    resolveCompactTaskTools(
      true,
      {
        id: 'custom-agy',
        provider: 'acp',
      },
      { command: '/home/user/.local/bin/agy', args: ['acp'] },
    ),
  ).toEqual({ enabled: true, profile: 'lazy' })
  expect(
    resolveCompactTaskTools(
      true,
      {
        id: 'generic-acp',
        provider: 'acp',
      },
      { command: '/usr/local/bin/other-acp', args: ['serve'] },
    ),
  ).toEqual({ enabled: true, profile: 'standard' })
  expect(
    resolveCompactTaskTools(true, {
      id: 'dovo:codex',
      provider: 'codex',
    }),
  ).toEqual({ enabled: true, profile: 'standard' })
  expect(
    resolveCompactTaskTools(false, {
      id: 'dovo:antigravity',
      provider: 'acp',
    }),
  ).toEqual({ enabled: false, profile: 'standard' })
  expect(
    resolveCompactTaskTools(false, {
      id: 'dovo:codex',
      provider: 'codex',
    }),
  ).toEqual({ enabled: false, profile: 'standard' })
})

async function mcpRuns() {
  const f = await fixture()
  cleanups.push(f.cleanup)
  const permissions = { provider: 'claude', permission: 'full-access' } as const
  f.workspace.agents[0] = { ...f.workspace.agents[0], ...permissions }
  const runtime = await startRuntime({
    databasePath: ':memory:',
    ownerToken: 'http-mcp-session-owner-token-32-characters',
    port: 0,
  })
  cleanups.push(() => runtime.close())
  const s = runtime.services
  s.store.update(() => f.workspace)
  const createTask = (title: string) =>
    s.tasks.create({ title, repositoryId: 'repo', agentId: 'agent', objective: '' }).id
  const start = (taskId: string, runId: string, signal = new AbortController().signal) => {
    s.store.updateTask(taskId, (task) => ({ ...task, status: 'running', activeRunId: runId }))
    const token = s.runCredentials.issue(
      {
        taskId,
        runId,
        permissions,
        readOnly: false,
        artifacts: false,
        pipelineWatching: false,
        pullRequestWatching: false,
        deviceHub: false,
        memoryScopes: [],
      },
      signal,
    )
    s.runCredentials.codeDirectories(token, { cwd: f.directory, linked: [], mcp: [] })
    const send = (
      method: string,
      params: object = {},
      { signal, accept }: { signal?: AbortSignal; accept?: string } = {},
    ) =>
      fetch(`http://127.0.0.1:${runtime.port}/api/agent-tools/mcp`, {
        method: 'POST',
        signal,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          ...(accept ? { Accept: accept } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      })
    const tool = async (name: string, args: object) => {
      const response = await send('tools/call', { name, arguments: args })
      expect(response.status).toBe(200)
      const { result } = (await response.json()) as { result: unknown }
      return textResult(CallToolResultSchema.parse(result))
    }
    return { token, send, tool }
  }
  type Run = ReturnType<typeof start>
  const startOthers = async () => {
    const others = createTask('Others')
    for (let index = 0; index < 130; index++)
      expect((await start(others, `other-${index}`).send('ping')).status).toBe(200)
  }
  const pauseLaunch = () => {
    const started = deferred<void>()
    const release = deferred<void>()
    const selectedDirectory = s.checkouts.selectedDirectory.bind(s.checkouts)
    vi.spyOn(s.checkouts, 'selectedDirectory').mockImplementation(async (...args) => {
      started.resolve()
      await release.promise
      return selectedDirectory(...args)
    })
    return { started: started.promise, release: () => release.resolve() }
  }
  const retainResult = async (run: Run) => {
    const { text } = await run.tool('code', { code: `return 'x'.repeat(70000)` })
    const resultId = /"resultId":"([^"]+)"/.exec(text)?.[1]
    if (!resultId) throw new Error(`Nothing was retained: ${text.slice(0, 200)}`)
    return resultId
  }
  const readResult = (run: Run, resultId: string) =>
    run.tool('code', {
      code: `return (await tools.harness.read_tool_result({resultId:'${resultId}', limit:10})).length`,
    })
  return { s, createTask, start, startOthers, pauseLaunch, retainResult, readResult }
}

it('keeps a terminal reachable when many other runs start during and after its launch', async () => {
  const f = await mcpRuns()
  const run = f.start(f.createTask('Launching'), 'launching')
  const paused = f.pauseLaunch()
  const launch = run.tool('terminal_run', { command: 'node --version', check: true, waitMs: 5000 })
  await paused.started
  await f.startOthers()
  paused.release()
  const { id } = JSON.parse((await launch).text) as { id: string }
  await f.startOthers()
  expect(await run.tool('terminal_read', { id, summary: true })).toMatchObject({
    isError: false,
    text: expect.stringContaining(id),
  })
})

it.each(['application/json', 'text/event-stream'])(
  'releases a run whose client disconnects from a %s request and keeps its terminal',
  async (accept) => {
    const f = await mcpRuns()
    const run = f.start(f.createTask('Disconnecting'), 'disconnecting')
    const resultId = await f.retainResult(run)
    expect((await f.readResult(run, resultId)).isError).toBe(false)
    const paused = f.pauseLaunch()
    const client = new AbortController()
    const launch = run
      .send(
        'tools/call',
        { name: 'terminal_run', arguments: { command: 'node --version', check: true } },
        { signal: client.signal, accept },
      )
      .then((response) => response.text())
    await paused.started
    client.abort()
    await expect(launch).rejects.toThrow('aborted')
    await f.startOthers()
    const evicted = await f.readResult(run, resultId)
    expect(evicted).toMatchObject({ isError: true, text: expect.stringContaining('unavailable') })

    // The runtime still finishes this launch, so the run must be able to reach the terminal.
    paused.release()
    await waitForRuntime(() => expect(f.s.terminals.list()).toHaveLength(1))
    const { id } = f.s.terminals.list()[0]!
    expect(await run.tool('terminal_read', { id, summary: true })).toMatchObject({
      isError: false,
      text: expect.stringContaining(id),
    })
  },
)

it.each(['application/json', 'text/event-stream'])(
  'answers a cancelled run on a %s request, releases it and keeps its terminal for the next turn',
  async (accept) => {
    const f = await mcpRuns()
    const taskId = f.createTask('Cancelling')
    const controller = new AbortController()
    const run = f.start(taskId, 'first-turn', controller.signal)
    f.s.runCredentials.bind(run.token, 'session')
    const resultId = await f.retainResult(run)
    expect((await f.readResult(run, resultId)).isError).toBe(false)
    const launch = run.send(
      'tools/call',
      {
        name: 'terminal_run',
        arguments: {
          command: `node -e "setTimeout(() => {}, 60000)"`,
          check: true,
          waitMs: 60_000,
        },
      },
      { signal: AbortSignal.timeout(5000), accept },
    )
    const { terminals } = f.s.runCredentials.authenticate(run.token)
    await waitForRuntime(() => expect(terminals.size).toBe(1))
    controller.abort()
    const response = await launch
    expect(response.status).toBe(accept === 'application/json' ? 401 : 200)
    await response.text()

    const next = f.start(taskId, 'second-turn')
    f.s.runCredentials.bind(next.token, 'session')
    await f.startOthers()
    const evicted = await f.readResult(next, resultId)
    expect(evicted).toMatchObject({ isError: true, text: expect.stringContaining('unavailable') })
    const [id] = terminals
    expect(await next.tool('terminal_read', { id, summary: true })).toMatchObject({
      isError: false,
    })
  },
)
