import { expect, it } from 'vite-plus/test'
import { randomUUID } from 'node:crypto'
import { botResultSchema, decode, type McpServer } from '@dovo/protocol'
import { setupBotRuntime } from '../testing/bots.js'
import { runBotMcpTool } from './bot-mcp.js'

const stdio = (name: string, extra: Partial<McpServer> = {}): McpServer => ({
  name,
  enabled: true,
  transport: 'stdio',
  command: 'node',
  args: [name],
  url: '',
  env: {},
  bearerTokenEnv: '',
  headerEnv: {},
  ...extra,
})

it('lets a Bot list, toggle inherited/own, upsert while preserving secrets, and remove its own MCP servers without affecting shared settings or other Bots', async () => {
  const f = await setupBotRuntime()
  try {
    const s = f.runtime.services
    s.defaults.save({
      ...s.defaults.get(),
      scopedSettings: {
        environment: {
          resources: {
            mcpServers: [stdio('google-workspace'), stdio('shared-disabled', { enabled: false })],
            skills: [],
          },
        },
        shared: [],
      },
    })

    const gemma = decode(botResultSchema, await (await f.create()).response.json())
    const other = decode(botResultSchema, await (await f.create()).response.json())

    // Human saves a Bot-owned MCP server with a stored secret value.
    const secret = 'literal-gemma-token-88a1'
    const updateRes = await f.request('/api/bots/update', {
      id: gemma.id,
      expectedRevision: gemma.bot.revision,
      resources: {
        mcpServers: [stdio('custom-api', { envValues: { API_TOKEN: secret } })],
        skills: [],
        disabledMcpServers: [],
        disabledSkills: [],
      },
    })
    expect(updateRes.status).toBe(200)

    // 1. list shows effective MCP servers with source metadata and opaque secrets.
    const listed = runBotMcpTool(s, gemma.id, { action: 'list' })
    expect(listed.mcpServers.map((item) => [item.name, item.source, item.enabled])).toEqual([
      ['google-workspace', 'inherited', true],
      ['shared-disabled', 'inherited', false],
      ['custom-api', 'bot', true],
    ])
    expect(JSON.stringify(listed)).not.toContain(secret)

    // 2. toggle disables inherited google-workspace for Gemma only; shared + other Bot stay enabled.
    const disabled = runBotMcpTool(s, gemma.id, {
      action: 'toggle',
      name: 'google-workspace',
      enabled: false,
    })
    expect(disabled.appliesOnNextTurn).toBe(true)
    expect(disabled.mcpServers.find((item) => item.name === 'google-workspace')?.enabled).toBe(
      false,
    )
    expect(
      disabled.mcpServers.find((item) => item.name === 'google-workspace')?.disabledForBot,
    ).toBe(true)
    expect(s.defaults.get().scopedSettings?.environment.resources?.mcpServers[0]?.enabled).toBe(
      true,
    )
    expect(
      runBotMcpTool(s, other.id, { action: 'list' }).mcpServers.find(
        (item) => item.name === 'google-workspace',
      )?.enabled,
    ).toBe(true)

    // 3. toggle enables a shared-disabled server via a Bot-owned override.
    const enabledShared = runBotMcpTool(s, gemma.id, {
      action: 'toggle',
      name: 'shared-disabled',
      enabled: true,
    })
    expect(enabledShared.mcpServers.find((item) => item.name === 'shared-disabled')).toMatchObject({
      enabled: true,
      source: 'replaces-inherited',
    })

    // 4. upsert updates an existing Bot-owned server while preserving its stored secret.
    const upserted = runBotMcpTool(s, gemma.id, {
      action: 'upsert',
      server: {
        name: 'custom-api',
        transport: 'stdio',
        command: 'node',
        args: ['updated.js'],
      },
    })
    expect(upserted.mcpServers.find((item) => item.name === 'custom-api')?.args).toEqual([
      'updated.js',
    ])
    expect(JSON.stringify(upserted)).not.toContain(secret)
    const rawOwn = s.store
      .get()
      .tasks.find((task) => task.id === gemma.id)
      ?.bot?.resources?.mcpServers.find((item) => item.name === 'custom-api')
    expect(rawOwn?.envValues?.API_TOKEN).toBe(secret)

    // 5. upsert adds a brand new HTTP MCP server.
    const added = runBotMcpTool(s, gemma.id, {
      action: 'upsert',
      server: {
        name: 'linear',
        transport: 'http',
        url: 'https://mcp.linear.app/mcp',
        oauth: {},
      },
    })
    expect(added.mcpServers.find((item) => item.name === 'linear')).toMatchObject({
      transport: 'http',
      url: 'https://mcp.linear.app/mcp',
      source: 'bot',
      enabled: true,
    })

    // 6. remove refuses inherited servers and removes Bot-owned servers.
    expect(() =>
      runBotMcpTool(s, gemma.id, { action: 'remove', name: 'google-workspace' }),
    ).toThrow(/inherited/i)
    const removed = runBotMcpTool(s, gemma.id, { action: 'remove', name: 'linear' })
    expect(removed.mcpServers.some((item) => item.name === 'linear')).toBe(false)
  } finally {
    await f.runtime.close()
  }
})

