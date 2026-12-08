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

export const dovoRepoConfigSchema = mutableStruct({
  version: Schema.Literal(1),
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
  return JSON.stringify({
    setup: config.scripts?.setup ?? '',
    archive: config.scripts?.archive ?? '',
    precheck: config.scripts?.precheck ?? '',
    tabCommands,
  })
}

export function hasExecutableRepoScripts(config: DovoRepoConfig): boolean {
  return Boolean(
    config.scripts?.setup?.trim() ||
    config.scripts?.archive?.trim() ||
    config.scripts?.precheck?.trim() ||
    config.defaultTabs?.some((t) => Boolean(t.command?.trim())),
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
