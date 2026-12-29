import { Schema } from 'effect'
import {
  isoDateTime,
  maxValue,
  minValue,
  mutableArray,
  mutableStruct,
  uuidSchema,
} from '../shared/schema.js'

export const dovoDefaultTabSchema = mutableStruct({
  kind: Schema.Literals(['terminal', 'preview', 'review', 'files']),
  title: Schema.optional(maxValue(Schema.String, 120)),
  command: Schema.optional(maxValue(Schema.String, 2000)),
  url: Schema.optional(maxValue(Schema.String, 2000)),
})
export type DovoDefaultTab = Schema.Schema.Type<typeof dovoDefaultTabSchema>

export const dovoDevServerSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 80),
  name: maxValue(minValue(Schema.String, 1), 120),
  command: maxValue(minValue(Schema.String, 1), 2000),
  cwd: Schema.optional(maxValue(Schema.String, 300)),
  readyUrl: Schema.optional(maxValue(Schema.String, 2000)),
  port: Schema.optional(
    Schema.Number.pipe(
      Schema.check(Schema.isInt()),
      Schema.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
    ),
  ),
})
export type DovoDevServer = Schema.Schema.Type<typeof dovoDevServerSchema>

export const dovoVerificationRuleSchema = mutableStruct({
  id: maxValue(minValue(Schema.String, 1), 80),
  label: maxValue(minValue(Schema.String, 1), 160),
  globs: maxValue(minValue(mutableArray(maxValue(minValue(Schema.String, 1), 240)), 1), 24),
  command: maxValue(minValue(Schema.String, 1), 2000),
  kind: Schema.optional(Schema.Literals(['typecheck', 'lint', 'test', 'visual', 'formal'])),
  required: Schema.optional(Schema.Boolean),
})
export type DovoVerificationRule = Schema.Schema.Type<typeof dovoVerificationRuleSchema>

export const dovoRepoEgressConfigSchema = mutableStruct({
  mode: Schema.optional(Schema.Literals(['off', 'allowlisted', 'strict'])),
  domains: Schema.optional(maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 253)), 64)),
  allowLocalNetwork: Schema.optional(Schema.Boolean),
})
export type DovoRepoEgressConfig = Schema.Schema.Type<typeof dovoRepoEgressConfigSchema>

export const dovoReviewOwnershipRuleSchema = mutableStruct({
  glob: maxValue(minValue(Schema.String, 1), 240),
  owners: maxValue(minValue(mutableArray(maxValue(minValue(Schema.String, 1), 120)), 1), 16),
  requireRedTeam: Schema.optional(Schema.Boolean),
})
export type DovoReviewOwnershipRule = Schema.Schema.Type<typeof dovoReviewOwnershipRuleSchema>

export const dovoDigitalTwinProfileSchema = mutableStruct({
  services: Schema.optional(
    maxValue(
      mutableArray(
        mutableStruct({
          name: maxValue(minValue(Schema.String, 1), 80),
          image: maxValue(minValue(Schema.String, 1), 240),
          port: Schema.optional(
            Schema.Number.pipe(
              Schema.check(Schema.isInt()),
              Schema.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
            ),
          ),
          readinessCmd: Schema.optional(maxValue(Schema.String, 1000)),
        }),
      ),
      12,
    ),
  ),
  migrateForwardCmd: Schema.optional(maxValue(Schema.String, 2000)),
  migrateRollbackCmd: Schema.optional(maxValue(Schema.String, 2000)),
  mixedVersionSmokeCmd: Schema.optional(maxValue(Schema.String, 2000)),
})
export type DovoDigitalTwinProfile = Schema.Schema.Type<typeof dovoDigitalTwinProfileSchema>

export const dovoRepoConfigSchema = mutableStruct({
  version: Schema.Literals([1, 2]),
  scripts: Schema.optional(
    mutableStruct({
      setup: Schema.optional(maxValue(Schema.String, 4000)),
      archive: Schema.optional(maxValue(Schema.String, 4000)),
      precheck: Schema.optional(maxValue(Schema.String, 2000)),
    }),
  ),
  setupAgentStartupPolicy: Schema.optional(Schema.Literals(['wait-for-setup', 'parallel'])),
  worktree: Schema.optional(
    mutableStruct({
      sharedDirectories: maxValue(mutableArray(maxValue(minValue(Schema.String, 1), 300)), 24),
    }),
  ),
  defaultTabs: Schema.optional(maxValue(mutableArray(dovoDefaultTabSchema), 12)),
  devServers: Schema.optional(maxValue(mutableArray(dovoDevServerSchema), 12)),
  verificationMatrix: Schema.optional(maxValue(mutableArray(dovoVerificationRuleSchema), 24)),
  egressAllowlist: Schema.optional(dovoRepoEgressConfigSchema),
  reviewOwnership: Schema.optional(maxValue(mutableArray(dovoReviewOwnershipRuleSchema), 32)),
  digitalTwinProfile: Schema.optional(dovoDigitalTwinProfileSchema),
})
export type DovoRepoConfig = Schema.Schema.Type<typeof dovoRepoConfigSchema>

export const multiRepoWorkspaceSchema = mutableStruct({
  id: uuidSchema,
  name: maxValue(minValue(Schema.String, 1), 160),
  primaryRepositoryId: maxValue(minValue(Schema.String, 1), 200),
  memberRepositoryIds: maxValue(
    minValue(mutableArray(maxValue(minValue(Schema.String, 1), 200)), 1),
    12,
  ),
  branchConvention: Schema.optional(maxValue(Schema.String, 120)),
  createdAt: isoDateTime(Schema.String),
  updatedAt: isoDateTime(Schema.String),
})
export type MultiRepoWorkspace = Schema.Schema.Type<typeof multiRepoWorkspaceSchema>

