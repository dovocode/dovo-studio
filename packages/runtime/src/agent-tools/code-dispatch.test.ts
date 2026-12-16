import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { setImmediate } from 'node:timers/promises'
import { expect, it, vi } from 'vite-plus/test'
import { deferred } from '../testing/integration.js'
import { executeCodeTool, codeToolDefinition } from './code-dispatch.js'

it('keeps image and audio blocks from selected tool results', async () => {
  const result = {
    content: [
      { type: 'image' as const, mimeType: 'image/png', data: 'aW1hZ2U=' },
      { type: 'audio' as const, mimeType: 'audio/wav', data: 'YXVkaW8=' },
    ],
  }
  const dovo = vi.fn<() => Promise<CallToolResult>>(async () => result)
  const output = await executeCodeTool({
    code: `const result=await tools.dovo.browser({});print(result);return 42`,
    signal: new AbortController().signal,
    tools: [codeToolDefinition, { name: 'browser', inputSchema: { type: 'object' } }],
    dovo,
    remote: async () => ({}),
  })
  expect(output.content).toEqual(expect.arrayContaining(result.content))
  expect(dovo).toHaveBeenCalledTimes(1)
})

it('reports nested MCP errors and rejects recursion before calling the tool', async () => {
  const remote = vi.fn<() => Promise<CallToolResult>>(async () => ({
    isError: true,
    content: [{ type: 'text' as const, text: 'Upstream failed' }],
  }))
  const options = {
    signal: new AbortController().signal,
    tools: [codeToolDefinition],
    dovo: vi.fn<() => Promise<CallToolResult>>(async () => ({ content: [] })),
    remote,
  }
  const nested = await executeCodeTool({ ...options, code: `await tools.mcp.example.call({})` })
  expect(nested).toMatchObject({ isError: true })
  expect(nested.content[0]).toMatchObject({ text: expect.stringContaining('Upstream failed') })
  const recursive = await executeCodeTool({
    ...options,
    code: `await tools.dovo.code({code:'return 1'})`,
  })
  expect(recursive).toMatchObject({ isError: true })
  expect(recursive.content[0]).toMatchObject({ text: expect.stringContaining('disabled') })
  expect(options.dovo).not.toHaveBeenCalled()
})

it('reports completed and unconfirmed calls when a script fails without printing', async () => {
  const remote = vi.fn<({ name }: { name: string }) => Promise<CallToolResult>>(
    async ({ name }) => {
      if (name === 'unknown') throw new Error('Connection lost before a response')
      return { content: [] }
    },
  )
  const result = await executeCodeTool({
    code: `
      await tools.mcp.example.record({})
      await tools.mcp.example.unknown({})
    `,
    signal: new AbortController().signal,
    tools: [codeToolDefinition],
    dovo: async () => ({ content: [] }),
    remote,
  })

  expect(remote.mock.calls.map(([call]) => call.name)).toEqual(['record', 'unknown'])
  expect(result.isError).toBe(true)
  expect(result.content[0]).toMatchObject({ text: expect.stringContaining('Connection lost') })
  const summary = result.content[1]
  expect(summary?.type === 'text' && JSON.parse(summary.text)).toEqual({
    output: [],
    calls: 2,
    callOutcomes: { completed: [1], unconfirmed: [2] },
  })
})

it.each(['reply received', 'reply lost'] as const)(
  'drains an in-flight MCP call after the script fails with %s',
  async (outcome) => {
    const entered = deferred<void>()
    const reply = deferred<void>()
    const remote = vi.fn<({ name }: { name: string }) => Promise<CallToolResult>>(
      async ({ name }) => {
        if (name === 'read') {
          entered.resolve()
          await reply.promise
          if (outcome === 'reply lost') throw new Error('Connection lost')
        }
        return { content: [] }
      },
    )
    const pending = executeCodeTool({
      code: `
        const followUp = () => tools.mcp.fixture.record({})
        tools.mcp.fixture.read({}).then(followUp, followUp).catch(() => {})
        throw new Error('Script stopped')
      `,
      signal: new AbortController().signal,
      tools: [codeToolDefinition],
      dovo: async () => ({ content: [] }),
      remote,
    })
    await entered.promise
    await setImmediate()
    reply.resolve()
    const result = await pending
    expect(remote.mock.calls.map(([call]) => call.name)).toEqual(['read'])
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining('Script stopped') })
    const summary = result.content[1]
    expect(summary?.type === 'text' && JSON.parse(summary.text)).toEqual({
      output: [],
      calls: 1,
      callOutcomes:
        outcome === 'reply received'
          ? { completed: [1], unconfirmed: [] }
          : { completed: [], unconfirmed: [1] },
    })
  },
)

