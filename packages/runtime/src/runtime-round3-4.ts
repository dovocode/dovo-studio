import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import type Database from 'better-sqlite3'
import {
  auditRecordedToolCalls,
  buildPluginConnectRequest,
  canInstallMarketplaceItem,
  decode,
  larkConnectorConfigSchema,
  marketplaceCatalogItemSchema,
  marketplaceSourceSchema,
  normalizeLarkMessageText,
  proxyBridgeConfigSchema,
  PtyReplayRingBuffer,
  redactDiagnosticText,
  resolveElicitationRequester,
  sanitizeToolOutput,
  searchDeferredTools,
  shouldSkipWebFetchApproval,
  validatePtySessionMeta,
  webFetchPolicySchema,
  type CodeModeCommandResult,
  type CustomHeadersHelperConfig,
  type DeferredToolEntry,
  type LarkConnectorConfig,
  type LocalModelServer,
  type MarketplaceCatalogItem,
  type MarketplaceSource,
  type PluginCatalogEntry,
  type PromptCancelReason,
  type ProxyBridgeConfig,
  type PtyReplaySnapshot,
  type RedactedDiagnosticsBundle,
  type SkillCatalogLayout,
  type TurnMetadataToolCard,
  type VerifiedElicitationRequester,
  type WebFetchPolicy,
} from '@dovo/protocol'
import { HttpError } from './errors.js'

const execFileAsync = promisify(execFile)

/** #13: In-memory detached PTY 512 KiB replay ring buffer + bounded 16 KiB metadata per session. */
export class PtyReplayStore {
  private readonly buffers = new Map<string, { ring: PtyReplayRingBuffer; meta?: string }>()

  register(sessionId: string, meta?: string): void {
    const validated = validatePtySessionMeta(meta)
    const existing = this.buffers.get(sessionId)
    if (existing) {
      if (validated !== undefined) existing.meta = validated
      return
    }
    this.buffers.set(sessionId, { ring: new PtyReplayRingBuffer(), meta: validated })
  }

  append(sessionId: string, chunk: Uint8Array | string): void {
    let entry = this.buffers.get(sessionId)
    if (!entry) {
      entry = { ring: new PtyReplayRingBuffer() }
      this.buffers.set(sessionId, entry)
    }
    const bytes = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
    entry.ring.append(bytes)
  }

  getReplayBuffer(sessionId: string): PtyReplaySnapshot {
    const entry = this.buffers.get(sessionId)
    if (!entry) {
      return { sessionId, replayBase64: '', bytes: 0, truncated: false }
    }
    const { data, bytes, truncated } = entry.ring.readAll()
    return {
      sessionId,
      ...(entry.meta !== undefined ? { meta: entry.meta } : {}),
      replayBase64: Buffer.from(data).toString('base64'),
      bytes,
      truncated,
    }
  }

  remove(sessionId: string): void {
    this.buffers.delete(sessionId)
  }
}

