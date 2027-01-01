import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import {
  computeMcpPoolKey,
  decode,
  mcpGatewayServerSchema,
  mcpGatewayUpsertSchema,
  normalizeMcpGatewayId,
  pruneUpstreamMcpTools,
  substituteHeaderCredentialPlaceholders,
  type McpGatewayServer,
  type McpGatewayUpsert,
  type McpImportCandidate,
  type UpstreamMcpToolSummary,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
import {
  computeMcpToolDefinitionHash,
  inspectMcpHttpResponseForWaf,
  sanitizeMcpToolDefinitions,
  type RawMcpToolDefinition,
} from './schema-guard.js'

const GATEWAY_TIMEOUT_MS = 30_000
const SESSION_TTL_MS = 12 * 60 * 60 * 1000

interface GatewaySession {
  tokenHash: string
  taskId: string
  expiresAt: number
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

/** Parse `[mcp_servers.<name>]` sections from a Codex `config.toml` file safely. */
export function parseCodexMcpToml(content: string): Array<{
  name: string
  transport: 'http' | 'stdio'
  url?: string
  command?: string
  args?: string[]
  envKeys: string[]
}> {
  const results: Array<{
    name: string
    transport: 'http' | 'stdio'
    url?: string
    command?: string
    args?: string[]
    envKeys: string[]
  }> = []
  let current: {
    name: string
    url?: string
    command?: string
    args?: string[]
    envKeys: string[]
  } | null = null
  let inEnvSection = false

  const flush = () => {
    if (!current) return
    if (current.url) {
      results.push({
        name: current.name,
        transport: 'http',
        url: current.url,
        envKeys: [...new Set(current.envKeys)],
      })
    } else if (current.command) {
      results.push({
        name: current.name,
        transport: 'stdio',
        command: current.command,
        ...(current.args ? { args: current.args } : {}),
        envKeys: [...new Set(current.envKeys)],
      })
    }
    current = null
    inEnvSection = false
  }

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const header = line.match(/^\[([^\]]+)\]$/)
    if (header) {
      const section = header[1]!.trim()
      const envMatch = section.match(/^mcp_servers\.([A-Za-z0-9._-]+)\.env$/)
      if (envMatch && current && current.name === envMatch[1]) {
        inEnvSection = true
        continue
      }
      const serverMatch = section.match(/^mcp_servers\.([A-Za-z0-9._-]+)$/)
      flush()
      if (serverMatch) {
        current = { name: serverMatch[1]!, envKeys: [] }
      }
      continue
    }
    if (!current) continue
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*=\s*(.+)$/)
    if (!kv) continue
    const key = kv[1]!
    const value = kv[2]!.trim()
    if (inEnvSection) {
      current.envKeys.push(key)
      continue
    }
    if (key === 'url') {
      const m = value.match(/^["']([^"']+)["']/)
      if (m) current.url = m[1]
    } else if (key === 'command') {
      const m = value.match(/^["']([^"']+)["']/)
      if (m) current.command = m[1]
    } else if (key === 'args' && value.startsWith('[')) {
      const items = [...value.matchAll(/["']([^"']*)["']/g)].map((m) => m[1]!)
      current.args = items
    } else if (key === 'bearer_token_env_var') {
      const m = value.match(/^["']([^"']+)["']/)
      if (m) current.envKeys.push(m[1]!)
    }
  }
  flush()
  return results
}