it('does not dispatch a follow-up queued by the same guest batch that fails', async () => {
  const remote = vi.fn<({ name }: { name: string }) => Promise<CallToolResult>>(async () => ({
    content: [],
  }))
  const result = await executeCodeTool({
    code: `
      const read = tools.mcp.fixture.read({})
      read.then(() => tools.mcp.fixture.record({})).catch(() => {})
      await read
      throw new Error('Script stopped')
    `,
    signal: new AbortController().signal,
    tools: [codeToolDefinition],
    dovo: async () => ({ content: [] }),
    remote,
  })
  expect(remote.mock.calls.map(([call]) => call.name)).toEqual(['read'])
  expect(result.content[0]).toMatchObject({ text: expect.stringContaining('Script stopped') })
  const summary = result.content[1]
  expect(summary?.type === 'text' && JSON.parse(summary.text)).toMatchObject({
    callOutcomes: { completed: [1], unconfirmed: [] },
  })
})

it.each([
  ['first', 'second', 'third'],
  ['first', 'third', 'second'],
  ['second', 'first', 'third'],
  ['second', 'third', 'first'],
  ['third', 'first', 'second'],
  ['third', 'second', 'first'],
] as const)(
  'reports every dispatched call after a script fails with completion order %s, %s, %s',
  async (...order) => {
    const gates = { first: deferred<void>(), second: deferred<void>(), third: deferred<void>() }
    const entered = deferred<void>()
    let calls = 0
    const remote = vi.fn<({ name }: { name: string }) => Promise<CallToolResult>>(
      async ({ name }) => {
        const gate = gates[name as keyof typeof gates]
        if (!gate) throw new Error(`Unexpected tool ${name}`)
        if (++calls === 3) entered.resolve()
        await gate.promise
        if (name === 'second') throw new Error('MCP response lost')
        return { content: [] }
      },
    )
    let finished = false
    const pending = executeCodeTool({
      code: `
      tools.mcp.fixture.first({}).catch(() => {})
      tools.mcp.fixture.second({}).catch(() => {})
      tools.mcp.fixture.third({}).catch(() => {})
      throw new Error('Script stopped')
    `,
      signal: new AbortController().signal,
      tools: [codeToolDefinition],
      dovo: async () => ({ content: [] }),
      remote,
    }).then((result) => {
      finished = true
      return result
    })
    try {
      await Promise.race([
        entered.promise,
        pending.then(() => {
          throw new Error('Script returned before dispatching its tools')
        }),
      ])
      for (const name of order) {
        expect(finished).toBe(false)
        gates[name].resolve()
        await setImmediate()
      }
    } finally {
      for (const gate of Object.values(gates)) gate.resolve()
      await pending
    }
    const result = await pending
    expect(remote.mock.calls.map(([call]) => call.name)).toEqual(['first', 'second', 'third'])
    expect(result.isError).toBe(true)
    expect(result.content[0]).toMatchObject({ text: expect.stringContaining('Script stopped') })
    const summary = result.content[1]
    expect(summary?.type === 'text' && JSON.parse(summary.text)).toEqual({
      output: [],
      calls: 3,
      callOutcomes: { completed: [1, 3], unconfirmed: [2] },
    })
  },
)

it('supports string shorthand, cross-server MCP fan-out, and overflow-proof auto summaries in tools.search', async () => {
  const remote = vi.fn<
    (cmd: {
      source: 'harness' | 'mcp'
      name: string
      server?: string
      arguments?: Record<string, unknown>
    }) => Promise<unknown>
  >(async (cmd) => {
    if (cmd.source === 'harness' && cmd.name === '__catalog') return { tools: [] }
    if (cmd.source === 'mcp' && cmd.name === '__servers') return { servers: ['linear', 'sentry'] }
    if (cmd.source === 'mcp' && cmd.name === '__catalog' && cmd.server === 'linear') {
      return {
        tools: [
          {
            name: 'search_issues',
            description: 'Search Linear issues by text.',
            inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
          },
        ],
      }
    }
    if (cmd.source === 'mcp' && cmd.name === '__catalog' && cmd.server === 'sentry') {
      return {
        tools: [
          {
            name: 'list_issues',
            description: 'List unresolved Sentry exceptions.',
            inputSchema: { type: 'object', properties: { project: { type: 'string' } } },
          },
        ],
      }
    }
    return { tools: [] }
  })
  const bulkyTools = Array.from({ length: 45 }, (_, i) => ({
    name: `tool_${i}`,
    description: `Deferred tool ${i} ` + 'x'.repeat(1200),
    inputSchema: {
      type: 'object' as const,
      properties: {
        action: { type: 'string' as const, enum: [`run_${i}`, `inspect_${i}`] },
      },
      required: ['action'],
    },
  }))
  const res = await executeCodeTool({
    code: `
      const mcpHit = await tools.search({ source: 'mcp', query: 'Linear issue search' });
      const shorthand = await tools.search('inspect_12');
      const fullList = await tools.search({ source: 'dovo' });
      return { mcpHit, shorthand, fullList };
    `,
    signal: new AbortController().signal,
    tools: [codeToolDefinition, ...bulkyTools],
    dovo: async () => ({ content: [] }),
    remote,
  })
  expect(res.isError).not.toBe(true)
  const payload = JSON.parse((res.content[0] as { text: string }).text)
  expect(payload.result.mcpHit.servers).toEqual(['linear', 'sentry'])
  expect(payload.result.mcpHit.tools[0]).toMatchObject({
    name: 'search_issues',
    source: 'mcp',
    server: 'linear',
  })
  expect(payload.result.shorthand.tools[0].name).toBe('tool_12')
  expect(payload.result.fullList.truncatedSchemas).toBe(true)
  expect(payload.result.fullList.tools).toHaveLength(45)
  expect(payload.result.fullList.tools[0]).toMatchObject({
    name: 'tool_0',
    actions: ['run_0', 'inspect_0'],
    required: ['action'],
  })
  expect(payload.result.fullList.tools[0]).not.toHaveProperty('inputSchema')
})

