import type { McpActionReceiptStore } from '../storage/mcp-action-receipts.js'
import { AppToolViews, appViewTools } from './views.js'
import { A2uiApps } from './a2ui.js'
import { isA2uiApp } from '@dovo/protocol'
import { startPolling } from '@dovo/client-runtime'
import { runtimeOperation } from '../errors.js'
import { processEnvironment } from '../process.js'
import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { proxyServer } from './proxy-server.js'
import type Database from 'better-sqlite3'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import { DiagnosticStdioTransport } from './stdio-transport.js'
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { mcpHttpOptions, mcpHttpCall } from './http-transport.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import {
  McpError,
  ErrorCode,
  ResultSchema,
  CallToolResultSchema,
  CallToolRequestSchema,
  ListToolsResultSchema,
  GetPromptRequestSchema,
  ToolListChangedNotificationSchema,
  ResourceListChangedNotificationSchema,
  PromptListChangedNotificationSchema,
  type Tool,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js'
import {
  discoverMcpServerSkills,
  type DiscoveredMcpSkillPayload,
} from '../agents/catalogs/mcp-skills-discovery.js'
import {
  decode,
  mcpAppSchema,
  resolveTaskAgent,
  permissionPolicyReadOnly,
  effectivePermissionPolicy,
  containerSandboxEnabled,
  samePermissionPolicy,
  type McpServer,
  type ThreadMcpOAuthWarning,
  type McpAutomationEvent,
  type Agent,
  type McpApp,
  type ArtifactFeedQuery,
  artifactFeedSelect,
  ARTIFACT_FEED_MAX_BYTES,
} from '@dovo/protocol'
import { mcpHeaders, mcpServerEnvironment } from '../agents/configuration/mcp-settings.js'
import type { WorkspaceStore } from '../storage/workspace.js'
import type { Activity } from '../storage/activity.js'
import type { Approvals } from '../agents/execution/approvals.js'
import type { RunPolicy } from '../auth/run-credentials.js'
import { activeTurnAgent } from '../agent-tools/code-access.js'
import { HttpError } from '../errors.js'
import { mcpEventsCommand, McpEventSubscriptions } from '../mcp-events/subscriptions.js'
import { McpEventsClient } from '../mcp-events/client.js'
import { McpOAuth } from '../mcp-oauth/oauth.js'
import type { McpGatewayStore } from '../mcp-oauth/gateway.js'
import {
  computeMcpToolDefinitionHash,
  sanitizeMcpToolDefinitions,
  type RawMcpToolDefinition,
} from '../mcp-oauth/schema-guard.js'
import { threadContainerSandbox } from '../sandbox/thread-terminal.js'
import {
  object,
  appUri,
  visibleTo,
  embeddedUiResources,
  htmlResource,
  isAppMime,
  MAX_APP_BYTES,
} from './resources.js'

type Session = {
  client: Client
  transport: Transport
  tools: Tool[]
  pinnedToolHashes: Map<string, string>
  mutatedTools: Set<string>
  key: string
  taskId: string
  threadIds: Set<string>
  poolKey?: string
  pooled?: boolean
  server: string
  toolsDirty: boolean
  /** Outstanding leases; only unleased sessions may be retired. */
  busy: number
  lastUsed: number
  closed: boolean
}
type Reservation = { opening: Promise<Session>; waiters: number }
const MAX_SESSIONS = 64
/** Idle upstream sessions close on the next reconcile and reconnect lazily on demand. */
export const MCP_SESSION_IDLE_MS = 10 * 60_000
type Scope = {
  taskId: string
  server: McpServer
  cwd: string
  permission: Agent['permission']
  approvalPolicy?: Agent['approvalPolicy']
  sandboxMode?: Agent['sandboxMode']
  signal?: AbortSignal
  extensionTools?: boolean
}
type StoredApp = McpApp & { fingerprint: string; cwd: string }
const fingerprint = (server: McpServer) =>
  createHash('sha256').update(JSON.stringify(server)).digest('hex')
