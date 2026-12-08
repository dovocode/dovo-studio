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
    const rows = provider
      ? this.db
          .prepare<[string], { payload: string }>(
            'SELECT payload FROM provider_accounts WHERE provider = ? ORDER BY created_at ASC',
          )
          .all(provider)
      : this.db
          .prepare<[], { payload: string }>(
            'SELECT payload FROM provider_accounts ORDER BY provider ASC, created_at ASC',
          )
          .all()
    return rows.map((r) => decode(providerAccountProfileSchema, JSON.parse(r.payload)))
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
    return profile
  }

  setActiveAccount(accountId: string): ProviderAccountProfile {
    const all = this.list()
    const target = all.find((a) => a.id === accountId)
    if (!target) throw new HttpError(404, 'Provider account not found.')
    for (const acc of all.filter((a) => a.provider === target.provider)) {
      const next: ProviderAccountProfile = { ...acc, active: acc.id === accountId }
      this.db
        .prepare('UPDATE provider_accounts SET active = ?, payload = ? WHERE id = ?')
        .run(next.active ? 1 : 0, JSON.stringify(next), acc.id)
    }
    return { ...target, active: true }
  }

  launchEnvForAccount(accountId: string): Record<string, string> {
    const acc = this.list().find((a) => a.id === accountId)
    if (!acc || !acc.isolatedHomeDir) return {}
    return isolatedAccountEnv(acc.provider, acc.isolatedHomeDir)
  }

  failoverAccount(currentAccountId: string, exhaustedAccountIds: ReadonlySet<string>) {
    return selectFailoverAccount(this.list(), currentAccountId, exhaustedAccountIds)
  }
}
