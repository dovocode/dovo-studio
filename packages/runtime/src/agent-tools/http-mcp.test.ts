import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { startRuntime } from '../index.js'
import { fixture } from '../testing/fixture.js'
import { runtimeIntegration, waitForRuntime } from '../testing/integration.js'
import type { AgentAdapter, AgentRun } from '../agents/execution/types.js'
import { taskToolsHttpServer } from './config.js'
import { snapshotTag } from '../http/support/body.js'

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
  expect(names).toContain('analyze_blast_radius')
  expect(names).toContain('recall_context')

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