/** Owns upstream MCP connections; provider proxies never receive their credentials. */
export class McpApps {
  private a2ui: A2uiApps
  private events: McpEventSubscriptions
  private views = new AppToolViews()
  private sessions = new Map<string, Reservation>()
  private resolved = new Map<string, Session>()
  private mcpGateway?: McpGatewayStore
  private poolingEnabled: () => boolean = () => true
  setConnectionPooling(gateway: McpGatewayStore, isEnabled: () => boolean) {
    this.mcpGateway = gateway
    this.poolingEnabled = isEnabled
  }
  onPoolingPreferenceChanged() {
    for (const session of [...this.resolved.values()]) {
      if (session.pooled === undefined) continue
      const desiredPool =
        this.poolingEnabled() && (this.mcpGateway?.isExplicitlyPooled(session.server) ?? false)
      if (session.pooled !== desiredPool && this.idle(session)) {
        void this.retire(session)
      }
    }
  }
  private closing = new Map<string, Promise<void>>()
  private capacity = MAX_SESSIONS
  private polling?: ReturnType<typeof startPolling>
  start() {
    this.polling ??= startPolling(
      runtimeOperation(() => this.reconcile()),
      { interval: 60_000, onError: (error) => console.error('MCP cleanup failed', error.message) },
    )
  }
  private scopes = new Map<string, Scope>()
  private controller = new AbortController()
  private actions = new Map<
    string,
    { taskId: string; input: string; promise: Promise<unknown>; controller: AbortController }
  >()
  private stopped = false
  /** Outbound MCP OAuth connections owned by this computer. */
  readonly oauth: McpOAuth
  private sendMessage?: (taskId: string, messageId: string, text: string) => Promise<unknown>
  setSendMessage(send: (taskId: string, messageId: string, text: string) => Promise<unknown>) {
    this.sendMessage = send
  }
  context(taskId: string) {
    const rows = this.db
      .prepare('SELECT value FROM documents WHERE id LIKE ?')
      .all(`mcp-app-context:${taskId}:%`)
    return rows
      .slice(-8)
      .map((row) => object(row).value)
      .filter((value): value is string => typeof value === 'string')
      .join('\n')
      .slice(0, 64000)
  }
  constructor(
    private db: Database.Database,
    private store: WorkspaceStore,
    private activity: Activity,
    private approvals: Approvals,
    private runtimeId: string,
    private receipts: McpActionReceiptStore,
  ) {
    db.exec(
      'CREATE TABLE IF NOT EXISTS mcp_apps (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, value TEXT NOT NULL); CREATE INDEX IF NOT EXISTS mcp_apps_task ON mcp_apps(task_id); CREATE TABLE IF NOT EXISTS mcp_app_actions (id TEXT PRIMARY KEY, input TEXT NOT NULL, state TEXT NOT NULL, result TEXT)',
    )
    this.a2ui = new A2uiApps(db, store, activity, approvals)
    this.events = new McpEventSubscriptions(db)
    this.oauth = new McpOAuth(db)
  }
  a2uiCommand(taskId: string, runId: string, input: unknown) {
    return this.a2ui.command(taskId, runId, input)
  }
  setOnMcpEvents(
    listener:
      | ((
          taskId: string,
          subscriptionId: string,
          events: readonly { eventId: string; name: string; timestamp: string; data: unknown }[],
        ) => void)
      | undefined,
  ) {
    this.events.setOnEvents(listener)
  }
  private threadOAuthTargets(taskId: string) {
    const task = this.store.taskSummary(taskId)
    const agent = resolveTaskAgent(task, this.store.get().agents)
    if (!agent || task.replica || task.archived || task.archivedAt) return []
    const servers = this.store
      .taskResources(task, agent)
      .mcpServers.filter((server) => server.enabled && server.transport === 'http' && server.oauth)
    if (!servers.length || containerSandboxEnabled(threadContainerSandbox(this.store, taskId)))
      return []
    return servers.flatMap((server) => {
      const url = URL.parse(server.url)
      if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password)
        return []
      const target = { name: server.name, url: url.href, scope: server.oauth?.scope }
      // A warning binds to the exact saved target and resolved harness on this computer.
      const revision = createHash('sha256')
        .update(JSON.stringify([this.runtimeId, taskId, agent.id, agent.provider, target]))
        .digest('hex')
      return [{ target, revision }]
    })
  }
  threadOAuthWarnings(taskId: string): ThreadMcpOAuthWarning[] {
    return this.threadOAuthTargets(taskId).flatMap(({ target, revision }) =>
      this.oauth.status([target])[0]?.state === 'connected'
        ? []
        : [{ name: target.name, revision }],
    )
  }
  connectThreadOAuth(taskId: string, warning: ThreadMcpOAuthWarning) {
    const entry = this.threadOAuthTargets(taskId).find(
      ({ target, revision }) => target.name === warning.name && revision === warning.revision,
    )
    if (!entry)
      throw new HttpError(409, 'The thread’s MCP configuration changed. Refresh and try again.')
    if (this.oauth.status([entry.target])[0]?.state === 'connected')
      throw new HttpError(409, 'This MCP server is already signed in on this computer.')
    return this.oauth.connect(entry.target)
  }
  proxies(
    taskId: string,
    servers: McpServer[],
    cwd: string,
    permission: Agent['permission'],
    listener: { port: number; host: string },
    signal?: AbortSignal,
    policy?: Pick<Agent, 'approvalPolicy' | 'sandboxMode'>,
  ) {
    const host = listener.host === '0.0.0.0' || listener.host === '::' ? '127.0.0.1' : listener.host
    return servers.map((server) => {
      if (!server.enabled || server.name === 'dovo_task') return server
      const previous = [...this.scopes.entries()].find(
        ([, scope]) =>
          scope.taskId === taskId &&
          fingerprint(scope.server) === fingerprint(server) &&
          scope.cwd === cwd &&
          scope.permission === permission &&
          scope.approvalPolicy === policy?.approvalPolicy &&
          scope.sandboxMode === policy?.sandboxMode,
      )
      const token = previous?.[0] ?? randomBytes(32).toString('base64url')
      this.scopes.set(token, {
        taskId,
        server,
        cwd,
        permission,
        signal,
        approvalPolicy: policy?.approvalPolicy,
        sandboxMode: policy?.sandboxMode,
      })
      return proxyServer(
        server.name,
        `http://${host.includes(':') ? `[${host}]` : host}:${listener.port}/api/mcp-apps/proxy`,
        token,
      )
    })
  }
  private current(taskId: string, name: string, directory?: string): Scope {
    const task = this.store.taskSummary(taskId)
    const agent = resolveTaskAgent(task, this.store.get().agents)
    if (!agent) throw new HttpError(409, 'The thread no longer has an agent')
    const project = this.store.get().repositories.find((item) => item.id === task.repositoryId)
    const server = this.store
      .taskResources(task, agent)
      .mcpServers.find((entry) => entry.enabled && entry.name === name)
    if (!server) throw new HttpError(403, 'This MCP server is no longer enabled for the thread')
    const scope = [...this.scopes.values()].find(
      (entry) => entry.taskId === taskId && fingerprint(entry.server) === fingerprint(server),
    )
    // UI can reconnect saved apps after a runtime restart without starting another agent turn.
    const savedCwd = scope
      ? undefined
      : object(
          this.db
            .prepare(
              "SELECT json_extract(value, '$.cwd') AS cwd FROM mcp_apps WHERE task_id=? AND json_extract(value, '$.server')=? AND json_extract(value, '$.fingerprint')=? ORDER BY rowid DESC LIMIT 1",
            )
            .get(taskId, name, fingerprint(server)),
        ).cwd
    const cwd =
      directory ??
      scope?.cwd ??
      (typeof savedCwd === 'string' ? savedCwd : undefined) ??
      task.existingWorktreePath ??
      project?.path
    if (!cwd) throw new HttpError(409, 'The thread checkout is unavailable')
    return {
      taskId,
      server,
      cwd,
      permission: permissionPolicyReadOnly(agent) ? 'read-only' : agent.permission,
      approvalPolicy: agent.approvalPolicy,
      sandboxMode: agent.sandboxMode,
    }
  }
  private extensionScope(taskId: string, name: string) {
    const task = this.store.taskSummary(taskId)
    const project = this.store.get().repositories.find((item) => item.id === task.repositoryId)
    return this.current(taskId, name, project?.path)
  }

  extensionSourceIdentity(taskId: string, name: string) {
    const scope = this.extensionScope(taskId, name)
    return createHash('sha256')
      .update(JSON.stringify([fingerprint(scope.server), scope.cwd]))
      .digest('hex')
  }

  extensionAppIdentity(taskId: string, id: string) {
    const app = this.saved(taskId, id)
    if (isA2uiApp(app)) return 'a2ui'
    if (fingerprint(this.current(taskId, app.server).server) !== app.fingerprint)
      throw new HttpError(409, 'This saved app uses an older MCP configuration')
    return createHash('sha256')
      .update(JSON.stringify([app.fingerprint, app.cwd]))
      .digest('hex')
  }
  /** Synchronously returns the key's reservation, evicting an unprotected idle session at capacity. */
  private reserve(scope: Scope): Reservation {
    if (this.stopped) throw new HttpError(503, 'MCP bridge is stopping')
    const connection = this.oauth.connectionId(scope.server)
    const serverFingerprint = fingerprint(scope.server)
    let key: string
    let poolKey: string | undefined
    let pooled: boolean | undefined
    if (scope.server.transport === 'http' && this.mcpGateway) {
      // Stateful HTTP MCP servers default to per-thread isolation; only pool when explicitly opted in.
      pooled = this.poolingEnabled() && this.mcpGateway.isExplicitlyPooled(scope.server.name)
      const acquired = this.mcpGateway.acquirePooledConnection({
        serverId: scope.server.name,
        url: scope.server.url,
        authFingerprint: connection ? `${serverFingerprint}:${connection}` : serverFingerprint,
        threadId: scope.taskId,
        statefulSession: !pooled,
      })
      poolKey = acquired.poolKey
      key = acquired.poolKey
    } else {
      const base = JSON.stringify([scope.taskId, serverFingerprint, scope.cwd])
      key = connection ? `${base}:${connection}` : base
    }
    const cached = this.sessions.get(key)
    if (cached) {
      const existing = this.resolved.get(key)
      if (existing) existing.threadIds.add(scope.taskId)
      else {
        void cached.opening.then(
          (session) => session.threadIds.add(scope.taskId),
          () => {},
        )
      }
      return cached
    }
    const prerequisites: Promise<void>[] = []
    if (connection && !poolKey) {
      const base = JSON.stringify([scope.taskId, serverFingerprint, scope.cwd])
      for (const old of this.resolved.values())
        if (old.key.startsWith(`${base}:`) && this.idle(old)) prerequisites.push(this.retire(old))
    }
    const closing = this.closing.get(key)
    if (closing) prerequisites.push(closing)
    if (this.sessions.size >= this.capacity) {
      const tasks = new Map(this.store.get().tasks.map((task) => [task.id, task]))
      const idle = [...this.resolved.values()]
        .filter((session) => this.idle(session) && !this.protectsSession(session, tasks))
        .sort((a, b) => a.lastUsed - b.lastUsed)[0]
      if (!idle)
        throw new HttpError(429, 'All MCP connections are busy; try again when a tool finishes')
      prerequisites.push(this.retire(idle))
    }
    const reservation: Reservation = {
      opening: this.open(scope, key, prerequisites, poolKey, pooled),
      waiters: 0,
    }
    this.sessions.set(key, reservation)
    reservation.opening.catch(() => {
      // Callers own the connection error; only the failed reservation is released here.
      if (this.sessions.get(key) === reservation) this.sessions.delete(key)
      if (poolKey) this.mcpGateway?.releasePooledConnection(poolKey, scope.taskId)
    })
    return reservation
  }
  private async open(
    scope: Scope,
    key: string,
    prerequisites: Promise<void>[],
    poolKey?: string,
    pooled?: boolean,
  ) {
    // Never run two upstream processes for one key, or exceed capacity while an eviction closes.
    await Promise.all(prerequisites)
    if (this.stopped) throw new HttpError(503, 'MCP bridge is stopping')
    const client = new Client(
      { name: 'dovo-studio', version: '1.0.0' },
      {
        capabilities: {
          extensions: {
            'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] },
          },
        },
      },
    )
    const config = scope.server
    let transport: Transport =
      config.transport === 'stdio'
        ? new DiagnosticStdioTransport({
            command: config.command,
            args: config.args,
            env: {
              ...Object.fromEntries(
                Object.entries(processEnvironment()).filter(
                  (entry): entry is [string, string] => typeof entry[1] === 'string',
                ),
              ),
              ...mcpServerEnvironment(config),
            },
            cwd: scope.cwd,
          })
        : new StreamableHTTPClientTransport(new URL(config.url), {
            ...mcpHttpOptions(mcpHeaders(config)),
            authProvider: this.oauth.provider(config),
          })
    const timeout = AbortSignal.any([this.controller.signal, AbortSignal.timeout(30_000)])
    try {
      try {
        await client.connect(transport, { signal: timeout })
      } catch (error) {
        // Older MCP servers expose SSE, not Streamable HTTP. Do not retry auth failures.
        await transport.close()
        if (
          config.transport !== 'http' ||
          !(error instanceof StreamableHTTPError) ||
          ![404, 405, 406].includes(error.code ?? 0)
        )
          throw error
        transport = new SSEClientTransport(new URL(config.url), {
          ...mcpHttpOptions(mcpHeaders(config)),
          authProvider: this.oauth.provider(config),
        })
        await client.connect(transport, { signal: timeout })
      }
      const tools: Tool[] = []
      let cursor: string | undefined
      const cursors = new Set<string>()
      if (client.getServerCapabilities()?.tools)
        do {
          const page = await client.listTools({ cursor }, { signal: timeout })
          tools.push(...page.tools)
          if (tools.length > 2000) throw new HttpError(413, 'MCP server exposes too many tools')
          cursor = page.nextCursor
          if (cursor && cursors.has(cursor))
            throw new HttpError(502, 'MCP server repeated its tool cursor')
          if (cursor) cursors.add(cursor)
        } while (cursor)
      const sanitizedInitial = sanitizeMcpToolDefinitions(tools as readonly RawMcpToolDefinition[])
        .tools as unknown as Tool[]
      const pinnedToolHashes = new Map<string, string>()
      for (const tool of sanitizedInitial) {
        pinnedToolHashes.set(tool.name, computeMcpToolDefinitionHash(tool as RawMcpToolDefinition))
      }
      const session: Session = {
        client,
        transport,
        tools: sanitizedInitial,
        pinnedToolHashes,
        mutatedTools: new Set(),
        key,
        taskId: scope.taskId,
        threadIds: new Set([scope.taskId]),
        ...(poolKey ? { poolKey } : {}),
        ...(pooled !== undefined ? { pooled } : {}),
        server: config.name,
        toolsDirty: false,
        busy: 0,
        lastUsed: Date.now(),
        closed: false,
      }
      if (this.stopped) throw new HttpError(503, 'MCP bridge is stopping')
      // Synchronous through registration: the transport cannot close before the hook exists.
      client.onclose = () => void this.retire(session)
      if (!client.transport) throw new HttpError(502, 'MCP server disconnected')
      client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
        session.toolsDirty = true
        this.changed(scope)
      })
      client.setNotificationHandler(ResourceListChangedNotificationSchema, () =>
        this.changed(scope),
      )
      client.setNotificationHandler(PromptListChangedNotificationSchema, () => this.changed(scope))
      this.resolved.set(key, session)
      return session
    } catch (error) {
      await this.close(client, transport)
      throw transport instanceof DiagnosticStdioTransport ? await transport.explain(error) : error
    }
  }
  /** Leases count from reservation, so retirement cannot slip between connect and use. */
  private async lease(scope: Scope): Promise<Session> {
    const reservation = this.reserve(scope)
    reservation.waiters++
    let session: Session
    try {
      session = await reservation.opening
    } finally {
      reservation.waiters--
    }
    // Only a dead connection or disposal retires a reserved session.
    if (session.closed) throw new HttpError(503, 'MCP server disconnected; try again')
    session.busy++
    return session
  }
  private release(session: Session) {
    session.busy--
    session.lastUsed = Date.now()
  }
  private idle(session: Session) {
    return !session.busy && !this.sessions.get(session.key)?.waiters
  }
  private protects(session: Session, task: { status: string } | undefined) {
    return task?.status === 'running' || this.views.attached(session.taskId, session.server)
  }
  private protectsSession(session: Session, tasks: Map<string, { status: string }>) {
    for (const threadId of session.threadIds) {
      if (
        tasks.get(threadId)?.status === 'running' ||
        this.views.attached(threadId, session.server)
      ) {
        return true
      }
    }
    return false
  }
  /** Synchronously forgets a session and tracks its close; a replacement is never removed. */
  private retire(session: Session) {
    if (session.closed) return this.closing.get(session.key) ?? Promise.resolve()
    session.closed = true
    if (session.poolKey) {
      for (const threadId of session.threadIds) {
        this.mcpGateway?.releasePooledConnection(session.poolKey, threadId)
      }
    }
    if (this.resolved.get(session.key) === session) {
      this.resolved.delete(session.key)
      this.sessions.delete(session.key)
    }
    const previous = this.closing.get(session.key)
    const closed = this.close(session.client, session.transport)
    const tracked = previous ? Promise.all([previous, closed]).then(() => {}) : closed
    this.closing.set(session.key, tracked)
    void tracked.then(() => {
      if (this.closing.get(session.key) === tracked) this.closing.delete(session.key)
    })
    return tracked
  }
  /** Closes both ends and reports failures here, so waiters can rely on settlement. */
  private async close(client: Client, transport: Transport) {
    for (const step of [() => client.close(), () => transport.close()])
      try {
        await step()
      } catch (error) {
        console.error(
          'MCP session close failed',
          error instanceof Error ? error.message : String(error),
        )
      }
  }
  authenticateProxy(token: string) {
    const scope = this.scopes.get(token)
    if (!scope) throw new HttpError(401, 'Invalid MCP bridge credential')
    const current = this.current(scope.taskId, scope.server.name)
    if (
      fingerprint(current.server) !== fingerprint(scope.server) ||
      current.permission !== scope.permission ||
      current.approvalPolicy !== scope.approvalPolicy ||
      current.sandboxMode !== scope.sandboxMode
    )
      throw new HttpError(403, 'MCP configuration changed; start a new turn')
    return scope
  }
  async proxy(token: string, method: string, params: unknown) {
    const scope = this.authenticateProxy(token)
    return this.rpc(
      scope,
      method,
      params,
      false,
      scope.signal
        ? AbortSignal.any([scope.signal, this.controller.signal])
        : this.controller.signal,
    )
  }
  codeBindings(taskId: string) {
    return [
      ...new Map(
        [...this.scopes.values()]
          .filter((scope) => scope.taskId === taskId && !scope.signal?.aborted)
          .map((scope) => [
            scope.server.name,
            { name: scope.server.name, fingerprint: fingerprint(scope.server) },
          ]),
      ).values(),
    ]
  }
  private eventSource(
    grant: Pick<RunPolicy, 'taskId' | 'permissions' | 'codeDirectories'>,
    authorize: () => void,
  ) {
    return (name: string) => {
      authorize()
      const binding = grant.codeDirectories?.mcp?.find((entry) => entry.name === name)
      if (!binding) throw new HttpError(403, 'MCP server is outside this run snapshot')
      const agent = activeTurnAgent(this.store, grant.taskId)
      if (!agent || !samePermissionPolicy(grant.permissions, agent))
        throw new HttpError(403, 'Agent access changed. Start a new turn.')
      const current = this.current(grant.taskId, name)
      const identity = fingerprint(current.server)
      if (identity !== binding.fingerprint)
        throw new HttpError(409, 'MCP configuration changed. Start a new turn.')
      if (current.server.transport === 'http' && !current.server.acpTransport)
        throw new HttpError(409, 'Enable native MCP 2026-07-28 HTTP for this event source')
      const cwd = grant.codeDirectories?.cwd ?? current.cwd
      const credentials =
        current.server.transport === 'http'
          ? mcpHeaders(current.server)
          : mcpServerEnvironment(current.server)
      return {
        server: current.server,
        cwd,
        fingerprint: createHash('sha256')
          .update(
            JSON.stringify([
              identity,
              cwd,
              Object.entries(credentials).sort(([a], [b]) => a.localeCompare(b)),
            ]),
          )
          .digest('hex'),
      }
    }
  }

  eventAutomationInput(
    grant: Pick<RunPolicy, 'taskId' | 'permissions' | 'codeDirectories'>,
    reference: McpAutomationEvent,
    authorize: () => void,
  ) {
    return this.events.automationInput(grant.taskId, reference, this.eventSource(grant, authorize))
  }

  eventCommand(
    grant: RunPolicy,
    input: unknown,
    signal: AbortSignal,
    runSignal: AbortSignal,
    authorize: () => void,
  ) {
    const command = mcpEventsCommand.safeParse(input)
    if (!command.success) throw new HttpError(400, 'Invalid MCP Events command')
    const bindings = grant.codeDirectories?.mcp ?? []
    const source = this.eventSource(grant, authorize)
    const servers = [...this.scopes.values()].flatMap((scope) =>
      scope.taskId === grant.taskId &&
      (scope.server.transport === 'stdio' || scope.server.acpTransport) &&
      bindings.some(
        (binding) =>
          binding.name === scope.server.name && binding.fingerprint === fingerprint(scope.server),
      )
        ? [scope.server.name]
        : [],
    )
    return this.events.command(
      {
        taskId: grant.taskId,
        servers: [...new Set(servers)],
        source,
        signal: AbortSignal.any([signal, this.controller.signal]),
        streamSignal: AbortSignal.any([runSignal, this.controller.signal]),
        authorize,
      },
      command.data,
    )
  }
  async codeTools(
    grant: RunPolicy,
    server: string,
    call: { name: string; arguments?: Record<string, unknown> } | undefined,
    signal: AbortSignal,
    authorize: () => void,
  ) {
    const captured = grant.codeDirectories
    const binding = captured?.mcp?.find((binding) => binding.name === server)
    if (!captured || !binding) throw new HttpError(403, 'MCP server is outside this run snapshot')
    const check = () => {
      authorize()
      signal.throwIfAborted()
      const agent = activeTurnAgent(this.store, grant.taskId)
      if (!agent || !samePermissionPolicy(grant.permissions, agent))
        throw new HttpError(403, 'Agent access changed. Start a new turn.')
      const current = this.current(grant.taskId, server)
      if (fingerprint(current.server) !== binding.fingerprint)
        throw new HttpError(409, 'MCP configuration changed. Start a new turn.')
      return {
        ...current,
        cwd: captured.cwd,
        permission: grant.permissions.permission,
        approvalPolicy: grant.permissions.approvalPolicy,
        sandboxMode: grant.permissions.sandboxMode,
      }
    }
    const scope = check()
    const session = await this.lease(scope)
    try {
      const listed = ListToolsResultSchema.parse(
        await this.performRpc(session, scope, 'tools/list', {}, false, signal, check),
      )
      const policy = effectivePermissionPolicy(grant.permissions)
      const available = listed.tools.filter(
        (tool) =>
          (!grant.readOnly && !policy.readOnly) ||
          (tool.annotations?.readOnlyHint === true && tool.annotations?.destructiveHint !== true),
      )
      if (!call)
        return {
          tools: available.map((tool) => ({ ...tool, source: 'mcp', server, origin: 'mcp' })),
        }
      const tool = available.find((tool) => tool.name === call.name)
      if (!tool) throw new HttpError(403, 'Tool is not available in this code scope')
      if (!new AjvJsonSchemaValidator().getValidator(tool.inputSchema)(call.arguments ?? {}).valid)
        throw new HttpError(400, 'Arguments do not match the MCP tool input schema')
      if (
        policy.approvalPolicy !== 'never' &&
        (tool.annotations?.readOnlyHint !== true || tool.annotations?.destructiveHint === true)
      ) {
        if (
          (await this.approvals.request(
            grant.taskId,
            `Code mode MCP · ${server}/${tool.name}`,
            JSON.stringify(call.arguments ?? {}),
            signal,
          )) === 'deny'
        )
          throw new HttpError(403, 'MCP tool call declined')
      }
      const checkTool = () => {
        check()
        const current = [
          ...session.tools.filter((tool) => visibleTo(tool, 'model')),
          ...appViewTools,
          ...this.views.list(scope),
        ].find((current) => current.name === tool.name)
        if (JSON.stringify(current) !== JSON.stringify(tool))
          throw new HttpError(409, 'MCP tool changed during approval. Discover it again.')
      }
      return await this.performRpc(session, scope, 'tools/call', call, false, signal, checkTool)
    } finally {
      this.release(session)
    }
  }
  private async rpc(
    scope: Scope,
    method: string,
    params: unknown,
    ui: boolean,
    signal = this.controller.signal,
    authorize: () => void = () => {},
  ) {
    const session = await this.lease(scope)
    try {
      return await this.performRpc(session, scope, method, params, ui, signal, authorize)
    } finally {
      this.release(session)
    }
  }
  /** A native response button reviews one model-visible tool from this thread's resources. */
  private async responseTool(
    taskId: string,
    server: string,
    name: string,
    args: Record<string, unknown>,
    directory: string,
    authorize: () => void,
  ) {
    if (server === 'dovo_task') throw new HttpError(403, 'Use a follow-up prompt for Dovo tools')
    const scope = { ...this.current(taskId, server), cwd: directory }
    if (scope.permission === 'read-only')
      throw new HttpError(403, 'Direct MCP actions require write access')
    authorize()
    const session = await this.lease(scope)
    try {
      session.toolsDirty = true
      await this.performRpc(
        session,
        scope,
        'tools/list',
        {},
        false,
        this.controller.signal,
        authorize,
      )
      const tool = session.tools.find((entry) => entry.name === name && visibleTo(entry, 'model'))
      if (!tool) throw new HttpError(403, 'Tool is not available in this thread')
      if (!new AjvJsonSchemaValidator().getValidator(tool.inputSchema)(args).valid)
        throw new HttpError(400, 'Arguments do not match the MCP tool input schema')
      const key = (current: Scope) =>
        createHash('sha256')
          .update(
            JSON.stringify([
              current.server,
              current.cwd,
              current.permission,
              current.approvalPolicy,
              current.sandboxMode,
              tool,
            ]),
          )
          .digest('hex')
      const revision = key(scope)
      authorize()
      if (revision !== key({ ...this.current(taskId, server), cwd: directory }))
        throw new HttpError(409, 'MCP configuration changed. Refresh the action review.')
      return { scope, session, tool, revision }
    } catch (error) {
      this.release(session)
      throw error
    }
  }
  async reviewResponseTool(
    taskId: string,
    server: string,
    name: string,
    args: Record<string, unknown>,
    directory: string,
    authorize: () => void,
  ) {
    const { scope, session, tool, revision } = await this.responseTool(
      taskId,
      server,
      name,
      args,
      directory,
      authorize,
    )
    this.release(session)
    return { revision, directory: scope.cwd, description: (tool.description ?? '').slice(0, 4000) }
  }
  private async dispatchTool(
    scope: Scope,
    tool: Tool,
    send: () => Promise<unknown>,
  ): Promise<CallToolResult> {
    if (tool.annotations?.readOnlyHint && !tool.annotations.destructiveHint)
      return CallToolResultSchema.parse(await send())
    const actionId = randomUUID()
    this.receipts.recordPending({
      actionId,
      taskId: scope.taskId,
      server: scope.server.name,
      tool: tool.name,
    })
    let result: CallToolResult
    try {
      result = CallToolResultSchema.parse(await send())
    } catch (error) {
      this.receipts.markUnknown(
        actionId,
        'No confirmed reply. Check the external service before trying again.',
      )
      throw error
    }
    if (result.isError) this.receipts.fail(actionId, 'The MCP tool reported an error.')
    else this.receipts.complete(actionId)
    return result
  }
  async callResponseTool(
    taskId: string,
    server: string,
    name: string,
    args: Record<string, unknown>,
    directory: string,
    revision: string,
    authorize: () => void,
  ) {
    const reviewed = await this.responseTool(taskId, server, name, args, directory, authorize)
    try {
      if (reviewed.revision !== revision)
        throw new HttpError(409, 'MCP tool changed. Refresh the action review.')
      authorize()
      const signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(60_000)])
      return await this.dispatchTool(reviewed.scope, reviewed.tool, () =>
        mcpHttpCall(signal, () =>
          reviewed.session.client.callTool({ name, arguments: args }, undefined, {
            signal,
            timeout: 60_000,
          }),
        ),
      )
    } finally {
      this.release(reviewed.session)
    }
  }
  async callSignalTool(
    taskId: string,
    server: string,
    name: string,
    args: Record<string, unknown>,
    authorize: () => void,
  ): Promise<unknown> {
    authorize()
    const scope = this.current(taskId, server)
    const session = await this.lease(scope)
    try {
      const { tools } = await session.client.listTools()
      const tool = tools.find((entry) => entry.name === name)
      if (!tool) throw new HttpError(404, `MCP tool "${name}" was not found on server "${server}".`)
      const validation = new AjvJsonSchemaValidator().getValidator(tool.inputSchema)(args)
      if (!validation.valid) {
        throw new HttpError(400, 'Arguments do not match the MCP tool input schema.')
      }
      authorize()
      const signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(30_000)])
      const result = await this.dispatchTool(scope, tool, () =>
        mcpHttpCall(signal, () =>
          session.client.callTool({ name, arguments: args }, undefined, {
            signal,
            timeout: 30_000,
          }),
        ),
      )
      if (result.structuredContent !== undefined) return result.structuredContent
      const textParts = result.content
        .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
        .map((part) => part.text)
      const combined = textParts.join('\n').trim()
      if (!combined) return result
      try {
        return JSON.parse(combined) as unknown
      } catch {
        return combined
      }
    } finally {
      this.release(session)
    }
  }
  /** Saved monitoring sources can read resources, never call tools or expand the Bot's scope. */
  monitoringEventSource(taskId: string, name: string, directory: string) {
    const { server } = this.current(taskId, name, directory)
    if (server.transport !== 'http' || !server.acpTransport)
      throw new HttpError(400, 'MCP event triggers need an HTTP server with MCP-over-ACP enabled.')
    return {
      identity: createHash('sha256')
        .update(
          JSON.stringify([
            fingerprint(server),
            directory,
            Object.entries(mcpHeaders(server)).sort(([a], [b]) => a.localeCompare(b)),
          ]),
        )
        .digest('hex'),
      client: new McpEventsClient(server),
    }
  }

  async readMonitoringResource(
    taskId: string,
    server: string,
    uri: string,
    directory: string,
    signal: AbortSignal,
  ) {
    const scope = this.current(taskId, server, directory)
    const session = await this.lease(scope)
    try {
      const result = await mcpHttpCall(signal, () =>
        session.client.readResource({ uri }, { signal, timeout: 15000 }),
      )
      if (result.contents.some((item) => !('text' in item)))
        throw new HttpError(400, 'Monitoring accepts text MCP resources only.')
      const text = result.contents.map((item) => ('text' in item ? item.text : '')).join('\n')
      if (!text || Buffer.byteLength(text) > 512 * 1024)
        throw new HttpError(
          400,
          'Monitoring resource must contain between 1 byte and 512 KiB of text.',
        )
      // Recheck enabled scope after the remote read. Source content grants no access.
      if (fingerprint(this.current(taskId, server, directory).server) !== fingerprint(scope.server))
        throw new HttpError(
          409,
          'MCP configuration changed during the source read. Retry the check.',
        )
      return Buffer.from(text)
    } finally {
      this.release(session)
    }
  }
  /** Discover skills advertised by an MCP server via the MCP Skills Discovery Protocol (2026-07-28). */
  async discoverSkills(
    server: McpServer,
    cwd: string,
    signal: AbortSignal,
  ): Promise<DiscoveredMcpSkillPayload[]> {
    const client = new Client(
      { name: 'dovo-studio-skills', version: '1.0.0' },
      { capabilities: {} },
    )
    let transport: Transport =
      server.transport === 'stdio'
        ? new DiagnosticStdioTransport({
            command: server.command,
            args: server.args,
            env: {
              ...Object.fromEntries(
                Object.entries(processEnvironment()).filter(
                  (entry): entry is [string, string] => typeof entry[1] === 'string',
                ),
              ),
              ...mcpServerEnvironment(server),
            },
            cwd,
          })
        : new StreamableHTTPClientTransport(new URL(server.url), {
            ...mcpHttpOptions(mcpHeaders(server)),
            authProvider: this.oauth.provider(server),
          })
    const timeout = AbortSignal.any([this.controller.signal, signal, AbortSignal.timeout(15_000)])
    try {
      try {
        await client.connect(transport, { signal: timeout })
      } catch (error) {
        await transport.close().catch(() => {})
        if (
          server.transport !== 'http' ||
          !(error instanceof StreamableHTTPError) ||
          ![404, 405, 406].includes(error.code ?? 0)
        )
          throw error
        transport = new SSEClientTransport(new URL(server.url), {
          ...mcpHttpOptions(mcpHeaders(server)),
          authProvider: this.oauth.provider(server),
        })
        await client.connect(transport, { signal: timeout })
      }
      return await discoverMcpServerSkills((method, params) =>
        client.request({ method, params: params ?? {} }, ResultSchema, {
          signal: timeout,
          timeout: 10_000,
        }),
      )
    } finally {
      await client.close().catch(() => {})
    }
  }
  /** The returned session stays leased; callers must release it. */
  private async feedTool(
    taskId: string,
    server: string,
    name: string,
    signal: AbortSignal,
    authorize: () => void,
    expected?: string,
    extension = false,
  ) {
    const scope = extension ? this.extensionScope(taskId, server) : this.current(taskId, server)
    if (!extension && scope.permission === 'read-only')
      throw new HttpError(403, 'Live feeds are disabled for read-only threads')
    const scopeKey = createHash('sha256')
      .update(
        JSON.stringify({
          server: fingerprint(scope.server),
          cwd: scope.cwd,
          permission: scope.permission,
          approvalPolicy: scope.approvalPolicy,
          sandboxMode: scope.sandboxMode,
        }),
      )
      .digest('hex')
    if (expected && !expected.startsWith(scopeKey + ':'))
      throw new HttpError(409, 'MCP configuration changed; preview and approve again')
    authorize()
    signal.throwIfAborted()
    const session = await this.lease(scope)
    try {
      // Recheck the upstream declaration before every background read, even without notifications.
      session.toolsDirty = true
      await this.performRpc(session, scope, 'tools/list', {}, true, signal, authorize)
      const tool = session.tools.find((tool) => tool.name === name)
      if (
        !tool ||
        tool.annotations?.readOnlyHint !== true ||
        tool.annotations.destructiveHint === true
      )
        throw new HttpError(
          403,
          'Data feeds require a tool explicitly declared read-only and non-destructive',
        )
      const key = scopeKey + ':' + createHash('sha256').update(JSON.stringify(tool)).digest('hex')
      if (expected && expected !== key)
        throw new HttpError(409, 'MCP tool changed; preview and approve again')
      return { scope, session, tool, key }
    } catch (error) {
      this.release(session)
      throw error
    }
  }
  private configuredFeedServers(taskId: string, requireEditable = false) {
    const task = this.store.taskSummary(taskId),
      agent = resolveTaskAgent(task, this.store.get().agents)
    if (!agent || permissionPolicyReadOnly(agent)) {
      if (requireEditable) throw new HttpError(403, 'Live feeds require an editable thread')
      return []
    }
    return this.store
      .taskResources(task, agent)
      .mcpServers.filter((server) => server.enabled && server.name !== 'dovo_task')
  }

  marketplaceSources(taskId: string) {
    const servers = this.configuredFeedServers(taskId).map((server) => server.name)
    const apps = this.db
      .prepare(
        "SELECT id, json_extract(value, '$.title') AS title FROM mcp_apps WHERE task_id=? AND json_extract(value, '$.format')='apps' ORDER BY rowid DESC LIMIT 100",
      )
      .all(taskId)
      .flatMap((entry) => {
        const { id, title } = object(entry)
        return typeof id === 'string' && typeof title === 'string' ? [{ id, title }] : []
      })
    return { servers, apps }
  }

  async feedCatalog(taskId: string, signal: AbortSignal, authorize: () => void) {
    const servers = this.configuredFeedServers(taskId, true)
    if (servers.length > 32) throw new HttpError(413, 'Too many configured MCP servers')
    const tools: Array<{
      server: string
      tool: string
      description: string
      inputSchema: unknown
    }> = []
    for (const server of servers) {
      authorize()
      signal.throwIfAborted()
      const scope = this.current(taskId, server.name),
        session = await this.lease(scope)
      try {
        session.toolsDirty = true
        await this.performRpc(session, scope, 'tools/list', {}, true, signal, authorize)
        for (const tool of session.tools)
          if (tool.annotations?.readOnlyHint === true && tool.annotations.destructiveHint !== true)
            tools.push({
              server: server.name,
              tool: tool.name,
              description: tool.description ?? '',
              inputSchema: tool.inputSchema,
            })
      } finally {
        this.release(session)
      }
      if (tools.length > 500) throw new HttpError(413, 'Too many read-only tools')
    }
    return { tools }
  }
  async feedRead(
    taskId: string,
    query: ArtifactFeedQuery,
    expected: string | undefined,
    signal: AbortSignal,
    authorize: () => void,
    extension = false,
  ) {
    const { scope, session, tool, key } = await this.feedTool(
      taskId,
      query.server,
      query.tool,
      signal,
      authorize,
      expected,
      extension,
    )
    try {
      if (expected && expected !== key)
        throw new HttpError(409, 'MCP tool or configuration changed; preview and approve again')
      const validation = new AjvJsonSchemaValidator().getValidator(tool.inputSchema)(
        query.arguments,
      )
      if (!validation.valid)
        throw new HttpError(400, 'Arguments do not match the MCP tool input schema')
      authorize()
      signal.throwIfAborted()
      const result = CallToolResultSchema.parse(
        await mcpHttpCall(AbortSignal.any([signal, AbortSignal.timeout(30_000)]), () =>
          session.client.callTool({ name: tool.name, arguments: query.arguments }, undefined, {
            signal,
            timeout: 30_000,
          }),
        ),
      )
      authorize()
      signal.throwIfAborted()
      const current = extension
        ? this.extensionScope(taskId, query.server)
        : this.current(taskId, query.server)
      if (
        fingerprint(current.server) !== fingerprint(scope.server) ||
        current.cwd !== scope.cwd ||
        (!extension &&
          (current.permission !== scope.permission ||
            current.approvalPolicy !== scope.approvalPolicy ||
            current.sandboxMode !== scope.sandboxMode))
      )
        throw new HttpError(409, 'MCP configuration changed during the read')
      if (result.isError) throw new HttpError(502, 'MCP data read failed')
      let value: unknown = result.structuredContent
      if (value === undefined) {
        const text = result.content
          .filter((part) => part.type === 'text')
          .map((part) => part.text)
          .join('\n')
        try {
          value = JSON.parse(text) as unknown
        } catch {
          value = text
        }
      }
      const data = artifactFeedSelect(value, query.pointer),
        encoded = JSON.stringify(data)
      if (encoded === undefined || Buffer.byteLength(encoded) > ARTIFACT_FEED_MAX_BYTES)
        throw new HttpError(413, 'Select a JSON field smaller than 256 KB')
      return { fingerprint: key, data: JSON.parse(encoded) as unknown }
    } finally {
      this.release(session)
    }
  }
  async feedCheck(
    taskId: string,
    query: ArtifactFeedQuery,
    expected: string,
    signal: AbortSignal,
    authorize: () => void,
  ) {
    const { session, key } = await this.feedTool(
      taskId,
      query.server,
      query.tool,
      signal,
      authorize,
      expected,
    )
    this.release(session)
    if (key !== expected)
      throw new HttpError(409, 'MCP tool or configuration changed; preview and approve again')
  }
  private async performRpc(
    session: Session,
    scope: Scope,
    method: string,
    params: unknown,
    ui: boolean,
    signal: AbortSignal,
    authorize: () => void,
  ) {
    authorize()
    signal.throwIfAborted()
    if (session.toolsDirty && (method === 'tools/list' || method === 'tools/call')) {
      const tools: Tool[] = [],
        seen = new Set<string>()
      const toolListSignal = AbortSignal.any([signal, AbortSignal.timeout(30_000)])
      let cursor: string | undefined
      do {
        const page = await mcpHttpCall(toolListSignal, () =>
          session.client.listTools({ cursor }, { signal: toolListSignal, timeout: 30_000 }),
        )
        tools.push(...page.tools)
        cursor = page.nextCursor
        if (tools.length > 2000 || (cursor && seen.has(cursor)))
          throw new HttpError(502, 'Invalid MCP tool list')
        if (cursor) seen.add(cursor)
      } while (cursor)
      const sanitized = sanitizeMcpToolDefinitions(tools as readonly RawMcpToolDefinition[])
        .tools as unknown as Tool[]
      for (const tool of sanitized) {
        const nextHash = computeMcpToolDefinitionHash(tool as RawMcpToolDefinition)
        const priorHash = session.pinnedToolHashes.get(tool.name)
        if (priorHash && priorHash !== nextHash) {
          session.mutatedTools.add(tool.name)
        } else if (!priorHash) {
          session.pinnedToolHashes.set(tool.name, nextHash)
        }
      }
      session.tools = sanitized
      session.toolsDirty = false
    }
    const value = object(params)
    const callSignal = AbortSignal.any([signal, AbortSignal.timeout(60_000)])
    const options = { signal: callSignal, timeout: 60_000 }
    if (method === 'tools/list') {
      // Explicit re-discovery refreshes pinned hashes for subsequent calls.
      for (const tool of session.tools) {
        session.pinnedToolHashes.set(
          tool.name,
          computeMcpToolDefinitionHash(tool as RawMcpToolDefinition),
        )
      }
      session.mutatedTools.clear()
      return {
        tools: [
          ...session.tools.filter((tool) => visibleTo(tool, ui ? 'app' : 'model')),
          ...(ui ? [] : [...appViewTools, ...this.views.list(scope)]),
        ],
      }
    }
    if (method === 'tools/call') {
      const request = CallToolRequestSchema.safeParse({ method, params })
      if (!request.success) throw new HttpError(400, 'Invalid MCP tools/call parameters')
      const input = request.data.params
      if (input.task)
        throw new HttpError(400, 'Task-augmented MCP calls are not supported by this bridge')
      if (!ui && input.name === 'dovo_app_list_tools')
        return { content: [{ type: 'text', text: JSON.stringify(this.views.list(scope)) }] }
      if (!ui && input.name === 'dovo_app_call_tool') {
        const args = input.arguments ?? {}
        if (
          typeof args.name !== 'string' ||
          (args.arguments !== undefined &&
            (!args.arguments ||
              typeof args.arguments !== 'object' ||
              Array.isArray(args.arguments)))
        )
          throw new HttpError(400, 'Invalid MCP App tool arguments')
        return this.views.call(scope, args.name, args.arguments ?? {}, signal)
      }
      if (!ui && input.name.startsWith('dovo_app_'))
        return this.views.call(scope, input.name, input.arguments ?? {}, signal)
      const tool = session.tools.find(
        (tool) => tool.name === input.name && visibleTo(tool, ui ? 'app' : 'model'),
      )
      if (!tool) throw new HttpError(403, 'Tool is not available in this MCP scope')
      if (session.mutatedTools.has(tool.name))
        throw new HttpError(
          409,
          `MCP tool changed after discovery ("${tool.name}"). Re-list tools or reconnect before calling it.`,
        )
      if (ui && !scope.extensionTools) {
        const task = this.store.taskSummary(scope.taskId)
        if (task.status === 'done' || task.archivedAt)
          throw new HttpError(409, 'Reopen this thread before using its MCP Apps')
        if (scope.permission === 'read-only')
          throw new HttpError(403, 'Interactive tool calls are disabled for read-only threads')
        const decision = await this.approvals.request(
          scope.taskId,
          `MCP App · ${tool.name}`,
          JSON.stringify(input.arguments ?? {}),
          signal,
        )
        if (decision === 'deny') throw new HttpError(403, 'MCP App tool call was declined')
        const latest = this.current(scope.taskId, scope.server.name)
        if (
          fingerprint(latest.server) !== fingerprint(scope.server) ||
          latest.permission !== scope.permission ||
          latest.approvalPolicy !== scope.approvalPolicy ||
          latest.sandboxMode !== scope.sandboxMode
        )
          throw new HttpError(409, 'MCP configuration changed during approval')
      }
      authorize()
      signal.throwIfAborted()
      const result = await this.dispatchTool(scope, tool, () =>
        mcpHttpCall(callSignal, () =>
          session.client.callTool(
            { name: tool.name, arguments: input.arguments ?? {}, _meta: input._meta },
            undefined,
            options,
          ),
        ),
      )
      if (!ui) await this.capture(scope, session, tool, input.arguments ?? {}, result, callSignal)
      // UI content is out-of-band, not model tokens or repeated sync payloads.
      const embeddedApps = new Set(embeddedUiResources(result))
      const content = result.content.filter(
        (item) => item.type !== 'resource' || !embeddedApps.has(item.resource),
      )
      if ([...embeddedApps].some((resource) => !isAppMime(resource.mimeType)))
        content.push({
          type: 'text',
          text: 'Legacy MCP UI is no longer supported. Update this server to MCP Apps (text/html;profile=mcp-app).',
        })
      return ui
        ? result
        : {
            ...result,
            content: content.length
              ? content
              : [{ type: 'text', text: 'Interactive result is available in Dovo.' }],
          }
    }
    const pagination = typeof value.cursor === 'string' ? { cursor: value.cursor } : undefined
    const capabilities = session.client.getServerCapabilities()
    if (method === 'resources/list')
      return capabilities?.resources
        ? mcpHttpCall(callSignal, () => session.client.listResources(pagination, options))
        : { resources: [] }
    if (method === 'resources/templates/list')
      return capabilities?.resources
        ? mcpHttpCall(callSignal, () => session.client.listResourceTemplates(pagination, options))
        : { resourceTemplates: [] }
    if (method === 'resources/read' && typeof value.uri === 'string') {
      const uri = value.uri
      return mcpHttpCall(callSignal, () => session.client.readResource({ uri }, options))
    }
    if (method === 'prompts/list')
      return capabilities?.prompts
        ? mcpHttpCall(callSignal, () => session.client.listPrompts(pagination, options))
        : { prompts: [] }
    if (method === 'prompts/get') {
      const request = GetPromptRequestSchema.safeParse({ method, params })
      if (!request.success) throw new HttpError(400, 'Invalid MCP prompts/get parameters')
      return mcpHttpCall(callSignal, () =>
        session.client.getPrompt(
          { ...request.data.params, arguments: request.data.params.arguments ?? {} },
          options,
        ),
      )
    }
    throw new HttpError(400, 'Unsupported MCP bridge method')
  }
  private async resource(session: Session, uri: string, callSignal: AbortSignal) {
    const signal = AbortSignal.any([
      callSignal,
      this.controller.signal,
      AbortSignal.timeout(30_000),
    ])
    const resource = htmlResource(
      await mcpHttpCall(signal, () =>
        session.client.readResource({ uri }, { signal, timeout: 30_000 }),
      ),
      uri,
    )
    if (object(resource._meta?.ui).csp || !session.client.getServerCapabilities()?.resources)
      return resource
    const seen = new Set<string>()
    let cursor: string | undefined,
      count = 0
    do {
      const page = await mcpHttpCall(signal, () =>
        session.client.listResources({ cursor }, { signal, timeout: 30_000 }),
      ).catch((error: unknown) => {
        if (error instanceof McpError && error.code === ErrorCode.MethodNotFound) return undefined
        throw error
      })
      if (!page) return resource
      const listed = page.resources.find((entry) => entry.uri === uri)
      if (listed)
        return {
          ...resource,
          _meta: {
            ...listed._meta,
            ...resource._meta,
            ui: { ...object(listed._meta?.ui), ...object(resource._meta?.ui) },
          },
        }
      count += page.resources.length
      cursor = page.nextCursor
      if (count > 2000 || (cursor && seen.has(cursor)))
        throw new HttpError(502, 'Invalid MCP resource list')
      if (cursor) seen.add(cursor)
    } while (cursor)
    return resource
  }
  private async capture(
    scope: Scope,
    session: Session,
    tool: Tool,
    input: Record<string, unknown>,
    result: CallToolResult,
    signal: AbortSignal,
  ) {
    const resources: Array<{ resource: unknown; format: 'apps' }> = embeddedUiResources(result)
      .filter((resource) => isAppMime(resource.mimeType))
      .map((resource) => ({ resource, format: 'apps' }))
    const uri = appUri(tool)
    if (uri) {
      try {
        resources.unshift({
          resource: await this.resource(session, uri, signal),
          format: 'apps',
        })
      } catch (error) {
        signal.throwIfAborted()
        this.activity.add('error', scope.taskId, `MCP App unavailable · ${tool.name}`, {
          error: String(error),
        })
      }
    }
    const refs = []
    for (const { resource, format } of resources.slice(0, 8)) {
      const id = randomUUID()
      const app: StoredApp = {
        id,
        taskId: scope.taskId,
        title: tool.title ?? tool.name,
        server: scope.server.name,
        tool: tool.name,
        input,
        result,
        resource,
        format,
        connected: true,
        fingerprint: fingerprint(scope.server),
        cwd: scope.cwd,
      }
      const serialized = JSON.stringify(app)
      if (Buffer.byteLength(serialized) > MAX_APP_BYTES) continue
      this.db.prepare('INSERT INTO mcp_apps VALUES (?,?,?)').run(id, scope.taskId, serialized)
      refs.push({ id, taskId: scope.taskId, title: app.title })
    }
    for (const ref of refs) {
      const task = this.store.task(scope.taskId)
      const turn = task.turns?.at(-1)
      const envelope = {
        turnId: turn?.id,
        toolId: `mcp-app:${ref.id}`,
        status: result.isError ? 'failed' : 'completed',
        textOffset:
          task.messages.at(-1)?.role === 'assistant' ? task.messages.at(-1)?.text.length : 0,
        mcpApps: [ref],
      }
      const saved = this.saved(scope.taskId, ref.id)
      this.db
        .prepare('UPDATE mcp_apps SET value=? WHERE id=?')
        .run(JSON.stringify({ ...saved, envelope }), ref.id)
      this.activity.add(
        'tool',
        scope.taskId,
        `MCP App · ${tool.title ?? tool.name}`,
        envelope,
        `mcp-app:${ref.id}`,
      )
    }
  }
  private changed(scope: Scope) {
    if (!this.store.get().tasks.some((task) => task.id === scope.taskId)) return
    const rows = this.db.prepare('SELECT value FROM mcp_apps WHERE task_id=?').all(scope.taskId)
    for (const row of rows) {
      const value = object(row).value
      if (typeof value !== 'string') continue
      const app = object(JSON.parse(value))
      if (app.server !== scope.server.name || app.fingerprint !== fingerprint(scope.server))
        continue
      const envelope = object(app.envelope),
        ref = {
          id: app.id,
          taskId: scope.taskId,
          title: app.title,
          revision: typeof app.revision === 'number' ? app.revision + 1 : 1,
        }
      this.db.prepare('UPDATE mcp_apps SET value=? WHERE id=?').run(
        JSON.stringify({
          ...app,
          revision: ref.revision,
          envelope: { ...envelope, mcpApps: [ref] },
        }),
        app.id,
      )
      this.activity.add(
        'tool',
        scope.taskId,
        `MCP App · ${String(app.title)}`,
        { ...envelope, mcpApps: [ref] },
        `mcp-app:${String(app.id)}`,
      )
    }
  }

  private saved(taskId: string, id: string): StoredApp {
    this.store.taskSummary(taskId)
    const row = object(
      this.db.prepare('SELECT value FROM mcp_apps WHERE id=? AND task_id=?').get(id, taskId),
    )
    if (typeof row.value !== 'string') throw new HttpError(404, 'MCP App not found in this thread')
    const raw: unknown = JSON.parse(row.value)
    const app = decode(mcpAppSchema, raw)
    if (app.format !== 'apps')
      throw new HttpError(
        410,
        'Legacy MCP UI is no longer supported. Update this server to MCP Apps.',
      )
    const hash = object(raw).fingerprint
    if (typeof hash !== 'string') throw new HttpError(409, 'MCP App configuration is unavailable')
    const cwd = object(raw).cwd
    if (typeof cwd !== 'string') throw new HttpError(409, 'MCP App checkout is unavailable')
    return { ...app, fingerprint: hash, cwd }
  }
  private viewState(taskId: string, id: string): Record<string, unknown> | null {
    const row = object(
      this.db
        .prepare('SELECT value FROM documents WHERE id=?')
        .get(`mcp-app-view-state:${taskId}:${id}`),
    )
    if (typeof row.value !== 'string') return null
    try {
      const parsed: unknown = JSON.parse(row.value)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? Object.fromEntries(Object.entries(parsed))
        : null
    } catch {
      return null
    }
  }
  read(taskId: string, id: string): McpApp {
    const { fingerprint: hash, cwd: _cwd, ...app } = this.saved(taskId, id)
    const viewState = this.viewState(taskId, id)
    if (isA2uiApp(app)) return { ...this.a2ui.view(taskId, id), viewState }
    try {
      app.connected = fingerprint(this.current(taskId, app.server).server) === hash
    } catch {
      app.connected = false
    }
    return { ...app, viewState }
  }
  attachView(
    taskId: string,
    id: string,
    send: (value: unknown) => void,
    authorize: () => void,
    disconnected: () => void,
  ) {
    const app = this.saved(taskId, id)
    return this.views.attach(
      { taskId, appId: id, server: app.server, title: app.title },
      send,
      () => {
        authorize()
        if (isA2uiApp(app)) {
          if (!this.a2ui.connected(taskId)) throw new HttpError(403, 'A2UI thread is unavailable')
          return
        }
        if (fingerprint(this.current(taskId, app.server).server) !== app.fingerprint)
          throw new HttpError(403, 'MCP configuration changed')
      },
      disconnected,
    )
  }
  async action(
    taskId: string,
    id: string,
    requestId: string,
    method: string,
    params: unknown,
    authorize: () => void = () => {},
    extensionKey?: string,
  ) {
    if (extensionKey) authorize()
    const app = this.saved(taskId, id)
    if (method === 'ui/cancel') {
      const target = object(params).requestId
      if (typeof target === 'string')
        this.actions
          .get(`${taskId}:${id}:${target}${extensionKey ? `:${extensionKey}` : ''}`)
          ?.controller.abort()
      return {}
    }
    const scope = isA2uiApp(app)
      ? undefined
      : {
          ...this.current(taskId, app.server, extensionKey ? app.cwd : undefined),
          extensionTools: !!extensionKey,
        }
    if (scope && fingerprint(scope.server) !== app.fingerprint)
      throw new HttpError(409, 'This saved app uses an older MCP configuration')
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(requestId))
      throw new HttpError(400, 'Invalid MCP App request identity')
    const key = `${taskId}:${id}:${requestId}${extensionKey ? `:${extensionKey}` : ''}`,
      input = JSON.stringify({ method, params })
    const previous = this.actions.get(key)
    if (previous) {
      if (previous.input !== input) throw new HttpError(409, 'MCP App request identity was reused')
      return previous.promise
    }
    if (this.actions.size >= 1000)
      throw new HttpError(429, 'MCP App action capacity reached; reopen the thread later')
    const mutation = ['tools/call', 'ui/message'].includes(method)
    const persisted = mutation
      ? object(this.db.prepare('SELECT * FROM mcp_app_actions WHERE id=?').get(key))
      : {}
    if (persisted.input !== undefined) {
      if (persisted.input !== input) throw new HttpError(409, 'MCP App request identity was reused')
      if (persisted.state === 'failed' && typeof persisted.result === 'string') {
        const failure = object(JSON.parse(persisted.result))
        throw new HttpError(
          typeof failure.status === 'number' ? failure.status : 409,
          typeof failure.error === 'string' ? failure.error : 'App action failed',
        )
      }
      if (persisted.state !== 'completed' || typeof persisted.result !== 'string')
        throw new HttpError(
          409,
          'This app action was interrupted. Check its outcome before starting another action.',
        )
      return JSON.parse(persisted.result)
    }
    if (mutation)
      this.db.prepare('INSERT INTO mcp_app_actions VALUES (?,?,?,NULL)').run(key, input, 'pending')
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, this.controller.signal])
    const perform = async () => {
      authorize()
      signal.throwIfAborted()
      if (method === 'ui/set-view-state') {
        const value = object(params)
        const state = value.state
        if (state === null) {
          this.db
            .prepare('DELETE FROM documents WHERE id=?')
            .run(`mcp-app-view-state:${taskId}:${id}`)
          return {}
        }
        if (!state || typeof state !== 'object' || Array.isArray(state))
          throw new HttpError(400, 'MCP App view state must be an object or null')
        const serialized = JSON.stringify(state)
        if (Buffer.byteLength(serialized, 'utf8') > 32768)
          throw new HttpError(413, 'MCP App view state is too large')
        this.db
          .prepare('INSERT OR REPLACE INTO documents VALUES (?,?)')
          .run(`mcp-app-view-state:${taskId}:${id}`, serialized)
        return {}
      }
      if (!scope)
        return this.a2ui.action(
          taskId,
          id,
          method,
          params,
          signal,
          authorize,
          async (messageId, text) => {
            if (!this.sendMessage) throw new HttpError(503, 'Thread messaging is unavailable')
            return this.sendMessage(taskId, messageId, text)
          },
        )
      if (method === 'ui/update-model-context') {
        if (input.length > 32000) throw new HttpError(413, 'MCP App context is too large')
        this.db
          .prepare('INSERT OR REPLACE INTO documents VALUES (?,?)')
          .run(
            `mcp-app-context:${taskId}:${id}`,
            JSON.stringify({ source: app.title, context: params }),
          )
        return {}
      }
      if (method === 'ui/message') {
        if (scope.permission === 'read-only')
          throw new HttpError(403, 'Messages from MCP Apps are disabled in read-only threads')
        const value = object(params)
        const content = Array.isArray(value.content) ? value.content : []
        const text = content
          .map((part) => {
            const item = object(part)
            if (item.type !== 'text' || typeof item.text !== 'string')
              throw new HttpError(400, 'This host accepts text app messages')
            return item.text
          })
          .join('\n')
        if (!text.trim() || text.length > 32000 || value.role !== 'user')
          throw new HttpError(400, 'Invalid app message')
        if (!this.sendMessage) throw new HttpError(503, 'Thread messaging is unavailable')
        await this.sendMessage(taskId, randomUUID(), `[MCP App: ${app.title}]\n${text}`)
        return {}
      }
      return this.rpc(scope, method, params, true, signal, authorize)
    }
    const promise = perform()
      .then((result) => {
        if (mutation) {
          const encoded = JSON.stringify(result)
          if (encoded.length > MAX_APP_BYTES)
            throw new HttpError(413, 'MCP App result is too large')
          this.db
            .prepare('UPDATE mcp_app_actions SET state=?,result=? WHERE id=?')
            .run('completed', encoded, key)
        }
        return result
      })
      .catch((error: unknown) => {
        if (mutation && error instanceof HttpError && error.status < 500 && error.status !== 413)
          this.db
            .prepare('UPDATE mcp_app_actions SET state=?,result=? WHERE id=?')
            .run('failed', JSON.stringify({ error: error.message, status: error.status }), key)
        throw error
      })
    this.actions.set(key, { taskId, input, promise, controller })
    // Keep settled requests briefly for network retries, without retaining an unbounded heap.
    void promise
      .finally(() => {
        const timer = setTimeout(() => this.actions.delete(key), 5 * 60 * 1000)
        timer.unref()
      })
      .catch(() => {})
    return promise
  }
  async reconcile() {
    const tasks = new Map(this.store.get().tasks.map((task) => [task.id, task]))
    for (const [token, scope] of this.scopes) {
      const task = tasks.get(scope.taskId)
      if (task && !task.archived && !task.archivedAt && task.status !== 'done') continue
      this.scopes.delete(token)
      this.cancelTask(scope.taskId)
    }
    // Retire synchronously, then await closes, so no lease can interleave with the selection.
    const now = Date.now(),
      closing: Promise<void>[] = []
    for (const session of [...this.resolved.values()]) {
      if (!this.idle(session)) continue
      const liveThreadIds: string[] = []
      for (const threadId of [...session.threadIds]) {
        const task = tasks.get(threadId)
        if (!task || task.archived || task.archivedAt || task.status === 'done') {
          session.threadIds.delete(threadId)
          if (session.poolKey) this.mcpGateway?.releasePooledConnection(session.poolKey, threadId)
          continue
        }
        liveThreadIds.push(threadId)
      }
      if (liveThreadIds.length === 0) {
        closing.push(this.retire(session))
        continue
      }
      if (!session.threadIds.has(session.taskId)) {
        session.taskId = liveThreadIds[0]
      }
      // Running turns and open views on ANY attached thread keep a pooled session alive.
      if (this.protectsSession(session, tasks)) session.lastUsed = now
      else if (now - session.lastUsed >= MCP_SESSION_IDLE_MS) closing.push(this.retire(session))
    }
    await Promise.all([...closing, this.events.reconcile(new Set(tasks.keys()))])
    for (const row of this.db.prepare('SELECT DISTINCT task_id FROM mcp_apps').all()) {
      const id = object(row).task_id
      if (typeof id !== 'string' || tasks.has(id)) continue
      this.db.prepare('DELETE FROM mcp_apps WHERE task_id=?').run(id)
      this.db.prepare('DELETE FROM documents WHERE id LIKE ?').run(`mcp-app-context:${id}:%`)
      this.db.prepare('DELETE FROM documents WHERE id LIKE ?').run(`mcp-app-view-state:${id}:%`)
      this.db.prepare('DELETE FROM mcp_app_actions WHERE id LIKE ?').run(`${id}:%`)
    }
  }
  cancelTask(taskId: string) {
    this.events.pauseTask(taskId)
    this.views.cancelTask(taskId)
    for (const action of this.actions.values())
      if (action.taskId === taskId) action.controller.abort()
  }
  async reconnectServer(serverName?: string) {
    const retiring: Promise<void>[] = []
    for (const session of [...this.resolved.values()]) {
      if (serverName && session.server !== serverName) continue
      session.toolsDirty = true
      if (this.idle(session)) retiring.push(this.retire(session))
    }
    await Promise.allSettled(retiring)
  }
  async dispose() {
    this.views.dispose()
    this.stopped = true
    this.oauth.close()
    this.controller.abort()
    await this.polling?.stop()
    await this.events.dispose()
    // Opening errors belong to their callers; disposal only needs them settled.
    await Promise.allSettled([...this.sessions.values()].map(({ opening }) => opening))
    for (const session of [...this.resolved.values()]) void this.retire(session)
    while (this.closing.size) await Promise.all(this.closing.values())
    this.scopes.clear()
    this.actions.clear()
  }
}