/** Validate a relative `worktree.sharedDirectories` entry. Rejects traversal, absolute paths, and `.git`.
 * Mirrors `RepoTrustAndWorkspaces.sharedDirValid` in Lean 4. */
export function validateSharedDirectoryPath(
  relPath: string,
): { valid: true; normalized: string } | { valid: false; reason: string } {
  const trimmed = relPath.trim().replace(/\\/g, '/')
  if (!trimmed || trimmed.includes('\0')) {
    return { valid: false, reason: 'Shared directory path cannot be empty or contain NUL bytes.' }
  }
  if (trimmed.startsWith('/') || /^[A-Za-z]:/.test(trimmed)) {
    return {
      valid: false,
      reason: 'Shared directory path must be relative to the repository root.',
    }
  }
  const parts = trimmed.split('/').filter(Boolean)
  if (!parts.length) return { valid: false, reason: 'Shared directory path is empty.' }
  if (parts.some((p) => p === '..' || p === '.')) {
    return { valid: false, reason: 'Path traversal (.. or .) is forbidden in sharedDirectories.' }
  }
  if (parts[0] === '.git' || parts.includes('.git')) {
    return { valid: false, reason: '.git cannot be shared across worktrees.' }
  }
  return { valid: true, normalized: parts.join('/') }
}

/** Canonical executable payload for cryptographic trust gating. Any 1-byte change invalidates trust. */
export function canonicalRepoScriptsPayload(config: DovoRepoConfig): string {
  const tabCommands = (config.defaultTabs ?? [])
    .filter((t) => Boolean(t.command?.trim()))
    .map((t) => ({ kind: t.kind, title: t.title ?? '', command: t.command ?? '' }))
  const basePayload = {
    setup: config.scripts?.setup ?? '',
    archive: config.scripts?.archive ?? '',
    precheck: config.scripts?.precheck ?? '',
    tabCommands,
  }
  const hasV2Executable = Boolean(
    config.devServers?.length ||
    config.verificationMatrix?.length ||
    config.egressAllowlist ||
    config.digitalTwinProfile,
  )
  if (!hasV2Executable) {
    return JSON.stringify(basePayload)
  }
  return JSON.stringify({
    ...basePayload,
    devServers: (config.devServers ?? []).map((s) => ({
      id: s.id,
      command: s.command,
      cwd: s.cwd ?? '',
      readyUrl: s.readyUrl ?? '',
      port: s.port ?? null,
    })),
    verificationMatrix: (config.verificationMatrix ?? []).map((rule) => ({
      id: rule.id,
      globs: rule.globs,
      command: rule.command,
      kind: rule.kind ?? 'test',
      required: rule.required ?? true,
    })),
    egressAllowlist: config.egressAllowlist ?? null,
    digitalTwinProfile: config.digitalTwinProfile ?? null,
  })
}

export function hasExecutableRepoScripts(config: DovoRepoConfig): boolean {
  return Boolean(
    config.scripts?.setup?.trim() ||
    config.scripts?.archive?.trim() ||
    config.scripts?.precheck?.trim() ||
    config.defaultTabs?.some((t) => Boolean(t.command?.trim())) ||
    config.devServers?.some((s) => Boolean(s.command.trim())) ||
    config.verificationMatrix?.some((r) => Boolean(r.command.trim())) ||
    config.digitalTwinProfile?.migrateForwardCmd?.trim() ||
    config.digitalTwinProfile?.migrateRollbackCmd?.trim() ||
    config.digitalTwinProfile?.mixedVersionSmokeCmd?.trim() ||
    config.digitalTwinProfile?.services?.some((s) => Boolean(s.readinessCmd?.trim())),
  )
}

function matchPathGlob(glob: string, filePath: string): boolean {
  const normGlob = glob.trim().replace(/\\/g, '/')
  const normPath = filePath.trim().replace(/\\/g, '/')
  if (!normGlob || !normPath) return false
  const escaped = normGlob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '::DOUBLE_STAR::')
    .replace(/\*/g, '[^/]*')
    .replace(/::DOUBLE_STAR::/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`).test(normPath)
}

/** Resolve .dovo/config.json v2 verification rules matching any changed file path. */
export function matchVerificationMatrix(
  config: DovoRepoConfig,
  changedPaths: readonly string[],
): DovoVerificationRule[] {
  const rules = config.verificationMatrix ?? []
  if (rules.length === 0 || changedPaths.length === 0) return []
  return rules.filter((rule) =>
    changedPaths.some((filePath) => rule.globs.some((glob) => matchPathGlob(glob, filePath))),
  )
}

/** Trust gate decision. Mirrors `RepoTrustAndWorkspaces.scriptTrustDecision` in Lean 4. */
export function evaluateRepoScriptTrust(
  hasScripts: boolean,
  savedTrustedHash: string | undefined,
  currentHash: string,
): 'no-scripts' | 'trusted' | 'needs-review' {
  if (!hasScripts) return 'no-scripts'
  if (savedTrustedHash && savedTrustedHash === currentHash) return 'trusted'
  return 'needs-review'
}

/** Plan atomic rollback when aligned multi-repo worktree creation fails partway through.
 * Mirrors `RepoTrustAndWorkspaces.alignedCreationOutcome` in Lean 4. */
export function planAlignedWorktreeRollback<T>(
  created: readonly T[],
  failed: boolean,
): { committed: readonly T[]; toRollback: readonly T[] } {
  if (!failed) return { committed: created, toRollback: [] }
  return { committed: [], toRollback: [...created].reverse() }
}
