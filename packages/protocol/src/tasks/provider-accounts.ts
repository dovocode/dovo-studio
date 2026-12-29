import { Schema } from 'effect'
import { isoDateTime, maxValue, minValue, mutableArray, mutableStruct } from '../shared/schema.js'
import { providerSchema } from '../workspace.js'

export const providerAccountAuthKindSchema = Schema.Literals(['subscription', 'api-key'])
export type ProviderAccountAuthKind = Schema.Schema.Type<typeof providerAccountAuthKindSchema>

export const providerAccountProfileSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 160),
  provider: providerSchema,
  label: maxValue(minValue(Schema.String, 1), 160),
  /** Subscription CLI login vs direct API key (key always stored in OS keychain/vault via `secretRef`, never in snapshots). */
  authKind: Schema.optional(providerAccountAuthKindSchema),
  secretRef: Schema.optional(maxValue(Schema.String, 160)),
  baseUrl: Schema.optional(maxValue(Schema.String, 500)),
  discoveredModels: Schema.optional(maxValue(mutableArray(maxValue(Schema.String, 160)), 120)),
  /** Isolated host-local auth home directory; omitted for the user's untouched system default. */
  isolatedHomeDir: Schema.optional(maxValue(Schema.String, 1000)),
  isSystemDefault: Schema.Boolean,
  active: Schema.Boolean,
  /** When this account last replaced another one. */
  activatedAt: Schema.optional(isoDateTime(Schema.String)),
  createdAt: isoDateTime(Schema.String),
})
export type ProviderAccountProfile = Schema.Schema.Type<typeof providerAccountProfileSchema>

export const usageRosterEntrySchema = mutableStruct({
  accountId: maxValue(minValue(Schema.String, 1), 160),
  provider: providerSchema,
  label: maxValue(minValue(Schema.String, 1), 160),
  computers: maxValue(mutableArray(maxValue(Schema.String, 160)), 32),
  usedPercent: Schema.optional(Schema.Number.check(Schema.isFinite())),
  evenPacePercent: Schema.optional(Schema.Number.check(Schema.isFinite())),
  resetsAt: Schema.optional(isoDateTime(Schema.String)),
  creditBalanceUsd: Schema.optional(Schema.Number.check(Schema.isFinite())),
  activeThreadCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  isActiveAccount: Schema.Boolean,
  isBotBackup: Schema.Boolean,
})
export type UsageRosterEntry = Schema.Schema.Type<typeof usageRosterEntrySchema>

/** Environment variable mapping for isolated provider auth homes (never mutating ~/.codex or ~/.claude). */
export function isolatedAccountEnv(
  provider: ProviderAccountProfile['provider'],
  isolatedHomeDir: string,
): Record<string, string> {
  if (provider === 'codex') return { CODEX_HOME: isolatedHomeDir }
  if (provider === 'claude') return { CLAUDE_CONFIG_DIR: isolatedHomeDir }
  if (provider === 'opencode')
    return { XDG_CONFIG_HOME: isolatedHomeDir, XDG_DATA_HOME: isolatedHomeDir }
  return { DOVO_PROVIDER_HOME: isolatedHomeDir }
}

/** Pick the first healthy alternate account for the same provider during pre-acceptance quota failover. */
export function selectFailoverAccount(
  accounts: readonly ProviderAccountProfile[],
  currentAccountId: string,
  exhaustedAccountIds: ReadonlySet<string>,
): ProviderAccountProfile | undefined {
  const current = accounts.find((a) => a.id === currentAccountId)
  if (!current) return undefined
  return accounts.find(
    (a) =>
      a.provider === current.provider &&
      a.id !== currentAccountId &&
      !exhaustedAccountIds.has(a.id),
  )
}
