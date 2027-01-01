import { execFile } from 'node:child_process'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { Effect, Schema } from 'effect'
import {
  decode,
  maxValue,
  mcpGatewayUpsertSchema,
  mcpServerProbeRequestSchema,
  mcpServerProbeResultSchema,
  minValue,
  mutableArray,
  mutableStruct,
  type McpGatewayServer,
} from '@dovo/protocol'

type McpServerProbeRequest = typeof mcpServerProbeRequestSchema.Type
import { RuntimeServices } from '../../runtime-services.js'
import { HttpError } from '../../errors.js'
import { body } from '../support/body.js'
import { routeProgram, serviceResult } from '../support/effect.js'
import { discoverExternalMcpConfigs } from '../../mcp-oauth/gateway.js'
import type { Services } from '../../services.js'

const idReq = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 64),
})

const discoverReq = mutableStruct({
  projectDir: Schema.optional(maxValue(Schema.String, 4096)),
})

const importApplyReq = mutableStruct({
  servers: maxValue(mutableArray(mcpGatewayUpsertSchema), 32),
})

const reconnectReq = mutableStruct({
  name: Schema.optional(maxValue(minValue(Schema.String, 1), 160)),
})

async function probeMcpServer(input: McpServerProbeRequest) {
  const started = Date.now()
  const checkedAt = new Date(started).toISOString()
  if (input.transport === 'stdio') {
    const cmd = input.command?.trim() ?? ''
    if (!cmd) {
      return decode(mcpServerProbeResultSchema, {
        name: input.name,
        ok: false,
        status: 'error',
        latencyMs: Date.now() - started,
        error: 'Missing command for stdio MCP server.',
        checkedAt,
      })
    }
    const probeOk = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      const checker = process.platform === 'win32' ? 'where' : 'which'
      execFile(checker, [cmd], { timeout: 3000 }, (err) => {
        if (err) resolve({ ok: false, error: `Command "${cmd}" not found on PATH.` })
        else resolve({ ok: true })
      })
    })
    return decode(mcpServerProbeResultSchema, {
      name: input.name,
      ok: probeOk.ok,
      status: probeOk.ok ? 'healthy' : 'unreachable',
      latencyMs: Date.now() - started,
      ...(probeOk.error ? { error: probeOk.error } : {}),
      checkedAt,
    })
  }
  const url = input.url?.trim() ?? ''
  if (!/^https?:\/\//i.test(url)) {
    return decode(mcpServerProbeResultSchema, {
      name: input.name,
      ok: false,
      status: 'error',
      latencyMs: Date.now() - started,
      error: 'HTTP MCP server URL must start with http:// or https://.',
      checkedAt,
    })
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 6000)
  try {
    const initRes = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(input.headers ?? {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'dovo-probe-init',
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'dovo-studio-probe', version: '1.0.0' },
        },
      }),
    })
    const latencyMs = Date.now() - started
    if (initRes.status === 401 || initRes.status === 403) {
      return decode(mcpServerProbeResultSchema, {
        name: input.name,
        ok: false,
        status: 'auth-required',
        latencyMs,
        error: `Server responded with HTTP ${initRes.status} (authentication required).`,
        checkedAt,
      })
    }
    if (!initRes.ok) {
      return decode(mcpServerProbeResultSchema, {
        name: input.name,
        ok: false,
        status: 'error',
        latencyMs,
        error: `Server responded with HTTP ${initRes.status}.`,
        checkedAt,
      })
    }
    const sessionId = initRes.headers.get('mcp-session-id')
    const tools: Array<{ name: string; description?: string }> = []
    try {
      const listRes = await fetch(url, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
          ...(input.headers ?? {}),
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'dovo-probe-tools',
          method: 'tools/list',
          params: {},
        }),
      })
      if (listRes.ok) {
        const text = await listRes.text()
        const jsonText = text.startsWith('data:')
          ? text
              .split('\n')
              .filter((l) => l.startsWith('data:'))
              .map((l) => l.slice(5).trim())
              .join('')
          : text
        const parsed = JSON.parse(jsonText) as {
          result?: { tools?: Array<{ name?: unknown; description?: unknown }> }
        }
        for (const tool of parsed?.result?.tools ?? []) {
          if (typeof tool?.name === 'string' && tool.name) {
            tools.push({
              name: tool.name,
              ...(typeof tool.description === 'string' && tool.description
                ? { description: tool.description.slice(0, 200) }
                : {}),
            })
          }
        }
      }
    } catch {
      // Reachable even if tools/list requires an extra handshake.
    }
    return decode(mcpServerProbeResultSchema, {
      name: input.name,
      ok: true,
      status: 'healthy',
      latencyMs,
      toolCount: tools.length,
      tools: tools.slice(0, 100),
      checkedAt,
    })
  } catch (cause) {
    return decode(mcpServerProbeResultSchema, {
      name: input.name,
      ok: false,
      status: 'unreachable',
      latencyMs: Date.now() - started,
      error: cause instanceof Error ? cause.message : String(cause),
      checkedAt,
    })
  } finally {
    clearTimeout(timer)
  }
}

