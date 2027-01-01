import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { isIP } from 'node:net'
import type Database from 'better-sqlite3'
import { Schema } from 'effect'
import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js'
import type { OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js'
import {
  DEFAULT_MCP_OAUTH_REFRESH_LEAD_MS,
  MAX_MCP_OAUTH_TIMER_DELAY_MS,
  MIN_MCP_OAUTH_REFRESH_DELAY_MS,
  decode,
  mutableStruct,
  nextMcpOAuthRefreshBackoffMs,
  planMcpOAuthRefresh,
  type McpOAuthFlow,
  type McpOAuthFlowState,
  type McpOAuthRefreshStatus,
  type McpOAuthServer,
  type McpOAuthStatus,
  type McpServer,
} from '@dovo/protocol'
import { HttpError } from '../errors.js'
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js'

const FLOW_MS = 10 * 60_000
const REQUEST_MS = 15_000

/** Stored on this computer only. Never projected into snapshots, settings or activity. */
const credentialSchema = mutableStruct({
  name: Schema.String,
  url: Schema.String,
  connectionId: Schema.optional(Schema.String),
  redirectUri: Schema.optional(Schema.String),
  clientInformation: Schema.optional(Schema.Unknown),
  tokens: Schema.optional(Schema.Unknown),
  expiresAt: Schema.optional(Schema.String),
  needsSignIn: Schema.optional(Schema.Literal(true)),
  discoveryState: Schema.optional(Schema.Unknown),
  connectedAt: Schema.optional(Schema.String),
})
type Credential = typeof credentialSchema.Type

const tokenFieldsSchema = mutableStruct({
  access_token: Schema.String,
  refresh_token: Schema.optional(Schema.String),
  scope: Schema.optional(Schema.String),
})

/** One connection per server name and exact URL on this computer. */
export function mcpOAuthKey(server: Pick<McpOAuthServer, 'name' | 'url'>) {
  return createHash('sha256')
    .update(`${server.name}\n${new URL(server.url).href}`)
    .digest('hex')
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    !host.includes('.')
  ) {
    return true
  }
  const normalized = host.replace(/^::ffff:/, '')
  const ipVersion = isIP(normalized)
  if (ipVersion === 4) {
    const parts = normalized.split('.').map(Number)
    const [a, b] = parts
    if (a === 127 || a === 10 || a === 0) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true
    return false
  }
  if (ipVersion === 6) {
    return (
      normalized === '::1' ||
      normalized === '::' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80:')
    )
  }
  return false
}

/** OAuth requests never follow redirects, always time out, and prevent public MCP servers
 * from redirecting OAuth discovery/token fetches to private/loopback/metadata endpoints
 * while preserving user-configured HTTP LAN/VPN/Tailscale/NetBird MCP servers. */
export function createOAuthFetch(serverUrl: string) {
  const serverOrigin = new URL(serverUrl)
  const serverIsPublic = !isPrivateOrLocalHost(serverOrigin.hostname)
  return (input: string | URL, init?: RequestInit) => {
    const target = input instanceof URL ? input : new URL(String(input))
    if (!['http:', 'https:'].includes(target.protocol)) {
      throw new HttpError(400, `Blocked unsupported OAuth URL protocol: ${target.protocol}`)
    }
    if (serverIsPublic && isPrivateOrLocalHost(target.hostname)) {
      throw new HttpError(
        403,
        `Blocked OAuth metadata/token request from public MCP server to private host "${target.hostname}".`,
      )
    }
    return fetch(target, {
      ...init,
      redirect: 'error',
      signal: init?.signal ?? AbortSignal.timeout(REQUEST_MS),
    })
  }
}

/** Reported to the harness as a tool error, so the agent can tell the person what to do. */
export class McpOAuthRequired extends McpError {
  constructor(name: string) {
    super(
      ErrorCode.InvalidRequest,
      `Sign in to the MCP server ${name} again in Settings → MCP, skills & hooks.`,
    )
  }
}

