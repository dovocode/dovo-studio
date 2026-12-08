import { createServer, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { expect, it } from 'vite-plus/test'
import { createOpenCodeAdapter, opencodeAdapter } from './opencode.js'
import { decode, mcpServerSchema, modelReasoningLevels } from '@dovo/protocol'
import { OwnedProcessShutdownError } from '../../execution/stop-owned-child.js'

it.each([undefined, 'on-request', 'never'] as const)(
  'runs OpenCode 2 through its event stream with explicit %s approval',
  async (approvalPolicy) => {
    let stream: ServerResponse | undefined
    let ready!: () => void
    const connected = new Promise<void>((resolve) => {
      ready = resolve
    })
    const requests: Array<{ path: string; body: unknown }> = []
    let mcpName = ''
    let childFinished = false
    let mcpRemovedBeforeChild = false
    let mcpReads = 0
    let skills: Array<{ id: string; name: string; description: string }> = []
    const server = createServer((request, response) => {
      const path = new URL(request.url ?? '/', 'http://localhost').pathname
      if (path === '/api/event') {
        stream = response
        response.writeHead(200, { 'Content-Type': 'text/event-stream' })
        response.flushHeaders()
        response.write(`data: ${JSON.stringify({ type: 'server.connected' })}\n\n`)
        ready()
        return
      }
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', async () => {
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined
        requests.push({ path, body })
        response.setHeader('Content-Type', 'application/json')
        if (path.startsWith('/api/experimental/mcp/')) {
          if (request.method === 'DELETE' && !childFinished) mcpRemovedBeforeChild = true
          mcpName = decodeURIComponent(path.split('/').at(-1) ?? '')
          return response.writeHead(204).end()
        }
        if (path === '/api/mcp') {
          mcpReads++
          return response.end(
            JSON.stringify({
              data: [
                { name: mcpName, status: { status: mcpReads === 1 ? 'pending' : 'connected' } },
              ],
            }),
          )
        }
        if (path === '/api/info') return response.end(JSON.stringify({ version: '2.0.19' }))
        if (path === '/api/skill')
          return response.end(JSON.stringify({ location: { directory: '/tmp' }, data: skills }))
        if (path === '/api/session/active')
          return response.end(JSON.stringify({ data: childFinished ? {} : { 'native-child': {} } }))
        if (path.endsWith('/session') && request.method === 'POST') {
          return response.end(JSON.stringify({ data: { id: 'session' } }))
        }
        if (path === '/api/session/session' && request.method === 'DELETE')
          return response.writeHead(204).end()
        if (request.method === 'PATCH' || request.method === 'PUT' || path.endsWith('/model')) {
          response.statusCode = 204
          return response.end()
        }
        if (path.endsWith('/prompt')) {
          await connected
          response.end(JSON.stringify({ id: 'inbox', sessionID: 'session' }))
          const emit = (type: string, data: unknown) =>
            stream?.write(
              `data: ${JSON.stringify({ id: type, created: Date.now(), type, data })}\n\n`,
            )
          emit('session.execution.succeeded', { sessionID: 'session' })
          emit('session.execution.started', { sessionID: 'session' })
          emit('session.text.delta', {
            sessionID: 'other',
            assistantMessageID: 'a',
            ordinal: 0,
            delta: 'wrong',
          })
          emit('session.text.delta', {
            sessionID: 'session',
            assistantMessageID: 'a',
            ordinal: 0,
            delta: 'Hello',
          })
          emit('session.text.ended', { sessionID: 'other', assistantMessageID: 'a', ordinal: 0 })
          emit('session.text.ended', { sessionID: 'session', assistantMessageID: 'a', ordinal: 0 })
          emit('session.tool.input.started', {
            sessionID: 'session',
            assistantMessageID: 'a',
            id: 'tool-1',
            name: 'read',
          })
          emit('session.tool.called', {
            sessionID: 'session',
            assistantMessageID: 'a',
            id: 'tool-1',
            input: { filePath: '/tmp/file' },
            executed: true,
          })
          emit('session.tool.success', {
            sessionID: 'session',
            assistantMessageID: 'a',
            id: 'tool-1',
            content: [{ type: 'text', text: 'ok' }],
            executed: true,
          })
          emit('session.created', {
            sessionID: 'native-child',
            parentID: 'session',
            title: 'Explore',
          })
          emit('session.execution.started', { sessionID: 'native-child' })
          emit('session.execution.succeeded', { sessionID: 'session' })
          setTimeout(() => {
            childFinished = true
            emit('session.execution.succeeded', { sessionID: 'native-child' })
          }, 60)
          return
        }
        response.end('{}')
      })
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('No test address')
    const text: string[] = []
    const eventNames: string[] = []
    try {
      const endpoint = `http://127.0.0.1:${address.port}`
      const agent = {
        id: 'agent',
        name: 'Test',
        provider: 'opencode' as const,
        endpoint,
        model: 'openai/test',
        permission: approvalPolicy ? ('full-access' as const) : ('read-only' as const),
        approvalPolicy,
        instructions: '',
      }
      expect(
        await opencodeAdapter.nativeSkills?.(agent, '/tmp', AbortSignal.timeout(5000)),
      ).toEqual([])
      skills = [{ id: 'native-review', name: 'review-fixture', description: 'New native skill' }]
      expect(
        await opencodeAdapter.nativeSkills?.(agent, '/tmp', AbortSignal.timeout(5000)),
      ).toEqual([{ name: 'review-fixture', description: 'New native skill' }])
      await opencodeAdapter.run({
        ephemeral: true,
        agent: {
          ...agent,
          resources: {
            skills: [],
            mcpServers: [
              decode(mcpServerSchema, {
                name: 'dovo_task',
                enabled: true,
                transport: 'stdio',
                command: 'node',
                args: ['server.js'],
              }),
            ],
          },
        },
        cwd: '/tmp',
        prompt: 'Hi',
        nativeSkillText: '/review-fixture',
        signal: AbortSignal.timeout(5000),
        onSession: () => {},
        onText: (part) => text.push(part),
        onTextBoundary: () => text.push('boundary'),
        onEvent: (name) => eventNames.push(name),
        onActivity: () => {},
        approve: async () => 'deny' as const,
        ask: async () => null,
      })
      const created = requests.find(({ path }) => path === '/api/session')?.body
      expect(created).toMatchObject({
        permissions: expect.arrayContaining([
          {
            action: '*',
            resource: '*',
            effect:
              approvalPolicy === 'never'
                ? 'allow'
                : approvalPolicy === 'on-request'
                  ? 'ask'
                  : 'deny',
          },
        ]),
      })
      expect(childFinished).toBe(true)
      expect(mcpRemovedBeforeChild).toBe(false)
      expect(mcpReads).toBe(2)
      expect(requests.filter(({ path }) => path.endsWith('/prompt'))).toHaveLength(1)
      expect(requests.find(({ path }) => path.endsWith('/prompt'))?.body).toMatchObject({
        skills: [{ id: 'native-review' }],
      })
      expect(text).toEqual(['Hello', 'boundary'])
      expect(eventNames.filter((name) => name === 'message.part.updated')).toHaveLength(3)
      expect(requests.map((request) => request.path)).toContain('/api/session/session/prompt')
      expect(requests.map((request) => request.path)).toContain('/api/session/session')
    } finally {
      stream?.end()
      server.close()
    }
  },
)

it('waits for OpenCode 2 manual compaction to finish', async () => {
  let stream: ServerResponse | undefined
  const paths: string[] = []
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname
    paths.push(path)
    if (path === '/api/event') {
      stream = response
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      response.flushHeaders()
      response.write(`data: ${JSON.stringify({ type: 'server.connected' })}\n\n`)
      return
    }
    response.setHeader('Content-Type', 'application/json')
    if (path === '/api/info') return response.end(JSON.stringify({ version: '2.0.19' }))
    if (path === '/api/session/active') return response.end(JSON.stringify({ data: {} }))
    if (request.method === 'PATCH' || path.endsWith('/model')) {
      response.statusCode = 204
      return response.end()
    }
    if (path.endsWith('/compact')) {
      response.end(JSON.stringify({ id: 'compact-inbox', sessionID: 'session' }))
      stream?.write(
        `data: ${JSON.stringify({ id: 'compaction', created: Date.now(), type: 'session.compaction.ended', data: { sessionID: 'session', reason: 'manual', text: '', recent: '' } })}\n\n`,
      )
      return
    }
    response.end('{}')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No test address')
  const events: string[] = []
  try {
    await opencodeAdapter.run({
      agent: {
        id: 'agent',
        name: 'Test',
        provider: 'opencode',
        endpoint: `http://127.0.0.1:${address.port}`,
        model: 'openai/test',
        permission: 'read-only',
        instructions: '',
      },
      cwd: '/tmp',
      prompt: '/compact',
      compact: true,
      sessionId: 'session',
      signal: AbortSignal.timeout(5000),
      onSession: () => {},
      onText: () => {},
      onActivity: () => {},
      onEvent: (name) => events.push(name),
      approve: async () => 'deny' as const,
      ask: async () => null,
    })
    expect(paths).toContain('/api/session/session/compact')
    expect(paths).not.toContain('/api/session/session/prompt')
    expect(events).toContain('session.compaction.ended')
  } finally {
    stream?.end()
    server.close()
  }
})

it('recognizes V1 servers that return the browser app for unknown API routes', async () => {
  const server = createServer((request, response) => {
    if (request.url === '/api/info') {
      response.writeHead(200, { 'Content-Type': 'text/html' })
      response.end('<!doctype html><html>OpenCode</html>')
    } else if (request.url?.startsWith('/global/health')) {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ healthy: true, version: '1.18.33' }))
    } else if (request.url?.startsWith('/provider')) {
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(
        JSON.stringify({
          all: [
            {
              id: 'test',
              name: 'Test provider',
              models: { model: { id: 'model', name: 'Test model', variants: { high: {} } } },
            },
          ],
          connected: ['test'],
          default: { test: 'model' },
        }),
      )
    } else response.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing test address')
  const agent = {
    id: 'test',
    name: 'OpenCode',
    instructions: '',
    permission: 'ask' as const,
    provider: 'opencode' as const,
    endpoint: `http://127.0.0.1:${address.port}`,
    model: '',
  }
  try {
    expect((await opencodeAdapter.probe(agent)).available).toBe(true)
    const catalog = await opencodeAdapter.models!(agent)
    expect(catalog.harness).toEqual({ name: 'OpenCode v1', generation: 'v1' })
    expect(catalog.models).toEqual([
      {
        id: 'test/model',
        name: 'Test provider / Test model',
        isDefault: true,
        reasoning: [{ id: 'high', name: 'high' }],
      },
    ])
    expect(modelReasoningLevels(catalog, '')).toEqual([{ id: 'high', name: 'high' }])
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

it.each([false, true])('loads enabled v2 models (cold catalog: %s)', async (cold) => {
  const paths: string[] = []
  let modelReads = 0
  const server = createServer((request, response) => {
    paths.push(request.url ?? '')
    response.setHeader('Content-Type', 'application/json')
    if (request.url === '/api/info') return response.end(JSON.stringify({ version: '2.0.19' }))
    if (request.url?.startsWith('/api/model/default')) {
      const data = cold && modelReads < 2 ? undefined : { providerID: 'host', modelID: 'custom' }
      return response.end(JSON.stringify({ data }))
    }
    if (request.url === '/api/model' && ++modelReads === 1 && cold)
      return response.end(JSON.stringify({ location: {}, data: [] }))
    if (request.url === '/api/model')
      return response.end(
        JSON.stringify({
          location: {},
          data: [
            {
              enabled: true,
              providerID: 'host',
              modelID: 'custom',
              name: 'Host Custom Model',
              variants: [{ id: 'high' }],
            },
            {
              enabled: false,
              providerID: 'host',
              modelID: 'disabled',
              name: 'Disabled',
              variants: [],
            },
          ],
        }),
      )
    response.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing test address')
  try {
    const catalog = await opencodeAdapter.models!({
      provider: 'opencode',
      endpoint: `http://127.0.0.1:${address.port}`,
      model: '',
    })
    expect(catalog).toEqual({
      harness: { name: 'OpenCode v2', generation: 'v2' },
      models: [
        {
          id: 'host/custom',
          name: 'Host Custom Model',
          isDefault: true,
          reasoning: [{ id: 'high', name: 'high' }],
        },
      ],
      reasoning: [{ id: 'high', name: 'high' }],
    })
    expect(modelReasoningLevels(catalog, '')).toEqual([{ id: 'high', name: 'high' }])
    expect(paths.map((path) => path.split('?')[0]).sort()).toEqual(
      ['/api/info', '/api/model', '/api/model/default', ...(cold ? ['/api/model'] : [])].sort(),
    )
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

it('confirms a timed-out OpenCode stop only after the provider reports that session idle', async () => {
  const controller = new AbortController()
  const adapter = createOpenCodeAdapter()
  let stream: ServerResponse | undefined
  let providerIdle = false
  let statusReads = 0
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname
    if (path === '/api/event') {
      stream = response
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      response.write(`data: ${JSON.stringify({ type: 'server.connected' })}\n\n`)
      return
    }
    response.setHeader('Content-Type', 'application/json')
    if (path === '/api/info') return response.end(JSON.stringify({ version: '2.0.19' }))
    if (path === '/api/session') return response.end(JSON.stringify({ data: { id: 'session' } }))
    if (path.endsWith('/prompt')) return response.end(JSON.stringify({ id: 'input' }))
    if (path.endsWith('/interrupt')) return response.writeHead(504).end('{}')
    if (path === '/api/session/active') {
      if (++statusReads === 1) return response.writeHead(503).end('{}')
      const data = providerIdle ? { other: { type: 'running' } } : { session: { type: 'running' } }
      return response.end(JSON.stringify({ data }))
    }
    response.end('{}')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing test address')
  const events: string[] = []
  try {
    const error = await adapter
      .run({
        agent: {
          id: 'test',
          name: 'OpenCode',
          provider: 'opencode',
          instructions: '',
          model: '',
          endpoint: `http://127.0.0.1:${address.port}`,
          permission: 'ask',
        },
        cwd: '/tmp',
        prompt: 'Work',
        signal: controller.signal,
        onSession: () => {},
        onText: () => {},
        onActivity: () => {},
        onPromptAccepted: () => controller.abort(),
        onSubagentEvent: (event) => events.push(event),
        approve: async () => 'deny',
        ask: async () => null,
      })
      .catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(OwnedProcessShutdownError)
    if (!(error instanceof OwnedProcessShutdownError) || !error.confirmed)
      throw new Error('Expected a deferred shutdown confirmation')
    await expect.poll(() => statusReads).toBeGreaterThanOrEqual(2)
    expect(events).not.toContain('dovo/session/closed')
    providerIdle = true
    await error.confirmed
    expect(events).toContain('dovo/session/closed')
  } finally {
    await adapter.dispose?.()
    stream?.end()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

it('allows this task owned dovo_task MCP server in read-only mode while keeping external MCP servers denied', async () => {
  let stream: ServerResponse | undefined
  let createdPermissions: Array<{ action: string; resource: string; effect: string }> = []
  const registered: string[] = []
  let ready!: () => void
  const connected = new Promise<void>((resolve) => {
    ready = resolve
  })
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname
    if (path === '/api/event') {
      stream = response
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      response.flushHeaders()
      response.write(`data: ${JSON.stringify({ type: 'server.connected' })}\n\n`)
      ready()
      return
    }
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', async () => {
      const body = chunks.length
        ? (JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>)
        : {}
      response.setHeader('Content-Type', 'application/json')
      if (path === '/api/info') return response.end(JSON.stringify({ version: '2.0.19' }))
      if (path.startsWith('/api/experimental/mcp/')) {
        const name = decodeURIComponent(path.split('/').at(-1) ?? '')
        if (request.method !== 'DELETE' && name && !registered.includes(name)) registered.push(name)
        return response.writeHead(204).end()
      }
      if (path === '/api/mcp') {
        return response.end(
          JSON.stringify({
            data: registered.map((name) => ({ name, status: { status: 'connected' } })),
          }),
        )
      }
      if (path === '/api/session/active') return response.end(JSON.stringify({ data: {} }))
      if (path === '/api/session' && request.method === 'POST') {
        createdPermissions = (body.permissions as typeof createdPermissions) ?? []
        return response.end(JSON.stringify({ data: { id: 'ro-session' } }))
      }
      if (path === '/api/session/ro-session' && request.method === 'DELETE') {
        return response.writeHead(204).end()
      }
      if (path === '/api/session/ro-session/prompt') {
        await connected
        response.end(JSON.stringify({ id: 'inbox', sessionID: 'ro-session' }))
        const emit = (type: string, data: unknown) =>
          stream?.write(
            `data: ${JSON.stringify({ id: type, created: Date.now(), type, data })}\n\n`,
          )
        emit('session.execution.started', { sessionID: 'ro-session' })
        emit('session.execution.succeeded', { sessionID: 'ro-session' })
        return
      }
      response.end('{}')
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing address')
  try {
    await opencodeAdapter.run({
      taskId: 'task-ro-1',
      ephemeral: true,
      agent: {
        id: 'agent',
        name: 'Read-only OpenCode',
        provider: 'opencode',
        endpoint: `http://127.0.0.1:${address.port}`,
        model: 'dovo/test',
        permission: 'read-only',
        instructions: '',
        resources: {
          skills: [],
          mcpServers: [
            decode(mcpServerSchema, {
              name: 'dovo_task',
              enabled: true,
              transport: 'http',
              url: 'http://127.0.0.1:1/mcp',
              headerValues: { 'X-Dovo-Task-Id': 'task-ro-1', Authorization: 'Bearer token' },
            }),
            decode(mcpServerSchema, {
              name: 'github',
              enabled: true,
              transport: 'http',
              url: 'http://127.0.0.1:2/mcp',
            }),
          ],
        },
      },
      cwd: '/tmp',
      prompt: 'Check status',
      signal: AbortSignal.timeout(5000),
      onSession: () => {},
      onText: () => {},
      onActivity: () => {},
      approve: async () => 'deny',
      ask: async () => null,
    })
    const ownedRule = createdPermissions.find((p) => p.action.endsWith('_dovo_task_*'))
    const externalRule = createdPermissions.find((p) => p.action.endsWith('_github_*'))
    const wildcardDeny = createdPermissions.find((p) => p.action === 'dovo_*')
    expect(wildcardDeny?.effect).toBe('deny')
    expect(ownedRule?.effect).toBe('allow')
    expect(externalRule?.effect).toBe('deny')
  } finally {
    stream?.end()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