/** #19: Probe common local model servers (Ollama, LM Studio, llama.cpp, vLLM) with bounded timeouts. */
export async function discoverLocalModelServers(
  customEndpoints?: Partial<Record<LocalModelServer['provider'], string>>,
  timeoutMs = 1500,
): Promise<LocalModelServer[]> {
  const targets: Array<{
    provider: LocalModelServer['provider']
    baseUrl: string
    probePath: string
  }> = [
    {
      provider: 'ollama',
      baseUrl: customEndpoints?.ollama ?? 'http://127.0.0.1:11434',
      probePath: '/api/tags',
    },
    {
      provider: 'lmstudio',
      baseUrl: customEndpoints?.lmstudio ?? 'http://127.0.0.1:1234',
      probePath: '/v1/models',
    },
    {
      provider: 'llamacpp',
      baseUrl: customEndpoints?.llamacpp ?? 'http://127.0.0.1:8080',
      probePath: '/v1/models',
    },
    {
      provider: 'vllm',
      baseUrl: customEndpoints?.vllm ?? 'http://127.0.0.1:8000',
      probePath: '/v1/models',
    },
  ]

  const results = await Promise.all(
    targets.map(async (target): Promise<LocalModelServer> => {
      try {
        const res = await fetch(`${target.baseUrl.replace(/\/+$/, '')}${target.probePath}`, {
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (!res.ok)
          return {
            provider: target.provider,
            baseUrl: target.baseUrl,
            reachable: false,
            models: [],
          }
        const json = (await res.json()) as Record<string, unknown>
        const rawList = Array.isArray(json.models)
          ? json.models
          : Array.isArray(json.data)
            ? json.data
            : []
        const models = rawList
          .map((item) => {
            if (!item || typeof item !== 'object') return null
            const rec = item as Record<string, unknown>
            const id = String(rec.id ?? rec.name ?? '').trim()
            if (!id) return null
            const ctx =
              typeof rec.context_length === 'number'
                ? rec.context_length
                : typeof rec.max_model_len === 'number'
                  ? rec.max_model_len
                  : undefined
            return {
              id,
              ...(ctx ? { contextWindow: ctx } : {}),
              supportsTools: !/embed|rerank|whisper/i.test(id),
            }
          })
          .filter((m): m is NonNullable<typeof m> => m !== null)
        return { provider: target.provider, baseUrl: target.baseUrl, reachable: true, models }
      } catch {
        return { provider: target.provider, baseUrl: target.baseUrl, reachable: false, models: [] }
      }
    }),
  )
  return results
}

/** #8: Execute a bounded Code Mode shell command with hard timeout and explicit `truncated` flag. */
export async function runBoundedCodeModeCommand(input: {
  command: string
  cwd: string
  timeoutMs?: number
  maxOutputChars?: number
}): Promise<CodeModeCommandResult> {
  const timeoutMs = Math.max(500, Math.min(300_000, input.timeoutMs ?? 30_000))
  const maxChars = Math.max(1024, input.maxOutputChars ?? 32 * 1024)
  const shell = process.platform === 'win32' ? 'cmd.exe' : '/bin/sh'
  const args =
    process.platform === 'win32' ? ['/d', '/s', '/c', input.command] : ['-c', input.command]
  try {
    const { stdout, stderr } = await execFileAsync(shell, args, {
      cwd: input.cwd,
      timeout: timeoutMs,
      maxBuffer: 2 * 1024 * 1024,
    })
    const safeOut = sanitizeToolOutput(stdout, maxChars)
    const safeErr = sanitizeToolOutput(stderr, maxChars)
    return {
      exitCode: 0,
      stdout: safeOut.binary ? (safeOut.notice ?? '') : safeOut.text,
      stderr: safeErr.binary ? (safeErr.notice ?? '') : safeErr.text,
      truncated: safeOut.truncated || safeErr.truncated,
      timedOut: false,
      timeoutMs,
    }
  } catch (cause) {
    const err = cause as NodeJS.ErrnoException & {
      stdout?: string
      stderr?: string
      killed?: boolean
      signal?: string
      code?: number | string
    }
    const timedOut = Boolean(err.killed || err.signal === 'SIGTERM' || err.signal === 'SIGKILL')
    const safeOut = sanitizeToolOutput(err.stdout ?? '', maxChars)
    const safeErr = sanitizeToolOutput(err.stderr ?? err.message ?? '', maxChars)
    return {
      exitCode: typeof err.code === 'number' ? err.code : timedOut ? 124 : 1,
      stdout: safeOut.binary ? (safeOut.notice ?? '') : safeOut.text,
      stderr: safeErr.binary ? (safeErr.notice ?? '') : safeErr.text,
      truncated: safeOut.truncated || safeErr.truncated,
      timedOut,
      timeoutMs,
    }
  }
}

/** #24: Execute a configured custom request headers helper command with short TTL cache. */
export class CustomHeadersHelperRunner {
  private readonly cache = new Map<string, { headers: Record<string, string>; expiresAt: number }>()

  async resolve(config: CustomHeadersHelperConfig): Promise<Record<string, string>> {
    const key = JSON.stringify([config.command, config.args ?? []])
    const now = Date.now()
    const cached = this.cache.get(key)
    if (cached && cached.expiresAt > now) return { ...cached.headers }
    const timeoutMs = Math.max(500, Math.min(30_000, config.timeoutMs ?? 5000))
    const { stdout } = await execFileAsync(config.command, config.args ?? [], {
      timeout: timeoutMs,
      maxBuffer: 64 * 1024,
    })
    const parsed: unknown = JSON.parse(stdout.trim() || '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new HttpError(400, 'Custom headers helper must output a JSON object of string headers.')
    }
    const headers: Record<string, string> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && !/[\r\n]/.test(k) && !/[\r\n]/.test(v)) {
        headers[k] = v
      }
    }
    const ttlMs = Math.max(0, (config.cacheTtlSeconds ?? 60) * 1000)
    if (ttlMs > 0) this.cache.set(key, { headers, expiresAt: now + ttlMs })
    return { ...headers }
  }
}