type FlowStatus = McpOAuthFlowState['state']
interface Flow {
  id: string
  key: string
  server: McpOAuthServer
  state: string
  redirectUri: string
  expiresAt: number
  status: FlowStatus
  /** Set when one callback starts exchanging the code. */
  claimed?: boolean
  error?: string
  verifier?: string
  clientInformation?: OAuthClientInformationMixed
  discoveryState?: OAuthDiscoveryState
  listener: Server
  timer: NodeJS.Timeout
  /** Forgets the final state after the client had time to read it. */
  forget?: NodeJS.Timeout
}

class StoredProvider implements OAuthClientProvider {
  private lastReadTokenSnapshot?: string
  constructor(
    protected readonly store: McpOAuth,
    protected readonly key: string,
    protected readonly server: Pick<McpOAuthServer, 'name' | 'url' | 'scope'>,
    private readonly connectionId?: string,
    private readonly proactive = false,
  ) {}
  private current() {
    const saved = this.store.read(this.key)
    return saved?.connectionId === this.connectionId ? saved : undefined
  }
  private requireCurrent() {
    if (!this.current()) throw new McpOAuthRequired(this.server.name)
  }
  get redirectUrl(): string | undefined {
    // Refresh needs the registered redirect; an undefined value selects client_credentials.
    return this.current()?.redirectUri
  }
  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'Dovo Studio',
      redirect_uris: this.redirectUrl ? [this.redirectUrl] : [],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      ...(this.server.scope ? { scope: this.server.scope } : {}),
    }
  }
  clientInformation() {
    return this.current()?.clientInformation as OAuthClientInformationMixed | undefined
  }
  saveClientInformation(clientInformation: OAuthClientInformationMixed) {
    this.requireCurrent()
    this.store.update(this.key, this.server, { clientInformation })
  }
  tokens() {
    const tokens = this.current()?.tokens as OAuthTokens | undefined
    this.lastReadTokenSnapshot = tokens ? JSON.stringify(tokens) : undefined
    return tokens
  }
  saveTokens(tokens: OAuthTokens) {
    this.requireCurrent()
    this.lastReadTokenSnapshot = JSON.stringify(tokens)
    this.store.saveTokens(this.key, this.server, tokens)
  }
  redirectToAuthorization(_url: URL): void {
    // A running agent can refresh tokens but never starts a consent flow.
    // A speculative proactive refresh must not invalidate a still-unexpired or refreshable token on transient failure.
    const saved = this.current()
    const currentSnapshot = saved?.tokens ? JSON.stringify(saved.tokens) : undefined
    const rotatedConcurrently =
      this.lastReadTokenSnapshot !== undefined &&
      currentSnapshot !== undefined &&
      currentSnapshot !== this.lastReadTokenSnapshot
    const stillValid =
      this.proactive &&
      saved?.expiresAt !== undefined &&
      Date.parse(saved.expiresAt) > this.store.currentTime()
    if (saved && !stillValid && !this.proactive && !rotatedConcurrently)
      this.store.update(this.key, this.server, { needsSignIn: true })
    throw new McpOAuthRequired(this.server.name)
  }
  saveCodeVerifier(_verifier: string) {}
  state?(): string
  codeVerifier(): string {
    throw new McpOAuthRequired(this.server.name)
  }
  discoveryState() {
    return this.current()?.discoveryState as OAuthDiscoveryState | undefined
  }
  saveDiscoveryState(discoveryState: OAuthDiscoveryState) {
    this.requireCurrent()
    this.store.update(this.key, this.server, { discoveryState })
  }
  invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery') {
    const saved = this.current()
    if (scope === 'verifier' || !saved) return
    const currentSnapshot = saved.tokens ? JSON.stringify(saved.tokens) : undefined
    const tokensRotatedConcurrently =
      this.lastReadTokenSnapshot !== undefined &&
      currentSnapshot !== undefined &&
      currentSnapshot !== this.lastReadTokenSnapshot
    const clearTokens = (scope === 'all' || scope === 'tokens') && !tokensRotatedConcurrently
    const patch: Partial<Credential> = {
      ...(clearTokens ? { tokens: undefined, expiresAt: undefined } : {}),
      ...(scope === 'all' || scope === 'client' ? { clientInformation: undefined } : {}),
      ...(scope === 'all' || scope === 'discovery' ? { discoveryState: undefined } : {}),
    }
    if (Object.keys(patch).length > 0) this.store.update(this.key, this.server, patch)
  }
}