export function mcpGatewayRoute(request: IncomingMessage, path: string, agentAccess: boolean) {
  return routeProgram(
    Effect.gen(function* () {
      const s = yield* RuntimeServices
      if (agentAccess) {
        throw new HttpError(403, 'Manage MCP gateway servers from a paired human client.')
      }
      const raw = yield* serviceResult(body(request, 128 * 1024))

      if (path === '/api/mcp-gateway/list') {
        const servers = s.mcpGateway.list()
        const pruningPolicies: Record<
          string,
          ReturnType<typeof s.mcpGateway.getToolPruningPolicy>
        > = {}
        for (const srv of servers) {
          const policy = s.mcpGateway.getToolPruningPolicy(srv.id)
          if (policy) pruningPolicies[srv.id] = policy
        }
        return {
          enabled: s.preferences.get().enableMcpGateway,
          servers,
          pruningPolicies,
        }
      }
      if (path === '/api/mcp-gateway/upsert') {
        const input = decode(mcpGatewayUpsertSchema, raw)
        const server = s.mcpGateway.upsert(input)
        s.store.bumpRevision()
        return { server }
      }
      if (path === '/api/mcp-gateway/remove') {
        const { id } = decode(idReq, raw)
        const removed = s.mcpGateway.remove(id)
        if (!removed) throw new HttpError(404, 'MCP gateway server not found.')
        s.store.bumpRevision()
        return { ok: true }
      }
      if (path === '/api/mcp-gateway/import/discover') {
        const input = decode(discoverReq, raw)
        const existingNames = new Set(s.mcpGateway.list().map((srv) => srv.name))
        const candidates = discoverExternalMcpConfigs({
          ...(input.projectDir ? { projectDir: input.projectDir } : {}),
          existingNames,
        })
        return { candidates }
      }
      if (path === '/api/mcp-gateway/import/apply') {
        const input = decode(importApplyReq, raw)
        const imported: McpGatewayServer[] = []
        for (const item of input.servers) {
          imported.push(s.mcpGateway.upsert(item))
        }
        s.store.bumpRevision()
        return { imported }
      }
      if (path === '/api/mcp-gateway/probe') {
        const input = decode(mcpServerProbeRequestSchema, raw)
        return yield* serviceResult(probeMcpServer(input))
      }
      if (path === '/api/mcp-gateway/reconnect') {
        const input = decode(reconnectReq, raw && typeof raw === 'object' ? raw : {})
        s.mcpGateway.resetPinnedToolDefinitions(input.name)
        yield* serviceResult(s.mcpApps.reconnectServer(input.name))
        s.store.bumpRevision()
        return { ok: true, reconnectedAt: new Date().toISOString() }
      }
      if (path === '/api/mcp-gateway/pruning') {
        const payload = raw as {
          id?: string
          policy?: {
            enabled?: boolean
            allowedTools?: string[]
            deniedTools?: string[]
            maxDescriptionChars?: number
            maxInlineResponseBytes?: number
          } | null
        }
        if (!payload?.id || typeof payload.id !== 'string') {
          throw new HttpError(400, 'Provide server id.')
        }
        if (payload.policy !== undefined) {
          s.mcpGateway.setToolPruningPolicy(payload.id, payload.policy)
        }
        return {
          id: payload.id,
          policy: s.mcpGateway.getToolPruningPolicy(payload.id) ?? null,
        }
      }
      throw new HttpError(404, 'Unknown MCP gateway endpoint.')
    }),
  )
}

/** Handle direct Streamable HTTP MCP proxy requests at `/api/mcp/up/:id`.
 * Authenticates either a scoped MCP gateway session bearer or a paired owner token. */
export async function handleMcpGatewayUpstream(
  s: Services,
  request: IncomingMessage,
  response: ServerResponse,
  serverId: string,
): Promise<void> {
  if (!s.preferences.get().enableMcpGateway) {
    response.statusCode = 403
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ error: 'MCP gateway is disabled in runtime preferences.' }))
    return
  }
  const authHeader = request.headers.authorization ?? ''
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
  if (!bearer) {
    response.statusCode = 401
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ error: 'Missing MCP gateway bearer token.' }))
    return
  }
  const session = s.mcpGateway.validateSessionToken(bearer)
  if (!session) {
    try {
      s.devices.authenticate(bearer)
    } catch {
      response.statusCode = 401
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ error: 'Invalid MCP gateway bearer token.' }))
      return
    }
  }
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of request) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > 4 * 1024 * 1024) {
      response.statusCode = 413
      response.end(JSON.stringify({ error: 'MCP request body too large.' }))
      return
    }
    chunks.push(buf)
  }
  try {
    const gatewayServer = s.mcpGateway.get(serverId)
    if (gatewayServer) {
      const poolAllowed =
        s.preferences.get().enableMcpConnectionPooling && s.mcpGateway.isPoolEnabled(serverId)
      s.mcpGateway.acquirePooledConnection({
        serverId: gatewayServer.id,
        url: gatewayServer.upstreamUrl,
        authFingerprint: `${gatewayServer.authSource}:${gatewayServer.secretRef ?? ''}`,
        threadId: session?.taskId ?? 'owner',
        statefulSession: !poolAllowed,
      })
    }
    const result = await s.mcpGateway.proxyRequest({
      serverId,
      method: request.method ?? 'POST',
      headers: request.headers,
      body: Buffer.concat(chunks),
      resolveCredential: async (server) => {
        if (server.authSource === 'env' && server.secretRef) {
          return process.env[server.secretRef]
        }
        if (server.authSource === 'vault' && server.secretRef) {
          if (server.secretRef.startsWith('env:')) {
            return process.env[server.secretRef.slice(4)]
          }
          return process.env[server.secretRef]
        }
        if (server.authSource === 'oauth') {
          return s.mcpApps.oauth.accessToken({
            name: server.name,
            url: server.upstreamUrl,
          })
        }
        return undefined
      },
    })
    response.statusCode = result.status
    for (const [k, v] of Object.entries(result.headers)) {
      response.setHeader(k, v)
    }
    response.end(result.body)
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 502
    response.statusCode = status
    response.setHeader('content-type', 'application/json')
    response.end(
      JSON.stringify({ error: err instanceof Error ? err.message : 'MCP gateway error' }),
    )
  }
}