it('packs queried tools.search results progressively so large limit queries never overflow 64 KiB', async () => {
  const bulkyTools = Array.from({ length: 45 }, (_, i) => ({
    name: `automation_tool_${i}`,
    description: `Automation helper ${i} ` + 'y'.repeat(1600),
    inputSchema: {
      type: 'object' as const,
      properties: {
        action: { type: 'string' as const, enum: [`create_${i}`, `list_${i}`] },
        payload: { type: 'string' as const, description: 'z'.repeat(1800) },
      },
      required: ['action'],
    },
  }))
  const res = await executeCodeTool({
    code: `return await tools.search({ source: 'dovo', query: 'automation', limit: 45 })`,
    signal: new AbortController().signal,
    tools: [codeToolDefinition, ...bulkyTools],
    dovo: async () => ({ content: [] }),
    remote: async () => ({ tools: [] }),
  })
  expect(res.isError).not.toBe(true)
  const raw = (res.content[0] as { text: string }).text
  expect(Buffer.byteLength(raw, 'utf8')).toBeLessThan(64 * 1024)
  const payload = JSON.parse(raw)
  expect(payload.retained).toBeUndefined()
  expect(payload.result.truncatedSchemas).toBe(true)
  expect(payload.result.tools).toHaveLength(45)
  expect(payload.result.tools[0]).toHaveProperty('inputSchema')
  expect(payload.result.tools[44]).not.toHaveProperty('inputSchema')
  expect(payload.result.tools[44]).toMatchObject({
    actions: ['create_44', 'list_44'],
    required: ['action'],
  })
})

it('returns self-healing action-owner and schema hints on missed tool names and invalid args', async () => {
  const worktreeTool = {
    name: 'worktree_ops',
    description: 'Manage Git worktrees.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        action: { type: 'string' as const, enum: ['list_worktrees', 'compare'] },
        limit: { type: 'integer' as const },
      },
      required: ['action'],
      additionalProperties: false,
    },
  }
  const run = (code: string) =>
    executeCodeTool({
      code,
      signal: new AbortController().signal,
      tools: [codeToolDefinition, worktreeTool],
      dovo: async () => ({ content: [] }),
      remote: async () => ({}),
    })

  const actionAsTool = await run(`
    try { await tools.dovo.list_worktrees({}); return 'unexpected' }
    catch (error) { return error.message }
  `)
  expect(actionAsTool.isError).not.toBe(true)
  expect(JSON.parse((actionAsTool.content[0] as { text: string }).text).result).toContain(
    'tools.dovo.worktree_ops({ action: "list_worktrees" })',
  )

  const invalidArgs = await run(`await tools.dovo.worktree_ops({})`)
  expect(invalidArgs.isError).toBe(true)
  expect((invalidArgs.content[0] as { text: string }).text).toContain('Required: action')
  expect((invalidArgs.content[0] as { text: string }).text).toContain(
    'Valid action: list_worktrees | compare',
  )

  const nonObjectArgs = await run(`await tools.dovo.worktree_ops("list_worktrees")`)
  expect(nonObjectArgs.isError).toBe(true)
  expect((nonObjectArgs.content[0] as { text: string }).text).toContain('must be an object')

  const consoleLogged = await run(`console.log('hi', 123); return 'ok'`)
  expect(consoleLogged.isError).not.toBe(true)
  expect(JSON.parse((consoleLogged.content[0] as { text: string }).text)).toMatchObject({
    result: 'ok',
    output: [['hi', 123]],
  })
})

it('reports the exact matching anyOf branch required fields when a union-schema action omits arguments', async () => {
  const unionTool: Parameters<typeof executeCodeTool>[0]['tools'][number] = {
    name: 'linked_projects',
    description: 'Manage linked projects.',
    inputSchema: {
      type: 'object',
      anyOf: [
        {
          type: 'object',
          properties: { action: { const: 'list' } },
          required: ['action'],
          additionalProperties: false,
        },
        {
          type: 'object',
          properties: {
            action: { const: 'worktrees' },
            repositoryId: { type: 'string' },
          },
          required: ['action', 'repositoryId'],
          additionalProperties: false,
        },
      ],
    },
  }
  const missingRepo = await executeCodeTool({
    code: `await tools.dovo.linked_projects({ action: 'worktrees' })`,
    signal: new AbortController().signal,
    tools: [codeToolDefinition, unionTool],
    dovo: async () => ({ content: [] }),
    remote: async () => ({}),
  })
  expect(missingRepo.isError).toBe(true)
  expect((missingRepo.content[0] as { text: string }).text).toContain(
    "For action='worktrees': Required: action, repositoryId",
  )
})