/** Interactive sign-in: always shows consent and keeps the pending client until the code returns. */
class FlowProvider extends StoredProvider {
  constructor(
    store: McpOAuth,
    private readonly flow: Flow,
    private readonly onRedirect: (url: URL) => void,
  ) {
    super(store, flow.key, flow.server)
  }
  override get redirectUrl() {
    return this.flow.redirectUri
  }
  override clientInformation() {
    if (this.flow.clientInformation) return this.flow.clientInformation
    const saved = this.store.read(this.key)
    // A client registered for another loopback port cannot receive this flow's callback.
    return saved?.redirectUri === this.flow.redirectUri
      ? (saved.clientInformation as OAuthClientInformationMixed | undefined)
      : undefined
  }
  override saveClientInformation(clientInformation: OAuthClientInformationMixed) {
    this.flow.clientInformation = clientInformation
  }
  override tokens() {
    return undefined
  }
  override saveTokens(tokens: OAuthTokens) {
    if (this.flow.status !== 'pending') throw new Error('This sign-in has ended')
    this.store.saveTokens(this.key, this.server, tokens, {
      connectionId: this.flow.id,
      redirectUri: this.flow.redirectUri,
      clientInformation: this.flow.clientInformation ?? this.clientInformation(),
      discoveryState: this.flow.discoveryState,
    })
  }
  override discoveryState() {
    return this.flow.discoveryState
  }
  override saveDiscoveryState(discoveryState: OAuthDiscoveryState) {
    this.flow.discoveryState = discoveryState
  }
  override invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery') {
    if (scope === 'all' || scope === 'client') this.flow.clientInformation = undefined
    if (scope === 'all' || scope === 'discovery') this.flow.discoveryState = undefined
    if (scope === 'verifier') this.flow.verifier = undefined
  }
  override state() {
    return this.flow.state
  }
  override redirectToAuthorization(url: URL) {
    this.onRedirect(url)
  }
  override saveCodeVerifier(verifier: string) {
    this.flow.verifier = verifier
  }
  override codeVerifier() {
    if (!this.flow.verifier) throw new Error('Start the sign-in again')
    return this.flow.verifier
  }
}