/** Unified SQLite-backed store for Round 3-4 runtime enhancements. */
export class Round34RuntimeStore {
  readonly ptyReplay = new PtyReplayStore()
  readonly headersHelper = new CustomHeadersHelperRunner()
  private readonly deferredTools = new Map<string, DeferredToolEntry>()
  private readonly elicitationRequesters = new Map<string, VerifiedElicitationRequester>()
  private readonly promptCancelReasons = new Map<string, PromptCancelReason>()
  private readonly turnMetadataCards = new Map<string, TurnMetadataToolCard[]>()
  private readonly larkOutbox: Array<{
    id: string
    chatId: string
    text: string
    createdAt: string
  }> = []

  constructor(private readonly db: Database.Database) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS marketplace_sources (
        id TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS marketplace_items (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS round34_kv (
        key TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `)
    this.ensureBuiltinMarketplace()
  }

  private ensureBuiltinMarketplace(): void {
    const existing = this.db
      .prepare('SELECT id FROM marketplace_sources WHERE id = ?')
      .get('builtin-dovo') as { id: string } | undefined
    if (!existing) {
      const now = new Date().toISOString()
      const builtin: MarketplaceSource = {
        id: 'builtin-dovo',
        name: 'Dovo Official Catalog',
        repoUrl: 'https://github.com/dovocode/dovo-studio',
        trusted: true,
        builtin: true,
        updatedAt: now,
      }
      this.db
        .prepare('INSERT INTO marketplace_sources (id, payload, updated_at) VALUES (?, ?, ?)')
        .run(builtin.id, JSON.stringify(builtin), now)
    }
  }

  // #3 Deferred tool search
  registerDeferredTools(entries: readonly DeferredToolEntry[]): number {
    for (const entry of entries) {
      this.deferredTools.set(`${entry.server}:${entry.name}`, entry)
    }
    return this.deferredTools.size
  }

  searchDeferred(query: string, limit = 12) {
    return searchDeferredTools([...this.deferredTools.values()], query, limit)
  }

  // #4 & #22 Elicitation requester & explicit cancel reason
  bindElicitationRequester(
    questionId: string,
    input: Parameters<typeof resolveElicitationRequester>[0],
  ): VerifiedElicitationRequester {
    const resolved = resolveElicitationRequester(input)
    this.elicitationRequesters.set(questionId, resolved)
    return resolved
  }

  getElicitationRequester(questionId: string): VerifiedElicitationRequester {
    return (
      this.elicitationRequesters.get(questionId) ?? {
        verified: false,
        displayName: 'Unknown ACP server',
        sourceKind: 'unknown',
      }
    )
  }

  recordPromptCancelReason(questionId: string, reason: PromptCancelReason): void {
    this.promptCancelReasons.set(questionId, reason)
  }

  getPromptCancelReason(questionId: string): PromptCancelReason | undefined {
    return this.promptCancelReasons.get(questionId)
  }

  // #10 In-chat plugin search & connect request
  searchPlugins(catalog: readonly PluginCatalogEntry[], query: string): PluginCatalogEntry[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    return catalog
      .map((entry) => {
        const hay = `${entry.name} ${entry.description} ${entry.kind}`.toLowerCase()
        const score =
          terms.length === 0
            ? 1
            : terms.reduce(
                (acc, t) =>
                  acc + (entry.name.toLowerCase().includes(t) ? 3 : hay.includes(t) ? 1 : 0),
                0,
              )
        return { entry, score }
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.entry)
  }

  requestPluginConnection(entry: PluginCatalogEntry) {
    return buildPluginConnectRequest(entry)
  }

  // #11 Multi-repo marketplace sources with trust gate
  listMarketplaceSources(): MarketplaceSource[] {
    const rows = this.db
      .prepare('SELECT payload FROM marketplace_sources ORDER BY updated_at DESC')
      .all() as Array<{ payload: string }>
    return rows.map((r) => decode(marketplaceSourceSchema, JSON.parse(r.payload)))
  }

  upsertMarketplaceSource(input: {
    id?: string
    name: string
    repoUrl: string
    trusted?: boolean
    lastError?: string
  }): MarketplaceSource {
    const id = input.id?.trim() || randomUUID()
    const existingRow = this.db
      .prepare('SELECT payload FROM marketplace_sources WHERE id = ?')
      .get(id) as { payload: string } | undefined
    const existing = existingRow
      ? decode(marketplaceSourceSchema, JSON.parse(existingRow.payload))
      : undefined
    const now = new Date().toISOString()
    const source: MarketplaceSource = decode(marketplaceSourceSchema, {
      id,
      name: input.name.trim() || existing?.name || 'Custom Marketplace',
      repoUrl: input.repoUrl.trim(),
      trusted: input.trusted ?? existing?.trusted ?? false,
      builtin: existing?.builtin ?? false,
      ...(input.lastError ? { lastError: input.lastError } : {}),
      updatedAt: now,
    })
    this.db
      .prepare(
        `INSERT INTO marketplace_sources (id, payload, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run(id, JSON.stringify(source), now)
    return source
  }

  removeMarketplaceSource(id: string): boolean {
    if (id === 'builtin-dovo') throw new HttpError(400, 'Cannot remove the built-in Dovo catalog.')
    this.db.prepare('DELETE FROM marketplace_items WHERE source_id = ?').run(id)
    const res = this.db.prepare('DELETE FROM marketplace_sources WHERE id = ?').run(id)
    return res.changes > 0
  }

  saveMarketplaceItems(sourceId: string, items: readonly MarketplaceCatalogItem[]): void {
    const validated = items.map((item) =>
      decode(marketplaceCatalogItemSchema, { ...item, sourceId }),
    )
    const replace = this.db.transaction(() => {
      this.db.prepare('DELETE FROM marketplace_items WHERE source_id = ?').run(sourceId)
      const insert = this.db.prepare(
        'INSERT INTO marketplace_items (id, source_id, payload) VALUES (?, ?, ?)',
      )
      for (const valid of validated) {
        insert.run(valid.id, sourceId, JSON.stringify(valid))
      }
    })
    replace()
  }

  listMarketplaceItems(): { sources: MarketplaceSource[]; items: MarketplaceCatalogItem[] } {
    const sources = this.listMarketplaceSources()
    const rows = this.db.prepare('SELECT payload FROM marketplace_items').all() as Array<{
      payload: string
    }>
    const items = rows.map((r) => decode(marketplaceCatalogItemSchema, JSON.parse(r.payload)))
    return { sources, items }
  }

  assertCanInstallMarketplaceItem(itemId: string): {
    item: MarketplaceCatalogItem
    source: MarketplaceSource
  } {
    const row = this.db
      .prepare('SELECT payload FROM marketplace_items WHERE id = ?')
      .get(itemId) as { payload: string } | undefined
    if (!row) throw new HttpError(404, `Marketplace item "${itemId}" not found.`)
    const item = decode(marketplaceCatalogItemSchema, JSON.parse(row.payload))
    const source = this.listMarketplaceSources().find((s) => s.id === item.sourceId)
    const check = canInstallMarketplaceItem(item, source)
    if (!check.allowed) throw new HttpError(403, check.reason)
    return { item, source: source! }
  }

  // #20 Guardian transcript audit + turn metadata tool cards
  auditTranscript(calls: readonly { id: string; toolName: string; argsSummary: string }[]) {
    return auditRecordedToolCalls(calls)
  }

  recordTurnToolCards(taskId: string, cards: readonly TurnMetadataToolCard[]): void {
    this.turnMetadataCards.set(taskId, [...cards])
  }

  getTurnToolCards(taskId: string): TurnMetadataToolCard[] {
    return this.turnMetadataCards.get(taskId) ?? []
  }

  // #23 Redacted diagnostics bundle
  buildRedactedDiagnostics(input: {
    runtimeVersion: string
    lines: readonly string[]
  }): RedactedDiagnosticsBundle {
    let secretsRedactedCount = 0
    const redactedEntries = input.lines.slice(-200).map((line) => {
      const res = redactDiagnosticText(line)
      secretsRedactedCount += res.redactedCount
      return res.text
    })
    return {
      generatedAt: new Date().toISOString(),
      runtimeVersion: input.runtimeVersion,
      platform: `${process.platform}-${process.arch}`,
      summary: `${redactedEntries.length} diagnostic entries (${secretsRedactedCount} secret(s) redacted)`,
      redactedEntries,
      secretsRedactedCount,
    }
  }

  // #25 Proxy & stdio/TCP bridge config
  getProxyBridgeConfig(): ProxyBridgeConfig {
    const row = this.db
      .prepare('SELECT payload FROM round34_kv WHERE key = ?')
      .get('proxy_bridge') as { payload: string } | undefined
    if (!row) return { bridgeMode: 'disabled' }
    return decode(proxyBridgeConfigSchema, JSON.parse(row.payload))
  }

  saveProxyBridgeConfig(config: ProxyBridgeConfig): ProxyBridgeConfig {
    const valid = decode(proxyBridgeConfigSchema, config)
    this.db
      .prepare(
        `INSERT INTO round34_kv (key, payload, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run('proxy_bridge', JSON.stringify(valid), new Date().toISOString())
    return valid
  }

  // #27 Feishu / Lark connector config & outbox
  getLarkConnector(): LarkConnectorConfig {
    const row = this.db
      .prepare('SELECT payload FROM round34_kv WHERE key = ?')
      .get('lark_connector') as { payload: string } | undefined
    if (!row) {
      return {
        enabled: false,
        appId: '',
        appSecretEnv: 'LARK_APP_SECRET',
        domain: 'lark',
        whoCanAsk: 'owner-only',
        allowedOpenIds: [],
      }
    }
    return decode(larkConnectorConfigSchema, JSON.parse(row.payload))
  }

  saveLarkConnector(config: LarkConnectorConfig): LarkConnectorConfig {
    const valid = decode(larkConnectorConfigSchema, config)
    this.db
      .prepare(
        `INSERT INTO round34_kv (key, payload, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run('lark_connector', JSON.stringify(valid), new Date().toISOString())
    return valid
  }

  enqueueLarkReply(chatId: string, rawText: string) {
    const item = {
      id: randomUUID(),
      chatId,
      text: normalizeLarkMessageText(rawText),
      createdAt: new Date().toISOString(),
    }
    this.larkOutbox.push(item)
    return item
  }

  drainLarkOutbox() {
    return this.larkOutbox.splice(0, this.larkOutbox.length)
  }

  hasLarkOutboxPending(): boolean {
    return this.larkOutbox.length > 0
  }

  /** Deliver queued Lark/Feishu replies via the configured OpenAPI app credentials. */
  async deliverLarkOutbox(
    fetchImpl: typeof fetch = fetch,
  ): Promise<{ sent: number; failed: number; pending: number; skippedReason?: string }> {
    if (this.larkOutbox.length === 0) {
      return { sent: 0, failed: 0, pending: 0, skippedReason: 'empty' }
    }
    const config = this.getLarkConnector()
    if (!config.enabled || !config.appId.trim()) {
      return {
        sent: 0,
        failed: 0,
        pending: this.larkOutbox.length,
        skippedReason: 'disabled_or_unconfigured',
      }
    }
    const appSecret = process.env[config.appSecretEnv]?.trim()
    if (!appSecret) {
      return {
        sent: 0,
        failed: 0,
        pending: this.larkOutbox.length,
        skippedReason: 'missing_app_secret_env',
      }
    }
    const base =
      config.domain === 'feishu' ? 'https://open.feishu.cn' : 'https://open.larksuite.com'
    const tokenRes = await fetchImpl(`${base}/open-apis/auth/v3/tenant_access_token/internal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_id: config.appId, app_secret: appSecret }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!tokenRes.ok) {
      return {
        sent: 0,
        failed: this.larkOutbox.length,
        pending: this.larkOutbox.length,
        skippedReason: `auth_http_${tokenRes.status}`,
      }
    }
    const tokenJson = (await tokenRes.json()) as { tenant_access_token?: string }
    const accessToken = tokenJson.tenant_access_token
    if (!accessToken) {
      return {
        sent: 0,
        failed: this.larkOutbox.length,
        pending: this.larkOutbox.length,
        skippedReason: 'missing_tenant_access_token',
      }
    }
    const batch = this.larkOutbox.splice(0, this.larkOutbox.length)
    let sent = 0
    const remaining: typeof batch = []
    for (const item of batch) {
      try {
        const res = await fetchImpl(`${base}/open-apis/im/v1/messages?receive_id_type=chat_id`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({
            receive_id: item.chatId,
            msg_type: 'text',
            content: JSON.stringify({ text: item.text }),
          }),
          signal: AbortSignal.timeout(10_000),
        })
        void res.body?.cancel().catch(() => {})
        if (res.ok) sent += 1
        else remaining.push(item)
      } catch {
        remaining.push(item)
      }
    }
    if (remaining.length) this.larkOutbox.unshift(...remaining)
    return { sent, failed: remaining.length, pending: this.larkOutbox.length }
  }

  // #28 Skill catalog layout & WebFetch allow-list skip-ask policy
  getWebFetchPolicy(): WebFetchPolicy {
    const row = this.db
      .prepare('SELECT payload FROM round34_kv WHERE key = ?')
      .get('webfetch_policy') as { payload: string } | undefined
    if (!row) return { allowRulesSkipAsk: false, allowedHosts: [] }
    return decode(webFetchPolicySchema, JSON.parse(row.payload))
  }

  saveWebFetchPolicy(policy: WebFetchPolicy): WebFetchPolicy {
    const valid = decode(webFetchPolicySchema, policy)
    this.db
      .prepare(
        `INSERT INTO round34_kv (key, payload, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run('webfetch_policy', JSON.stringify(valid), new Date().toISOString())
    return valid
  }

  checkWebFetchSkip(url: string): boolean {
    return shouldSkipWebFetchApproval(url, this.getWebFetchPolicy())
  }

  getSkillCatalogLayouts(): Record<string, SkillCatalogLayout> {
    const row = this.db
      .prepare('SELECT payload FROM round34_kv WHERE key = ?')
      .get('skill_catalog_layouts') as { payload: string } | undefined
    return row ? (JSON.parse(row.payload) as Record<string, SkillCatalogLayout>) : {}
  }

  setSkillCatalogLayout(
    modelKey: string,
    layout: SkillCatalogLayout,
  ): Record<string, SkillCatalogLayout> {
    const next = { ...this.getSkillCatalogLayouts(), [modelKey]: layout }
    this.db
      .prepare(
        `INSERT INTO round34_kv (key, payload, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run('skill_catalog_layouts', JSON.stringify(next), new Date().toISOString())
    return next
  }
}
