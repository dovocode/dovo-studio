import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import {
  decode,
  isolatedAccountEnv,
  providerAccountProfileSchema,
  selectFailoverAccount,
  type ProviderAccountProfile,
} from '@dovo/protocol'
import { HttpError } from '../../errors.js'

/** Isolated multi-account auth home manager for Codex, Claude Code, OpenCode, etc.
 * Never mutates the user's system default (~/.codex, ~/.claude). */
export class ProviderAccountStore {
  private _revision = 0
  private cachedAll?: ProviderAccountProfile[]
  private cachedByProvider = new Map<ProviderAccountProfile['provider'], ProviderAccountProfile[]>()

  get revision() {
    return this._revision
  }

  private invalidate() {
    this._revision++
    this.cachedAll = undefined
    this.cachedByProvider.clear()
  }

  constructor(
    private readonly db: Database.Database,
    private readonly accountsRootDir: string,
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS provider_accounts (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 0,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`)
  }

  list(provider?: ProviderAccountProfile['provider']): ProviderAccountProfile[] {
    if (!this.cachedAll) {
      const rows = this.db
        .prepare<[], { payload: string }>(
          'SELECT payload FROM provider_accounts ORDER BY provider ASC, created_at ASC',
        )
        .all()
      this.cachedAll = rows.map((r) => decode(providerAccountProfileSchema, JSON.parse(r.payload)))
    }
    if (!provider) return this.cachedAll
    let filtered = this.cachedByProvider.get(provider)
    if (!filtered) {
      filtered = this.cachedAll.filter((acc) => acc.provider === provider)
      this.cachedByProvider.set(provider, filtered)
    }
    return filtered
  }

  createIsolatedAccount(
    provider: ProviderAccountProfile['provider'],
    label: string,
    isSystemDefault = false,
  ): ProviderAccountProfile {
    const id = randomUUID()
    const isolatedHomeDir = isSystemDefault ? undefined : join(this.accountsRootDir, provider, id)
    if (isolatedHomeDir) {
      mkdirSync(isolatedHomeDir, { recursive: true, mode: 0o700 })
    }
    const existing = this.list(provider)
    const active = existing.length === 0
    const profile = decode(providerAccountProfileSchema, {
      id,
      provider,
      label: label.trim().slice(0, 160),
      ...(isolatedHomeDir ? { isolatedHomeDir } : {}),
      isSystemDefault,
      active,
      createdAt: new Date().toISOString(),
    })
    this.db
      .prepare(
        `INSERT INTO provider_accounts (id, provider, active, payload, created_at) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(profile.id, profile.provider, active ? 1 : 0, JSON.stringify(profile), profile.createdAt)
    this.invalidate()
    return profile
  }

  setActiveAccount(accountId: string): ProviderAccountProfile {
    const all = this.list()
    const target = all.find((a) => a.id === accountId)
    if (!target) throw new HttpError(404, 'Provider account not found.')
    const activatedAt = target.active ? target.activatedAt : new Date().toISOString()
    for (const acc of all.filter((a) => a.provider === target.provider)) {
      const next: ProviderAccountProfile = {
        ...acc,
        active: acc.id === accountId,
        ...(acc.id === accountId ? { activatedAt } : {}),
      }
      this.db
        .prepare('UPDATE provider_accounts SET active = ?, payload = ? WHERE id = ?')
        .run(next.active ? 1 : 0, JSON.stringify(next), acc.id)
    }
    this.invalidate()
    return { ...target, active: true, activatedAt }
  }

  launchEnvForAccount(accountId: string): Record<string, string> {
    const acc = this.list().find((a) => a.id === accountId)
    if (!acc || !acc.isolatedHomeDir) return {}
    return isolatedAccountEnv(acc.provider, acc.isolatedHomeDir)
  }

  failoverAccount(currentAccountId: string, exhaustedAccountIds: ReadonlySet<string>) {
    return selectFailoverAccount(this.list(), currentAccountId, exhaustedAccountIds)
  }

  /** Register a direct API-key provider account referencing a host-local secret (never storing raw keys). */
  createApiKeyAccount(input: {
    provider: ProviderAccountProfile['provider']
    label: string
    secretRef: string
    baseUrl?: string
    discoveredModels?: string[]
  }): ProviderAccountProfile {
    const id = randomUUID()
    const existing = this.list(input.provider)
    const active = existing.length === 0
    const profile = decode(providerAccountProfileSchema, {
      id,
      provider: input.provider,
      label: input.label.trim().slice(0, 160),
      authKind: 'api-key' as const,
      secretRef: input.secretRef.trim().slice(0, 160),
      ...(input.baseUrl?.trim() ? { baseUrl: input.baseUrl.trim().slice(0, 500) } : {}),
      ...(input.discoveredModels?.length
        ? { discoveredModels: input.discoveredModels.slice(0, 120) }
        : {}),
      isSystemDefault: false,
      active,
      createdAt: new Date().toISOString(),
    })
    this.db
      .prepare(
        `INSERT INTO provider_accounts (id, provider, active, payload, created_at) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(profile.id, profile.provider, active ? 1 : 0, JSON.stringify(profile), profile.createdAt)
    this.invalidate()
    return profile
  }

  updateDiscoveredModels(accountId: string, models: readonly string[]): ProviderAccountProfile {
    const target = this.list().find((a) => a.id === accountId)
    if (!target) throw new HttpError(404, 'Provider account not found.')
    const next: ProviderAccountProfile = {
      ...target,
      discoveredModels: [...new Set(models.map((m) => m.trim()).filter(Boolean))].slice(0, 120),
    }
    this.db
      .prepare('UPDATE provider_accounts SET payload = ? WHERE id = ?')
      .run(JSON.stringify(next), accountId)
    this.invalidate()
    return next
  }

  /** Fetch live model IDs for an API-key account (supports OpenAI/Codex, Anthropic/Claude, Gemini, or custom HTTP/HTTPS baseUrl). */
  async discoverModelsForAccount(
    accountId: string,
    apiKey: string,
    fetchImpl: typeof fetch = fetch,
  ): Promise<{ accountId: string; models: string[] }> {
    const account = this.list().find((a) => a.id === accountId)
    if (!account) throw new HttpError(404, 'Provider account not found.')
    const defaultBase =
      account.provider === 'claude'
        ? 'https://api.anthropic.com'
        : account.provider === 'codex'
          ? 'https://api.openai.com'
          : 'https://api.openai.com'
    const base = (account.baseUrl || defaultBase).replace(/\/+$/, '')
    const url = `${base}/v1/models`
    const headers: Record<string, string> =
      account.provider === 'claude'
        ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', accept: 'application/json' }
        : { authorization: `Bearer ${apiKey}`, accept: 'application/json' }
    const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(10_000) })
    if (!res.ok) {
      throw new HttpError(502, `Model discovery returned HTTP ${res.status} from ${base}.`)
    }
    const payload = (await res.json()) as {
      data?: Array<{ id?: string }>
      models?: Array<{ id?: string; name?: string }>
    }
    const ids = [
      ...(payload.data ?? []).map((item) => item.id ?? ''),
      ...(payload.models ?? []).map((item) => item.id ?? item.name ?? ''),
    ].filter(Boolean)
    const updated = this.updateDiscoveredModels(accountId, ids)
    return { accountId, models: updated.discoveredModels ?? [] }
  }
}