export class McpOAuth {
  private readonly flows = new Map<string, Flow>()
  private readonly refreshTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly refreshInFlight = new Set<string>()
  private readonly refreshFlights = new Map<string, Promise<void>>()
  private readonly refreshFailures = new Map<string, number>()
  private readonly refreshScheduledAt = new Map<string, string>()
  private readonly lastRefreshedAt = new Map<string, string>()
  private readonly tokenLifetimes = new Map<string, number>()
  private readonly revokedKeys = new Set<string>()
  private closed = false
  constructor(
    private readonly db: Database.Database,
    private readonly now = () => Date.now(),
    private readonly timers: {
      setTimeout: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>
      clearTimeout: (handle?: ReturnType<typeof setTimeout>) => void
    } = {
      setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
      clearTimeout: (handle) => globalThis.clearTimeout(handle),
    },
    private readonly backgroundRefreshFn?: (
      provider: OAuthClientProvider,
      server: Pick<McpOAuthServer, 'name' | 'url'>,
    ) => Promise<void>,
  ) {
    db.exec(
      'CREATE TABLE IF NOT EXISTS mcp_oauth_credentials (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
    )
  }
  read(key: string): Credential | undefined {
    const value = this.db
      .prepare('SELECT value FROM mcp_oauth_credentials WHERE key=?')
      .pluck()
      .get(key)
    return typeof value === 'string' ? decode(credentialSchema, JSON.parse(value)) : undefined
  }
  update(key: string, server: Pick<McpOAuthServer, 'name' | 'url'>, changes: Partial<Credential>) {
    const next = { ...this.read(key), name: server.name, url: server.url, ...changes }
    this.db
      .prepare(
        'INSERT INTO mcp_oauth_credentials VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      )
      .run(key, JSON.stringify(next))
  }
  saveTokens(
    key: string,
    server: Pick<McpOAuthServer, 'name' | 'url'>,
    tokens: OAuthTokens,
    connection?: Pick<
      Credential,
      'connectionId' | 'redirectUri' | 'clientInformation' | 'discoveryState'
    >,
  ) {
    const current = connection ? undefined : this.read(key)
    const previous = current?.tokens as OAuthTokens | undefined
    // Providers may omit the refresh token on refresh; keep the existing one in that case.
    const saved = {
      ...tokens,
      refresh_token: tokens.refresh_token ?? previous?.refresh_token,
    }
    this.update(key, server, {
      ...connection,
      tokens: saved,
      needsSignIn: undefined,
      expiresAt:
        tokens.expires_in === undefined
          ? undefined
          : new Date(this.now() + tokens.expires_in * 1000).toISOString(),
      connectedAt: current?.connectedAt ?? new Date(this.now()).toISOString(),
    })
    this.revokedKeys.delete(key)
    this.refreshFailures.delete(key)
    if (tokens.expires_in !== undefined && tokens.expires_in > 0) {
      this.tokenLifetimes.set(key, tokens.expires_in * 1000)
    } else {
      this.tokenLifetimes.delete(key)
    }
    this.scheduleBackgroundRefresh(key)
  }

  currentTime(): number {
    return this.now()
  }

  /** Scan stored OAuth credentials and schedule proactive background refreshes before expiry. */
  startBackgroundRefresh(): void {
    if (this.closed) return
    const rows = this.db.prepare('SELECT key FROM mcp_oauth_credentials').all() as Array<{
      key: string
    }>
    for (const row of rows) {
      this.scheduleBackgroundRefresh(row.key)
    }
  }

  /** Inspect background refresh scheduler status for a given server. */
  refreshStatus(server: Pick<McpOAuthServer, 'name' | 'url'>): McpOAuthRefreshStatus {
    const key = mcpOAuthKey(server)
    const scheduledAt = this.refreshScheduledAt.get(key)
    const lastRefreshedAt = this.lastRefreshedAt.get(key)
    return {
      ...(scheduledAt ? { scheduledAt } : {}),
      ...(lastRefreshedAt ? { lastRefreshedAt } : {}),
      consecutiveFailures: this.refreshFailures.get(key) ?? 0,
      inFlight: this.refreshInFlight.has(key),
    }
  }

  /** Schedule or execute a proactive background token refresh for `key` using the pure planner. */
  scheduleBackgroundRefresh(key: string, minBackoffMs = 0): void {
    this.clearRefreshTimer(key)
    if (this.closed || this.revokedKeys.has(key)) return
    const saved = this.read(key)
    const tokens = saved?.tokens ? decode(tokenFieldsSchema, saved.tokens) : undefined
    const expiresAtMs = saved?.expiresAt ? Date.parse(saved.expiresAt) : Number.NaN
    const remainingMs = Number.isFinite(expiresAtMs) ? expiresAtMs - this.now() : null
    const failures = this.refreshFailures.get(key) ?? 0
    const lifetimeMs = this.tokenLifetimes.get(key)
    const leadMs =
      lifetimeMs !== undefined && lifetimeMs > 0
        ? Math.min(DEFAULT_MCP_OAUTH_REFRESH_LEAD_MS, Math.floor(lifetimeMs / 4))
        : DEFAULT_MCP_OAUTH_REFRESH_LEAD_MS
    const action = planMcpOAuthRefresh({
      connected: !!tokens && !saved?.needsSignIn,
      revoked: this.revokedKeys.has(key),
      hasRefreshToken: !!tokens?.refresh_token,
      inFlight: this.refreshInFlight.has(key),
      remainingMs,
      leadMs,
      retryBackoffMs: Math.max(minBackoffMs, nextMcpOAuthRefreshBackoffMs(failures)),
    })
    if (action.kind === 'none') return
    if (action.kind === 'refresh-now') {
      void this.runBackgroundRefresh(key)
      return
    }
    this.refreshScheduledAt.set(key, new Date(this.now() + action.delayMs).toISOString())
    const timerDelay = Math.min(action.delayMs, MAX_MCP_OAUTH_TIMER_DELAY_MS)
    const chunked = action.delayMs > MAX_MCP_OAUTH_TIMER_DELAY_MS
    const handle = this.timers.setTimeout(() => {
      this.refreshTimers.delete(key)
      this.refreshScheduledAt.delete(key)
      if (chunked) {
        this.scheduleBackgroundRefresh(key)
      } else {
        void this.runBackgroundRefresh(key)
      }
    }, timerDelay)
    handle.unref?.()
    this.refreshTimers.set(key, handle)
  }

  private clearRefreshTimer(key: string): void {
    const existing = this.refreshTimers.get(key)
    if (existing) {
      this.timers.clearTimeout(existing)
      this.refreshTimers.delete(key)
    }
    this.refreshScheduledAt.delete(key)
  }

  /** Single-flight OAuth refresh lock per connection key shared across background & foreground callers. */
  async runSingleFlightRefresh(key: string, fn: () => Promise<void>): Promise<void> {
    const existing = this.refreshFlights.get(key)
    if (existing) return existing
    this.refreshInFlight.add(key)
    const flight = Promise.resolve()
      .then(fn)
      .finally(() => {
        this.refreshInFlight.delete(key)
        if (this.refreshFlights.get(key) === flight) this.refreshFlights.delete(key)
      })
    this.refreshFlights.set(key, flight)
    return flight
  }

  /** Foreground single-flight token refresh for an OAuth-connected MCP server. */
  async refreshServerTokens(server: Pick<McpOAuthServer, 'name' | 'url' | 'scope'>): Promise<void> {
    const key = mcpOAuthKey(server)
    await this.runSingleFlightRefresh(key, async () => {
      const saved = this.read(key)
      const tokens = saved?.tokens ? decode(tokenFieldsSchema, saved.tokens) : undefined
      if (!saved || !tokens?.refresh_token || saved.needsSignIn) return
      const provider = new StoredProvider(this, key, server, saved.connectionId, false)
      if (this.backgroundRefreshFn) {
        await this.backgroundRefreshFn(provider, { name: saved.name, url: saved.url })
      } else {
        await auth(provider, { serverUrl: saved.url, fetchFn: createOAuthFetch(saved.url) })
      }
    })
  }

  private async runBackgroundRefresh(key: string): Promise<void> {
    if (this.closed || this.revokedKeys.has(key) || this.refreshInFlight.has(key)) return
    const saved = this.read(key)
    const tokens = saved?.tokens ? decode(tokenFieldsSchema, saved.tokens) : undefined
    if (!saved || !tokens?.refresh_token || saved.needsSignIn) return
    const target = { name: saved.name, url: saved.url }
    const provider = new StoredProvider(this, key, target, saved.connectionId, true)
    let minNextDelayMs = 0
    try {
      await this.runSingleFlightRefresh(key, async () => {
        if (this.backgroundRefreshFn) {
          await this.backgroundRefreshFn(provider, target)
        } else {
          await auth(provider, { serverUrl: saved.url, fetchFn: createOAuthFetch(saved.url) })
        }
      })
      if (!this.closed && !this.revokedKeys.has(key)) {
        this.refreshFailures.delete(key)
        this.lastRefreshedAt.set(key, new Date(this.now()).toISOString())
        // Guard against a tight refresh loop if the server did not extend expiresAt beyond leadMs.
        const latest = this.read(key)
        const latestExpiresAt = latest?.expiresAt ? Date.parse(latest.expiresAt) : Number.NaN
        const lifetimeMs = this.tokenLifetimes.get(key)
        const leadMs =
          lifetimeMs !== undefined && lifetimeMs > 0
            ? Math.min(DEFAULT_MCP_OAUTH_REFRESH_LEAD_MS, Math.floor(lifetimeMs / 4))
            : DEFAULT_MCP_OAUTH_REFRESH_LEAD_MS
        if (!Number.isFinite(latestExpiresAt) || latestExpiresAt - this.now() <= leadMs) {
          minNextDelayMs = MIN_MCP_OAUTH_REFRESH_DELAY_MS
        }
      }
    } catch {
      if (!this.closed && !this.revokedKeys.has(key)) {
        this.refreshFailures.set(key, (this.refreshFailures.get(key) ?? 0) + 1)
      }
    } finally {
      if (!this.closed && !this.revokedKeys.has(key)) {
        this.scheduleBackgroundRefresh(key, minNextDelayMs)
      }
    }
  }

  /** The provider for runtime MCP clients. It refreshes tokens and never prompts. */
  provider(server: McpServer): OAuthClientProvider | undefined {
    if (!server.oauth || server.transport !== 'http') return undefined
    const target = { name: server.name, url: server.url, scope: server.oauth.scope }
    const key = mcpOAuthKey(target)
    const saved = this.read(key)
    if (!saved?.tokens || saved.needsSignIn) throw new McpOAuthRequired(server.name)
    return new StoredProvider(this, key, target, saved.connectionId)
  }

  /** Return the stored bearer access token for an OAuth-connected HTTP MCP server, if available. */
  accessToken(server: Pick<McpOAuthServer, 'name' | 'url'>): string | undefined {
    const saved = this.read(mcpOAuthKey(server))
    if (!saved?.tokens || saved.needsSignIn) return undefined
    if (saved.expiresAt && Date.parse(saved.expiresAt) <= this.now()) return undefined
    const tokens =
      typeof saved.tokens === 'object' ? (saved.tokens as { access_token?: unknown }) : undefined
    return typeof tokens?.access_token === 'string' ? tokens.access_token : undefined
  }

  connectionId(server: McpServer) {
    if (!server.oauth || server.transport !== 'http') return undefined
    const saved = this.read(mcpOAuthKey(server))
    if (!saved?.tokens || saved.needsSignIn) throw new McpOAuthRequired(server.name)
    return saved.connectionId ?? 'legacy'
  }

  status(servers: McpOAuthServer[]): McpOAuthStatus[] {
    return servers.map((server) => {
      const saved = this.read(mcpOAuthKey(server))
      const tokens = saved?.tokens ? decode(tokenFieldsSchema, saved.tokens) : undefined
      const expired =
        saved?.needsSignIn ||
        (!!saved?.expiresAt && Date.parse(saved.expiresAt) <= this.now() && !tokens?.refresh_token)
      return {
        name: server.name,
        url: server.url,
        state: !tokens ? 'disconnected' : expired ? 'expired' : 'connected',
        refreshable: !!tokens?.refresh_token,
        ...(saved?.expiresAt ? { expiresAt: saved.expiresAt } : {}),
        ...(tokens?.scope ? { scope: tokens.scope } : {}),
        ...(saved?.connectedAt && tokens ? { connectedAt: saved.connectedAt } : {}),
      }
    })
  }

  async connect(server: McpOAuthServer): Promise<McpOAuthFlow> {
    const url = new URL(server.url)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      throw new HttpError(400, 'Enter an HTTP(S) server URL without embedded credentials')
    const key = mcpOAuthKey(server)
    const listener = createServer()
    await new Promise<void>((resolve, reject) => {
      listener.once('error', reject)
      listener.listen(0, '127.0.0.1', resolve)
    })
    const address = listener.address()
    if (!address || typeof address === 'string') {
      listener.close()
      throw new Error('No loopback port')
    }
    // Register the new listener and replace the previous flow in one synchronous step.
    for (const flow of this.flows.values())
      if (flow.key === key && flow.status === 'pending') this.finish(flow, 'cancelled')
    const flow: Flow = {
      id: randomUUID(),
      key,
      server,
      state: randomBytes(24).toString('base64url'),
      redirectUri: `http://127.0.0.1:${address.port}/callback`,
      expiresAt: this.now() + FLOW_MS,
      status: 'pending',
      listener,
      // A claimed code is being exchanged; the exchange decides the outcome, not the clock.
      timer: this.timers.setTimeout(() => {
        if (!flow.claimed) this.finish(flow, 'expired', 'Sign-in expired')
      }, FLOW_MS),
    }
    flow.timer.unref?.()
    this.flows.set(flow.id, flow)
    listener.on('request', (request, response) => {
      const callback = new URL(request.url ?? '/', flow.redirectUri)
      if (request.method !== 'GET' || callback.pathname !== '/callback') {
        response.writeHead(404).end()
        return
      }
      void this.complete(flow.id, callback.href).then(
        (result) => {
          response.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
            'Content-Security-Policy': "default-src 'none'",
          })
          response.end(
            result.state === 'connected'
              ? '<!doctype html><title>Dovo Studio</title><p>Signed in. You can close this window and return to Dovo Studio.</p>'
              : '<!doctype html><title>Dovo Studio</title><p>Sign-in did not complete. Return to Dovo Studio for details.</p>',
          )
        },
        () => response.writeHead(400).end(),
      )
    })
    let authorizationUrl: URL | undefined
    try {
      const result = await auth(
        new FlowProvider(this, flow, (url) => {
          authorizationUrl = url
        }),
        { serverUrl: server.url, scope: server.scope, fetchFn: createOAuthFetch(server.url) },
      )
      if (result !== 'REDIRECT' || !authorizationUrl)
        throw new Error('The server did not request a browser sign-in')
    } catch (error) {
      if (flow.status !== 'pending') throw new HttpError(409, 'This sign-in has ended.')
      this.finish(flow, 'failed', oauthError(error))
      throw new HttpError(502, `Could not start sign-in: ${oauthError(error)}`)
    }
    if (flow.status !== 'pending') throw new HttpError(409, 'This sign-in has ended.')
    return {
      flowId: flow.id,
      authorizationUrl: authorizationUrl.href,
      redirectUri: flow.redirectUri,
      expiresAt: new Date(flow.expiresAt).toISOString(),
    }
  }

  flow(flowId: string): McpOAuthFlowState {
    const flow = this.flows.get(flowId)
    if (!flow) return { flowId, state: 'expired' }
    return { flowId, state: flow.status, ...(flow.error ? { error: flow.error } : {}) }
  }

  /** Completes from the loopback listener or from a pasted browser address. */
  async complete(flowId: string, callbackUrl: string): Promise<McpOAuthFlowState> {
    const flow = this.flows.get(flowId)
    if (!flow) throw new HttpError(404, 'This sign-in expired. Select Connect again.')
    if (flow.status !== 'pending' || flow.claimed) return this.flow(flowId)
    let callback: URL
    try {
      callback = new URL(callbackUrl.trim())
    } catch {
      throw new HttpError(400, 'Paste the full address from the browser after sign-in')
    }
    const expected = new URL(flow.redirectUri)
    if (
      callback.protocol !== 'http:' ||
      callback.host !== expected.host ||
      callback.pathname !== expected.pathname ||
      callback.username ||
      callback.password
    )
      throw new HttpError(400, `Paste the browser address that starts with ${flow.redirectUri}`)
    if (callback.searchParams.get('state') !== flow.state)
      throw new HttpError(400, 'This address belongs to a different sign-in')
    const denied = callback.searchParams.get('error')
    if (denied) {
      this.finish(flow, 'failed', `The provider returned ${denied.slice(0, 80)}`)
      return this.flow(flowId)
    }
    const code = callback.searchParams.get('code')
    if (!code) throw new HttpError(400, 'The address has no authorization code')
    // Claim the code once, so a pasted address and the loopback request cannot both exchange it.
    flow.claimed = true
    this.timers.clearTimeout(flow.timer)
    try {
      const result = await auth(new FlowProvider(this, flow, () => {}), {
        serverUrl: flow.server.url,
        scope: flow.server.scope,
        authorizationCode: code,
        fetchFn: createOAuthFetch(flow.server.url),
      })
      if (result !== 'AUTHORIZED') throw new Error('The provider did not issue a token')
      if (flow.status === 'pending') this.finish(flow, 'connected')
    } catch (error) {
      if (flow.status === 'pending') this.finish(flow, 'failed', oauthError(error))
    }
    return this.flow(flowId)
  }

  cancel(flowId: string) {
    const flow = this.flows.get(flowId)
    if (flow?.status === 'pending') this.finish(flow, 'cancelled')
    return this.flow(flowId)
  }

  /** Removes the local connection and asks the provider to revoke it when it supports that. */
  async disconnect(server: McpOAuthServer) {
    const key = mcpOAuthKey(server)
    this.revokedKeys.add(key)
    this.clearRefreshTimer(key)
    this.refreshFailures.delete(key)
    this.tokenLifetimes.delete(key)
    for (const flow of this.flows.values())
      if (flow.key === key && flow.status === 'pending') this.finish(flow, 'cancelled')
    const saved = this.read(key)
    this.db.prepare('DELETE FROM mcp_oauth_credentials WHERE key=?').run(key)
    let revoked = false
    const tokens = saved?.tokens ? decode(tokenFieldsSchema, saved.tokens) : undefined
    const endpoint = revocationEndpoint(saved?.discoveryState)
    const clientId = clientIdOf(saved?.clientInformation)
    if (tokens && endpoint && clientId) {
      revoked = true
      for (const [token, hint] of [
        [tokens.refresh_token, 'refresh_token'],
        [tokens.access_token, 'access_token'],
      ] as const) {
        if (!token) continue
        const revokeFetch = createOAuthFetch(saved?.url ?? endpoint)
        const response = await revokeFetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token, token_type_hint: hint, client_id: clientId }),
        }).catch(() => undefined)
        await response?.body?.cancel()
        if (!response?.ok) revoked = false
      }
    }
    return { revoked }
  }

  /** Shutdown cancels sign-ins still waiting for consent and keeps finished results intact. */
  close() {
    this.closed = true
    for (const handle of this.refreshTimers.values()) {
      this.timers.clearTimeout(handle)
    }
    this.refreshTimers.clear()
    this.refreshScheduledAt.clear()
    this.tokenLifetimes.clear()
    for (const flow of this.flows.values()) {
      if (flow.status === 'pending') this.end(flow, 'cancelled')
      this.timers.clearTimeout(flow.forget)
    }
    this.flows.clear()
  }

  private finish(flow: Flow, status: Exclude<FlowStatus, 'pending'>, error?: string) {
    this.end(flow, status, error)
    // Keep the final state briefly so the client can read it, then forget the flow.
    flow.forget = this.timers.setTimeout(() => this.flows.delete(flow.id), FLOW_MS)
    flow.forget.unref?.()
  }

  private end(flow: Flow, status: Exclude<FlowStatus, 'pending'>, error?: string) {
    flow.status = status
    flow.error = error
    flow.verifier = undefined
    this.timers.clearTimeout(flow.timer)
    // Stop new connections; an in-flight callback still receives its page.
    flow.listener.close()
    flow.listener.closeIdleConnections?.()
  }
}

function revocationEndpoint(discoveryState: unknown) {
  const metadata =
    discoveryState && typeof discoveryState === 'object'
      ? (discoveryState as OAuthDiscoveryState).authorizationServerMetadata
      : undefined
  const endpoint = metadata && 'revocation_endpoint' in metadata && metadata.revocation_endpoint
  return typeof endpoint === 'string' ? endpoint : undefined
}

function clientIdOf(information: unknown) {
  return information && typeof information === 'object' && 'client_id' in information
    ? String(information.client_id)
    : undefined
}

/** Provider errors can echo request data; keep the class and a bounded description only. */
function oauthError(error: unknown) {
  if (error instanceof McpOAuthRequired) return error.message
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/[A-Za-z0-9._~+/-]{32,}=*/g, '[redacted]').slice(0, 300)
}
