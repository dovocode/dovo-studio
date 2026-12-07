import type { IncomingMessage, ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import { noStudioTools } from '@dovo/protocol/agent-tools'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { Services } from '../services.js'
import { HttpError } from '../errors.js'
import { isMcpTransportSecret, isRunToken } from '../auth/run-credentials.js'
import { body } from '../http/support/body.js'
import { CodeResults } from './code-results.js'
import { createTaskToolsMcpServer } from './mcp-server.js'

const sessionStates = new Map<
  string,
  { terminals: Set<string>; codeResults: CodeResults; touchedAt: number }
>()

function sessionStateFor(scopeKey: string) {
  const now = Date.now()
  let state = sessionStates.get(scopeKey)
  if (!state) {
    if (sessionStates.size >= 128) {
      for (const [key, entry] of sessionStates) {
        if (now - entry.touchedAt > 60 * 60 * 1000) sessionStates.delete(key)
      }
      if (sessionStates.size >= 128) {
        const oldest = sessionStates.keys().next().value
        if (oldest) sessionStates.delete(oldest)
      }
    }
    state = { terminals: new Set<string>(), codeResults: new CodeResults(), touchedAt: now }
    sessionStates.set(scopeKey, state)
  } else {
    state.touchedAt = now
  }
  return state
}

function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false
  const normalized = address.toLowerCase()
  const ipv4 = normalized.replace(/^::ffff:/, '')
  return normalized === '::1' || (isIP(ipv4) === 4 && ipv4.startsWith('127.'))
}

/**
 * Handle a loopback-only, run-credential-authenticated Streamable HTTP MCP request directly in the
 * runtime process with full tool parity to `agent-tools/server.ts`, eliminating per-thread Node.js
 * subprocess spawn latency (~345ms) for host harnesses.
 */
export async function handleAgentToolsMcpRequest(
  services: Services,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  if (!isLoopbackAddress(request.socket.remoteAddress))
    throw new HttpError(403, 'In-process agent tools MCP is restricted to loopback connections')

  const authorization = request.headers.authorization
  const rawToken = authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : ''
  const expectedTaskId =
    typeof request.headers['x-dovo-task-id'] === 'string'
      ? request.headers['x-dovo-task-id']
      : undefined

  let activeToken: string
  let grant: ReturnType<Services['runCredentials']['authenticate']>
  if (rawToken && isMcpTransportSecret(rawToken)) {
    const resolved = services.runCredentials.authenticateTransport(rawToken, expectedTaskId)
    activeToken = resolved.token
    grant = resolved.grant
  } else if (rawToken && isRunToken(rawToken)) {
    grant = services.runCredentials.authenticate(rawToken)
    if (expectedTaskId && expectedTaskId !== grant.taskId)
      throw new HttpError(403, 'Task header does not match this agent run credential')
    activeToken = rawToken
  } else {
    throw new HttpError(401, 'A valid active agent run token is required')
  }

  const host = request.headers.host
  if (!host) throw new HttpError(400, 'Missing Host header for in-process MCP request')
  const address = `http://${host}`
  const parsedBody = request.method === 'POST' ? await body(request, 2 * 1024 * 1024) : undefined
  const parentRunId = grant.bindingId ?? grant.runId
  const state = sessionStateFor(`${grant.taskId}:${parentRunId}`)

  const server = createTaskToolsMcpServer({
    taskId: grant.taskId,
    address,
    token: activeToken,
    parentRunId,
    readOnly: grant.readOnly || grant.sandboxMode === 'read-only',
    terminalsDisabled: !!grant.sandboxMode && grant.sandboxMode !== 'danger-full-access',
    memoryScopes: grant.memoryScopes,
    deviceHubEnabled: grant.deviceHub,
    studioTools: grant.studioTools ?? noStudioTools(),
    linkedProjectsEnabled: grant.linkedProjects ?? true,
    artifactsEnabled: grant.artifacts,
    pipelineWatchingEnabled: grant.pipelineWatching,
    pullRequestWatchingEnabled: grant.pullRequestWatching,
    skillsEnabled: grant.skillsEnabled ?? (grant.skills?.length ?? 0) > 0,
    compactToolsEnabled: grant.compactTools ?? false,
    terminals: state.terminals,
    codeResults: state.codeResults,
  })
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
  try {
    await server.connect(transport)
    await transport.handleRequest(request, response, parsedBody)
  } finally {
    await transport.close().catch(() => undefined)
    await server.close().catch(() => undefined)
  }
}
