import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type Database from 'better-sqlite3'
import {
  canonicalRepoScriptsPayload,
  decode,
  dovoRepoConfigSchema,
  evaluateRepoScriptTrust,
  hasExecutableRepoScripts,
  multiRepoWorkspaceSchema,
  validateSharedDirectoryPath,
  type DovoRepoConfig,
  type MultiRepoWorkspace,
} from '@dovo/protocol'
import { HttpError } from '../../errors.js'

/** Parse a subset of YAML (or JSON) for `dovo.yaml` cleanly without external dependencies. */
export function parseSimpleDovoYaml(raw: string): Record<string, unknown> {
  const trimmed = raw.trim()
  if (trimmed.startsWith('{')) return JSON.parse(trimmed) as Record<string, unknown>

  const root: Record<string, unknown> = {}
  const lines = trimmed.split(/\r?\n/)
  let section: string | undefined
  let subSection: string | undefined
  let listTarget: unknown[] | undefined
  let currentTab: Record<string, unknown> | undefined

  const unquote = (v: string) => v.trim().replace(/^["']|["']$/g, '')

  for (const rawLine of lines) {
    const clean = rawLine.replace(/#.*$/, '')
    if (!clean.trim()) continue
    const indent = clean.match(/^(\s*)/)?.[1]?.length ?? 0
    const content = clean.trim()

    if (indent === 0) {
      subSection = undefined
      listTarget = undefined
      currentTab = undefined
      const colon = content.indexOf(':')
      if (colon <= 0) continue
      const key = content.slice(0, colon).trim()
      const rest = content.slice(colon + 1).trim()
      section = key
      if (rest) {
        root[key] = /^\d+$/.test(rest) ? Number(rest) : unquote(rest)
      } else if (key === 'defaultTabs') {
        const arr: unknown[] = []
        root[key] = arr
        listTarget = arr
      } else {
        root[key] = {}
      }
      continue
    }

    if (section === 'defaultTabs' && listTarget) {
      if (content.startsWith('- ')) {
        currentTab = {}
        listTarget.push(currentTab)
        const pair = content.slice(2).trim()
        const c = pair.indexOf(':')
        if (c > 0) currentTab[pair.slice(0, c).trim()] = unquote(pair.slice(c + 1))
      } else if (currentTab) {
        const c = content.indexOf(':')
        if (c > 0) currentTab[content.slice(0, c).trim()] = unquote(content.slice(c + 1))
      }
      continue
    }

    if (section && typeof root[section] === 'object' && root[section] !== null) {
      const parent = root[section] as Record<string, unknown>
      if (content.startsWith('- ') && subSection && Array.isArray(parent[subSection])) {
        ;(parent[subSection] as string[]).push(unquote(content.slice(2)))
      } else {
        const colon = content.indexOf(':')
        if (colon <= 0) continue
        const key = content.slice(0, colon).trim()
        const rest = content.slice(colon + 1).trim()
        if (rest) {
          parent[key] = unquote(rest)
        } else {
          subSection = key
          parent[key] = []
        }
      }
    }
  }
  return root
}

export function loadDovoRepoConfig(repoPath: string): {
  config?: DovoRepoConfig
  scriptHash: string
  invalidSharedDirs: { path: string; reason: string }[]
} {
  const jsonPath = join(repoPath, '.dovo', 'config.json')
  const filePath = existsSync(jsonPath)
    ? jsonPath
    : existsSync(join(repoPath, 'dovo.yaml'))
      ? join(repoPath, 'dovo.yaml')
      : existsSync(join(repoPath, 'dovo.yml'))
        ? join(repoPath, 'dovo.yml')
        : undefined
  if (!filePath) return { scriptHash: '', invalidSharedDirs: [] }

  const raw = readFileSync(filePath, 'utf8')
  const parsed = filePath === jsonPath ? JSON.parse(raw) : parseSimpleDovoYaml(raw)
  const config = decode(dovoRepoConfigSchema, parsed)
  const invalidSharedDirs: { path: string; reason: string }[] = []
  const validSharedDirs: string[] = []
  for (const dir of config.worktree?.sharedDirectories ?? []) {
    const check = validateSharedDirectoryPath(dir)
    if (check.valid) validSharedDirs.push(check.normalized)
    else invalidSharedDirs.push({ path: dir, reason: check.reason })
  }
  const normalizedConfig: DovoRepoConfig = config.worktree
    ? { ...config, worktree: { sharedDirectories: validSharedDirs } }
    : config
  const scriptHash = createHash('sha256')
    .update(canonicalRepoScriptsPayload(normalizedConfig))
    .digest('hex')
  return { config: normalizedConfig, scriptHash, invalidSharedDirs }
}

/** SQLite store for `dovo.yaml` cryptographic script-hash trust and Multi-Repo Workspaces. */
export class RepoConfigAndWorkspaceStore {
  constructor(private readonly db: Database.Database) {
    db.exec(`CREATE TABLE IF NOT EXISTS repo_script_trust (
      repo_canonical_id TEXT PRIMARY KEY,
      trusted_hash TEXT NOT NULL,
      trusted_by TEXT NOT NULL,
      trusted_at TEXT NOT NULL
    )`)
    db.exec(`CREATE TABLE IF NOT EXISTS multi_repo_workspaces (
      id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`)
  }

  checkRepoTrust(repoCanonicalId: string, config: DovoRepoConfig, scriptHash: string) {
    const row = this.db
      .prepare<[string], { trusted_hash: string }>(
        'SELECT trusted_hash FROM repo_script_trust WHERE repo_canonical_id = ?',
      )
      .get(repoCanonicalId)
    return evaluateRepoScriptTrust(hasExecutableRepoScripts(config), row?.trusted_hash, scriptHash)
  }

  trustRepoScripts(repoCanonicalId: string, scriptHash: string, deviceId: string): void {
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO repo_script_trust (repo_canonical_id, trusted_hash, trusted_by, trusted_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(repo_canonical_id) DO UPDATE SET
           trusted_hash = excluded.trusted_hash,
           trusted_by = excluded.trusted_by,
           trusted_at = excluded.trusted_at`,
      )
      .run(repoCanonicalId, scriptHash, deviceId, now)
  }

  revokeRepoTrust(repoCanonicalId: string): void {
    this.db
      .prepare('DELETE FROM repo_script_trust WHERE repo_canonical_id = ?')
      .run(repoCanonicalId)
  }

  listMultiRepoWorkspaces(): MultiRepoWorkspace[] {
    const rows = this.db
      .prepare<[], { payload: string }>(
        'SELECT payload FROM multi_repo_workspaces ORDER BY updated_at DESC',
      )
      .all()
    return rows.map((r) => decode(multiRepoWorkspaceSchema, JSON.parse(r.payload)))
  }

  upsertMultiRepoWorkspace(input: {
    id?: string
    name: string
    primaryRepositoryId: string
    memberRepositoryIds: string[]
    branchConvention?: string
  }): MultiRepoWorkspace {
    const now = new Date().toISOString()
    const id = input.id ?? randomUUID()
    const existingRow = this.db
      .prepare<[string], { payload: string }>(
        'SELECT payload FROM multi_repo_workspaces WHERE id = ?',
      )
      .get(id)
    const existing = existingRow
      ? decode(multiRepoWorkspaceSchema, JSON.parse(existingRow.payload))
      : undefined
    const workspace = decode(multiRepoWorkspaceSchema, {
      id,
      name: input.name.trim(),
      primaryRepositoryId: input.primaryRepositoryId,
      memberRepositoryIds: Array.from(
        new Set([input.primaryRepositoryId, ...input.memberRepositoryIds]),
      ),
      ...(input.branchConvention ? { branchConvention: input.branchConvention } : {}),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    })
    this.db
      .prepare(
        `INSERT INTO multi_repo_workspaces (id, payload, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      )
      .run(workspace.id, JSON.stringify(workspace), now)
    return workspace
  }

  deleteMultiRepoWorkspace(id: string): void {
    const info = this.db.prepare('DELETE FROM multi_repo_workspaces WHERE id = ?').run(id)
    if (info.changes === 0) throw new HttpError(404, 'Multi-repo workspace not found.')
  }
}

/** Safely link validated `dovo.yaml` `worktree.sharedDirectories` into a worktree using a host-local shared cache root. */
export function linkDovoSharedDirectories(
  repoCanonicalId: string,
  worktreePath: string,
  config: DovoRepoConfig,
  sharedCacheRoot: string,
): { linked: string[]; skipped: string[] } {
  const dirs = config.worktree?.sharedDirectories ?? []
  const linked: string[] = []
  const skipped: string[] = []
  if (!dirs.length) return { linked, skipped }
  const repoKey = createHash('sha256').update(repoCanonicalId).digest('hex').slice(0, 16)
  for (const dir of dirs) {
    const validation = validateSharedDirectoryPath(dir)
    if (!validation.valid) {
      skipped.push(dir)
      continue
    }
    const worktreeTarget = join(worktreePath, dir)
    if (existsSync(worktreeTarget)) {
      skipped.push(dir)
      continue
    }
    const cacheTarget = join(sharedCacheRoot, repoKey, dir)
    mkdirSync(cacheTarget, { recursive: true })
    mkdirSync(dirname(worktreeTarget), { recursive: true })
    symlinkSync(cacheTarget, worktreeTarget, 'dir')
    linked.push(dir)
  }
  return { linked, skipped }
}

/** Load `dovo.yaml` and return an executable setup command ONLY if its script hash is explicitly trusted. */
export function resolveTrustedDovoSetup(
  repoConfigs: RepoConfigAndWorkspaceStore,
  repoCanonicalId: string,
  repoPath: string,
): {
  config?: DovoRepoConfig
  trustedSetupCommand?: string
  requiresTrustReview: boolean
  scriptHash?: string
} {
  const loaded = loadDovoRepoConfig(repoPath)
  if (!loaded?.config) return { requiresTrustReview: false }
  const trust = repoConfigs.checkRepoTrust(repoCanonicalId, loaded.config, loaded.scriptHash)
  if (trust === 'trusted') {
    return {
      config: loaded.config,
      trustedSetupCommand: loaded.config.scripts?.setup,
      requiresTrustReview: false,
      scriptHash: loaded.scriptHash,
    }
  }
  return {
    config: loaded.config,
    requiresTrustReview: trust !== 'no-scripts',
    scriptHash: loaded.scriptHash,
  }
}
