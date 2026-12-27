import type { IncomingMessage, ServerResponse } from 'node:http'
import { Effect, Schema } from 'effect'
import {
  decode,
  maxValue,
  mcpGatewayUpsertSchema,
  minValue,
  mutableArray,
  mutableStruct,
  type McpGatewayServer,
} from '@dovo/protocol'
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