it('enforces Bot-only and read-only authorization on /api/agent/bot-mcp', async () => {
  const f = await setupBotRuntime()
  try {
    const s = f.runtime.services
    const bot = decode(botResultSchema, await (await f.create()).response.json())
    const runId = randomUUID()

    const postWithToken = (path: string, body: unknown, token: string) =>
      f.request(path, body, 'POST', undefined, token)
    const signal = new AbortController().signal

    // Non-Bot thread is denied even with an active run token.
    const ordinaryId = randomUUID()
    const ordinaryRunId = randomUUID()
    s.store.update((workspace) => ({
      ...workspace,
      tasks: [
        ...workspace.tasks,
        {
          id: ordinaryId,
          title: 'Ordinary thread',
          repositoryId: 'dovo:scratch',
          agentId: '',
          status: 'running',
          activeRunId: ordinaryRunId,
          createdAt: new Date().toISOString(),
          messages: [],
          files: [],
          draft: '',
          example: false,
        },
      ],
    }))
    const ordinaryToken = s.runCredentials.issue(
      {
        runId: ordinaryRunId,
        taskId: ordinaryId,
        readOnly: false,
        memoryScopes: ['project'],
        artifacts: false,
        pipelineWatching: false,
        pullRequestWatching: false,
        deviceHub: false,
        permissions: { provider: 'codex', permission: 'workspace-write' },
      },
      signal,
    )
    const ordinaryRes = await postWithToken(
      '/api/agent/bot-mcp',
      { taskId: ordinaryId, parentRunId: ordinaryRunId, command: { action: 'list' } },
      ordinaryToken,
    )
    expect(ordinaryRes.status).toBe(403)

    // Read-only Bot run can list, but cannot toggle/upsert/remove.
    s.store.updateTask(bot.id, (task) => ({ ...task, activeRunId: runId, status: 'running' }))
    const roToken = s.runCredentials.issue(
      {
        runId,
        taskId: bot.id,
        readOnly: true,
        memoryScopes: ['bot'],
        artifacts: false,
        pipelineWatching: false,
        pullRequestWatching: false,
        deviceHub: false,
        permissions: { provider: 'codex', permission: 'read-only' },
      },
      signal,
    )
    const roList = await postWithToken(
      '/api/agent/bot-mcp',
      { taskId: bot.id, parentRunId: runId, command: { action: 'list' } },
      roToken,
    )
    expect(roList.status).toBe(200)

    const roWrite = await postWithToken(
      '/api/agent/bot-mcp',
      {
        taskId: bot.id,
        parentRunId: runId,
        command: {
          action: 'upsert',
          server: { name: 'blocked', transport: 'http', url: 'https://example.com/mcp' },
        },
      },
      roToken,
    )
    expect(roWrite.status).toBe(403)

    // Writable Bot run can upsert its own MCP server over HTTP.
    const rwRunId = randomUUID()
    s.store.updateTask(bot.id, (task) => ({ ...task, activeRunId: rwRunId, status: 'running' }))
    const rwToken = s.runCredentials.issue(
      {
        runId: rwRunId,
        taskId: bot.id,
        readOnly: false,
        memoryScopes: ['bot'],
        artifacts: false,
        pipelineWatching: false,
        pullRequestWatching: false,
        deviceHub: false,
        permissions: { provider: 'codex', permission: 'workspace-write' },
      },
      signal,
    )
    const rwWrite = await postWithToken(
      '/api/agent/bot-mcp',
      {
        taskId: bot.id,
        parentRunId: rwRunId,
        command: {
          action: 'upsert',
          server: { name: 'self-mcp', transport: 'http', url: 'https://example.com/mcp' },
        },
      },
      rwToken,
    )
    expect(rwWrite.status).toBe(200)
    const body = (await rwWrite.json()) as { updated: string; appliesOnNextTurn: boolean }
    expect(body).toMatchObject({ updated: 'self-mcp', appliesOnNextTurn: true })
  } finally {
    await f.runtime.close()
  }
})