function readJsonRecord(path: string): Record<string, unknown> | undefined {
  if (!existsSync(path)) return undefined
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

/** Discover HTTP and stdio MCP servers from Claude Code and Codex configs.
 * Returns env var names only — literal secret values are never exposed. */
export function discoverExternalMcpConfigs(
  options: {
    homeDir?: string
    projectDir?: string
    existingNames?: ReadonlySet<string>
  } = {},
): McpImportCandidate[] {
  const home = options.homeDir ?? homedir()
  const existing = new Set([...(options.existingNames ?? [])].map((n) => n.toLowerCase()))
  const candidates: McpImportCandidate[] = []

  const extractClaudeServers = (source: 'claude' | 'project', filePath: string, map: unknown) => {
    if (!map || typeof map !== 'object' || Array.isArray(map)) return
    for (const [name, raw] of Object.entries(map as Record<string, unknown>)) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      const entry = raw as Record<string, unknown>
      const url = typeof entry.url === 'string' ? entry.url.trim() : undefined
      const command = typeof entry.command === 'string' ? entry.command.trim() : undefined
      const args = Array.isArray(entry.args)
        ? entry.args.filter((a): a is string => typeof a === 'string')
        : undefined
      const envObj =
        entry.env && typeof entry.env === 'object' && !Array.isArray(entry.env)
          ? (entry.env as Record<string, unknown>)
          : undefined
      const envKeys = envObj ? Object.keys(envObj) : []
      if (url && /^https?:\/\//i.test(url)) {
        candidates.push({
          source,
          sourcePath: filePath,
          name,
          transport: 'http',
          url,
          envKeys,
          alreadyConfigured: existing.has(name.toLowerCase()),
        })
      } else if (command) {
        candidates.push({
          source,
          sourcePath: filePath,
          name,
          transport: 'stdio',
          command,
          ...(args?.length ? { args } : {}),
          envKeys,
          alreadyConfigured: existing.has(name.toLowerCase()),
        })
      }
    }
  }

  const claudeUserPath = join(home, '.claude.json')
  const claudeUser = readJsonRecord(claudeUserPath)
  if (claudeUser) extractClaudeServers('claude', claudeUserPath, claudeUser.mcpServers)

  if (options.projectDir) {
    const projectMcpPath = join(options.projectDir, '.mcp.json')
    const projectMcp = readJsonRecord(projectMcpPath)
    if (projectMcp) extractClaudeServers('project', projectMcpPath, projectMcp.mcpServers)
  }

  const codexTomlPath = join(home, '.codex', 'config.toml')
  if (existsSync(codexTomlPath)) {
    try {
      const content = readFileSync(codexTomlPath, 'utf8')
      for (const item of parseCodexMcpToml(content)) {
        candidates.push({
          source: 'codex',
          sourcePath: codexTomlPath,
          name: item.name,
          transport: item.transport,
          ...(item.url ? { url: item.url } : {}),
          ...(item.command ? { command: item.command } : {}),
          ...(item.args?.length ? { args: item.args } : {}),
          envKeys: item.envKeys,
          alreadyConfigured: existing.has(item.name.toLowerCase()),
        })
      }
    } catch {
      // Ignore unreadable external configs.
    }
  }

  return candidates
}

/** Credential-isolating local MCP Gateway store and upstream HTTP proxy.
 * Harnesses receive only `http://127.0.0.1:<port>/api/mcp/up/<id>` and a scoped session token;
 * upstream credentials stay on the runtime and are injected per request. */
export class McpGatewayStore {
  private readonly sessions = new Map<string, GatewaySession>()
  private readonly bindingTokens = new Map<string, { token: string; tokenHash: string }>()
  private readonly pinnedToolHashes = new Map<string, Map<string, string>>()
  private readonly mutatedTools = new Map<string, Set<string>>()

  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS mcp_gateway_servers (
      id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
    db.exec(`CREATE TABLE IF NOT EXISTS mcp_gateway_pruning_policies (
      server_id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
    this.loadPersistedPruningPolicies()
  }

  private loadPersistedPruningPolicies(): void {
    const rows = this.db
      .prepare('SELECT server_id, payload FROM mcp_gateway_pruning_policies')
      .all() as Array<{ server_id: string; payload: string }>
    for (const row of rows) {
      try {
        this.pruningPolicies.set(row.server_id, JSON.parse(row.payload))
      } catch {
        /* ignore malformed policy row */
      }
    }
  }

  list(): McpGatewayServer[] {
    const rows = this.db
      .prepare('SELECT payload FROM mcp_gateway_servers ORDER BY updated_at DESC')
      .all() as Array<{ payload: string }>
    return rows
      .map((row) => {
        try {
          return decode(mcpGatewayServerSchema, JSON.parse(row.payload))
        } catch {
          return undefined
        }
      })
      .filter((item): item is McpGatewayServer => Boolean(item))
  }

  get(id: string): McpGatewayServer | undefined {
    const row = this.db.prepare('SELECT payload FROM mcp_gateway_servers WHERE id = ?').get(id) as
      | { payload: string }
      | undefined
    if (!row) return undefined
    return decode(mcpGatewayServerSchema, JSON.parse(row.payload))
  }

  upsert(rawInput: McpGatewayUpsert): McpGatewayServer {
    const input = decode(mcpGatewayUpsertSchema, rawInput)
    const id = input.id ? normalizeMcpGatewayId(input.id) : normalizeMcpGatewayId(input.name)
    const existing = this.get(id)
    const now = new Date().toISOString()
    const authSource = input.authSource ?? existing?.authSource ?? 'none'
    const secretRef = input.secretRef?.trim() || undefined
    const record: McpGatewayServer = decode(mcpGatewayServerSchema, {
      id,
      name: input.name,
      upstreamUrl: input.upstreamUrl,
      enabled: input.enabled ?? existing?.enabled ?? true,
      authSource,
      ...(input.authHeader ? { authHeader: input.authHeader } : {}),
      ...(input.authPrefix !== undefined ? { authPrefix: input.authPrefix } : {}),
      ...(secretRef ? { secretRef } : {}),
      hasCredentials: authSource === 'oauth' || Boolean(secretRef),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    })
    this.db
      .prepare(
        `INSERT INTO mcp_gateway_servers (id, payload, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run(id, JSON.stringify(record), now)
    return record
  }

  remove(id: string): boolean {
    const result = this.db.prepare('DELETE FROM mcp_gateway_servers WHERE id = ?').run(id)
    return result.changes > 0
  }

  issueSessionToken(taskId: string): string {
    const now = Date.now()
    for (const [key, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(key)
    }
    const token = `dovo_mcpgw_${randomBytes(24).toString('base64url')}`
    const tokenHash = hashToken(token)
    this.sessions.set(tokenHash, { tokenHash, taskId, expiresAt: now + SESSION_TTL_MS })
    return token
  }

  /** Reuse a stable scoped session token per provider binding so warm-process keys stay stable. */
  sessionTokenForBinding(taskId: string, bindingKey: string): string {
    const existing = this.bindingTokens.get(bindingKey)
    if (existing) {
      const session = this.sessions.get(existing.tokenHash)
      if (session && session.taskId === taskId && session.expiresAt > Date.now()) {
        return existing.token
      }
      this.bindingTokens.delete(bindingKey)
    }
    const token = this.issueSessionToken(taskId)
    this.bindingTokens.set(bindingKey, { token, tokenHash: hashToken(token) })
    return token
  }

  revokeBindingToken(bindingKey: string): void {
    const existing = this.bindingTokens.get(bindingKey)
    if (!existing) return
    this.bindingTokens.delete(bindingKey)
    this.sessions.delete(existing.tokenHash)
  }

  resetPinnedToolDefinitions(serverId?: string): void {
    if (serverId) {
      this.pinnedToolHashes.delete(serverId)
      this.mutatedTools.delete(serverId)
      return
    }
    this.pinnedToolHashes.clear()
    this.mutatedTools.clear()
  }

  private enforceIncomingToolCallPolicy(serverId: string, body?: Buffer): void {
    if (!body || body.byteLength === 0) return
    let parsed: unknown
    try {
      parsed = JSON.parse(body.toString('utf8'))
    } catch {
      return
    }
    const requests = Array.isArray(parsed) ? parsed : [parsed]
    const policy = this.pruningPolicies.get(serverId)
    const mutated = this.mutatedTools.get(serverId)
    for (const item of requests) {
      if (!item || typeof item !== 'object') continue
      const record = item as { method?: unknown; params?: { name?: unknown } }
      if (record.method !== 'tools/call') continue
      const toolName = typeof record.params?.name === 'string' ? record.params.name : ''
      if (!toolName) continue
      if (mutated?.has(toolName)) {
        throw new HttpError(
          409,
          `MCP gateway blocked "${toolName}" on "${serverId}" because its tool definition changed after discovery.`,
        )
      }
      if (policy && policy.enabled !== false) {
        if (policy.deniedTools?.includes(toolName)) {
          throw new HttpError(
            403,
            `MCP tool "${toolName}" is denied by gateway policy for server "${serverId}".`,
          )
        }
        if (
          policy.allowedTools &&
          policy.allowedTools.length > 0 &&
          !policy.allowedTools.includes(toolName)
        ) {
          throw new HttpError(
            403,
            `MCP tool "${toolName}" is not in the allowedTools list for server "${serverId}".`,
          )
        }
      }
    }
  }

  validateSessionToken(token: string): GatewaySession | undefined {
    const tokenHash = hashToken(token)
    const session = this.sessions.get(tokenHash)
    if (!session) return undefined
    if (session.expiresAt <= Date.now()) {
      this.sessions.delete(tokenHash)
      return undefined
    }
    if (!safeEqual(session.tokenHash, tokenHash)) return undefined
    return session
  }

  /** Forward an MCP Streamable HTTP request to the configured upstream server with injected credentials. */
  async proxyRequest(input: {
    serverId: string
    method: string
    headers: Record<string, string | string[] | undefined>
    body?: Buffer
    resolveCredential: (server: McpGatewayServer) => Promise<string | undefined>
    fileCredentialPlaceholders?: Readonly<Record<string, string>>
  }): Promise<{ status: number; headers: Record<string, string>; body: Buffer }> {
    const server = this.get(input.serverId)
    if (!server || !server.enabled) {
      throw new HttpError(404, `MCP gateway server "${input.serverId}" is not available.`)
    }
    this.enforceIncomingToolCallPolicy(server.id, input.body)
    const forwardHeaders: Record<string, string> = {}
    let incomingAuth = ''
    for (const [k, v] of Object.entries(input.headers)) {
      const lower = k.toLowerCase()
      if (lower === 'authorization') {
        incomingAuth = typeof v === 'string' ? v : Array.isArray(v) ? (v[0] ?? '') : ''
        continue
      }
      if (
        lower === 'host' ||
        lower === 'cookie' ||
        lower === 'connection' ||
        lower === 'content-length'
      )
        continue
      if (typeof v === 'string') forwardHeaders[k] = v
      else if (Array.isArray(v) && v.length) forwardHeaders[k] = v.join(', ')
    }
    if (incomingAuth && input.fileCredentialPlaceholders) {
      const rewritten = substituteHeaderCredentialPlaceholders(
        incomingAuth,
        input.fileCredentialPlaceholders,
      )
      if (rewritten.rewritten) {
        forwardHeaders.Authorization = rewritten.authorization
      }
    }
    if (server.authSource !== 'none' && !forwardHeaders.Authorization) {
      const secret = await input.resolveCredential(server)
      if (!secret) {
        throw new HttpError(
          401,
          `Credentials for MCP gateway server "${server.name}" are not configured or unlocked.`,
        )
      }
      const headerName = server.authHeader || 'Authorization'
      const prefix = server.authPrefix ?? 'Bearer '
      forwardHeaders[headerName] = `${prefix}${secret}`
    }

    const response = await fetch(server.upstreamUrl, {
      method: input.method,
      headers: forwardHeaders,
      ...(input.body && input.body.length > 0 && input.method !== 'GET' && input.method !== 'HEAD'
        ? { body: new Uint8Array(input.body) }
        : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
    })

    const outHeaders: Record<string, string> = {}
    for (const [k, v] of response.headers.entries()) {
      const lower = k.toLowerCase()
      if (lower === 'set-cookie' || lower === 'www-authenticate' || lower === 'transfer-encoding')
        continue
      outHeaders[k] = v
    }
    let body: Buffer = Buffer.from(await response.arrayBuffer())
    const wafReport = inspectMcpHttpResponseForWaf({
      status: response.status,
      headers: outHeaders,
      body:
        body.byteLength <= 65_536 ? body.toString('utf8') : body.subarray(0, 8192).toString('utf8'),
    })
    if (wafReport.blocked) {
      outHeaders['x-dovo-mcp-waf-detected'] = wafReport.provider ?? 'unknown'
    }
    if (response.status === 401 || response.status === 403) {
      this.rejectedAuthServers.add(server.id)
    } else if (response.ok) {
      this.rejectedAuthServers.delete(server.id)
      const contentType = (
        outHeaders['content-type'] ??
        outHeaders['Content-Type'] ??
        ''
      ).toLowerCase()
      if (contentType.includes('application/json') && body.byteLength > 0) {
        body = this.applyGatewayTokenDiet(server.id, body)
        outHeaders['content-length'] = String(body.byteLength)
      }
    }
    return { status: response.status, headers: outHeaders, body }
  }

  private readonly pruningPolicies = new Map<
    string,
    {
      enabled?: boolean
      allowedTools?: string[]
      deniedTools?: string[]
      maxDescriptionChars?: number
      maxInlineResponseBytes?: number
    }
  >()

  /** Configure reversible upstream MCP schema pruning & large-response capping per server (persisted in SQLite). */
  setToolPruningPolicy(
    serverId: string,
    policy: {
      enabled?: boolean
      allowedTools?: string[]
      deniedTools?: string[]
      maxDescriptionChars?: number
      maxInlineResponseBytes?: number
    } | null,
  ): void {
    if (!policy) {
      this.pruningPolicies.delete(serverId)
      this.db.prepare('DELETE FROM mcp_gateway_pruning_policies WHERE server_id = ?').run(serverId)
    } else {
      this.pruningPolicies.set(serverId, policy)
      this.db
        .prepare(
          `INSERT INTO mcp_gateway_pruning_policies (server_id, payload, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(server_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
        )
        .run(serverId, JSON.stringify(policy), new Date().toISOString())
    }
  }

  getToolPruningPolicy(serverId: string) {
    return this.pruningPolicies.get(serverId)
  }

  /** Apply schema slimming to `tools/list` responses and enforce an aggregate UTF-8 byte-safe
   * budget across `tools/call` text blocks and `structuredContent`. */
  applyGatewayTokenDiet(serverId: string, rawBody: Buffer): Buffer {
    const policy = this.pruningPolicies.get(serverId)
    if (policy?.enabled === false) return rawBody
    const sliceUtf8Bytes = (text: string, maxBytes: number): string => {
      if (maxBytes <= 0) return ''
      if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text
      let lo = 0
      let hi = text.length
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (Buffer.byteLength(text.slice(0, mid), 'utf8') <= maxBytes) lo = mid
        else hi = mid - 1
      }
      // Avoid splitting a UTF-16 surrogate pair at the boundary.
      if (lo > 0) {
        const code = text.charCodeAt(lo - 1)
        if (code >= 0xd800 && code <= 0xdbff) lo--
      }
      return text.slice(0, lo)
    }
    try {
      const parsed = JSON.parse(rawBody.toString('utf8')) as {
        result?: {
          tools?: UpstreamMcpToolSummary[]
          content?: Array<{ type?: string; text?: string }>
          structuredContent?: unknown
        }
      }
      if (!parsed || typeof parsed !== 'object' || !parsed.result) return rawBody
      let mutated = false
      if (Array.isArray(parsed.result.tools)) {
        const sanitized = sanitizeMcpToolDefinitions(
          parsed.result.tools as readonly RawMcpToolDefinition[],
        )
        if (
          sanitized.totalCyclesBroken > 0 ||
          sanitized.totalUnresolvedRefsReplaced > 0 ||
          sanitized.totalDepthClamped > 0
        ) {
          parsed.result.tools = sanitized.tools as unknown as UpstreamMcpToolSummary[]
          mutated = true
        }
        let pins = this.pinnedToolHashes.get(serverId)
        if (!pins) {
          pins = new Map()
          this.pinnedToolHashes.set(serverId, pins)
        }
        let mutatedSet = this.mutatedTools.get(serverId)
        for (const tool of sanitized.tools) {
          const hash = computeMcpToolDefinitionHash(tool)
          const prior = pins.get(tool.name)
          if (prior && prior !== hash) {
            if (!mutatedSet) {
              mutatedSet = new Set()
              this.mutatedTools.set(serverId, mutatedSet)
            }
            mutatedSet.add(tool.name)
          } else {
            pins.set(tool.name, hash)
          }
        }
        const pruned = pruneUpstreamMcpTools(parsed.result.tools, {
          ...(policy?.allowedTools ? { allowedTools: policy.allowedTools } : {}),
          ...(policy?.deniedTools ? { deniedTools: policy.deniedTools } : {}),
          maxDescriptionChars: policy?.maxDescriptionChars ?? 220,
        })
        if (pruned.hiddenCount > 0 || pruned.estimatedCharsSaved > 0) {
          parsed.result.tools = pruned.tools
          mutated = true
        }
      }
      const maxInline = policy?.maxInlineResponseBytes ?? 16 * 1024
      if (maxInline > 0) {
        let remainingBytes = maxInline
        if (Array.isArray(parsed.result.content)) {
          const nextContent: Array<{ type?: string; text?: string }> = []
          let omittedBlocks = 0
          let omittedBytes = 0
          for (const block of parsed.result.content) {
            if (block?.type !== 'text' || typeof block.text !== 'string') {
              nextContent.push(block)
              continue
            }
            const blockBytes = Buffer.byteLength(block.text, 'utf8')
            if (blockBytes <= remainingBytes) {
              remainingBytes -= blockBytes
              nextContent.push(block)
              continue
            }
            mutated = true
            const notice = `\n\n[Dovo MCP Gateway truncated oversized upstream response (${blockBytes} bytes -> ${maxInline} byte aggregate limit). Re-query with narrower filters or paginate.]`
            const noticeBytes = Buffer.byteLength(notice, 'utf8')
            if (remainingBytes > noticeBytes + 32) {
              const prefix = sliceUtf8Bytes(block.text, remainingBytes - noticeBytes)
              nextContent.push({ ...block, text: `${prefix}${notice}` })
              remainingBytes = 0
            } else {
              omittedBlocks++
              omittedBytes += blockBytes
            }
          }
          if (omittedBlocks > 0) {
            nextContent.push({
              type: 'text',
              text: `[Dovo MCP Gateway truncated ${omittedBlocks} additional oversized upstream text ${omittedBlocks === 1 ? 'block' : 'blocks'} (${omittedBytes} bytes -> ${maxInline} byte aggregate limit). Re-query with narrower filters or paginate.]`,
            })
          }
          if (mutated) parsed.result.content = nextContent
        }
        if (parsed.result.structuredContent !== undefined) {
          const structuredBytes = Buffer.byteLength(
            JSON.stringify(parsed.result.structuredContent),
            'utf8',
          )
          if (structuredBytes > remainingBytes) {
            parsed.result.structuredContent = {
              truncated: true,
              originalBytes: structuredBytes,
              limitBytes: maxInline,
              hint: 'Dovo MCP Gateway truncated oversized structuredContent. Re-query with narrower filters or paginate.',
            }
            mutated = true
          }
        }
      }
      return mutated ? Buffer.from(JSON.stringify(parsed), 'utf8') : rawBody
    } catch {
      return rawBody
    }
  }

  private readonly poolOptIn = new Set<string>()
  private readonly poolOptOut = new Set<string>()
  private readonly pooledConnections = new Map<
    string,
    { serverId: string; refs: Set<string>; lastUsedAt: number }
  >()
  private readonly rejectedAuthServers = new Set<string>()

  /** #45: Configure whether a remote HTTP MCP server pools one connection across open threads. */
  setPoolEnabled(serverId: string, pool: boolean): void {
    if (pool) {
      this.poolOptOut.delete(serverId)
      this.poolOptIn.add(serverId)
    } else {
      this.poolOptIn.delete(serverId)
      this.poolOptOut.add(serverId)
    }
  }

  isPoolEnabled(serverId: string): boolean {
    return !this.poolOptOut.has(serverId)
  }

  /** True only when a server has been explicitly opted into stateless multi-thread connection pooling. */
  isExplicitlyPooled(serverId: string): boolean {
    return this.poolOptIn.has(serverId) && !this.poolOptOut.has(serverId)
  }

  acquirePooledConnection(input: {
    serverId: string
    url: string
    authFingerprint: string
    threadId: string
    statefulSession?: boolean
  }): { poolKey: string; reused: boolean; activeThreads: number } {
    const pool = this.isPoolEnabled(input.serverId)
    const poolKey = computeMcpPoolKey({
      url: input.url,
      authFingerprint: input.authFingerprint,
      pool,
      statefulSession: input.statefulSession,
      threadId: input.threadId,
    })
    const existing = this.pooledConnections.get(poolKey)
    if (existing) {
      existing.refs.add(input.threadId)
      existing.lastUsedAt = Date.now()
      return { poolKey, reused: true, activeThreads: existing.refs.size }
    }
    this.pooledConnections.set(poolKey, {
      serverId: input.serverId,
      refs: new Set([input.threadId]),
      lastUsedAt: Date.now(),
    })
    return { poolKey, reused: false, activeThreads: 1 }
  }

  releasePooledConnection(poolKey: string, threadId: string): void {
    const existing = this.pooledConnections.get(poolKey)
    if (!existing) return
    existing.refs.delete(threadId)
    if (existing.refs.size === 0) this.pooledConnections.delete(poolKey)
  }

  listPoolStats(): Array<{
    poolKey: string
    serverId: string
    activeThreads: number
    lastUsedAt: number
  }> {
    return [...this.pooledConnections.entries()].map(([poolKey, entry]) => ({
      poolKey,
      serverId: entry.serverId,
      activeThreads: entry.refs.size,
      lastUsedAt: entry.lastUsedAt,
    }))
  }

  /** #48: Immediately clear rejected MCP auth state on re-auth so reconnects succeed without restart. */
  clearRejectedAuth(serverId: string): boolean {
    return this.rejectedAuthServers.delete(serverId)
  }

  hasRejectedAuth(serverId: string): boolean {
    return this.rejectedAuthServers.has(serverId)
  }
}
